using System.Collections.Concurrent;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using EdGps.Core.Calculation;
using EdGps.Core.Data;
using EdGps.Core.Formatting;
using EdGps.Core.Models;

namespace EdGps.Core.Services;

public sealed class EdsmService : IDisposable
{
    private static readonly HashSet<string> BulkEligibleEvents = new(StringComparer.OrdinalIgnoreCase)
    {
        "LoadGame", "FSDJump", "Location", "CarrierJump", "Scan", "FSSDiscoveryScan",
        "FSSAllBodiesFound", "SAAScanComplete", "FSSBodySignals", "SAASignalsFound",
        "FSSSignalDiscovered", "ScanBaryCentre", "Docked", "Undocked",
        "SellExplorationData", "MultiSellExplorationData"
    };

    private readonly CartographyDatabase _db;
    private readonly HttpClient _http;
    private readonly SemaphoreSlim _rateLock = new(1, 1);
    private readonly object _bulkLock = new();
    private readonly object _rateStatsLock = new();
    private readonly Queue<DateTime> _localRequestTimestampsUtc = new();
    private readonly ConcurrentDictionary<string, byte> _verifiedAnchorsSession = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, (DateTime FetchedAtUtc, ArchiveSystemLookupResponse Response)> _remotePreviewCache = new(StringComparer.OrdinalIgnoreCase);
    private CancellationTokenSource? _bulkCts;
    private DateTime _rateLimitResetUtc = DateTime.MinValue;
    private DateTime _throttle429UntilUtc = DateTime.MinValue;
    private DateTime _lastOutgoingUtc = DateTime.MinValue;
    private DateTime? _rateUpdatedAtUtc;
    private bool _hasServerRateHeader;
    private string? _headerSource;
    private int _rateLimit;
    private int _rateRemaining;
    private int _queuedRequests;
    private string? _lastRequestReason;
    private DateTime? _lastRequestAtUtc;

    public EdsmBulkUplinkProgress CurrentBulkProgress { get; private set; } = new();

    public event Action<LiveEventEnvelope>? OnUplinkNotification;
    public event Action<EdsmBulkUplinkProgress>? OnBulkProgress;
    public event Action<List<EdsmAnchorRecord>>? OnAnchorsUpdated;
    public event Action? OnSystemsStatusChanged;
    public event Action<EdsmRateLimitSnapshot>? OnRateLimitUpdated;

    /// <summary>
    /// Pure header-driven 429 cooldown handler. Sets the exact wait expiry from EDSM's
    /// Retry-After or X-Rate-Limit-Reset headers (falling back to 60s only when neither header is present).
    /// </summary>
    public void Apply429Headers(
        DateTime nowUtc,
        int? retryAfterSeconds = null,
        DateTime? rateLimitResetUtc = null,
        int? serverLimit = null)
    {
        lock (_rateStatsLock)
        {
            if (serverLimit.HasValue && serverLimit.Value > 0)
            {
                _rateLimit = serverLimit.Value;
                _hasServerRateHeader = true;
            }
            _rateRemaining = 0;

            DateTime until;
            if (retryAfterSeconds.HasValue && retryAfterSeconds.Value > 0)
            {
                var clamped = Math.Clamp(retryAfterSeconds.Value, 5, 3600);
                until = nowUtc.AddSeconds(clamped);
                _headerSource = "Retry-After";
                _hasServerRateHeader = true;
            }
            else if (rateLimitResetUtc.HasValue && rateLimitResetUtc.Value > nowUtc)
            {
                var secs = Math.Clamp((int)Math.Ceiling((rateLimitResetUtc.Value - nowUtc).TotalSeconds), 5, 3600);
                until = nowUtc.AddSeconds(secs);
                _headerSource = "X-Rate-Limit-Reset";
                _hasServerRateHeader = true;
            }
            else
            {
                until = nowUtc.AddSeconds(60);
                _headerSource = "429 Backoff (60s)";
            }

            if (_throttle429UntilUtc < until) _throttle429UntilUtc = until;
            if (_rateLimitResetUtc < until) _rateLimitResetUtc = until;
            _rateUpdatedAtUtc = nowUtc;
        }
    }

    public EdsmRateLimitSnapshot GetRateLimitSnapshot(DateTime? nowOverrideUtc = null)
    {
        var now = nowOverrideUtc ?? DateTime.UtcNow;
        int lastMin, lastHour, rem, lim, queued;
        bool hasHdr, isLimited;
        string? hdrSrc, lastReason;
        DateTime? resetAt, throttleUntil, updatedAt, lastReqAt;

        lock (_rateStatsLock)
        {
            if (_throttle429UntilUtc != DateTime.MinValue && now >= _throttle429UntilUtc)
                _throttle429UntilUtc = DateTime.MinValue;
            if (_rateLimitResetUtc != DateTime.MinValue && now >= _rateLimitResetUtc)
                _rateLimitResetUtc = DateTime.MinValue;

            while (_localRequestTimestampsUtc.Count > 0 && (now - _localRequestTimestampsUtc.Peek()).TotalMinutes > 60)
                _localRequestTimestampsUtc.Dequeue();

            lastHour = _localRequestTimestampsUtc.Count;
            lastMin = _localRequestTimestampsUtc.Count(t => (now - t).TotalSeconds <= 60);
            rem = _rateRemaining;
            lim = _rateLimit;
            hasHdr = _hasServerRateHeader;
            hdrSrc = _headerSource;
            resetAt = _rateLimitResetUtc == DateTime.MinValue ? null : _rateLimitResetUtc;
            throttleUntil = _throttle429UntilUtc == DateTime.MinValue ? null : _throttle429UntilUtc;
            isLimited = throttleUntil.HasValue && throttleUntil.Value > now;
            updatedAt = _rateUpdatedAtUtc ?? now;
            lastReason = _lastRequestReason;
            lastReqAt = _lastRequestAtUtc;
            queued = Volatile.Read(ref _queuedRequests);
        }

        return new EdsmRateLimitSnapshot
        {
            IsLimited = isLimited,
            QueuedRequests = Math.Max(0, queued),
            HasServerHeader = hasHdr,
            HeaderSource = hdrSrc,
            Remaining = rem,
            Limit = lim,
            ResetAtUtc = resetAt,
            ThrottleUntilUtc = throttleUntil,
            UpdatedAtUtc = updatedAt,
            LocalRequestsLastMinute = lastMin,
            LocalRequestsLastHour = lastHour,
            LastRequestReason = lastReason,
            LastRequestAtUtc = lastReqAt
        };
    }

    public EdsmService(CartographyDatabase db, HttpClient? httpClient = null)
    {
        _db = db;
        _http = httpClient ?? new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("CEPHEUS/2.0 (by 404NyanFound)");
        foreach (var c in CanonicalAnchors)
            _verifiedAnchorsSession[c.Name] = 1;

        // Restore any active 429 cooldown & last real server headers from SQLite across restarts
        try
        {
            var saved = _db.GetJsonBlob<EdsmRateLimitSnapshot>("edsm_rate_limit");
            if (saved is not null)
            {
                _hasServerRateHeader = saved.HasServerHeader;
                _headerSource = saved.HeaderSource;
                _rateLimit = saved.Limit;
                _rateRemaining = saved.Remaining;
                _rateUpdatedAtUtc = saved.UpdatedAtUtc;
                _lastRequestReason = saved.LastRequestReason;
                _lastRequestAtUtc = saved.LastRequestAtUtc;
                if (saved.ResetAtUtc.HasValue && saved.ResetAtUtc.Value > DateTime.UtcNow)
                    _rateLimitResetUtc = saved.ResetAtUtc.Value;
                if (saved.ThrottleUntilUtc.HasValue && saved.ThrottleUntilUtc.Value > DateTime.UtcNow)
                    _throttle429UntilUtc = saved.ThrottleUntilUtc.Value;
            }
        }
        catch { }
    }

    /// <summary>
    /// Public batch lookup (NO API key required). Checks whether systems are known on EDSM
    /// and caches CoordsLocked permanently in SQLite so confirmed-locked Green systems are never re-queried!
    /// </summary>
    public async Task<int> LookupSystemsBatchAsync(
        IEnumerable<string> systemNames,
        CancellationToken ct = default,
        bool skipAlreadyLocked = true)
    {
        var settings = _db.GetSettings();
        if (!settings.Edsm.PublicLookupsEnabled) return 0;

        var cachedLocked = skipAlreadyLocked ? _db.GetCachedLockedSystemNames() : [];

        var unique = systemNames
            .Where(s => !string.IsNullOrWhiteSpace(s) && !cachedLocked.Contains(s))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        if (unique.Count == 0) return 0;

        int updated = 0;
        foreach (var batch in unique.Chunk(40))
        {
            var qs = string.Join("&", batch.Select(n => $"systemName[]={Uri.EscapeDataString(n)}"));
            var url = $"https://www.edsm.net/api-v1/systems?{qs}&showId=1&showCoordinates=1&showInformation=1";

            try
            {
                using var resp = await SendEdsmGetAsync(url, $"System Batch Verify ({batch.Length} sys)", ct, politeSpacingMs: 300);
                if (!resp.IsSuccessStatusCode) continue;

                var body = await resp.Content.ReadAsStringAsync(ct);
                var foundMap = new Dictionary<string, (long? EdsmId, long? SysAddr, bool? CoordsLocked)>(StringComparer.OrdinalIgnoreCase);

                using var doc = JsonDocument.Parse(body);
                if (doc.RootElement.ValueKind == JsonValueKind.Array)
                {
                    foreach (var item in doc.RootElement.EnumerateArray())
                    {
                        var name = item.TryGetProperty("name", out var np) ? np.GetString() : null;
                        if (string.IsNullOrEmpty(name)) continue;
                        long? edsmId = item.TryGetProperty("id", out var ip) && ip.TryGetInt64(out var iv) ? iv : null;
                        long? id64 = item.TryGetProperty("id64", out var i64) && i64.TryGetInt64(out var i64v) ? i64v : null;
                        bool? locked = item.TryGetProperty("coordsLocked", out var cl) && cl.ValueKind is JsonValueKind.True or JsonValueKind.False
                            ? cl.GetBoolean()
                            : null;
                        foundMap[name] = (edsmId, id64, locked);
                    }
                }

                var cacheItems = batch.Select(name =>
                {
                    var known = foundMap.TryGetValue(name, out var info);
                    return (name, known ? info.SysAddr : null, known ? info.EdsmId : null, known, known ? info.CoordsLocked : null, (int?)null, (string?)null);
                }).ToList();

                await _db.UpsertEdsmCacheAsync(cacheItems, ct);
                updated += cacheItems.Count;
            }
            catch
            {
                // Non-fatal: EDSM may be offline or unreachable
            }
        }

        if (updated > 0)
            OnSystemsStatusChanged?.Invoke();

        return updated;
    }

    /// <summary>
    /// Public body lookup (NO API key required). Fetches known EDSM body count & first discoverers,
    /// applying EDSM precedence when a different commander discovered a body first.
    /// </summary>
    public async Task<bool> LookupSystemBodiesAsync(string systemName, long systemAddress, CancellationToken ct = default)
    {
        var settings = _db.GetSettings();
        if (!settings.Edsm.PublicLookupsEnabled || string.IsNullOrWhiteSpace(systemName))
            return false;

        var url = $"https://www.edsm.net/api-system-v1/bodies?systemName={Uri.EscapeDataString(systemName)}";

        try
        {
            using var resp = await SendEdsmGetAsync(url, $"Bodies Sync: {systemName}", ct, politeSpacingMs: 300);
            if (!resp.IsSuccessStatusCode) return false;

            var json = await resp.Content.ReadAsStringAsync(ct);
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;

            if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("id", out var idEl) || !idEl.TryGetInt64(out var edsmId))
            {
                await _db.UpsertEdsmCacheAsync([(systemName, systemAddress, null, false, null, null, null)], ct);
                return false;
            }

            int? bodyCount = root.TryGetProperty("bodyCount", out var bc) && bc.TryGetInt32(out var bcv) ? bcv : null;
            string? primaryDiscoverer = null;
            var discoveries = new List<(int BodyId, string? DiscovererName)>();

            if (root.TryGetProperty("bodies", out var bodiesEl) && bodiesEl.ValueKind == JsonValueKind.Array)
            {
                bodyCount ??= bodiesEl.GetArrayLength();
                foreach (var bEl in bodiesEl.EnumerateArray())
                {
                    if (!bEl.TryGetProperty("bodyId", out var bidEl) || !bidEl.TryGetInt32(out var bid))
                        continue;

                    string? discCmdr = null;
                    if (bEl.TryGetProperty("discovery", out var discEl) &&
                        discEl.ValueKind == JsonValueKind.Object &&
                        discEl.TryGetProperty("commander", out var cmdrEl))
                    {
                        discCmdr = cmdrEl.GetString();
                        primaryDiscoverer ??= discCmdr;
                    }

                    discoveries.Add((bid, discCmdr));
                }
            }

            await _db.UpsertEdsmCacheAsync([(systemName, systemAddress, edsmId, true, null, bodyCount, primaryDiscoverer)], ct);

            if (discoveries.Count > 0)
            {
                var cmdrName = !string.IsNullOrWhiteSpace(settings.Edsm.CommanderName)
                    ? settings.Edsm.CommanderName
                    : _db.GetCommanderSnapshot().CommanderName;

                await _db.ApplyEdsmBodyDiscoveriesAsync(systemAddress, cmdrName, discoveries, ct);
            }

            return true;
        }
        catch
        {
            return false;
        }
    }

    /// <summary>
    /// Verifies a commander's EDSM API key cleanly without modifying any state.
    /// </summary>
    public async Task<(bool Ok, string Message)> TestConnectionAsync(string commanderName, string apiKey, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(commanderName) || string.IsNullOrWhiteSpace(apiKey))
            return (false, "Commander name and API key are required.");

        var url = $"https://www.edsm.net/api-commander-v1/get-ranks?commanderName={Uri.EscapeDataString(commanderName)}&apiKey={Uri.EscapeDataString(apiKey)}";
        try
        {
            using var resp = await SendEdsmGetAsync(url, "Test Connection", ct, politeSpacingMs: 100, retryOn429: false);
            var json = await resp.Content.ReadAsStringAsync(ct);
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.TryGetProperty("msgnum", out var mn) && mn.TryGetInt32(out var code) && code == 100)
                return (true, $"Authenticated with EDSM as CMDR {commanderName}.");

            var msg = doc.RootElement.TryGetProperty("msg", out var m) ? m.GetString() : $"HTTP {(int)resp.StatusCode}";
            return (false, $"EDSM rejected credentials: {msg}");
        }
        catch (Exception ex)
        {
            return (false, $"Unable to reach EDSM: {ex.Message}");
        }
    }

    private (string GameVersion, string GameBuild) GetStoredGameVersion()
    {
        var blob = _db.GetJsonBlob<Dictionary<string, string>>("game_version");
        var gv = blob is not null && blob.TryGetValue("gameVersion", out var v) && !string.IsNullOrWhiteSpace(v) ? v : "4.0.0.1800";
        var gb = blob is not null && blob.TryGetValue("gameBuild", out var b) && !string.IsNullOrWhiteSpace(b) ? b : "r300000/r0";
        return (gv, gb);
    }

    private sealed record EdsmJournalPostResult(bool Ok, int HttpStatus, int MsgNum, string Msg, int AcceptedEvents, int IgnoredEvents);

    /// <summary>
    /// Posts a properly formatted application/x-www-form-urlencoded batch (using WebUtility.UrlEncode,
    /// avoiding .NET's 65KB FormUrlEncodedContent/Uri.EscapeDataString limit) to EDSM api-journal-v1
    /// and strictly validates EDSM's JSON msgnum (since EDSM returns HTTP 200 even on rejected submissions!).
    /// </summary>
    private async Task<EdsmJournalPostResult> PostJournalBatchAsync(
        string commanderName,
        string apiKey,
        string gameVersion,
        string gameBuild,
        object messageArray,
        CancellationToken ct)
    {
        var messageJson = JsonSerializer.Serialize(messageArray);
        var formBody = string.Join("&", new[]
        {
            $"commanderName={WebUtility.UrlEncode(commanderName)}",
            $"apiKey={WebUtility.UrlEncode(apiKey)}",
            $"fromSoftware={WebUtility.UrlEncode("C.E.P.H.E.U.S.")}",
            $"fromSoftwareVersion={WebUtility.UrlEncode("2.0.0")}",
            $"fromGameVersion={WebUtility.UrlEncode(gameVersion)}",
            $"fromGameBuild={WebUtility.UrlEncode(gameBuild)}",
            $"message={WebUtility.UrlEncode(messageJson)}"
        });

        int evCount = messageArray is System.Collections.ICollection col ? col.Count : 1;
        using var resp = await SendEdsmPostAsync(
            "https://www.edsm.net/api-journal-v1",
            () => new StringContent(formBody, Encoding.UTF8, "application/x-www-form-urlencoded"),
            $"Journal Uplink ({evCount} ev)",
            ct,
            politeSpacingMs: 350);

        var respText = await resp.Content.ReadAsStringAsync(ct);
        if (!resp.IsSuccessStatusCode)
        {
            return new EdsmJournalPostResult(false, (int)resp.StatusCode, (int)resp.StatusCode, $"HTTP {(int)resp.StatusCode}: {respText}", 0, 0);
        }

        try
        {
            using var doc = JsonDocument.Parse(respText);
            var root = doc.RootElement;
            int msgNum = root.TryGetProperty("msgnum", out var mn) && mn.TryGetInt32(out var code) ? code : 0;
            string msg = root.TryGetProperty("msg", out var mp) ? mp.GetString() ?? "Unknown EDSM response" : "Unknown EDSM response";

            int accepted = 0;
            int ignored = 0;
            if (root.TryGetProperty("events", out var evArr) && evArr.ValueKind == JsonValueKind.Array)
            {
                foreach (var ev in evArr.EnumerateArray())
                {
                    if (ev.TryGetProperty("msgnum", out var emn) && emn.TryGetInt32(out var ecode))
                    {
                        if (ecode == 100) accepted++;
                        else if (ecode is 101 or 102 or 401) ignored++;
                    }
                }
            }

            return new EdsmJournalPostResult(msgNum == 100, (int)resp.StatusCode, msgNum, msg, accepted, ignored);
        }
        catch
        {
            return new EdsmJournalPostResult(false, (int)resp.StatusCode, -1, $"Unparseable EDSM response: {respText}", 0, 0);
        }
    }

    /// <summary>
    /// Transmits queued Cartography events to EDSM Journal v1 API (automatically registering systems, coords &amp; discoveries).
    /// </summary>
    public async Task<(int Sent, string StatusMessage)> FlushUplinkQueueAsync(CancellationToken ct = default)
    {
        var settings = _db.GetSettings();
        if (string.IsNullOrWhiteSpace(settings.Edsm.ApiKey) || string.IsNullOrWhiteSpace(settings.Edsm.CommanderName))
            return (0, "EDSM API key not configured.");

        var pending = _db.GetPendingEdsmUplinks(limit: 50);
        if (pending.Count == 0)
            return (0, "No pending telemetry events to uplink.");

        await WaitForRateLimitAsync(ct);

        try
        {
            var (gv, gb) = GetStoredGameVersion();
            var allSysMap = _db.GetGalaxySystems(false).ToDictionary(s => s.SystemAddress);

            // Enrich queued events with _systemAddress/_systemName/_systemCoordinates so EDSM links every event cleanly
            var eventNodes = new List<JsonObject>();
            foreach (var p in pending)
            {
                JsonNode? parsed;
                try { parsed = JsonNode.Parse(p.EventJson); } catch { continue; }
                if (parsed is not JsonObject obj) continue;
                if (p.SystemAddress > 0 && allSysMap.TryGetValue(p.SystemAddress, out var sys))
                {
                    obj["_systemAddress"] ??= sys.SystemAddress;
                    obj["_systemName"] ??= sys.Name;
                    obj["_systemCoordinates"] ??= new JsonArray(sys.X, sys.Y, sys.Z);
                }
                eventNodes.Add(obj);
            }

            var postRes = await PostJournalBatchAsync(settings.Edsm.CommanderName, settings.Edsm.ApiKey, gv, gb, eventNodes, ct);
            var ids = pending.Select(p => p.Id).ToList();

            if (postRes.Ok)
            {
                await _db.MarkEdsmUplinksResultAsync(ids, true, null, ct);

                // Post-uplink verification + selective Auto-Trilateration for any systems still unlocked (Orange -> Green)
                var touchedAddrs = pending
                    .Where(p => p.SystemAddress > 0)
                    .Select(p => p.SystemAddress)
                    .Distinct()
                    .ToList();

                int autoLocked = 0;
                if (touchedAddrs.Count > 0 && (settings.Edsm.PublicLookupsEnabled || settings.Edsm.AutoTrilaterateUnlocked))
                {
                    var touchedSys = touchedAddrs
                        .Where(allSysMap.ContainsKey)
                        .Select(a => allSysMap[a])
                        .ToList();

                    if (touchedSys.Count > 0)
                    {
                        await Task.Delay(1200, ct);
                        await LookupSystemsBatchAsync(touchedSys.Select(s => s.Name), ct);
                        if (settings.Edsm.AutoTrilaterateUnlocked)
                        {
                            var refreshed = _db.GetGalaxySystems(false).ToDictionary(s => s.SystemAddress);
                            foreach (var a in touchedAddrs)
                            {
                                if (refreshed.TryGetValue(a, out var s) && s.EdsmKnown == true && s.EdsmCoordsLocked == false)
                                {
                                    var tr = await SubmitTrilaterationAsync(s.Name, s.SystemAddress, s.X, s.Y, s.Z, ct);
                                    if (tr.CoordsLockedNow) autoLocked++;
                                }
                            }
                        }
                    }
                }

                var lockNote = autoLocked > 0 ? $" · {autoLocked} system(s) auto-locked Green" : string.Empty;
                OnUplinkNotification?.Invoke(new LiveEventEnvelope
                {
                    Type = "EdsmUplink",
                    Title = "EDSM CARTOGRAPHY UPLINK COMPLETE",
                    Subtitle = $"EDSM accepted {postRes.AcceptedEvents}/{pending.Count} event(s){lockNote}",
                    Severity = "success",
                    AudioKey = "edsm_uplink"
                });
                return (pending.Count, $"EDSM accepted {postRes.AcceptedEvents}/{pending.Count} event(s) ({postRes.IgnoredEvents} already known){lockNote}.");
            }
            else
            {
                var err = $"EDSM {postRes.MsgNum}: {postRes.Msg}";
                await _db.MarkEdsmUplinksResultAsync(ids, false, err, ct);
                return (0, $"EDSM rejected uplink ({err}).");
            }
        }
        catch (Exception ex)
        {
            await _db.MarkEdsmUplinksResultAsync(pending.Select(p => p.Id), false, ex.Message, ct);
            return (0, $"EDSM uplink error: {ex.Message}");
        }
    }

    // Well-separated canonical galactic anchor stars (guaranteed coordsLocked on EDSM)
    private static readonly (string Name, double X, double Y, double Z)[] CanonicalAnchors =
    [
        ("Sol", 0.0, 0.0, 0.0),
        ("Sagittarius A*", 25.21875, -20.90625, 25899.96875),
        ("Colonia", -9530.5, -910.28125, 19808.125),
        ("Beagle Point", -1111.5625, -134.21875, 65269.75),
        ("Achenar", 67.5, -119.46875, 24.84375),
        ("Alioth", -33.65625, 72.46875, -20.65625)
    ];

    // Galaxy-wide spread of explored regions across all 4 Milky Way quadrants for purely random anchor scattering
    private static readonly (string Region, double X, double Y, double Z)[] GalacticAnchorSeeds =
    [
        ("Bubble Core", 0, 0, 0),
        ("Imperial Core", 67, -119, 25),
        ("Colonia Sector", -9530, -910, 19808),
        ("Galactic Core", 25, -21, 25900),
        ("Great Annihilator", 148, -21, 22960),
        ("Beagle Point", -1111, -134, 65270),
        ("Pleiades Nebula", -81, -149, -343),
        ("Orion / Barnard", -570, -450, -1400),
        ("Eagle Nebula", 1800, -40, 6800),
        ("Lagoon Nebula", -300, -150, 4400),
        ("Cat's Paw Nebula", -1220, -130, 5350),
        ("Heart & Soul", -5300, -150, -5200),
        ("Formidine Rift", -5500, -100, -7500),
        ("Crescent Nebula", 4900, 120, 1300),
        ("Outer Orion Spur", 3200, -150, -2400),
        ("Sagittarius-Carina", -14500, -100, 14000),
        ("Norma Arm", 9500, -60, 14500),
        ("Scutum-Centaurus", 14000, 80, 26000),
        ("Hawking's Gap", 11500, -90, 5500),
        ("Odin's Hold", -5000, 120, 32000),
        ("Empyrean Straits", 6500, -80, 34000),
        ("Ryker's Hope", 9000, 50, 42000),
        ("Mare Somnia", -15000, -60, 41000),
        ("The Abyss", -4500, 40, 58000)
    ];

    /// <summary>
    /// Queries EDSM /api-v1/cube-systems across purely random galactic regions spanning the Milky Way
    /// to harvest confirmed-locked (coordsLocked: true) reference systems, capped at 100 anchors total.
    /// </summary>
    public async Task<(int AddedCount, List<EdsmAnchorRecord> AllAnchors, string Message)> FetchRandomLockedAnchorsAsync(
        int? requestedCount = null,
        double? nearX = null,
        double? nearY = null,
        double? nearZ = null,
        CancellationToken ct = default)
    {
        var settings = _db.GetSettings();
        var targetCount = Math.Clamp(requestedCount ?? settings.Edsm.AnchorPullCount, 1, 30);
        var existing = _db.GetEdsmAnchors(settings.UppercaseSuffixes);
        var existingNames = new HashSet<string>(existing.Select(a => a.Name), StringComparer.OrdinalIgnoreCase);

        // Pick 5 purely random regions scattered across the whole galaxy (no local clustering bias)
        var queryCenters = new List<(string Region, double X, double Y, double Z)>();
        foreach (var seed in GalacticAnchorSeeds.OrderBy(_ => Random.Shared.Next()).Take(5))
        {
            queryCenters.Add((
                seed.Region,
                seed.X + Random.Shared.Next(-350, 351),
                seed.Y + Random.Shared.Next(-160, 161),
                seed.Z + Random.Shared.Next(-350, 351)));
        }

        var discovered = new List<EdsmAnchorRecord>();

        foreach (var center in queryCenters)
        {
            if (discovered.Count >= targetCount) break;

            var url = $"https://www.edsm.net/api-v1/cube-systems?x={center.X:F2}&y={center.Y:F2}&z={center.Z:F2}&size=200&showCoordinates=1&showId=1";
            try
            {
                using var resp = await SendEdsmGetAsync(url, $"Anchor Pull ({center.Region})", ct, politeSpacingMs: 350);
                if (!resp.IsSuccessStatusCode) continue;

                var body = await resp.Content.ReadAsStringAsync(ct);
                using var doc = JsonDocument.Parse(body);
                if (doc.RootElement.ValueKind != JsonValueKind.Array) continue;

                var candidates = new List<EdsmAnchorRecord>();
                foreach (var item in doc.RootElement.EnumerateArray())
                {
                    // Strictly accept ONLY confirmed-locked EDSM systems!
                    if (!item.TryGetProperty("coordsLocked", out var cl) || cl.ValueKind != JsonValueKind.True)
                        continue;

                    var name = item.TryGetProperty("name", out var np) ? np.GetString() : null;
                    if (string.IsNullOrWhiteSpace(name) || existingNames.Contains(name))
                        continue;

                    if (!item.TryGetProperty("coords", out var cEl) || cEl.ValueKind != JsonValueKind.Object)
                        continue;

                    var x = cEl.TryGetProperty("x", out var xp) && xp.TryGetDouble(out var xv) ? xv : double.NaN;
                    var y = cEl.TryGetProperty("y", out var yp) && yp.TryGetDouble(out var yv) ? yv : double.NaN;
                    var z = cEl.TryGetProperty("z", out var zp) && zp.TryGetDouble(out var zv) ? zv : double.NaN;
                    if (double.IsNaN(x) || double.IsNaN(y) || double.IsNaN(z))
                        continue;

                    long? id64 = item.TryGetProperty("id64", out var i64) && i64.TryGetInt64(out var i64v) ? i64v : null;
                    candidates.Add(new EdsmAnchorRecord
                    {
                        Name = name,
                        SystemAddress = id64,
                        X = x,
                        Y = y,
                        Z = z,
                        SourceRegion = center.Region,
                        IsCanonical = false,
                        ConfirmedLocked = true,
                        FetchedAtUtc = DateTime.UtcNow,
                        LastVerifiedAtUtc = DateTime.UtcNow
                    });
                    _verifiedAnchorsSession[name] = 1;
                }

                // Pick only 1–2 random systems per region so anchors scatter widely across the entire galaxy
                int takeFromRegion = Math.Max(1, Math.Min(2, targetCount - discovered.Count));
                foreach (var pick in candidates.OrderBy(_ => Random.Shared.Next()).Take(takeFromRegion))
                {
                    if (discovered.Count >= targetCount) break;
                    if (existingNames.Add(pick.Name))
                        discovered.Add(pick);
                }
            }
            catch
            {
                // Non-fatal if a region query fails or EDSM is momentarily unreachable
            }
        }

        if (discovered.Count > 0)
            await _db.UpsertEdsmAnchorsAsync(discovered, ct);

        var updated = _db.GetEdsmAnchors(settings.UppercaseSuffixes);
        OnAnchorsUpdated?.Invoke(updated);

        var msg = discovered.Count > 0
            ? $"Pulled {discovered.Count} random galaxy-wide confirmed anchor(s) ({updated.Count}/{CartographyDatabase.MaxCachedAnchors} max cached)."
            : $"No new locked anchors discovered in sampled regions ({updated.Count}/{CartographyDatabase.MaxCachedAnchors} max cached).";
        return (discovered.Count, updated, msg);
    }

    public const int MaxTrilaterationRetries = 3;

    /// <summary>
    /// Exception anchor pull used ONLY when the cached 100-anchor pool cannot achieve a local
    /// zero-drift unique lock (or when EDSM explicitly requests additional references).
    /// Queries completely random regions scattered across the Milky Way, then authoritatively
    /// verifies EVERY pulled anchor against EDSM /api-v1/systems (coordsLocked === true)
    /// BEFORE returning it for trilateration.
    /// </summary>
    private async Task<List<AnchorPoint>> FetchScatteredExceptionAnchorsAsync(
        HashSet<string> excludeNames,
        int targetCount,
        CancellationToken ct)
    {
        var count = Math.Clamp(targetCount, 4, 24);
        var queryCenters = new List<(string Region, double X, double Y, double Z)>();
        foreach (var seed in GalacticAnchorSeeds.OrderBy(_ => Random.Shared.Next()).Take(6))
        {
            queryCenters.Add((
                seed.Region,
                seed.X + Random.Shared.Next(-450, 451),
                seed.Y + Random.Shared.Next(-200, 201),
                seed.Z + Random.Shared.Next(-450, 451)));
        }

        var rawCandidates = new List<(string Name, double X, double Y, double Z)>();
        var candidateMeta = new Dictionary<string, (long? Id64, string Region)>(StringComparer.OrdinalIgnoreCase);

        foreach (var center in queryCenters)
        {
            if (rawCandidates.Count >= count) break;

            var url = $"https://www.edsm.net/api-v1/cube-systems?x={center.X:F2}&y={center.Y:F2}&z={center.Z:F2}&size=200&showCoordinates=1&showId=1";
            try
            {
                using var resp = await SendEdsmGetAsync(url, $"Exception Anchor Pull ({center.Region})", ct, politeSpacingMs: 350);
                if (!resp.IsSuccessStatusCode) continue;

                var body = await resp.Content.ReadAsStringAsync(ct);
                using var doc = JsonDocument.Parse(body);
                if (doc.RootElement.ValueKind != JsonValueKind.Array) continue;

                var regionPicks = new List<(string Name, double X, double Y, double Z, long? Id64)>();
                foreach (var item in doc.RootElement.EnumerateArray())
                {
                    if (!item.TryGetProperty("coordsLocked", out var cl) || cl.ValueKind != JsonValueKind.True)
                        continue;

                    var name = GetJsonString(item, "name");
                    if (string.IsNullOrWhiteSpace(name) || excludeNames.Contains(name) || candidateMeta.ContainsKey(name))
                        continue;

                    if (!item.TryGetProperty("coords", out var cEl) || cEl.ValueKind != JsonValueKind.Object)
                        continue;

                    var cx = GetJsonDouble(cEl, "x");
                    var cy = GetJsonDouble(cEl, "y");
                    var cz = GetJsonDouble(cEl, "z");
                    if (!cx.HasValue || !cy.HasValue || !cz.HasValue)
                        continue;

                    regionPicks.Add((name, cx.Value, cy.Value, cz.Value, GetJsonLong(item, "id64")));
                }

                int take = Math.Max(1, Math.Min(3, count - rawCandidates.Count));
                foreach (var pick in regionPicks.OrderBy(_ => Random.Shared.Next()).Take(take))
                {
                    rawCandidates.Add((pick.Name, pick.X, pick.Y, pick.Z));
                    candidateMeta[pick.Name] = (pick.Id64, center.Region);
                }
            }
            catch { }
        }

        if (rawCandidates.Count == 0)
            return [];

        // Mandatory authoritative EDSM verification (/api-v1/systems coordsLocked === true) BEFORE using any exception anchor!
        foreach (var rc in rawCandidates)
            _verifiedAnchorsSession.TryRemove(rc.Name, out _);

        var verified = await ConfirmCachedAnchorsAsync(rawCandidates, ct);
        if (verified.Count == 0)
            return [];

        // Persist newly verified scattered anchors into SQLite (pruned cleanly to the 100 most-scattered anchors)
        var records = verified.Select(v =>
        {
            candidateMeta.TryGetValue(v.Name, out var meta);
            return new EdsmAnchorRecord
            {
                Name = v.Name,
                SystemAddress = meta.Id64,
                X = v.X,
                Y = v.Y,
                Z = v.Z,
                SourceRegion = string.IsNullOrWhiteSpace(meta.Region) ? "Exception Scatter" : meta.Region,
                IsCanonical = false,
                ConfirmedLocked = true,
                FetchedAtUtc = DateTime.UtcNow,
                LastVerifiedAtUtc = DateTime.UtcNow
            };
        }).ToList();

        await _db.UpsertEdsmAnchorsAsync(records, ct);
        OnAnchorsUpdated?.Invoke(_db.GetEdsmAnchors(_db.GetSettings().UppercaseSuffixes));

        return verified.Select(v => new AnchorPoint(v.Name, v.X, v.Y, v.Z)).ToList();
    }

    /// <summary>
    /// Submits 3D trilateration distances from exact Elite coordinates against EDSM-verified locked anchors:
    /// 1) Starts with a random handful of confirmed anchors and iteratively adds +1 random verified anchor
    ///    until our local 1/32 Ly voxel solver confirms ZERO drift and a strictly unique 3D lock BEFORE submission.
    /// 2) If the 100-anchor cache isn't enough (or EDSM requests more references), permits an exception pull
    ///    for completely scattered galaxy-wide anchors — authoritatively verified by EDSM before use —
    ///    with every exception pull counting +1 toward MaxTrilaterationRetries (3).
    /// </summary>
    public async Task<TrilaterationResult> SubmitTrilaterationAsync(
        string systemName,
        long systemAddress,
        double x,
        double y,
        double z,
        CancellationToken ct = default,
        bool allowAutoPullMoreAnchors = true)
    {
        if (string.IsNullOrWhiteSpace(systemName))
            return new TrilaterationResult { Success = false, Message = "System name is required." };

        var settings = _db.GetSettings();
        var cmdr = !string.IsNullOrWhiteSpace(settings.Edsm.CommanderName) ? settings.Edsm.CommanderName : "404NyanFound";

        // If EDSM doesn't even have this system yet, register it via api-journal-v1 FSDJump first
        // so submit-distances never fails with "Base system is not in our database"!
        var localSys = _db.GetGalaxySystems(false).FirstOrDefault(s => s.SystemAddress == systemAddress);
        if (localSys is not null && localSys.EdsmKnown != true &&
            !string.IsNullOrWhiteSpace(settings.Edsm.ApiKey) &&
            !string.IsNullOrWhiteSpace(settings.Edsm.CommanderName))
        {
            var registered = await RegisterSystemOnEdsmAsync(localSys, settings, ct);
            if (registered.Ok)
            {
                await Task.Delay(1500, ct);
                await LookupSystemsBatchAsync([systemName], ct);
                var afterReg = _db.GetGalaxySystems(false).FirstOrDefault(s => s.SystemAddress == systemAddress);
                if (afterReg?.EdsmCoordsLocked == true)
                {
                    return new TrilaterationResult
                    {
                        Success = true,
                        SystemName = systemName,
                        CoordsLockedNow = true,
                        NeedsMoreAnchors = false,
                        Message = $"Registered {systemName} on EDSM via Journal API — already locked Green!"
                    };
                }
            }
        }

        int retriesUsed = 0;
        int exceptionPulls = 0;
        int totalPulledAnchors = 0;

        // 1) Gather random confirmed-locked anchors from our cached pool (up to 100 + canonical) and verify via EDSM
        var allCachedCandidates = BuildAnchorPool(systemName, x, y, z, maxCount: CartographyDatabase.MaxCachedAnchors + CanonicalAnchors.Length);
        var verifiedPool = new List<AnchorPoint>();
        var verifiedNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { systemName };

        // Start by verifying a random handful (up to 24) to keep EDSM anchor verification calls light
        var initialBatch = allCachedCandidates.Take(24).ToList();
        var remainingCached = allCachedCandidates.Skip(24).ToList();
        var confirmedInitial = await ConfirmCachedAnchorsAsync(initialBatch, ct);
        foreach (var c in confirmedInitial)
        {
            if (verifiedNames.Add(c.Name))
                verifiedPool.Add(new AnchorPoint(c.Name, c.X, c.Y, c.Z));
        }

        // 2) Iterative local zero-drift solve: starts with 4 random verified anchors, adds +1 random anchor until 0 drift + unique voxel lock
        var solve = TrilaterationSolver.SolveIteratively(
            x, y, z, verifiedPool, initialHandful: 4, minRequiredAnchors: 5, maxAnchorsPerSolve: 20);

        // If initial 24 weren't enough, verify the rest of the 100-anchor cache before spending an exception pull retry
        if (!solve.LocalLockConfirmed && remainingCached.Count > 0)
        {
            var confirmedRest = await ConfirmCachedAnchorsAsync(remainingCached, ct);
            foreach (var c in confirmedRest)
            {
                if (verifiedNames.Add(c.Name))
                    verifiedPool.Add(new AnchorPoint(c.Name, c.X, c.Y, c.Z));
            }

            solve = TrilaterationSolver.SolveIteratively(
                x, y, z, verifiedPool, initialHandful: 4, minRequiredAnchors: 5, maxAnchorsPerSolve: 24);
        }

        // 3) Exception anchor pull if the 100-anchor cache STILL wasn't enough to achieve zero-drift local lock!
        //    Each exception pull fetches completely scattered galaxy-wide anchors, verifies them on EDSM first,
        //    and counts +1 toward MaxTrilaterationRetries (3).
        while (!solve.LocalLockConfirmed &&
               retriesUsed < MaxTrilaterationRetries &&
               allowAutoPullMoreAnchors &&
               settings.Edsm.AutoPullMoreAnchorsOnRetry &&
               settings.Edsm.PublicLookupsEnabled)
        {
            retriesUsed++;
            exceptionPulls++;

            var extra = await FetchScatteredExceptionAnchorsAsync(verifiedNames, Math.Max(8, settings.Edsm.AnchorPullCount), ct);
            if (extra.Count == 0)
                break;

            totalPulledAnchors += extra.Count;
            foreach (var a in extra)
            {
                if (verifiedNames.Add(a.Name))
                    verifiedPool.Add(a);
            }

            solve = TrilaterationSolver.SolveIteratively(
                x, y, z, verifiedPool, initialHandful: 4, minRequiredAnchors: 5, maxAnchorsPerSolve: 24);
        }

        // Strictly refuse to submit drifting/ambiguous distances if local zero-drift lock could not be confirmed!
        if (!solve.LocalLockConfirmed)
        {
            return new TrilaterationResult
            {
                Success = false,
                SystemName = systemName,
                CoordsLockedNow = false,
                LocallyTrilaterated = false,
                NeedsMoreAnchors = true,
                AnchorsSubmitted = 0,
                AutoPulledAnchors = totalPulledAnchors,
                LocalSolverIterations = solve.Iterations,
                LocalSolverDriftLy = double.IsInfinity(solve.ContinuousDriftLy) ? null : solve.ContinuousDriftLy,
                RetriesUsed = retriesUsed,
                ExceptionAnchorPulls = exceptionPulls,
                Message = $"Local zero-drift lock not confirmed after {solve.Iterations} check(s) & {retriesUsed}/{MaxTrilaterationRetries} retry(s) " +
                          $"(verified pool: {verifiedPool.Count}, ambiguous voxels: {solve.MatchingVoxelCount}) — skipped EDSM submission."
            };
        }

        // 4) Submit the mathematically proven zero-drift anchor set to EDSM
        var provenAnchors = solve.SelectedAnchors.Select(a => (a.Name, a.X, a.Y, a.Z)).ToList();
        var result = await PostTrilaterationOnceAsync(systemName, systemAddress, x, y, z, cmdr, provenAnchors, ct);

        // Fallback: if EDSM replied "Base system is not in our database" and we haven't registered it yet
        if (!result.Success &&
            result.Message.Contains("not in our database", StringComparison.OrdinalIgnoreCase) &&
            localSys is not null &&
            !string.IsNullOrWhiteSpace(settings.Edsm.ApiKey) &&
            !string.IsNullOrWhiteSpace(settings.Edsm.CommanderName))
        {
            var registered = await RegisterSystemOnEdsmAsync(localSys, settings, ct);
            if (registered.Ok)
            {
                await Task.Delay(1500, ct);
                await LookupSystemsBatchAsync([systemName], ct);
                result = await PostTrilaterationOnceAsync(systemName, systemAddress, x, y, z, cmdr, provenAnchors, ct);
                result.Message = $"Registered on EDSM first · {result.Message}";
            }
            else
            {
                result.Message = $"System not on EDSM yet & Journal registration failed ({registered.MsgNum}: {registered.Msg}).";
                result.LocalSolverIterations = solve.Iterations;
                result.LocalSolverDriftLy = solve.ContinuousDriftLy;
                result.RetriesUsed = retriesUsed;
                result.ExceptionAnchorPulls = exceptionPulls;
                result.AutoPulledAnchors = totalPulledAnchors;
                return result;
            }
        }

        // 5) If EDSM STILL explicitly requests more references, allow bounded retries (up to MaxTrilaterationRetries total),
        //    with each exception pull counting +1 toward the retry cap and every anchor verified on EDSM before use!
        while (result.Success &&
               !result.CoordsLockedNow &&
               !result.LocallyTrilaterated &&
               result.NeedsMoreAnchors &&
               retriesUsed < MaxTrilaterationRetries &&
               allowAutoPullMoreAnchors &&
               settings.Edsm.AutoPullMoreAnchorsOnRetry &&
               settings.Edsm.PublicLookupsEnabled)
        {
            retriesUsed++;
            exceptionPulls++;

            var extra = await FetchScatteredExceptionAnchorsAsync(verifiedNames, Math.Max(6, settings.Edsm.AnchorPullCount), ct);
            if (extra.Count > 0)
            {
                totalPulledAnchors += extra.Count;
                foreach (var a in extra)
                {
                    if (verifiedNames.Add(a.Name))
                        verifiedPool.Add(a);
                }
            }
            else if (verifiedPool.Count <= solve.SelectedAnchors.Count)
            {
                break;
            }

            int nextMin = Math.Min(verifiedPool.Count, solve.SelectedAnchors.Count + 4);
            var retrySolve = TrilaterationSolver.SolveIteratively(
                x, y, z, verifiedPool, initialHandful: nextMin, minRequiredAnchors: nextMin, maxAnchorsPerSolve: 24);
            if (!retrySolve.LocalLockConfirmed)
                break;

            solve = retrySolve;
            var retryAnchors = solve.SelectedAnchors.Select(a => (a.Name, a.X, a.Y, a.Z)).ToList();
            result = await PostTrilaterationOnceAsync(systemName, systemAddress, x, y, z, cmdr, retryAnchors, ct);
        }

        result.AutoPulledAnchors = totalPulledAnchors;
        result.LocalSolverIterations = solve.Iterations;
        result.LocalSolverDriftLy = solve.ContinuousDriftLy;
        result.RetriesUsed = retriesUsed;
        result.ExceptionAnchorPulls = exceptionPulls;

        var solverTag = $"[Local 0-drift lock: {solve.SelectedAnchors.Count} anchors in {solve.Iterations} step(s), drift {solve.ContinuousDriftLy:F4} Ly" +
                        (retriesUsed > 0 ? $", {retriesUsed}/{MaxTrilaterationRetries} retry(s) / +{totalPulledAnchors} exception anchors" : "") + "]";
        result.Message = $"{result.Message} {solverTag}";
        return result;
    }

    private List<(string Name, double X, double Y, double Z)> BuildAnchorPool(string excludeName, double x, double y, double z, int maxCount)
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { excludeName };
        var pool = new List<(string Name, double X, double Y, double Z)>();

        // Gather canonical + cached confirmed-locked anchors from the 100-anchor pool and scatter randomly
        foreach (var c in CanonicalAnchors.OrderBy(_ => Random.Shared.Next()))
        {
            if (seen.Add(c.Name))
                pool.Add(c);
        }

        var dynamicAndLocal = _db.GetLockedAnchorSystems(CartographyDatabase.MaxCachedAnchors)
            .Where(a => seen.Add(a.Name))
            .OrderBy(_ => Random.Shared.Next())
            .Take(Math.Max(0, maxCount - pool.Count));

        pool.AddRange(dynamicAndLocal);
        return pool.OrderBy(_ => Random.Shared.Next()).Take(maxCount).ToList();
    }

    /// <summary>
    /// Authoritatively confirms every cached non-canonical anchor against EDSM /api-v1/systems
    /// (coordsLocked === true) before it is ever used as a trilateration reference.
    /// Anchors already verified in this session are reused without extra HTTP calls;
    /// any cached anchor that EDSM reports as unlocked or missing is excluded and marked unconfirmed in SQLite.
    /// </summary>
    private async Task<List<(string Name, double X, double Y, double Z)>> ConfirmCachedAnchorsAsync(
        List<(string Name, double X, double Y, double Z)> candidates,
        CancellationToken ct)
    {
        var confirmed = new List<(string Name, double X, double Y, double Z)>();
        var needsCheck = new List<(string Name, double X, double Y, double Z)>();

        foreach (var c in candidates)
        {
            if (_verifiedAnchorsSession.ContainsKey(c.Name))
                confirmed.Add(c);
            else
                needsCheck.Add(c);
        }

        if (needsCheck.Count == 0)
            return confirmed;

        var dbUpdates = new List<(string Name, bool ConfirmedLocked, double? X, double? Y, double? Z)>();
        var confirmedByEdsm = new Dictionary<string, (double X, double Y, double Z)>(StringComparer.OrdinalIgnoreCase);
        var checkedNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var chunk in needsCheck.Chunk(40))
        {
            try
            {
                var query = string.Join("&", chunk.Select(c => $"systemName[]={Uri.EscapeDataString(c.Name)}"));
                var url = $"https://www.edsm.net/api-v1/systems?{query}&showCoordinates=1";
                using var resp = await SendEdsmGetAsync(url, $"Anchor Verify ({chunk.Length} sys)", ct, politeSpacingMs: 250);
                if (!resp.IsSuccessStatusCode)
                    continue;

                var body = await resp.Content.ReadAsStringAsync(ct);
                using var doc = JsonDocument.Parse(body);
                if (doc.RootElement.ValueKind != JsonValueKind.Array)
                    continue;

                foreach (var c in chunk)
                    checkedNames.Add(c.Name);

                foreach (var item in doc.RootElement.EnumerateArray())
                {
                    var name = item.TryGetProperty("name", out var np) ? np.GetString() : null;
                    if (string.IsNullOrWhiteSpace(name)) continue;

                    bool isLocked = item.TryGetProperty("coordsLocked", out var cl) && cl.ValueKind == JsonValueKind.True;
                    if (!isLocked) continue;

                    if (item.TryGetProperty("coords", out var cEl) && cEl.ValueKind == JsonValueKind.Object)
                    {
                        var x = cEl.TryGetProperty("x", out var xp) && xp.TryGetDouble(out var xv) ? xv : double.NaN;
                        var y = cEl.TryGetProperty("y", out var yp) && yp.TryGetDouble(out var yv) ? yv : double.NaN;
                        var z = cEl.TryGetProperty("z", out var zp) && zp.TryGetDouble(out var zv) ? zv : double.NaN;
                        if (!double.IsNaN(x) && !double.IsNaN(y) && !double.IsNaN(z))
                        {
                            confirmedByEdsm[name] = (x, y, z);
                        }
                    }
                }
            }
            catch
            {
                // If EDSM is unreachable during confirmation, do NOT trust unconfirmed cached anchors,
                // and do not wipe their DB status until EDSM actually responds.
            }
        }

        foreach (var c in needsCheck)
        {
            if (confirmedByEdsm.TryGetValue(c.Name, out var coords))
            {
                _verifiedAnchorsSession[c.Name] = 1;
                confirmed.Add((c.Name, coords.X, coords.Y, coords.Z));
                dbUpdates.Add((c.Name, true, coords.X, coords.Y, coords.Z));
            }
            else if (checkedNames.Contains(c.Name))
            {
                // EDSM authoritatively responded and this anchor is NOT coordsLocked: true
                dbUpdates.Add((c.Name, false, null, null, null));
            }
        }

        if (dbUpdates.Count > 0)
        {
            await _db.UpdateAnchorVerificationStatusAsync(dbUpdates, ct);
            if (dbUpdates.Any(u => !u.ConfirmedLocked))
            {
                var settings = _db.GetSettings();
                OnAnchorsUpdated?.Invoke(_db.GetEdsmAnchors(settings.UppercaseSuffixes));
            }
        }

        return confirmed;
    }

    private async Task<TrilaterationResult> PostTrilaterationOnceAsync(
        string systemName,
        long systemAddress,
        double x,
        double y,
        double z,
        string cmdr,
        List<(string Name, double X, double Y, double Z)> anchors,
        CancellationToken ct)
    {
        // Strictly confirm every cached anchor against EDSM before trusting it for trilateration!
        var confirmedAnchors = await ConfirmCachedAnchorsAsync(anchors, ct);

        var refs = confirmedAnchors
            .Where(a => !a.Name.Equals(systemName, StringComparison.OrdinalIgnoreCase))
            .Select(a => new
            {
                name = a.Name,
                dist = Math.Round(Math.Sqrt(Math.Pow(x - a.X, 2) + Math.Pow(y - a.Y, 2) + Math.Pow(z - a.Z, 2)), 2)
            })
            .ToList();

        var payload = new
        {
            data = new
            {
                ver = 2,
                test = false,
                commander = cmdr,
                fromSoftware = "C.E.P.H.E.U.S.",
                fromSoftwareVersion = "2.0.0",
                p0 = new { name = systemName },
                refs
            }
        };

        try
        {
            var json = JsonSerializer.Serialize(payload);
            using var resp = await SendEdsmPostAsync(
                "https://www.edsm.net/api-v1/submit-distances",
                () => new StringContent(json, Encoding.UTF8, "application/json"),
                $"Trilateration: {systemName}",
                ct,
                politeSpacingMs: 350);
            var respText = await resp.Content.ReadAsStringAsync(ct);

            if (!resp.IsSuccessStatusCode)
            {
                return new TrilaterationResult
                {
                    Success = false,
                    SystemName = systemName,
                    AnchorsSubmitted = refs.Count,
                    Message = $"EDSM trilateration failed (HTTP {(int)resp.StatusCode})."
                };
            }

            bool baseSystemExists = true;
            bool calculatedOk = false;
            string detailMsg = $"Submitted {refs.Count} confirmed-locked 3D anchor distances for {systemName}.";
            try
            {
                using var doc = JsonDocument.Parse(respText);
                if (doc.RootElement.TryGetProperty("basesystem", out var bs) &&
                    bs.TryGetProperty("msgnum", out var mn) && mn.TryGetInt32(out var code))
                {
                    // Note: On EDSM submit-distances, msgnum 102/104 mean "coordinates calculated" (still Orange),
                    // NOT necessarily Green-locked! Always verify the authoritative coordsLocked flag via /api-v1/systems!
                    calculatedOk = code is 102 or 104;
                    baseSystemExists = code < 200;
                    if (bs.TryGetProperty("msg", out var m)) detailMsg = m.GetString() ?? detailMsg;
                }
            }
            catch { }

            if (!baseSystemExists)
            {
                return new TrilaterationResult
                {
                    Success = false,
                    SystemName = systemName,
                    CoordsLockedNow = false,
                    NeedsMoreAnchors = false,
                    AnchorsSubmitted = refs.Count,
                    Message = detailMsg
                };
            }

            // Query EDSM's authoritative /api-v1/systems coordsLocked boolean instead of guessing from 102/104!
            await LookupSystemsBatchAsync([systemName], ct, skipAlreadyLocked: false);
            var verifiedSys = _db.GetGalaxySystems(false).FirstOrDefault(s => s.SystemAddress == systemAddress);
            bool trulyLocked = verifiedSys?.EdsmCoordsLocked == true;

            if (trulyLocked)
            {
                await _db.SetEdsmTrilaterationStateAsync(systemName, needsMoreAnchors: false, coordsLocked: true, locallyTrilaterated: true, systemAddress: systemAddress, markKnownOnEdsm: true, anchorCount: refs.Count, ct: ct);
            }
            else if (calculatedOk || detailMsg.Contains("already exists", StringComparison.OrdinalIgnoreCase))
            {
                // Coords are calculated cleanly on EDSM (Orange) — mark Known + Local Lock so UI never shows
                // "NOT ON EDSM RECORD" and auto-trilaterate skips it while waiting for a 2nd independent CMDR!
                await _db.SetEdsmTrilaterationStateAsync(systemName, needsMoreAnchors: false, coordsLocked: false, locallyTrilaterated: true, systemAddress: systemAddress, markKnownOnEdsm: true, anchorCount: refs.Count, ct: ct);
                calculatedOk = true;
                detailMsg = $"{detailMsg} (Locally locked with {refs.Count} anchors — EDSM stays Orange until a 2nd CMDR visits; skipped by auto-trilaterate.)";
            }
            else
            {
                await _db.SetEdsmTrilaterationStateAsync(systemName, needsMoreAnchors: true, coordsLocked: false, locallyTrilaterated: false, systemAddress: systemAddress, markKnownOnEdsm: true, ct: ct);
            }

            OnSystemsStatusChanged?.Invoke();

            return new TrilaterationResult
            {
                Success = true,
                SystemName = systemName,
                CoordsLockedNow = trulyLocked,
                LocallyTrilaterated = trulyLocked || calculatedOk,
                NeedsMoreAnchors = !trulyLocked && !calculatedOk,
                AnchorsSubmitted = refs.Count,
                Message = detailMsg
            };
        }
        catch (Exception ex)
        {
            return new TrilaterationResult
            {
                Success = false,
                SystemName = systemName,
                Message = $"EDSM trilateration error: {ex.Message}"
            };
        }
    }

    private async Task<EdsmJournalPostResult> RegisterSystemOnEdsmAsync(StarSystemSummary sys, AppSettings settings, CancellationToken ct)
    {
        var (gv, gb) = GetStoredGameVersion();
        var ts = (sys.FirstVisitedAt ?? sys.LastVisitedAt ?? DateTime.UtcNow).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ");
        var ev = new Dictionary<string, object?>
        {
            ["timestamp"] = ts,
            ["event"] = "FSDJump",
            ["StarSystem"] = sys.Name,
            ["SystemAddress"] = sys.SystemAddress,
            ["StarPos"] = new[] { sys.X, sys.Y, sys.Z },
            ["_systemAddress"] = sys.SystemAddress,
            ["_systemName"] = sys.Name,
            ["_systemCoordinates"] = new[] { sys.X, sys.Y, sys.Z }
        };
        return await PostJournalBatchAsync(settings.Edsm.CommanderName, settings.Edsm.ApiKey, gv, gb, new[] { ev }, ct);
    }

    /// <summary>
    /// Non-destructively fills missing body count &amp; unscanned bodies for an incomplete local system from EDSM
    /// without ever overwriting the commander's own scans or First Discovery flags.
    /// Automatically synthesizes any missing "Null" barycenters so co-orbiting pairs stay intact.
    /// </summary>
    public async Task<bool> GapFillSingleSystemAsync(
        string systemName,
        long systemAddress,
        CancellationToken ct = default,
        string? reason = null,
        int minRemainingBudget = 0)
    {
        var settings = _db.GetSettings();
        if (!settings.Edsm.PublicLookupsEnabled || string.IsNullOrWhiteSpace(systemName))
            return false;

        var url = $"https://www.edsm.net/api-system-v1/bodies?systemName={Uri.EscapeDataString(systemName)}";

        try
        {
            using var resp = await SendEdsmGetAsync(url, reason ?? $"Gap-Fill: {systemName}", ct, politeSpacingMs: 400);
            RecordGapFillChecked(systemAddress);
            if (!resp.IsSuccessStatusCode) return false;

            var json = await resp.Content.ReadAsStringAsync(ct);
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("id", out var idEl) || !idEl.TryGetInt64(out var edsmId))
                return false;

            int? bodyCount = GetJsonInt(root, "bodyCount");
            var existingDetail = _db.GetSystemDetail(systemAddress, false);
            var existingBodies = existingDetail?.Bodies.ToList() ?? [];
            // Never overwrite CMDR's own local scans or already-complete gap-fills,
            // BUT DO allow repairing legacy EDSM_GapFill rows that were saved without Parents/Radius/Mass!
            var protectedBodyIds = existingBodies
                .Where(b =>
                    b.Category is "Star" or "Planet" &&
                    !string.IsNullOrWhiteSpace(b.SubType) &&
                    !(string.Equals(b.ScanType, "EDSM_GapFill", StringComparison.OrdinalIgnoreCase) &&
                      (string.IsNullOrWhiteSpace(b.ParentsJson) || !b.Radius.HasValue || !b.Mass.HasValue)))
                .Select(b => b.BodyId)
                .ToHashSet();
            int addedBodies = 0;

            if (root.TryGetProperty("bodies", out var bodiesEl) && bodiesEl.ValueKind == JsonValueKind.Array)
            {
                bodyCount ??= bodiesEl.GetArrayLength();
                var incomingBodies = new List<BodyRecord>();

                foreach (var bEl in bodiesEl.EnumerateArray())
                {
                    if (bEl.ValueKind != JsonValueKind.Object) continue;
                    var bidOpt = GetJsonInt(bEl, "bodyId");
                    if (!bidOpt.HasValue) continue;
                    var bid = bidOpt.Value;
                    if (protectedBodyIds.Contains(bid)) continue;

                    var bName = GetJsonString(bEl, "name") ?? "";
                    var bType = GetJsonString(bEl, "type") ?? "Planet";
                    bool isStar = bType.Equals("Star", StringComparison.OrdinalIgnoreCase);
                    var rawSub = GetJsonString(bEl, "subType");
                    var normSub = isStar ? NormalizeEdsmStarClass(rawSub) : NormalizeEdsmPlanetSubType(rawSub);

                    int? parentBodyId = null;
                    string? parentType = null;
                    string? parentsJson = null;
                    if (bEl.TryGetProperty("parents", out var pArr) && pArr.ValueKind == JsonValueKind.Array && pArr.GetArrayLength() > 0)
                    {
                        parentsJson = pArr.GetRawText();
                        var firstParent = pArr[0];
                        if (firstParent.ValueKind == JsonValueKind.Object)
                        {
                            foreach (var prop in firstParent.EnumerateObject())
                            {
                                parentType = prop.Name;
                                if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetInt32(out var pid))
                                    parentBodyId = pid;
                                break;
                            }
                        }
                    }

                    var distLs = GetJsonDouble(bEl, "distanceToArrival");
                    var mass = isStar ? GetJsonDouble(bEl, "solarMasses") : GetJsonDouble(bEl, "earthMasses");
                    var radius = isStar
                        ? (GetJsonDouble(bEl, "solarRadius") is { } srv ? srv * 695_700_000.0 : (double?)null)
                        : (GetJsonDouble(bEl, "radius") is { } radv ? radv * 1000.0 : (double?)null);
                    var terra = GetJsonString(bEl, "terraformingState");
                    if (string.Equals(terra, "Not terraformable", StringComparison.OrdinalIgnoreCase)) terra = null;
                    var landable = bEl.TryGetProperty("isLandable", out var lp) && lp.ValueKind is JsonValueKind.True or JsonValueKind.False ? lp.GetBoolean() : (bool?)null;
                    var tidalLock = bEl.TryGetProperty("rotationalPeriodTidallyLocked", out var tlp) && tlp.ValueKind is JsonValueKind.True or JsonValueKind.False ? tlp.GetBoolean() : (bool?)null;
                    var gravity = GetJsonDouble(bEl, "gravity") is { } gv ? gv * 9.80665 : (double?)null;
                    var temp = GetJsonDouble(bEl, "surfaceTemperature");
                    var pressure = GetJsonDouble(bEl, "surfacePressure") is { } prv ? prv * 101325.0 : (double?)null;
                    var semiMajor = GetJsonDouble(bEl, "semiMajorAxis") is { } smav ? smav * 149_597_870_700.0 : (double?)null;
                    var ecc = GetJsonDouble(bEl, "orbitalEccentricity");
                    var inc = GetJsonDouble(bEl, "orbitalInclination");
                    var peri = GetJsonDouble(bEl, "argOfPeriapsis");
                    var period = GetJsonDouble(bEl, "orbitalPeriod") is { } opv ? opv * 86400.0 : (double?)null;
                    var ascNode = GetJsonDouble(bEl, "ascendingNode");
                    var rotPeriod = GetJsonDouble(bEl, "rotationalPeriod") is { } rpv ? rpv * 86400.0 : (double?)null;
                    var axialTilt = GetJsonDouble(bEl, "axialTilt") is { } axv ? axv * (Math.PI / 180.0) : (double?)null;

                    string? atmoCompJson = null;
                    if (bEl.TryGetProperty("atmosphereComposition", out var acEl) && acEl.ValueKind == JsonValueKind.Object)
                    {
                        var acList = new List<object>();
                        foreach (var prop in acEl.EnumerateObject())
                        {
                            if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetDouble(out var pct))
                                acList.Add(new { Name = prop.Name, Percent = pct });
                        }
                        if (acList.Count > 0) atmoCompJson = JsonSerializer.Serialize(acList);
                    }

                    string? compJson = null;
                    if (bEl.TryGetProperty("solidComposition", out var scEl) && scEl.ValueKind == JsonValueKind.Object)
                    {
                        double? rock = GetJsonDouble(scEl, "Rock") is { } rv ? rv / 100.0 : null;
                        double? metal = GetJsonDouble(scEl, "Metal") is { } mv ? mv / 100.0 : null;
                        double? ice = GetJsonDouble(scEl, "Ice") is { } iv ? iv / 100.0 : null;
                        if (rock.HasValue || metal.HasValue || ice.HasValue)
                            compJson = JsonSerializer.Serialize(new { Rock = rock ?? 0, Metal = metal ?? 0, Ice = ice ?? 0 });
                    }

                    var rec = new BodyRecord
                    {
                        SystemAddress = systemAddress,
                        BodyId = bid,
                        Name = bName,
                        Category = isStar ? "Star" : "Planet",
                        SubType = normSub,
                        Luminosity = GetJsonString(bEl, "luminosity"),
                        ScanType = "EDSM_GapFill",
                        ParentBodyId = parentBodyId,
                        ParentType = parentType,
                        ParentsJson = parentsJson,
                        DistanceFromArrivalLS = distLs,
                        Mass = mass,
                        Radius = radius,
                        SurfaceGravity = gravity,
                        SurfaceTemperature = temp,
                        SurfacePressure = pressure,
                        Atmosphere = GetJsonString(bEl, "atmosphereType"),
                        AtmosphereType = GetJsonString(bEl, "atmosphereType"),
                        AtmosphereCompositionJson = atmoCompJson,
                        CompositionJson = compJson,
                        Volcanism = GetJsonString(bEl, "volcanismType"),
                        ReserveLevel = GetJsonString(bEl, "reserveLevel"),
                        TerraformState = terra,
                        Landable = landable,
                        TidalLock = tidalLock,
                        AgeMY = GetJsonDouble(bEl, "age"),
                        AbsoluteMagnitude = GetJsonDouble(bEl, "absoluteMagnitude"),
                        SemiMajorAxis = semiMajor,
                        Eccentricity = ecc,
                        OrbitalInclination = inc,
                        Periapsis = peri,
                        OrbitalPeriod = period,
                        AscendingNode = ascNode,
                        RotationPeriod = rotPeriod,
                        AxialTilt = axialTilt,
                        WasDiscovered = true,
                        FirstDiscoveredByCmdr = false
                    };

                    if (bEl.TryGetProperty("rings", out var ringsEl) && ringsEl.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var rEl in ringsEl.EnumerateArray())
                        {
                            if (rEl.ValueKind != JsonValueKind.Object) continue;
                            var rName = GetJsonString(rEl, "name");
                            if (string.IsNullOrWhiteSpace(rName)) continue;
                            rec.Rings.Add(new BodyRingRecord
                            {
                                Name = rName,
                                RingClass = GetJsonString(rEl, "type") ?? "",
                                MassMT = GetJsonDouble(rEl, "mass") ?? 0,
                                InnerRad = (GetJsonDouble(rEl, "innerRadius") ?? 0) * 1000.0,
                                OuterRad = (GetJsonDouble(rEl, "outerRadius") ?? 0) * 1000.0
                            });
                        }
                    }

                    if (bEl.TryGetProperty("materials", out var matEl) && matEl.ValueKind == JsonValueKind.Object)
                    {
                        foreach (var prop in matEl.EnumerateObject())
                        {
                            if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetDouble(out var pct))
                                rec.Materials.Add(new BodyMaterialRecord { Name = prop.Name, Percent = pct });
                        }
                    }

                    incomingBodies.Add(rec);
                }

                // Synthesize any missing "Null" barycenters referenced by EDSM bodies
                var combinedBodies = existingBodies.ToList();
                foreach (var incBody in incomingBodies)
                {
                    combinedBodies.RemoveAll(b => b.BodyId == incBody.BodyId);
                    combinedBodies.Add(incBody);
                }
                var synthesizedBarycenters = BarycenterSynthesizer.SynthesizeMissingBarycenters(
                    systemName, systemAddress, combinedBodies, "EDSM_Synthesized");

                await _db.ExecuteWriteTransactionAsync((conn, tx) =>
                {
                    if (bodyCount.HasValue && bodyCount.Value > 0)
                    {
                        CartographyDatabase.UpsertSystem(conn, tx, systemAddress, systemName, bodyCount: bodyCount.Value);
                    }

                    foreach (var bary in synthesizedBarycenters)
                    {
                        CartographyDatabase.UpsertBody(conn, tx, bary, hasDiscoveryFlags: false);
                    }

                    foreach (var rec in incomingBodies)
                    {
                        CartographyDatabase.UpsertBody(conn, tx, rec, hasDiscoveryFlags: false);
                        addedBodies++;
                    }

                    if (addedBodies > 0)
                        CartographyDatabase.RecalculateSystemTotals(conn, tx, systemAddress);

                    CartographyDatabase.MarkAllBodiesFoundIfComplete(conn, tx, systemAddress, bodyCount);
                }, ct);
            }

            await _db.UpsertEdsmCacheAsync([(systemName, systemAddress, edsmId, true, null, bodyCount, null)], ct);
            return addedBodies > 0 || (bodyCount.HasValue && bodyCount.Value > 0);
        }
        catch
        {
            return false;
        }
    }

    private Dictionary<long, DateTime> LoadGapFillCheckedMap()
    {
        try
        {
            return _db.GetJsonBlob<Dictionary<long, DateTime>>("edsm_gapfill_checked") ?? [];
        }
        catch
        {
            return [];
        }
    }

    private void RecordGapFillChecked(long systemAddress)
    {
        try
        {
            var map = LoadGapFillCheckedMap();
            var cutoff = DateTime.UtcNow.AddDays(-30);
            foreach (var k in map.Where(kv => kv.Value < cutoff).Select(kv => kv.Key).ToList())
                map.Remove(k);
            map[systemAddress] = DateTime.UtcNow;
            _ = _db.ExecuteWriteTransactionAsync((conn, tx) =>
            {
                CartographyDatabase.SaveJsonBlob(conn, tx, "edsm_gapfill_checked", map);
            });
        }
        catch { }
    }

    /// <summary>
    /// One-time startup gap-check across incomplete archive systems:
    /// 1) Batch pre-filters unchecked candidates via /api-v1/systems (40/request) so systems unknown on EDSM
    ///    or where EDSM has no additional bodies are skipped with 0 wasted /bodies calls!
    /// 2) Skips any system already checked within the last 7 days so restarts never waste EDSM tokens.
    /// </summary>
    public async Task<int> GapFillIncompleteSystemsAsync(int maxSystems = 10, CancellationToken ct = default)
    {
        var checkedMap = LoadGapFillCheckedMap();
        var recentCutoff = DateTime.UtcNow.AddDays(-7);

        var candidates = _db.GetIncompleteSystems(Math.Max(maxSystems * 8, 80))
            .Where(s => !checkedMap.TryGetValue(s.SystemAddress, out var lastChecked) || lastChecked < recentCutoff)
            .ToList();

        if (candidates.Count == 0) return 0;

        // Batch pre-filter up to 40 unchecked incomplete systems in 1 single /api-v1/systems request
        var uncheckedNames = candidates
            .Where(s => s.EdsmKnown is null)
            .Select(s => s.Name)
            .Take(40)
            .ToList();
        if (uncheckedNames.Count > 0)
        {
            await LookupSystemsBatchAsync(uncheckedNames, ct, skipAlreadyLocked: true);
            candidates = _db.GetIncompleteSystems(Math.Max(maxSystems * 8, 80))
                .Where(s => !checkedMap.TryGetValue(s.SystemAddress, out var lastChecked) || lastChecked < recentCutoff)
                .ToList();
        }

        // Skip systems that EDSM does not know about OR where EDSM already has <= our scanned body count
        var eligible = new List<StarSystemSummary>();
        foreach (var s in candidates)
        {
            if (s.EdsmKnown == false)
            {
                RecordGapFillChecked(s.SystemAddress);
                continue;
            }
            if (s.EdsmBodyCount.HasValue && s.EdsmBodyCount.Value > 0 && s.EdsmBodyCount.Value <= s.ScannedBodyCount)
            {
                RecordGapFillChecked(s.SystemAddress);
                continue;
            }
            eligible.Add(s);
            if (eligible.Count >= maxSystems) break;
        }

        int filled = 0;
        foreach (var sys in eligible)
        {
            ct.ThrowIfCancellationRequested();
            if (await GapFillSingleSystemAsync(sys.Name, sys.SystemAddress, ct, reason: $"Startup Gap-Check: {sys.Name}"))
                filled++;
        }
        return filled;
    }

    /// <summary>
    /// Runs safely on application startup:
    /// 1) Uploads any lingering events in EdsmUplinkQueue
    /// 2) Checks any unchecked archive systems on EDSM (40/request) so we know what is already submitted vs locked
    /// 3) Ensures dynamic confirmed-locked EDSM anchors are populated for the 3D map & trilateration
    /// 4) Automatically attempts trilateration on unlocked (Orange) systems when Auto-Trilaterate is enabled
    /// </summary>
    public async Task RunStartupReconciliationAsync(CancellationToken ct = default)
    {
        var settings = _db.GetSettings();
        if (!settings.Edsm.SyncOnStartup) return;

        try
        {
            // 1) Drain any lingering pending events from prior sessions
            if (!string.IsNullOrWhiteSpace(settings.Edsm.ApiKey) &&
                !string.IsNullOrWhiteSpace(settings.Edsm.CommanderName) &&
                !string.Equals(settings.Edsm.UplinkMode, "off", StringComparison.OrdinalIgnoreCase))
            {
                int totalFlushed = 0;
                for (int round = 0; round < 10; round++)
                {
                    var pending = _db.GetPendingEdsmUplinks(limit: 50);
                    if (pending.Count == 0) break;
                    var (sent, _) = await FlushUplinkQueueAsync(ct);
                    if (sent <= 0) break;
                    totalFlushed += sent;
                }
            }

            // 2) Ensure we have at least one batch of dynamic confirmed-locked EDSM anchors for the map & trilaterator
            if (settings.Edsm.PublicLookupsEnabled)
            {
                var currentAnchors = _db.GetEdsmAnchors(settings.UppercaseSuffixes);
                if (currentAnchors.Count <= CanonicalAnchors.Length)
                {
                    var snap = _db.GetCommanderSnapshot(false);
                    var curSys = snap.CurrentSystemAddress.HasValue
                        ? _db.GetGalaxySystems(false).FirstOrDefault(s => s.SystemAddress == snap.CurrentSystemAddress.Value)
                        : null;
                    await FetchRandomLockedAnchorsAsync(settings.Edsm.AnchorPullCount, curSys?.X, curSys?.Y, curSys?.Z, ct);
                }

                // 3) Check any systems that have NEVER been checked OR had CoordsLocked reset for truth verification (batched 40/request)
                var uncheckedSystems = _db.GetGalaxySystems(false)
                    .Where(s => s.EdsmKnown is null || (s.EdsmKnown == true && s.EdsmCoordsLocked is null))
                    .Select(s => s.Name)
                    .ToList();

                if (uncheckedSystems.Count > 0)
                {
                    await LookupSystemsBatchAsync(uncheckedSystems, ct);
                }

                // 4) Auto-trilaterate ONLY Orange systems we have NOT already locally trilaterated (capped to 15/startup)
                if (settings.Edsm.AutoTrilaterateUnlocked)
                {
                    var unlocked = _db.GetGalaxySystems(false)
                        .Where(s => s.EdsmCoordsLocked == false && !s.EdsmLocallyTrilaterated)
                        .Take(15)
                        .ToList();

                    int newlyLocked = 0;
                    foreach (var sys in unlocked)
                    {
                        ct.ThrowIfCancellationRequested();
                        var res = await SubmitTrilaterationAsync(sys.Name, sys.SystemAddress, sys.X, sys.Y, sys.Z, ct, allowAutoPullMoreAnchors: true);
                        if (res.CoordsLockedNow) newlyLocked++;
                        await Task.Delay(900, ct);
                    }

                    if (newlyLocked > 0)
                    {
                        OnUplinkNotification?.Invoke(new LiveEventEnvelope
                        {
                            Type = "EdsmUplink",
                            Title = "STARTUP 3D TRILATERATION COMPLETE",
                            Subtitle = $"Auto-locked {newlyLocked}/{unlocked.Count} unlocked EDSM system(s) to Green",
                            Severity = "success",
                            AudioKey = "edsm_uplink"
                        });
                    }
                }
            }
        }
        catch
        {
            // Non-fatal on startup if offline or rate-limited
        }
    }

    public async Task<(int ImportedSystems, string Message)> ImportEdsmFlightLogsAsync(CancellationToken ct = default)
    {
        var settings = _db.GetSettings();
        if (string.IsNullOrWhiteSpace(settings.Edsm.ApiKey) || string.IsNullOrWhiteSpace(settings.Edsm.CommanderName))
            return (0, "EDSM commander name and API key are required to pull flight logs.");

        var url = $"https://www.edsm.net/api-logs-v1/get-logs?commanderName={Uri.EscapeDataString(settings.Edsm.CommanderName)}&apiKey={Uri.EscapeDataString(settings.Edsm.ApiKey)}&showId=1";

        try
        {
            using var resp = await SendEdsmGetAsync(url, "Flight Logs Import", ct, politeSpacingMs: 300);
            if (!resp.IsSuccessStatusCode)
                return (0, $"EDSM flight log request failed (HTTP {(int)resp.StatusCode}).");

            var json = await resp.Content.ReadAsStringAsync(ct);
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;

            if (!root.TryGetProperty("logs", out var logsArr) || logsArr.ValueKind != JsonValueKind.Array)
                return (0, "No flight logs returned from EDSM.");

            var entries = new List<(string Name, long? SysAddr, DateTime Date)>();
            foreach (var item in logsArr.EnumerateArray())
            {
                var name = item.TryGetProperty("system", out var sp) ? sp.GetString() : null;
                if (string.IsNullOrWhiteSpace(name)) continue;
                long? id64 = item.TryGetProperty("systemId64", out var i64) && i64.TryGetInt64(out var v) ? v : null;
                var dtStr = item.TryGetProperty("date", out var dp) ? dp.GetString() : null;
                var dt = DateTime.TryParse(dtStr, out var parsed) ? DateTime.SpecifyKind(parsed, DateTimeKind.Utc) : DateTime.UtcNow;
                entries.Add((name, id64, dt));
            }

            if (entries.Count == 0)
                return (0, "EDSM flight log is empty.");

            // Resolve coordinates via public batch endpoint
            var coordsMap = new Dictionary<string, (long Id64, double X, double Y, double Z)>(StringComparer.OrdinalIgnoreCase);
            var distinctNames = entries.Select(e => e.Name).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            foreach (var batch in distinctNames.Chunk(40))
            {
                var qs = string.Join("&", batch.Select(n => $"systemName[]={Uri.EscapeDataString(n)}"));
                var sUrl = $"https://www.edsm.net/api-v1/systems?{qs}&showId=1&showCoordinates=1";
                using var sResp = await SendEdsmGetAsync(sUrl, $"Flight Logs Coords ({batch.Length} sys)", ct, politeSpacingMs: 300);
                if (!sResp.IsSuccessStatusCode) continue;

                var sJson = await sResp.Content.ReadAsStringAsync(ct);
                using var sDoc = JsonDocument.Parse(sJson);
                if (sDoc.RootElement.ValueKind != JsonValueKind.Array) continue;

                foreach (var sEl in sDoc.RootElement.EnumerateArray())
                {
                    var name = sEl.TryGetProperty("name", out var np) ? np.GetString() : null;
                    if (string.IsNullOrWhiteSpace(name)) continue;
                    var id64 = sEl.TryGetProperty("id64", out var ip) && ip.TryGetInt64(out var iv) ? iv : 0;
                    if (id64 == 0) continue;
                    if (sEl.TryGetProperty("coords", out var cEl) && cEl.ValueKind == JsonValueKind.Object)
                    {
                        var x = cEl.TryGetProperty("x", out var xp) ? xp.GetDouble() : 0;
                        var y = cEl.TryGetProperty("y", out var yp) ? yp.GetDouble() : 0;
                        var z = cEl.TryGetProperty("z", out var zp) ? zp.GetDouble() : 0;
                        coordsMap[name] = (id64, x, y, z);
                    }
                }
            }

            int imported = 0;
            await _db.ExecuteWriteTransactionAsync((conn, tx) =>
            {
                foreach (var e in entries)
                {
                    if (!coordsMap.TryGetValue(e.Name, out var c)) continue;
                    var addr = e.SysAddr ?? c.Id64;
                    if (addr == 0) continue;

                    CartographyDatabase.UpsertSystem(
                        conn, tx, addr, e.Name,
                        x: c.X, y: c.Y, z: c.Z,
                        markVisited: true, visitTimestamp: e.Date);

                    CartographyDatabase.InsertJumpHistory(
                        conn, tx, e.Date, "EdsmFlightLog", addr, null, 0, 0, 0, null, null);
                    imported++;
                }
            }, ct);

            return (imported, $"Imported {imported} historical EDSM flight log entries across {coordsMap.Count} systems.");
        }
        catch (Exception ex)
        {
            return (0, $"EDSM flight log import error: {ex.Message}");
        }
    }

    /// <summary>
    /// Cancels any active background EDSM bulk uplink or archive verification task.
    /// </summary>
    public void CancelBulkOperation()
    {
        lock (_bulkLock)
        {
            _bulkCts?.Cancel();
        }
    }

    /// <summary>
    /// Starts a rate-limit-safe 3-step background pipeline:
    /// 1) Batch-uploads all historical Journal.*.log exploration events to EDSM (100/request)
    /// 2) Batch-verifies all local systems via /api-v1/systems (40/request) to update Green/Orange status
    /// 3) Selectively submits 3D trilateration ONLY for systems still reporting coordsLocked: false
    /// </summary>
    public (bool Started, string Message) StartBulkUplinkArchive(bool autoTrilaterateAfter)
    {
        var settings = _db.GetSettings();
        if (string.IsNullOrWhiteSpace(settings.Edsm.ApiKey) || string.IsNullOrWhiteSpace(settings.Edsm.CommanderName))
            return (false, "Configure your EDSM Commander Name & API Key first (and click Save Settings).");

        if (string.IsNullOrWhiteSpace(settings.JournalPath) || !Directory.Exists(settings.JournalPath))
            return (false, "Journal directory not found.");

        CancellationToken ct;
        lock (_bulkLock)
        {
            if (CurrentBulkProgress.IsRunning)
                return (false, "An EDSM bulk operation is already running.");
            _bulkCts?.Dispose();
            _bulkCts = new CancellationTokenSource();
            ct = _bulkCts.Token;
            UpdateBulkProgress(new EdsmBulkUplinkProgress
            {
                IsRunning = true,
                Phase = "Reading",
                Message = "Scanning local Elite Dangerous journal archive...",
                RateLimitRemaining = _rateRemaining
            });
        }

        _ = Task.Run(() => RunBulkUplinkArchiveAsync(settings, autoTrilaterateAfter, ct), ct);
        return (true, "Started smart EDSM archive uplink pipeline.");
    }

    /// <summary>
    /// Runs ONLY Step 2 (batch-verify all archive systems at 40/request) + optional Step 3 (selective trilateration for Orange systems).
    /// Useful after uploading logs on edsm.net directly or checking which systems need 3D coordinate locking.
    /// </summary>
    public (bool Started, string Message) StartSyncAllSystemsStatus(bool autoTrilaterateAfter)
    {
        var settings = _db.GetSettings();
        CancellationToken ct;
        lock (_bulkLock)
        {
            if (CurrentBulkProgress.IsRunning)
                return (false, "An EDSM bulk operation is already running.");
            _bulkCts?.Dispose();
            _bulkCts = new CancellationTokenSource();
            ct = _bulkCts.Token;
            UpdateBulkProgress(new EdsmBulkUplinkProgress
            {
                IsRunning = true,
                Phase = "Verifying",
                Message = "Querying EDSM status for all archived systems...",
                RateLimitRemaining = _rateRemaining
            });
        }

        _ = Task.Run(() => RunVerifyAndTrilaterateAsync(autoTrilaterateAfter, null, ct), ct);
        return (true, "Started EDSM archive coordinate verification.");
    }

    /// <summary>
    /// Upgrades legacy locally-locked (◆LOCAL without zero-drift anchor count) and unlocked/unlogged systems
    /// using the new iterative zero-drift 1/32 Ly voxel trilateration solver.
    /// Skips already-Green (●LOCK) systems and systems already locked with the new zero-drift solver!
    /// Safe to cancel & resume at any time; queues automatically on HTTP 429.
    /// </summary>
    public (bool Started, string Message) StartRetrilaterateLegacySystems()
    {
        CancellationToken ct;
        lock (_bulkLock)
        {
            if (CurrentBulkProgress.IsRunning)
                return (false, "An EDSM bulk operation is already running.");
            _bulkCts?.Dispose();
            _bulkCts = new CancellationTokenSource();
            ct = _bulkCts.Token;
            UpdateBulkProgress(new EdsmBulkUplinkProgress
            {
                IsRunning = true,
                Phase = "Verifying",
                Message = "Scanning archive for legacy ◆LOCAL & unlocked systems to upgrade with zero-drift solver...",
                RateLimitRemaining = _rateRemaining
            });
        }

        _ = Task.Run(() => RunRetrilaterateLegacyAsync(ct), ct);
        return (true, "Started zero-drift re-trilateration for legacy & unlocked systems.");
    }

    private async Task RunRetrilaterateLegacyAsync(CancellationToken ct)
    {
        var prog = CurrentBulkProgress;
        try
        {
            var allSystems = _db.GetGalaxySystems(false);
            var alreadyGreen = allSystems.Count(s => s.EdsmCoordsLocked == true);
            var alreadyZeroDrift = allSystems.Count(s => s.EdsmCoordsLocked != true && s.EdsmTrilaterationAnchors is > 0);
            var candidates = allSystems
                .Where(s => s.EdsmCoordsLocked != true && !(s.EdsmTrilaterationAnchors is > 0))
                .ToList();

            if (candidates.Count == 0)
            {
                prog.IsRunning = false;
                prog.Phase = "Completed";
                prog.LockedCount = alreadyGreen;
                prog.Message = $"All {allSystems.Count} systems are already Green-locked ({alreadyGreen}) or zero-drift verified ({alreadyZeroDrift})!";
                UpdateBulkProgress(prog);
                return;
            }

            // Step 1: Batch-verify candidates (40/req) so any that already flipped Green on EDSM are skipped!
            prog.Phase = "Verifying";
            prog.TotalSystemsToVerify = candidates.Count;
            prog.SystemsVerified = 0;
            prog.LockedCount = alreadyGreen;
            prog.Message = $"Pre-checking {candidates.Count} legacy/unlocked systems on EDSM (40/req; skipping {alreadyGreen} Green & {alreadyZeroDrift} zero-drift)...";
            UpdateBulkProgress(prog);

            foreach (var chunk in candidates.Chunk(40))
            {
                ct.ThrowIfCancellationRequested();
                await LookupSystemsBatchAsync(chunk.Select(s => s.Name), ct, skipAlreadyLocked: true);
                prog.SystemsVerified += chunk.Length;
                prog.Message = $"Pre-checked {prog.SystemsVerified}/{prog.TotalSystemsToVerify} candidates on EDSM...";
                UpdateBulkProgress(prog);
            }

            // Step 2: Re-trilaterate every remaining non-Green system that still lacks a zero-drift anchor count
            var refreshed = _db.GetGalaxySystems(false);
            var lockedGreen = refreshed.Count(s => s.EdsmCoordsLocked == true);
            var toUpgrade = refreshed
                .Where(s => s.EdsmCoordsLocked != true && !(s.EdsmTrilaterationAnchors is > 0))
                .ToList();

            prog.LockedCount = lockedGreen;
            prog.UnlockedFound = toUpgrade.Count;

            if (toUpgrade.Count == 0)
            {
                prog.IsRunning = false;
                prog.Phase = "Completed";
                prog.Message = $"Complete! {lockedGreen} Green locked · all remaining systems already upgraded with zero-drift solver.";
                UpdateBulkProgress(prog);
                return;
            }

            prog.Phase = "Trilaterating";
            prog.Message = $"Upgrading {toUpgrade.Count} legacy/unlocked system(s) with iterative zero-drift 3D solver...";
            UpdateBulkProgress(prog);

            int upgradedLocal = 0;
            int skippedFailed = 0;
            foreach (var sys in toUpgrade)
            {
                ct.ThrowIfCancellationRequested();
                var res = await SubmitTrilaterationAsync(sys.Name, sys.SystemAddress, sys.X, sys.Y, sys.Z, ct);
                prog.TrilateratedCount++;
                if (res.CoordsLockedNow) prog.LockedCount++;
                else if (res.LocallyTrilaterated) upgradedLocal++;
                else skippedFailed++;

                var anchorTag = res.AnchorsSubmitted > 0 ? $" · {res.AnchorsSubmitted}A" : "";
                prog.Message = $"Zero-drift {prog.TrilateratedCount}/{toUpgrade.Count} ({sys.Name}{anchorTag}) · Green: {prog.LockedCount} · 0-Drift Local: {upgradedLocal}" +
                               (skippedFailed > 0 ? $" · Skipped: {skippedFailed}" : "");
                UpdateBulkProgress(prog);
                await Task.Delay(350, ct);
            }

            prog.IsRunning = false;
            prog.Phase = "Completed";
            prog.Message = $"Zero-drift re-trilateration complete! Processed {prog.TrilateratedCount}/{toUpgrade.Count} · Green: {prog.LockedCount} · 0-Drift Local: {upgradedLocal}" +
                           (skippedFailed > 0 ? $" · Skipped: {skippedFailed}" : "") + ".";
            UpdateBulkProgress(prog);

            OnUplinkNotification?.Invoke(new LiveEventEnvelope
            {
                Type = "EdsmUplink",
                Title = "ZERO-DRIFT RE-TRILATERATION COMPLETE",
                Subtitle = prog.Message,
                Severity = "success",
                AudioKey = "edsm_uplink"
            });
        }
        catch (OperationCanceledException)
        {
            prog.IsRunning = false;
            prog.Phase = "Cancelled";
            prog.Message = $"Cancelled after upgrading {prog.TrilateratedCount}/{prog.UnlockedFound} system(s) — click again anytime to resume.";
            UpdateBulkProgress(prog);
        }
        catch (Exception ex)
        {
            prog.IsRunning = false;
            prog.Phase = "Error";
            prog.Message = $"Re-trilateration error: {ex.Message}";
            UpdateBulkProgress(prog);
        }
    }

    private async Task RunBulkUplinkArchiveAsync(AppSettings settings, bool autoTrilaterateAfter, CancellationToken ct)
    {
        var prog = CurrentBulkProgress;
        try
        {
            // Step 1: Collect & enrich eligible chronological journal events from all Journal.*.log files
            var dir = new DirectoryInfo(settings.JournalPath);
            var files = dir.GetFiles("Journal.*.log")
                .OrderBy(f => f.LastWriteTimeUtc)
                .ThenBy(f => f.Name, StringComparer.OrdinalIgnoreCase)
                .ToList();

            var preparedEvents = new List<JsonObject>();
            var (curGameVersion, curGameBuild) = GetStoredGameVersion();
            string? curSysName = null;
            long? curSysAddr = null;
            double[]? curSysPos = null;
            int? curShipId = null;

            foreach (var file in files)
            {
                ct.ThrowIfCancellationRequested();
                using var fs = new FileStream(file.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                using var sr = new StreamReader(fs, Encoding.UTF8);
                string? line;
                while ((line = await sr.ReadLineAsync(ct)) is not null)
                {
                    if (string.IsNullOrWhiteSpace(line)) continue;
                    JsonNode? node;
                    try { node = JsonNode.Parse(line); } catch { continue; }
                    if (node is not JsonObject obj) continue;

                    var evName = obj["event"]?.GetValue<string>();
                    if (string.IsNullOrWhiteSpace(evName)) continue;

                    if (evName is "Fileheader" or "LoadGame")
                    {
                        var gv = obj["gameversion"]?.GetValue<string>();
                        var gb = obj["build"]?.GetValue<string>();
                        if (!string.IsNullOrWhiteSpace(gv)) curGameVersion = gv;
                        if (!string.IsNullOrWhiteSpace(gb)) curGameBuild = gb;
                    }

                    // Track live system context across the file (matches EDMC / EDDiscovery EDSM Journal v1 format)
                    if (evName is "LoadGame" && obj["ShipID"] is JsonValue shipIdVal && shipIdVal.TryGetValue<int>(out var sid))
                        curShipId = sid;

                    if (evName is "FSDJump" or "Location" or "CarrierJump")
                    {
                        curSysName = obj["StarSystem"]?.GetValue<string>() ?? curSysName;
                        if (obj["SystemAddress"] is JsonValue saVal && saVal.TryGetValue<long>(out var sa))
                            curSysAddr = sa;
                        if (obj["StarPos"] is JsonArray posArr && posArr.Count >= 3)
                        {
                            curSysPos = [posArr[0]!.GetValue<double>(), posArr[1]!.GetValue<double>(), posArr[2]!.GetValue<double>()];
                        }
                    }

                    if (!BulkEligibleEvents.Contains(evName))
                        continue;

                    // Enrich with EDSM private context keys so EDSM accurately links scans/signals to systems
                    if (curSysAddr.HasValue && obj["_systemAddress"] is null)
                        obj["_systemAddress"] = curSysAddr.Value;
                    if (!string.IsNullOrWhiteSpace(curSysName) && obj["_systemName"] is null)
                        obj["_systemName"] = curSysName;
                    if (curSysPos is not null && obj["_systemCoordinates"] is null)
                        obj["_systemCoordinates"] = new JsonArray(curSysPos[0], curSysPos[1], curSysPos[2]);
                    if (curShipId.HasValue && obj["_shipId"] is null)
                        obj["_shipId"] = curShipId.Value;

                    preparedEvents.Add(obj);
                }
            }

            if (preparedEvents.Count == 0)
            {
                prog.IsRunning = false;
                prog.Phase = "Completed";
                prog.Message = "No eligible exploration events found in journal files.";
                UpdateBulkProgress(prog);
                return;
            }

            const int batchSize = 100;
            var batches = preparedEvents.Chunk(batchSize).ToList();
            int totalAccepted = 0;
            int totalAlreadyKnown = 0;
            prog.Phase = "Uploading";
            prog.TotalEvents = preparedEvents.Count;
            prog.TotalBatches = batches.Count;
            prog.Message = $"Uploading {preparedEvents.Count:N0} events in {batches.Count} safe batches (100/batch, {curGameVersion})...";
            UpdateBulkProgress(prog);

            foreach (var batch in batches)
            {
                ct.ThrowIfCancellationRequested();
                await WaitForRateLimitAsync(ct, prog, politeSpacingMs: 1100);

                EdsmJournalPostResult? postRes = null;
                for (int attempt = 0; attempt < 2; attempt++)
                {
                    postRes = await PostJournalBatchAsync(
                        settings.Edsm.CommanderName,
                        settings.Edsm.ApiKey,
                        curGameVersion,
                        curGameBuild,
                        batch,
                        ct);
                    prog.RateLimitRemaining = _rateRemaining;

                    if (postRes.Ok)
                    {
                        totalAccepted += postRes.AcceptedEvents;
                        totalAlreadyKnown += postRes.IgnoredEvents;
                        break;
                    }
                    else if (postRes.HttpStatus == 429 || postRes.HttpStatus >= 500)
                    {
                        prog.Message = $"EDSM busy (HTTP {postRes.HttpStatus}) — backing off 15s before retry...";
                        UpdateBulkProgress(prog);
                        await Task.Delay(TimeSpan.FromSeconds(15), ct);
                    }
                    else
                    {
                        throw new InvalidOperationException($"EDSM rejected batch (msgnum {postRes.MsgNum}: {postRes.Msg})");
                    }
                }

                if (postRes is null || !postRes.Ok)
                    throw new InvalidOperationException($"EDSM batch failed ({postRes?.MsgNum}: {postRes?.Msg})");

                prog.CompletedBatches++;
                prog.UploadedEvents += batch.Length;
                prog.Message = $"Batch {prog.CompletedBatches}/{prog.TotalBatches} · Accepted: {totalAccepted:N0} · Known/Skip: {totalAlreadyKnown:N0} · Rate left: {_rateRemaining}";
                UpdateBulkProgress(prog);
            }

            // Brief pause so EDSM finishes indexing newly submitted systems before batch-check
            prog.Message = "Uplink complete! Waiting 3s for EDSM indexing before coordinate verification...";
            UpdateBulkProgress(prog);
            await Task.Delay(TimeSpan.FromSeconds(3), ct);

            await RunVerifyAndTrilaterateAsync(autoTrilaterateAfter, prog, ct);
        }
        catch (OperationCanceledException)
        {
            prog.IsRunning = false;
            prog.Phase = "Cancelled";
            prog.Message = $"Cancelled after {prog.UploadedEvents:N0}/{prog.TotalEvents:N0} events ({prog.SystemsVerified} verified).";
            UpdateBulkProgress(prog);
        }
        catch (Exception ex)
        {
            prog.IsRunning = false;
            prog.Phase = "Error";
            prog.Message = $"Bulk uplink error: {ex.Message}";
            UpdateBulkProgress(prog);
        }
    }

    /// <summary>
    /// Pre-emptive arrival handler on FSDJump / CarrierJump:
    /// 1) Short-circuits immediately with 0 API calls if system is already permanently cached as CoordsLocked (Green).
    /// 2) Checks EDSM if unknown/unlocked.
    /// 3) If NOT on EDSM yet, pre-emptively registers the empty system via api-journal-v1 so EDSM can lock it early,
    ///    then caches the result while the commander scans (full body/DSS dump follows on departure!).
    /// </summary>
    public async Task<bool> PreemptiveArriveSystemAsync(
        long systemAddress,
        string systemName,
        double x,
        double y,
        double z,
        string rawArrivalJson,
        CancellationToken ct = default)
    {
        var settings = _db.GetSettings();
        if (string.IsNullOrWhiteSpace(systemName)) return false;

        // 1) Permanent SQLite Green-lock cache check (0 EDSM calls if already confirmed locked!)
        var cachedLocked = _db.GetCachedLockedSystemNames();
        if (cachedLocked.Contains(systemName))
            return false;

        // 2) Check EDSM for current existence & lock status
        if (settings.Edsm.PublicLookupsEnabled)
        {
            await LookupSystemsBatchAsync([systemName], ct, skipAlreadyLocked: true);
        }

        var local = _db.GetGalaxySystems(false).FirstOrDefault(s => s.SystemAddress == systemAddress);
        if (local?.EdsmCoordsLocked == true)
            return true;

        // 3) Pre-emptively register the empty system on EDSM if it doesn't exist yet
        bool justRegistered = false;
        if (settings.Edsm.PreemptiveArrivalUpload &&
            local?.EdsmKnown != true &&
            !string.IsNullOrWhiteSpace(settings.Edsm.ApiKey) &&
            !string.IsNullOrWhiteSpace(settings.Edsm.CommanderName) &&
            !string.Equals(settings.Edsm.UplinkMode, "off", StringComparison.OrdinalIgnoreCase))
        {
            try
            {
                var (gv, gb) = GetStoredGameVersion();
                JsonObject? obj = null;
                try { obj = JsonNode.Parse(rawArrivalJson) as JsonObject; } catch { }
                obj ??= new JsonObject
                {
                    ["timestamp"] = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ"),
                    ["event"] = "FSDJump",
                    ["StarSystem"] = systemName,
                    ["SystemAddress"] = systemAddress,
                    ["StarPos"] = new JsonArray(x, y, z)
                };
                obj["_systemAddress"] ??= systemAddress;
                obj["_systemName"] ??= systemName;
                obj["_systemCoordinates"] ??= new JsonArray(x, y, z);

                await WaitForRateLimitAsync(ct, politeSpacingMs: 300);
                var res = await PostJournalBatchAsync(settings.Edsm.CommanderName, settings.Edsm.ApiKey, gv, gb, new[] { obj }, ct);
                if (res.Ok)
                {
                    justRegistered = true;
                    // Give EDSM's public index ~3s to reflect the newly registered system
                    await Task.Delay(3000, ct);
                    await LookupSystemsBatchAsync([systemName], ct, skipAlreadyLocked: false);
                    local = _db.GetGalaxySystems(false).FirstOrDefault(s => s.SystemAddress == systemAddress);

                    // Even if EDSM's public /api-v1/systems cache lags a few seconds, api-journal-v1 accepted it!
                    if (local?.EdsmKnown != true)
                    {
                        await _db.SetEdsmTrilaterationStateAsync(
                            systemName,
                            needsMoreAnchors: false,
                            coordsLocked: false,
                            locallyTrilaterated: false,
                            systemAddress: systemAddress,
                            markKnownOnEdsm: true,
                            ct: ct);
                        local = _db.GetGalaxySystems(false).FirstOrDefault(s => s.SystemAddress == systemAddress);
                    }
                    OnSystemsStatusChanged?.Invoke();
                }
            }
            catch
            {
                // Non-fatal; full system telemetry will still upload on departure
            }
        }

        // 4) If still unlocked (Orange) and NOT already locally trilaterated, lock it immediately when Auto-Trilaterate is enabled
        if (settings.Edsm.AutoTrilaterateUnlocked &&
            (local?.EdsmKnown == true || justRegistered) &&
            local?.EdsmCoordsLocked != true &&
            local?.EdsmLocallyTrilaterated != true)
        {
            await SubmitTrilaterationAsync(systemName, systemAddress, x, y, z, ct);
        }

        OnSystemsStatusChanged?.Invoke();
        return true;
    }

    private async Task RunVerifyAndTrilaterateAsync(bool autoTrilaterateAfter, EdsmBulkUplinkProgress? existingProg, CancellationToken ct)
    {
        var prog = existingProg ?? CurrentBulkProgress;
        try
        {
            // Step 2: Batch-verify only systems NOT already permanently cached as CoordsLocked (Green) in SQLite!
            var allSystems = _db.GetGalaxySystems(false);
            var alreadyLockedCount = allSystems.Count(s => s.EdsmCoordsLocked == true);
            var systemsToCheck = allSystems.Where(s => s.EdsmCoordsLocked != true).ToList();

            prog.Phase = "Verifying";
            prog.TotalSystemsToVerify = systemsToCheck.Count;
            prog.SystemsVerified = 0;
            prog.LockedCount = alreadyLockedCount;
            prog.Message = systemsToCheck.Count == 0
                ? $"All {alreadyLockedCount} systems are already cached Green-locked — 0 EDSM calls needed!"
                : $"Skipped {alreadyLockedCount} cached Green systems · Checking {systemsToCheck.Count} remaining on EDSM (40/req)...";
            UpdateBulkProgress(prog);

            foreach (var chunk in systemsToCheck.Chunk(40))
            {
                ct.ThrowIfCancellationRequested();
                await WaitForRateLimitAsync(ct, prog, politeSpacingMs: 550);
                await LookupSystemsBatchAsync(chunk.Select(s => s.Name), ct, skipAlreadyLocked: true);
                prog.SystemsVerified += chunk.Length;
                prog.RateLimitRemaining = _rateRemaining;
                prog.Message = $"Verified {prog.SystemsVerified}/{prog.TotalSystemsToVerify} unchecked/unlocked systems (skipped {alreadyLockedCount} cached Green) · Rate left: {_rateRemaining}";
                UpdateBulkProgress(prog);
            }

            // Re-read refreshed cache to inspect Green vs Locally-Locked (Orange) vs Truly-Needs-Trilateration systems
            var refreshed = _db.GetGalaxySystems(false);
            var unlocked = refreshed.Where(s => s.EdsmCoordsLocked == false && !s.EdsmLocallyTrilaterated).ToList();
            var awaitingSecondCmdr = refreshed.Count(s => s.EdsmCoordsLocked == false && s.EdsmLocallyTrilaterated);
            var lockedGreen = refreshed.Count(s => s.EdsmCoordsLocked == true);
            prog.UnlockedFound = unlocked.Count;
            prog.LockedCount = lockedGreen;

            // Step 3: Selective 3D Trilateration ONLY for unlocked systems NOT already locally trilaterated
            if (autoTrilaterateAfter && unlocked.Count > 0)
            {
                prog.Phase = "Trilaterating";
                prog.Message = $"Found {unlocked.Count} untrilaterated Orange system(s) (skipping {awaitingSecondCmdr} already locally locked) — submitting 3D trilateration...";
                UpdateBulkProgress(prog);

                foreach (var sys in unlocked)
                {
                    ct.ThrowIfCancellationRequested();
                    await WaitForRateLimitAsync(ct, prog, politeSpacingMs: 900);
                    var res = await SubmitTrilaterationAsync(sys.Name, sys.SystemAddress, sys.X, sys.Y, sys.Z, ct);
                    prog.TrilateratedCount++;
                    if (res.CoordsLockedNow) prog.LockedCount++;
                    else if (res.LocallyTrilaterated) awaitingSecondCmdr++;
                    prog.RateLimitRemaining = _rateRemaining;
                    prog.Message = $"Trilaterated {prog.TrilateratedCount}/{unlocked.Count} ({sys.Name}) · Green: {prog.LockedCount} · Local Lock: {awaitingSecondCmdr} · Rate left: {_rateRemaining}";
                    UpdateBulkProgress(prog);
                }
            }

            prog.IsRunning = false;
            prog.Phase = "Completed";
            prog.Message = unlocked.Count == 0
                ? $"Complete! {lockedGreen} Green locked · {awaitingSecondCmdr} Local Lock (awaiting 2nd CMDR on EDSM) — 0 redundant distance submissions."
                : autoTrilaterateAfter
                    ? $"Complete! Verified {refreshed.Count} systems · Trilaterated {prog.TrilateratedCount} Orange system(s) · Total Green locked: {prog.LockedCount}."
                    : $"Verified {refreshed.Count} systems: {lockedGreen} Green locked, {unlocked.Count} Orange unlocked.";
            UpdateBulkProgress(prog);

            OnUplinkNotification?.Invoke(new LiveEventEnvelope
            {
                Type = "EdsmUplink",
                Title = "EDSM ARCHIVE SYNC COMPLETE",
                Subtitle = prog.Message,
                Severity = "success",
                AudioKey = "edsm_uplink"
            });
        }
        catch (OperationCanceledException)
        {
            prog.IsRunning = false;
            prog.Phase = "Cancelled";
            prog.Message = $"Cancelled after verifying {prog.SystemsVerified}/{prog.TotalSystemsToVerify} systems.";
            UpdateBulkProgress(prog);
        }
        catch (Exception ex)
        {
            prog.IsRunning = false;
            prog.Phase = "Error";
            prog.Message = $"EDSM sync error: {ex.Message}";
            UpdateBulkProgress(prog);
        }
    }

    private void UpdateBulkProgress(EdsmBulkUplinkProgress prog)
    {
        CurrentBulkProgress = prog;
        OnBulkProgress?.Invoke(prog);
    }

    private async Task<HttpResponseMessage> SendEdsmGetAsync(
        string url,
        string reason,
        CancellationToken ct,
        EdsmBulkUplinkProgress? bulkProg = null,
        int politeSpacingMs = 250,
        bool retryOn429 = true)
    {
        return await SendEdsmRequestCoreAsync(
            () => new HttpRequestMessage(HttpMethod.Get, url),
            reason,
            ct,
            bulkProg,
            politeSpacingMs,
            retryOn429);
    }

    private async Task<HttpResponseMessage> SendEdsmPostAsync(
        string url,
        Func<HttpContent> contentFactory,
        string reason,
        CancellationToken ct,
        EdsmBulkUplinkProgress? bulkProg = null,
        int politeSpacingMs = 250,
        bool retryOn429 = true)
    {
        return await SendEdsmRequestCoreAsync(
            () => new HttpRequestMessage(HttpMethod.Post, url) { Content = contentFactory() },
            reason,
            ct,
            bulkProg,
            politeSpacingMs,
            retryOn429);
    }

    /// <summary>
    /// Pure header-driven EDSM request queue:
    /// - Serializes outgoing requests cleanly via _rateLock (FIFO queue).
    /// - If EDSM returned HTTP 429, all incoming requests queue up and wait until the exact
    ///   Retry-After / X-Rate-Limit-Reset countdown expires before resuming queue processing!
    /// </summary>
    private async Task<HttpResponseMessage> SendEdsmRequestCoreAsync(
        Func<HttpRequestMessage> requestFactory,
        string reason,
        CancellationToken ct,
        EdsmBulkUplinkProgress? bulkProg,
        int politeSpacingMs,
        bool retryOn429)
    {
        Interlocked.Increment(ref _queuedRequests);
        bool entered = false;
        try
        {
            if (GetRateLimitSnapshot().IsLimited)
                OnRateLimitUpdated?.Invoke(GetRateLimitSnapshot());

            await _rateLock.WaitAsync(ct);
            entered = true;

            int maxAttempts = retryOn429 ? 3 : 1;
            for (int attempt = 0; attempt < maxAttempts; attempt++)
            {
                await WaitForHeaderCooldownLockedAsync(ct, bulkProg);

                if (politeSpacingMs > 0 && _lastOutgoingUtc != DateTime.MinValue)
                {
                    var sinceLast = DateTime.UtcNow - _lastOutgoingUtc;
                    var needed = TimeSpan.FromMilliseconds(politeSpacingMs) - sinceLast;
                    if (needed > TimeSpan.Zero)
                        await Task.Delay(needed, ct);
                }

                _lastOutgoingUtc = DateTime.UtcNow;
                using var req = requestFactory();
                var resp = await _http.SendAsync(req, ct);
                UpdateRateLimits(resp, reason);

                if (resp.StatusCode == HttpStatusCode.TooManyRequests && retryOn429 && attempt + 1 < maxAttempts)
                {
                    resp.Dispose();
                    // Loop immediately waits for the header-provided Retry-After / X-Rate-Limit-Reset countdown, then retries!
                    continue;
                }

                return resp;
            }

            // Unreachable unless maxAttempts <= 0
            using var fallbackReq = requestFactory();
            var fallbackResp = await _http.SendAsync(fallbackReq, ct);
            UpdateRateLimits(fallbackResp, reason);
            return fallbackResp;
        }
        finally
        {
            Interlocked.Decrement(ref _queuedRequests);
            if (entered) _rateLock.Release();
            var snap = GetRateLimitSnapshot();
            if (snap.IsLimited || snap.QueuedRequests > 0)
                OnRateLimitUpdated?.Invoke(snap);
        }
    }

    private async Task WaitForHeaderCooldownLockedAsync(CancellationToken ct, EdsmBulkUplinkProgress? bulkProg = null)
    {
        while (true)
        {
            DateTime until;
            lock (_rateStatsLock)
                until = _throttle429UntilUtc;

            var now = DateTime.UtcNow;
            if (until <= now)
            {
                if (until != DateTime.MinValue)
                {
                    lock (_rateStatsLock)
                    {
                        if (_throttle429UntilUtc <= DateTime.UtcNow)
                            _throttle429UntilUtc = DateTime.MinValue;
                    }
                    OnRateLimitUpdated?.Invoke(GetRateLimitSnapshot());
                }
                return;
            }

            var delay = until - now;
            if (delay > TimeSpan.FromMinutes(60))
                delay = TimeSpan.FromMinutes(60);

            if (bulkProg is not null)
            {
                int q = Volatile.Read(ref _queuedRequests);
                bulkProg.Message = $"EDSM Limited (429) — waiting {Math.Ceiling(delay.TotalSeconds)}s ({q} queued)...";
                UpdateBulkProgress(bulkProg);
            }

            OnRateLimitUpdated?.Invoke(GetRateLimitSnapshot());
            await Task.Delay(delay, ct);
        }
    }

    private async Task WaitForRateLimitAsync(CancellationToken ct, EdsmBulkUplinkProgress? bulkProg = null, int politeSpacingMs = 0)
    {
        await _rateLock.WaitAsync(ct);
        try
        {
            await WaitForHeaderCooldownLockedAsync(ct, bulkProg);
            if (politeSpacingMs > 0)
                await Task.Delay(politeSpacingMs, ct);
        }
        finally
        {
            _rateLock.Release();
        }
    }

    private static bool TryGetFirstHeader(HttpResponseMessage resp, string[] names, out string? value)
    {
        foreach (var name in names)
        {
            if (resp.Headers.TryGetValues(name, out var vals))
            {
                value = vals.FirstOrDefault();
                if (!string.IsNullOrWhiteSpace(value)) return true;
            }
        }
        value = null;
        return false;
    }

    private void UpdateRateLimits(HttpResponseMessage resp, string? reason = null)
    {
        var now = DateTime.UtcNow;

        int? parsedLimit = null;
        int? parsedRem = null;
        DateTime? parsedResetUtc = null;
        int? parsedRetryAfterSecs = null;

        if (TryGetFirstHeader(resp, ["X-Rate-Limit-Limit", "RateLimit-Limit"], out var limRaw) &&
            int.TryParse(limRaw, out var lim) && lim > 0)
        {
            parsedLimit = lim;
        }

        if (TryGetFirstHeader(resp, ["X-Rate-Limit-Remaining", "RateLimit-Remaining"], out var remRaw) &&
            int.TryParse(remRaw, out var rem))
        {
            parsedRem = Math.Max(0, rem);
        }

        if (TryGetFirstHeader(resp, ["X-Rate-Limit-Reset", "RateLimit-Reset"], out var resetRaw) &&
            long.TryParse(resetRaw, out var resetVal) && resetVal > 0)
        {
            parsedResetUtc = resetVal > 1_700_000_000L
                ? DateTimeOffset.FromUnixTimeSeconds(resetVal).UtcDateTime
                : now.AddSeconds(resetVal);
        }

        if (TryGetFirstHeader(resp, ["Retry-After"], out var retryRaw))
        {
            if (int.TryParse(retryRaw, out var retrySecs) && retrySecs > 0)
                parsedRetryAfterSecs = retrySecs;
            else if (DateTimeOffset.TryParse(retryRaw, out var retryDate) && retryDate.UtcDateTime > now)
                parsedRetryAfterSecs = (int)Math.Ceiling((retryDate.UtcDateTime - now).TotalSeconds);
        }

        lock (_rateStatsLock)
        {
            _localRequestTimestampsUtc.Enqueue(now);
            while (_localRequestTimestampsUtc.Count > 0 && (now - _localRequestTimestampsUtc.Peek()).TotalMinutes > 60)
                _localRequestTimestampsUtc.Dequeue();

            if (!string.IsNullOrWhiteSpace(reason))
                _lastRequestReason = reason;
            _lastRequestAtUtc = now;

            if (parsedLimit.HasValue)
            {
                _rateLimit = parsedLimit.Value;
                _hasServerRateHeader = true;
                _headerSource ??= "X-Rate-Limit";
                _rateUpdatedAtUtc = now;
            }

            if (parsedRem.HasValue)
            {
                _rateRemaining = parsedRem.Value;
                _hasServerRateHeader = true;
                _headerSource ??= "X-Rate-Limit";
                _rateUpdatedAtUtc = now;
                if (parsedRem.Value > 0 && resp.StatusCode != HttpStatusCode.TooManyRequests)
                    _throttle429UntilUtc = DateTime.MinValue;
            }

            if (parsedResetUtc.HasValue)
            {
                _rateLimitResetUtc = parsedResetUtc.Value;
                _rateUpdatedAtUtc = now;
            }

            if (resp.StatusCode != HttpStatusCode.TooManyRequests && resp.IsSuccessStatusCode)
            {
                // A clean 2xx response confirms EDSM is accepting requests right now
                if (_throttle429UntilUtc <= now)
                    _throttle429UntilUtc = DateTime.MinValue;
            }
        }

        if (resp.StatusCode == HttpStatusCode.TooManyRequests)
        {
            Apply429Headers(now, parsedRetryAfterSecs, parsedResetUtc, parsedLimit);
        }

        var snap = GetRateLimitSnapshot(now);
        _ = _db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            CartographyDatabase.SaveJsonBlob(conn, tx, "edsm_rate_limit", snap);
        });

        OnRateLimitUpdated?.Invoke(snap);
    }

    /// <summary>
    /// Strictly read-only, ephemeral EDSM system lookup for the Archive Simulator and optional Twitch !sys.
    /// Fetches system coordinates, full bodies (with orbital elements, physical stats, rings, materials),
    /// and stations from EDSM public APIs WITHOUT mutating the commander's personal SQLite archive!
    /// </summary>
    public async Task<ArchiveSystemLookupResponse> FetchRemoteSystemPreviewAsync(
        string systemName,
        bool uppercaseSuffixes = true,
        CancellationToken ct = default)
    {
        var query = systemName.Trim();
        if (string.IsNullOrWhiteSpace(query))
            return new ArchiveSystemLookupResponse { Found = false, DataSource = "edsm", Message = "Enter a system name to query EDSM." };

        var settings = _db.GetSettings();
        if (!settings.Edsm.PublicLookupsEnabled)
            return new ArchiveSystemLookupResponse { Found = false, DataSource = "edsm", FailureKind = "disabled", Message = "EDSM public lookups are disabled in Settings." };

        if (_remotePreviewCache.TryGetValue(query, out var cached) &&
            (DateTime.UtcNow - cached.FetchedAtUtc).TotalMinutes < 15)
        {
            return cached.Response;
        }

        // If EDSM is currently in an active 429 cooldown > 15s, report the exact header countdown immediately
        // so interactive Archive queries don't freeze (short cooldowns <= 15s queue and auto-resume smoothly!).
        var preSnap = GetRateLimitSnapshot();
        if (preSnap.IsLimited && preSnap.ThrottleUntilUtc.HasValue)
        {
            var secs = Math.Ceiling((preSnap.ThrottleUntilUtc.Value - DateTime.UtcNow).TotalSeconds);
            if (secs > 15)
            {
                return new ArchiveSystemLookupResponse
                {
                    Found = false,
                    DataSource = "edsm",
                    FailureKind = "rate_limited",
                    Message = $"EDSM limited (HTTP 429) — retry in {secs:N0}s."
                };
            }
        }

        try
        {
            // 1) Fetch system coordinates, id64, and metadata
            var sysUrl = $"https://www.edsm.net/api-v1/system?systemName={Uri.EscapeDataString(query)}&showId=1&showCoordinates=1&showInformation=1&showPrimaryStar=1";
            using var sysResp = await SendEdsmGetAsync(sysUrl, $"Archive Query: {query}", ct, politeSpacingMs: 150, retryOn429: false);
            if (sysResp.StatusCode == HttpStatusCode.TooManyRequests)
            {
                var postSnap = GetRateLimitSnapshot();
                var resetNote = postSnap.ThrottleUntilUtc.HasValue && postSnap.ThrottleUntilUtc.Value > DateTime.UtcNow
                    ? $" — retry in {Math.Ceiling((postSnap.ThrottleUntilUtc.Value - DateTime.UtcNow).TotalSeconds):N0}s"
                    : " — try again shortly";
                return new ArchiveSystemLookupResponse
                {
                    Found = false,
                    DataSource = "edsm",
                    FailureKind = "rate_limited",
                    Message = $"EDSM limited (HTTP 429){resetNote}."
                };
            }
            if (!sysResp.IsSuccessStatusCode)
                return new ArchiveSystemLookupResponse { Found = false, DataSource = "edsm", FailureKind = "comms_error", Message = $"EDSM returned HTTP {(int)sysResp.StatusCode}." };

            var sysJson = await sysResp.Content.ReadAsStringAsync(ct);
            using var sysDoc = JsonDocument.Parse(sysJson);
            var sRoot = sysDoc.RootElement;
            if (sRoot.ValueKind != JsonValueKind.Object || !sRoot.TryGetProperty("name", out var nameEl))
                return new ArchiveSystemLookupResponse { Found = false, DataSource = "edsm", FailureKind = "not_found", Message = $"No record for \"{query}\" exists in the local archive or on EDSM." };

            var canonicalName = GetJsonString(sRoot, "name") ?? query;
            long edsmId = GetJsonLong(sRoot, "id") ?? 0;
            long id64 = GetJsonLong(sRoot, "id64") ?? (edsmId > 0 ? -edsmId : -Math.Abs(canonicalName.GetHashCode()));
            bool coordsLocked = sRoot.TryGetProperty("coordsLocked", out var clEl) && clEl.ValueKind == JsonValueKind.True;

            double x = 0, y = 0, z = 0;
            if (sRoot.TryGetProperty("coords", out var cEl) && cEl.ValueKind == JsonValueKind.Object)
            {
                x = GetJsonDouble(cEl, "x") ?? 0;
                y = GetJsonDouble(cEl, "y") ?? 0;
                z = GetJsonDouble(cEl, "z") ?? 0;
            }

            string? primaryStarClass = null;
            if (sRoot.TryGetProperty("primaryStar", out var psEl) && psEl.ValueKind == JsonValueKind.Object)
            {
                primaryStarClass = NormalizeEdsmStarClass(GetJsonString(psEl, "type"));
            }

            string? allegiance = null, economy = null, government = null, security = null;
            long population = 0;
            if (sRoot.TryGetProperty("information", out var infoEl) && infoEl.ValueKind == JsonValueKind.Object)
            {
                allegiance = GetJsonString(infoEl, "allegiance");
                economy = GetJsonString(infoEl, "economy");
                government = GetJsonString(infoEl, "government");
                security = GetJsonString(infoEl, "security");
                population = GetJsonLong(infoEl, "population") ?? 0;
            }

            // 2) Fetch full bodies for 3D Orrery & Scientific Dossier
            var bodies = new List<BodyRecord>();
            int totalBodyCount = 0;
            var bodiesUrl = $"https://www.edsm.net/api-system-v1/bodies?systemName={Uri.EscapeDataString(canonicalName)}";
            using (var bResp = await SendEdsmGetAsync(bodiesUrl, $"Archive Bodies: {canonicalName}", ct, politeSpacingMs: 150, retryOn429: false))
            {
                if (bResp.StatusCode == HttpStatusCode.TooManyRequests)
                {
                    var postSnap = GetRateLimitSnapshot();
                    var resetNote = postSnap.ThrottleUntilUtc.HasValue && postSnap.ThrottleUntilUtc.Value > DateTime.UtcNow
                        ? $" — retry in {Math.Ceiling((postSnap.ThrottleUntilUtc.Value - DateTime.UtcNow).TotalSeconds):N0}s"
                        : string.Empty;
                    return new ArchiveSystemLookupResponse
                    {
                        Found = false,
                        DataSource = "edsm",
                        FailureKind = "rate_limited",
                        Message = $"EDSM bodies relay limited (HTTP 429){resetNote}."
                    };
                }
                if (bResp.IsSuccessStatusCode)
                {
                    var bJson = await bResp.Content.ReadAsStringAsync(ct);
                    using var bDoc = JsonDocument.Parse(bJson);
                    var bRoot = bDoc.RootElement;
                    if (bRoot.ValueKind == JsonValueKind.Object)
                    {
                        totalBodyCount = GetJsonInt(bRoot, "bodyCount") ?? 0;

                        if (bRoot.TryGetProperty("bodies", out var arr) && arr.ValueKind == JsonValueKind.Array)
                        {
                            int fallbackId = 0;
                            foreach (var bEl in arr.EnumerateArray())
                            {
                                if (bEl.ValueKind != JsonValueKind.Object) continue;
                                var bid = GetJsonInt(bEl, "bodyId") ?? fallbackId++;
                                var bName = GetJsonString(bEl, "name") ?? canonicalName;
                                var rawType = GetJsonString(bEl, "type") ?? "Planet";
                                var rawSub = GetJsonString(bEl, "subType");
                                bool isStar = rawType.Equals("Star", StringComparison.OrdinalIgnoreCase);
                                var category = isStar ? "Star" : "Planet";
                                var normSub = isStar ? NormalizeEdsmStarClass(rawSub) : NormalizeEdsmPlanetSubType(rawSub);

                                if (isStar && primaryStarClass is null && !string.IsNullOrWhiteSpace(normSub))
                                    primaryStarClass = normSub;

                                int? parentBodyId = null;
                                string? parentType = null;
                                string? parentsJson = null;
                                if (bEl.TryGetProperty("parents", out var pArr) && pArr.ValueKind == JsonValueKind.Array && pArr.GetArrayLength() > 0)
                                {
                                    parentsJson = pArr.GetRawText();
                                    var firstParent = pArr[0];
                                    if (firstParent.ValueKind == JsonValueKind.Object)
                                    {
                                        foreach (var prop in firstParent.EnumerateObject())
                                        {
                                            parentType = prop.Name;
                                            if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetInt32(out var pid))
                                                parentBodyId = pid;
                                            break;
                                        }
                                    }
                                }

                                double? distLs = GetJsonDouble(bEl, "distanceToArrival");
                                double? mass = isStar ? GetJsonDouble(bEl, "solarMasses") : GetJsonDouble(bEl, "earthMasses");
                                double? radius = isStar
                                    ? (GetJsonDouble(bEl, "solarRadius") is { } srv ? srv * 695_700_000.0 : null)
                                    : (GetJsonDouble(bEl, "radius") is { } radv ? radv * 1000.0 : null);
                                double? gravity = GetJsonDouble(bEl, "gravity") is { } gv ? gv * 9.80665 : null;
                                double? temp = GetJsonDouble(bEl, "surfaceTemperature");
                                double? pressure = GetJsonDouble(bEl, "surfacePressure") is { } prv ? prv * 101325.0 : null;
                                string? atmoType = GetJsonString(bEl, "atmosphereType");
                                if (string.Equals(atmoType, "No atmosphere", StringComparison.OrdinalIgnoreCase)) atmoType = null;
                                string? volc = GetJsonString(bEl, "volcanismType");
                                if (string.Equals(volc, "No volcanism", StringComparison.OrdinalIgnoreCase)) volc = null;
                                string? terra = GetJsonString(bEl, "terraformingState");
                                if (string.Equals(terra, "Not terraformable", StringComparison.OrdinalIgnoreCase)) terra = null;
                                bool? landable = bEl.TryGetProperty("isLandable", out var lEl) && lEl.ValueKind is JsonValueKind.True or JsonValueKind.False ? lEl.GetBoolean() : null;
                                bool? tidal = bEl.TryGetProperty("rotationalPeriodTidallyLocked", out var tlEl) && tlEl.ValueKind is JsonValueKind.True or JsonValueKind.False ? tlEl.GetBoolean() : null;
                                double? ageMy = GetJsonDouble(bEl, "age");
                                double? absMag = GetJsonDouble(bEl, "absoluteMagnitude");
                                string? lum = GetJsonString(bEl, "luminosity");
                                string? resLvl = GetJsonString(bEl, "reserveLevel");

                                double? semiMajor = GetJsonDouble(bEl, "semiMajorAxis") is { } smav ? smav * 149_597_870_700.0 : null;
                                double? ecc = GetJsonDouble(bEl, "orbitalEccentricity");
                                double? inc = GetJsonDouble(bEl, "orbitalInclination");
                                double? peri = GetJsonDouble(bEl, "argOfPeriapsis");
                                double? period = GetJsonDouble(bEl, "orbitalPeriod") is { } opv ? opv * 86400.0 : null;
                                double? rotPeriod = GetJsonDouble(bEl, "rotationalPeriod") is { } rpv ? rpv * 86400.0 : null;
                                double? axialTilt = GetJsonDouble(bEl, "axialTilt") is { } axv ? axv * (Math.PI / 180.0) : null;

                                string? atmoCompJson = null;
                                if (bEl.TryGetProperty("atmosphereComposition", out var acEl) && acEl.ValueKind == JsonValueKind.Object)
                                {
                                    var list = new List<object>();
                                    foreach (var prop in acEl.EnumerateObject())
                                    {
                                        if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetDouble(out var pct))
                                            list.Add(new { Name = prop.Name, Percent = pct });
                                    }
                                    if (list.Count > 0) atmoCompJson = JsonSerializer.Serialize(list);
                                }

                                string? compJson = null;
                                if (bEl.TryGetProperty("solidComposition", out var scEl) && scEl.ValueKind == JsonValueKind.Object)
                                {
                                    double rock = (GetJsonDouble(scEl, "Rock") ?? 0) / 100.0;
                                    double metal = (GetJsonDouble(scEl, "Metal") ?? 0) / 100.0;
                                    double ice = (GetJsonDouble(scEl, "Ice") ?? 0) / 100.0;
                                    compJson = JsonSerializer.Serialize(new { Rock = rock, Metal = metal, Ice = ice });
                                }

                                var rings = new List<BodyRingRecord>();
                                void ParseRingsArray(string propName)
                                {
                                    if (!bEl.TryGetProperty(propName, out var rArr) || rArr.ValueKind != JsonValueKind.Array) return;
                                    foreach (var rEl in rArr.EnumerateArray())
                                    {
                                        if (rEl.ValueKind != JsonValueKind.Object) continue;
                                        rings.Add(new BodyRingRecord
                                        {
                                            Name = GetJsonString(rEl, "name") ?? "",
                                            RingClass = GetJsonString(rEl, "type") ?? "",
                                            MassMT = GetJsonDouble(rEl, "mass") ?? 0,
                                            InnerRad = (GetJsonDouble(rEl, "innerRadius") ?? 0) * 1000.0,
                                            OuterRad = (GetJsonDouble(rEl, "outerRadius") ?? 0) * 1000.0
                                        });
                                    }
                                }
                                ParseRingsArray("rings");
                                ParseRingsArray("belts");

                                var mats = new List<BodyMaterialRecord>();
                                if (bEl.TryGetProperty("materials", out var mEl) && mEl.ValueKind == JsonValueKind.Object)
                                {
                                    foreach (var prop in mEl.EnumerateObject())
                                    {
                                        if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetDouble(out var pct))
                                            mats.Add(new BodyMaterialRecord { Name = prop.Name, Percent = pct });
                                    }
                                }

                                string? firstDisc = null;
                                if (bEl.TryGetProperty("discovery", out var discEl) && discEl.ValueKind == JsonValueKind.Object)
                                {
                                    firstDisc = GetJsonString(discEl, "commander");
                                }

                                var vals = BodyValueCalculator.Calculate(category, normSub, mass, terra, false, true, false, false);
                                bodies.Add(new BodyRecord
                                {
                                    Id = bid,
                                    SystemAddress = id64,
                                    BodyId = bid,
                                    Name = bName,
                                    DisplayName = NameFormatter.FormatFullBodyDisplayName(bName, canonicalName, uppercaseSuffixes),
                                    DisplaySuffix = NameFormatter.ExtractBodySuffix(bName, canonicalName, uppercaseSuffixes),
                                    Category = category,
                                    SubType = normSub,
                                    Luminosity = lum,
                                    ScanType = "EDSM_Remote",
                                    ParentBodyId = parentBodyId,
                                    ParentType = parentType,
                                    ParentsJson = parentsJson,
                                    DistanceFromArrivalLS = distLs,
                                    Mass = mass,
                                    Radius = radius,
                                    SurfaceGravity = gravity,
                                    SurfaceTemperature = temp,
                                    SurfacePressure = pressure,
                                    Atmosphere = atmoType,
                                    AtmosphereType = atmoType,
                                    AtmosphereCompositionJson = atmoCompJson,
                                    CompositionJson = compJson,
                                    Volcanism = volc,
                                    ReserveLevel = resLvl,
                                    TerraformState = terra,
                                    Landable = landable,
                                    TidalLock = tidal,
                                    AgeMY = ageMy,
                                    AbsoluteMagnitude = absMag,
                                    SemiMajorAxis = semiMajor,
                                    Eccentricity = ecc,
                                    OrbitalInclination = inc,
                                    Periapsis = peri,
                                    OrbitalPeriod = period,
                                    RotationPeriod = rotPeriod,
                                    AxialTilt = axialTilt,
                                    WasDiscovered = true,
                                    FirstDiscoveredByCmdr = false,
                                    EdsmFirstDiscoverer = firstDisc,
                                    EstimatedFssValue = vals.FssValue,
                                    EstimatedCurrentValue = vals.CurrentValue,
                                    EstimatedPotentialDssValue = vals.PotentialDssValue,
                                    EstimatedHonkValue = vals.HonkValue,
                                    IsHighValue = NameFormatter.IsHighValueBody(category, normSub, terra),
                                    Rings = rings,
                                    Materials = mats
                                });
                            }
                        }
                    }
                }
            }

            // Reconstruct missing "Null" barycenters referenced in EDSM parents chains (e.g., Pluto/Charon, binary stars)
            // using children's DistanceFromArrivalLS + Kepler's 3rd Law so binary pairs orbit at their true system distance!
            SynthesizeMissingEdsmBarycenters(canonicalName, id64, bodies);

            // 3) Fetch stations / fleet carriers (capped at 25 so heavily populated Bubble systems stay fast)
            var stations = new List<StationRecord>();
            if (!GetRateLimitSnapshot().IsLimited)
            {
                var stUrl = $"https://www.edsm.net/api-system-v1/stations?systemName={Uri.EscapeDataString(canonicalName)}";
                try
                {
                    using var stResp = await SendEdsmGetAsync(stUrl, $"Archive Stations: {canonicalName}", ct, politeSpacingMs: 150, retryOn429: false);
                    if (stResp.IsSuccessStatusCode)
                    {
                        var stJson = await stResp.Content.ReadAsStringAsync(ct);
                        using var stDoc = JsonDocument.Parse(stJson);
                        if (stDoc.RootElement.ValueKind == JsonValueKind.Object &&
                            stDoc.RootElement.TryGetProperty("stations", out var sArr) &&
                            sArr.ValueKind == JsonValueKind.Array)
                        {
                            long sid = 1;
                            foreach (var stEl in sArr.EnumerateArray().Take(25))
                            {
                                if (stEl.ValueKind != JsonValueKind.Object) continue;
                                var stName = GetJsonString(stEl, "name") ?? "Station";
                                var stType = GetJsonString(stEl, "type") ?? "Orbital";
                                string cat = stType.Contains("Carrier", StringComparison.OrdinalIgnoreCase)
                                    ? "Carrier"
                                    : (stType.Contains("Planetary", StringComparison.OrdinalIgnoreCase) || stType.Contains("Settlement", StringComparison.OrdinalIgnoreCase) || stType.Contains("Odyssey", StringComparison.OrdinalIgnoreCase))
                                        ? "Planetary"
                                        : "Orbital";
                                double? stDist = GetJsonDouble(stEl, "distanceToArrival");
                                var services = new List<string>();
                                if (stEl.TryGetProperty("otherServices", out var os) && os.ValueKind == JsonValueKind.Array)
                                {
                                    foreach (var sv in os.EnumerateArray())
                                    {
                                        var sVal = sv.ValueKind == JsonValueKind.String ? sv.GetString() : null;
                                        if (!string.IsNullOrWhiteSpace(sVal)) services.Add(sVal);
                                    }
                                }
                                if (stEl.TryGetProperty("haveMarket", out var hm) && hm.ValueKind == JsonValueKind.True) services.Add("Commodities");
                                if (stEl.TryGetProperty("haveShipyard", out var hs) && hs.ValueKind == JsonValueKind.True) services.Add("Shipyard");
                                if (stEl.TryGetProperty("haveOutfitting", out var ho) && ho.ValueKind == JsonValueKind.True) services.Add("Outfitting");

                                string? bodyName = null;
                                double? stLat = null;
                                double? stLon = null;
                                if (stEl.TryGetProperty("body", out var sbEl) && sbEl.ValueKind == JsonValueKind.Object)
                                {
                                    bodyName = GetJsonString(sbEl, "name");
                                    stLat = GetJsonDouble(sbEl, "latitude");
                                    stLon = GetJsonDouble(sbEl, "longitude");
                                }

                                // Resolve host planet/moon BodyId by exact BodyName first, then by closest DistanceFromArrivalLS
                                int? resolvedBodyId = null;
                                if (!string.IsNullOrWhiteSpace(bodyName))
                                {
                                    var matchedBody = bodies.FirstOrDefault(b =>
                                        b.Name.Equals(bodyName, StringComparison.OrdinalIgnoreCase));
                                    if (matchedBody is not null)
                                        resolvedBodyId = matchedBody.BodyId;
                                }
                                if (!resolvedBodyId.HasValue && stDist.HasValue && stDist.Value > 0)
                                {
                                    var nearestPlanet = bodies
                                        .Where(b => b.Category == "Planet" && b.DistanceFromArrivalLS.HasValue)
                                        .OrderBy(b => Math.Abs(b.DistanceFromArrivalLS!.Value - stDist.Value))
                                        .FirstOrDefault();
                                    if (nearestPlanet is not null)
                                    {
                                        double delta = Math.Abs(nearestPlanet.DistanceFromArrivalLS!.Value - stDist.Value);
                                        if (delta <= Math.Max(20.0, stDist.Value * 0.04))
                                        {
                                            resolvedBodyId = nearestPlanet.BodyId;
                                            bodyName ??= nearestPlanet.Name;
                                        }
                                    }
                                }

                                stations.Add(new StationRecord
                                {
                                    Id = sid++,
                                    SystemAddress = id64,
                                    Name = stName,
                                    StationType = stType,
                                    Category = cat,
                                    BodyId = resolvedBodyId,
                                    BodyName = bodyName,
                                    DistanceFromArrivalLS = stDist,
                                    Latitude = stLat,
                                    Longitude = stLon,
                                    Economy = GetJsonString(stEl, "economy"),
                                    Government = GetJsonString(stEl, "government"),
                                    Allegiance = GetJsonString(stEl, "allegiance"),
                                    Services = services.Distinct(StringComparer.OrdinalIgnoreCase).ToList(),
                                    HasCartographics = services.Any(s => s.Contains("Cartographics", StringComparison.OrdinalIgnoreCase)),
                                    HasVistaGenomics = services.Any(s => s.Contains("Genomics", StringComparison.OrdinalIgnoreCase)),
                                    HasRepair = services.Any(s => s.Equals("Repair", StringComparison.OrdinalIgnoreCase)),
                                    HasRefuel = services.Any(s => s.Equals("Refuel", StringComparison.OrdinalIgnoreCase)),
                                    FirstSeenAt = DateTime.UtcNow,
                                    LastSeenAt = DateTime.UtcNow
                                });
                            }
                        }
                    }
                }
                catch { }
            }

            int realBodyCount = bodies.Count(b => b.Category is "Star" or "Planet");
            var summary = new StarSystemSummary
            {
                SystemAddress = id64,
                Name = canonicalName,
                DisplayName = NameFormatter.FormatSystemName(canonicalName, uppercaseSuffixes),
                X = x,
                Y = y,
                Z = z,
                PrimaryStarClass = primaryStarClass,
                Allegiance = allegiance,
                Economy = economy,
                Government = government,
                Security = security,
                Population = population,
                BodyCount = Math.Max(totalBodyCount, realBodyCount),
                ScannedBodyCount = realBodyCount,
                IsHonked = realBodyCount > 0,
                AllBodiesFound = totalBodyCount > 0 && realBodyCount >= totalBodyCount,
                Visited = false,
                VisitCount = 0,
                TotalEstimatedValue = bodies.Sum(b => b.EstimatedCurrentValue),
                MaxPotentialValue = bodies.Sum(b => b.EstimatedPotentialDssValue),
                TerraformableCount = bodies.Count(b => !string.IsNullOrWhiteSpace(b.TerraformState)),
                UnmappedHighValueCount = bodies.Count(b => b.IsHighValue),
                HasHighValueWorld = bodies.Any(b => b.IsHighValue),
                StationCount = stations.Count(s => s.Category != "Carrier"),
                CarrierCount = stations.Count(s => s.Category == "Carrier"),
                HasCartographics = stations.Any(s => s.HasCartographics),
                EdsmId = edsmId > 0 ? edsmId : null,
                EdsmKnown = true,
                EdsmCoordsLocked = coordsLocked,
                EdsmBodyCount = totalBodyCount > 0 ? totalBodyCount : realBodyCount,
                EdsmFirstDiscoverer = bodies.FirstOrDefault(b => !string.IsNullOrWhiteSpace(b.EdsmFirstDiscoverer))?.EdsmFirstDiscoverer
            };

            double? distFromShip = null;
            var curSnap = _db.GetCommanderSnapshot(false);
            if (curSnap.CurrentSystemAddress.HasValue)
            {
                var shipPos = _db.GetSystemQuickInfo(curSnap.CurrentSystemAddress.Value);
                if (shipPos.HasValue)
                {
                    distFromShip = Math.Sqrt(
                        Math.Pow(x - shipPos.Value.X, 2) +
                        Math.Pow(y - shipPos.Value.Y, 2) +
                        Math.Pow(z - shipPos.Value.Z, 2));
                }
            }

            var result = new ArchiveSystemLookupResponse
            {
                Found = true,
                DataSource = "edsm",
                PhaseEstimated = true,
                DistanceFromShip = distFromShip,
                Message = $"Loaded {bodies.Count} bodies and {stations.Count} stations from EDSM remote telemetry.",
                Detail = new StarSystemDetail
                {
                    System = summary,
                    Bodies = bodies.OrderBy(b => b.BodyId).ToList(),
                    Stations = stations
                }
            };

            _remotePreviewCache[query] = (DateTime.UtcNow, result);
            _remotePreviewCache[canonicalName] = (DateTime.UtcNow, result);
            return result;
        }
        catch (Exception ex)
        {
            return new ArchiveSystemLookupResponse
            {
                Found = false,
                DataSource = "edsm",
                FailureKind = "comms_error",
                Message = $"EDSM remote lookup failed: {ex.Message}"
            };
        }
    }

    /// <summary>
    /// Synthesizes missing "Null" barycenter records referenced by EDSM body parent chains
    /// (e.g., Pluto/Charon in Sol or binary/trinary stars) so co-orbiting pairs orbit each other
    /// at their true distance from the parent star rather than collapsing into the inner system.
    /// </summary>
    public static void SynthesizeMissingEdsmBarycenters(string canonicalName, long systemAddress, List<BodyRecord> bodies)
        => BarycenterSynthesizer.SynthesizeMissingBarycenters(canonicalName, systemAddress, bodies, "EDSM_Synthesized");

    private static double? GetJsonDouble(JsonElement el, string prop) =>
        el.TryGetProperty(prop, out var p) && p.ValueKind == JsonValueKind.Number && p.TryGetDouble(out var v) ? v : null;

    private static int? GetJsonInt(JsonElement el, string prop) =>
        el.TryGetProperty(prop, out var p) && p.ValueKind == JsonValueKind.Number && p.TryGetInt32(out var v) ? v : null;

    private static long? GetJsonLong(JsonElement el, string prop) =>
        el.TryGetProperty(prop, out var p) && p.ValueKind == JsonValueKind.Number && p.TryGetInt64(out var v) ? v : null;

    private static string? GetJsonString(JsonElement el, string prop) =>
        el.TryGetProperty(prop, out var p) && p.ValueKind == JsonValueKind.String ? p.GetString() : null;

    private static string? NormalizeEdsmStarClass(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var s = raw.Trim();
        if (s.Contains("Supermassive", StringComparison.OrdinalIgnoreCase)) return "SupermassiveBlackHole";
        if (s.Contains("Black Hole", StringComparison.OrdinalIgnoreCase)) return "H";
        if (s.Contains("Neutron", StringComparison.OrdinalIgnoreCase)) return "N";
        if (s.Contains("White Dwarf", StringComparison.OrdinalIgnoreCase))
        {
            var open = s.IndexOf('(');
            var close = s.IndexOf(')');
            if (open >= 0 && close > open + 1) return s[(open + 1)..close].Trim();
            return "D";
        }
        if (s.Contains("Wolf-Rayet", StringComparison.OrdinalIgnoreCase)) return "W";
        if (s.Contains("T Tauri", StringComparison.OrdinalIgnoreCase)) return "TTS";
        if (s.Contains("Herbig", StringComparison.OrdinalIgnoreCase)) return "AeBe";
        if (s.StartsWith("O ", StringComparison.OrdinalIgnoreCase) || s.Equals("O", StringComparison.OrdinalIgnoreCase)) return "O";
        if (s.StartsWith("B ", StringComparison.OrdinalIgnoreCase) || s.Equals("B", StringComparison.OrdinalIgnoreCase)) return "B";
        if (s.StartsWith("A ", StringComparison.OrdinalIgnoreCase) || s.Equals("A", StringComparison.OrdinalIgnoreCase)) return "A";
        if (s.StartsWith("F ", StringComparison.OrdinalIgnoreCase) || s.Equals("F", StringComparison.OrdinalIgnoreCase)) return "F";
        if (s.StartsWith("G ", StringComparison.OrdinalIgnoreCase) || s.Equals("G", StringComparison.OrdinalIgnoreCase)) return "G";
        if (s.StartsWith("K ", StringComparison.OrdinalIgnoreCase) || s.Equals("K", StringComparison.OrdinalIgnoreCase)) return "K";
        if (s.StartsWith("M ", StringComparison.OrdinalIgnoreCase) || s.Equals("M", StringComparison.OrdinalIgnoreCase)) return "M";
        if (s.StartsWith("L ", StringComparison.OrdinalIgnoreCase)) return "L";
        if (s.StartsWith("T ", StringComparison.OrdinalIgnoreCase)) return "T";
        if (s.StartsWith("Y ", StringComparison.OrdinalIgnoreCase)) return "Y";
        if (s.Contains("Carbon", StringComparison.OrdinalIgnoreCase) || s.StartsWith("C ", StringComparison.OrdinalIgnoreCase)) return "C";
        return s.Split(' ')[0];
    }

    private static string? NormalizeEdsmPlanetSubType(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        var s = raw.Trim();
        return s.ToLowerInvariant() switch
        {
            "earth-like world" => "Earthlike body",
            "high metal content world" => "High metal content body",
            "metal-rich body" => "Metal rich body",
            "class i gas giant" => "Sudarsky class I gas giant",
            "class ii gas giant" => "Sudarsky class II gas giant",
            "class iii gas giant" => "Sudarsky class III gas giant",
            "class iv gas giant" => "Sudarsky class IV gas giant",
            "class v gas giant" => "Sudarsky class V gas giant",
            "rocky ice world" => "Rocky ice body",
            _ => s
        };
    }

    public void Dispose()
    {
        CancelBulkOperation();
        _bulkCts?.Dispose();
        _http.Dispose();
        _rateLock.Dispose();
    }
}
