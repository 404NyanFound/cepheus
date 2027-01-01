using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Cepheus.Core.Calculation;
using Cepheus.Core.Data;
using Cepheus.Core.Formatting;
using Cepheus.Core.Models;

namespace Cepheus.Core.Services;

/// <summary>
/// Live Spansh REST client (powered by EDDN) providing full-ephemeris star system dumps:
/// exact MeanAnomaly + epoch timestamp, AscendingNode, real ScanBaryCentre nodes,
/// planetary ring hotspots, Odyssey bio/geo signals &amp; genuses, and stations in a single request.
/// Complete systems are cached locally in SQLite's isolated RemoteSystemCache table.
/// </summary>
public sealed partial class SpanshService : IDisposable
{
    private const double AuToMeters = 149_597_870_700.0;
    private const double SolarRadiusMeters = 695_700_000.0;
    private const double EarthG = 9.80665;
    private const double AtmToPascals = 101_325.0;
    private const int MinPoliteSpacingMs = 900; // Respect Spansh's <= 1 req/sec community guideline
    private const int SectorSweepPageSize = 500;
    private const int SectorSweepMaxSystems = 5000; // Max 10 polite waves of 500 (100% coverage in deep space, Bubble/Core safe)
    private const int SectorSweepMaxHistory = 250;

    private readonly CartographyDatabase _db;
    private readonly HttpClient _http;
    private readonly SemaphoreSlim _rateGate = new(1, 1);
    private readonly Lock _sweepLock = new();
    private DateTime _lastRequestUtc = DateTime.MinValue;
    private DateTime _cooldownUntilUtc = DateTime.MinValue;
    private CancellationTokenSource? _activeSweepCts;
    private long _activeSweepGen;
    private int _isSweeping;
    private double _activeSweepX, _activeSweepY, _activeSweepZ;
    private int? _activeSweepTotalInSphere;

    public event Action<SpanshRadarSnapshot>? OnRadarUpdated;

    private sealed class SectorSweepRecord
    {
        public double X { get; set; }
        public double Y { get; set; }
        public double Z { get; set; }
        public string? SystemName { get; set; }
        public double RadiusLy { get; set; }
        public int? TotalInSphere { get; set; }
        public int FetchedCount { get; set; }
        public DateTime SweptAtUtc { get; set; }
    }

    public SpanshService(CartographyDatabase db)
    {
        _db = db;
        _http = new HttpClient
        {
            Timeout = TimeSpan.FromSeconds(18)
        };
        _http.DefaultRequestHeaders.UserAgent.Clear();
        _http.DefaultRequestHeaders.UserAgent.Add(new ProductInfoHeaderValue("CEPHEUS", "2.0"));
        _http.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
    }

    private async Task<HttpResponseMessage?> SendPoliteAsync(Func<HttpRequestMessage> buildRequest, CancellationToken ct)
    {
        await _rateGate.WaitAsync(ct);
        try
        {
            var now = DateTime.UtcNow;
            if (_cooldownUntilUtc > now)
            {
                var wait = _cooldownUntilUtc - now;
                if (wait > TimeSpan.FromSeconds(12))
                    return null;
                await Task.Delay(wait, ct);
            }

            var elapsed = (DateTime.UtcNow - _lastRequestUtc).TotalMilliseconds;
            if (elapsed < MinPoliteSpacingMs)
            {
                await Task.Delay((int)Math.Ceiling(MinPoliteSpacingMs - elapsed), ct);
            }

            _lastRequestUtc = DateTime.UtcNow;
            using var req = buildRequest();
            var resp = await _http.SendAsync(req, ct);

            if (resp.StatusCode == HttpStatusCode.TooManyRequests)
            {
                _cooldownUntilUtc = DateTime.UtcNow.AddSeconds(30);
            }
            else if ((int)resp.StatusCode >= 500)
            {
                _cooldownUntilUtc = DateTime.UtcNow.AddSeconds(8);
            }

            return resp;
        }
        finally
        {
            _rateGate.Release();
        }
    }

    /// <summary>
    /// Searches Spansh by system name (or loads instantly from local RemoteSystemCache when complete)
    /// and returns a full-ephemeris Archive preview with exact MeanAnomaly, AscendingNode, real barycenters,
    /// ring hotspots, bio/geo signals, and stations.
    /// </summary>
    public async Task<ArchiveSystemLookupResponse> FetchRemoteSystemPreviewAsync(
        string systemName,
        bool uppercaseSuffixes = true,
        CancellationToken ct = default)
    {
        var query = (systemName ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(query))
        {
            return new ArchiveSystemLookupResponse
            {
                Found = false,
                DataSource = "spansh",
                Message = "Enter a system name to query Spansh."
            };
        }

        // 1) Check local SQLite RemoteSystemCache first (< 2 ms, 0 network calls!)
        var cached = _db.GetCachedRemoteSystemByName(query);
        if (cached.HasValue)
        {
            var det = cached.Value.Detail;
            if (RepairBarycenterParents(det.Bodies))
            {
                await _db.SaveCachedRemoteSystemAsync(det, cached.Value.Source, ct);
            }
            ReformatDisplayNames(det, uppercaseSuffixes);
            det.System.SpanshStatus ??= "complete";
            det.System.SpanshScannedBodies ??= det.System.ScannedBodyCount;
            det.System.SpanshBodyCount ??= det.System.BodyCount;
            var hasExactMa = det.Bodies.Any(b => b.MeanAnomaly.HasValue);
            return new ArchiveSystemLookupResponse
            {
                Found = true,
                DataSource = "spansh",
                FromCache = true,
                PhaseEstimated = !hasExactMa,
                DistanceFromShip = ComputeDistanceFromShip(det.System.X, det.System.Y, det.System.Z),
                Message = $"Loaded complete Spansh ephemeris from local cache ({det.Bodies.Count} objects).",
                Detail = det
            };
        }

        // 2) Resolve system name -> id64 via Spansh Systems Search API
        try
        {
            long? id64 = await ResolveSystemId64ByNameAsync(query, ct);
            if (!id64.HasValue || id64.Value <= 0)
            {
                return new ArchiveSystemLookupResponse
                {
                    Found = false,
                    DataSource = "spansh",
                    FailureKind = "not_found",
                    Message = $"\"{query}\" is not on record in Spansh."
                };
            }

            // Re-check cache by id64 in case capitalization/alias matched a cached system
            var cachedById = _db.GetCachedRemoteSystemByAddress(id64.Value);
            if (cachedById.HasValue)
            {
                var det = cachedById.Value.Detail;
                if (RepairBarycenterParents(det.Bodies))
                {
                    await _db.SaveCachedRemoteSystemAsync(det, cachedById.Value.Source, ct);
                }
                ReformatDisplayNames(det, uppercaseSuffixes);
                det.System.SpanshStatus ??= "complete";
                det.System.SpanshScannedBodies ??= det.System.ScannedBodyCount;
                det.System.SpanshBodyCount ??= det.System.BodyCount;
                var hasExactMa = det.Bodies.Any(b => b.MeanAnomaly.HasValue);
                return new ArchiveSystemLookupResponse
                {
                    Found = true,
                    DataSource = "spansh",
                    FromCache = true,
                    PhaseEstimated = !hasExactMa,
                    DistanceFromShip = ComputeDistanceFromShip(det.System.X, det.System.Y, det.System.Z),
                    Message = $"Loaded complete Spansh ephemeris from local cache ({det.Bodies.Count} objects).",
                    Detail = det
                };
            }

            // 3) Fetch full single-request dump payload: GET /api/dump/{id64}
            var dump = await FetchSystemDumpById64Async(id64.Value, uppercaseSuffixes, "Spansh_Remote", ct);
            if (dump is null)
            {
                return new ArchiveSystemLookupResponse
                {
                    Found = false,
                    DataSource = "spansh",
                    FailureKind = "not_found",
                    Message = $"Spansh returned no dump payload for \"{query}\"."
                };
            }

            // Cache locally ONLY when the system dump is complete!
            if (dump.Value.IsComplete)
            {
                await _db.SaveCachedRemoteSystemAsync(dump.Value.Detail, "spansh", ct);
                var s = dump.Value.Detail.System;
                await _db.UpsertSpanshSectorSystemsAsync([
                    new SpanshSectorStarRecord
                    {
                        SystemAddress = s.SystemAddress,
                        Name = s.Name,
                        DisplayName = s.DisplayName,
                        X = s.X,
                        Y = s.Y,
                        Z = s.Z,
                        PrimaryStarClass = s.PrimaryStarClass,
                        BodyCount = s.BodyCount,
                        ScannedBodies = s.ScannedBodyCount,
                        IsComplete = true,
                        EstimatedValue = s.MaxPotentialValue,
                        HasLocalFullCache = true
                    }
                ], ct);
            }

            var detail = dump.Value.Detail;
            var hasMa = detail.Bodies.Any(b => b.MeanAnomaly.HasValue);
            return new ArchiveSystemLookupResponse
            {
                Found = true,
                DataSource = "spansh",
                FromCache = false,
                PhaseEstimated = !hasMa,
                DistanceFromShip = ComputeDistanceFromShip(detail.System.X, detail.System.Y, detail.System.Z),
                Message = dump.Value.IsComplete
                    ? $"Loaded complete Spansh ephemeris ({detail.System.ScannedBodyCount}/{detail.System.BodyCount} bodies · cached locally)."
                    : $"Loaded partial Spansh ephemeris ({detail.System.ScannedBodyCount}/{Math.Max(detail.System.BodyCount, detail.System.ScannedBodyCount)} bodies).",
                Detail = detail
            };
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return new ArchiveSystemLookupResponse
            {
                Found = false,
                DataSource = "spansh",
                FailureKind = "comms_error",
                Message = $"Spansh relay unreachable: {ex.Message}"
            };
        }
    }

    /// <summary>
    /// Real-Time Auto-Sync / Gap-Fill for a visited star system (by exact 64-bit SystemAddress).
    /// Non-destructively merges Spansh bodies, real barycenters, exact MeanAnomaly/AscendingNode,
    /// ring hotspots, signals, and stations WITHOUT overwriting any locally CMDR-scanned bodies!
    /// Also caches complete systems in RemoteSystemCache.
    /// </summary>
    public async Task<(bool Found, int BodiesAddedOrUpgraded, bool IsComplete)> SyncVisitedSystemAsync(
        long systemAddress,
        string systemName,
        bool onlyIfComplete = false,
        CancellationToken ct = default)
    {
        if (systemAddress <= 0) return (false, 0, false);

        try
        {
            var settings = _db.GetSettings();
            var existingDetail = _db.GetSystemDetail(systemAddress, settings.UppercaseSuffixes);
            if (existingDetail is null) return (false, 0, false);

            // Check if local system is already 100% locally scanned with zero smart-built/EDSM fill
            bool allLocallyScanned =
                existingDetail.System.AllBodiesFound &&
                existingDetail.System.BodyCount > 0 &&
                existingDetail.System.ScannedBodyCount >= existingDetail.System.BodyCount &&
                existingDetail.Bodies.All(b =>
                    b.Category == "Barycenter"
                        ? !string.Equals(b.ScanType, "EDSM_Synthesized", StringComparison.OrdinalIgnoreCase)
                        : !string.Equals(b.ScanType, "EDSM_GapFill", StringComparison.OrdinalIgnoreCase) &&
                          !string.Equals(b.ScanType, "EDSM_Remote", StringComparison.OrdinalIgnoreCase));

            if (allLocallyScanned && !string.IsNullOrWhiteSpace(existingDetail.System.SpanshStatus))
                return (true, 0, true);

            StarSystemDetail? spanshDetail = null;
            bool isComplete = false;
            Dictionary<int, string>? rawEpochByBodyId = null;

            var cached = _db.GetCachedRemoteSystemByAddress(systemAddress);
            if (cached.HasValue)
            {
                spanshDetail = cached.Value.Detail;
                if (RepairBarycenterParents(spanshDetail.Bodies))
                {
                    await _db.SaveCachedRemoteSystemAsync(spanshDetail, cached.Value.Source, ct);
                }
                isComplete = true;
                await _db.SaveSpanshStatusAsync(
                    systemAddress,
                    "complete",
                    spanshDetail.System.ScannedBodyCount,
                    spanshDetail.System.BodyCount,
                    ct);
            }
            else
            {
                var dump = await FetchSystemDumpById64Async(systemAddress, settings.UppercaseSuffixes, "Spansh_Sync", ct);
                if (dump is null)
                {
                    await _db.SaveSpanshStatusAsync(systemAddress, "uncharted", 0, 0, ct);
                    return (false, 0, false);
                }
                spanshDetail = dump.Value.Detail;
                isComplete = dump.Value.IsComplete;
                rawEpochByBodyId = dump.Value.RawEpochJsonByBodyId;

                await _db.SaveSpanshStatusAsync(
                    systemAddress,
                    isComplete ? "complete" : "partial",
                    spanshDetail.System.ScannedBodyCount,
                    spanshDetail.System.BodyCount,
                    ct);

                if (isComplete)
                {
                    await _db.SaveCachedRemoteSystemAsync(spanshDetail, "spansh", ct);
                }
            }

            if (allLocallyScanned)
                return (true, 0, isComplete);

            if (onlyIfComplete && !isComplete)
                return (true, 0, false);

            if (spanshDetail.Bodies.Count == 0)
                return (false, 0, false);

            // Build lookup of existing local bodies so we NEVER overwrite a CMDR's own local scan!
            var existingById = existingDetail.Bodies.ToDictionary(b => b.BodyId);
            var bodiesToWrite = new List<(BodyRecord Body, string? RawJson)>();

            foreach (var sb in spanshDetail.Bodies)
            {
                sb.SystemAddress = systemAddress;
                sb.ScanType = sb.ScanType is "Spansh_Synthesized" ? "Spansh_Synthesized" : "Spansh_Sync";

                if (existingById.TryGetValue(sb.BodyId, out var cur))
                {
                    bool curIsExternalOrPlaceholder =
                        string.IsNullOrWhiteSpace(cur.SubType) ||
                        string.IsNullOrWhiteSpace(cur.ScanType) ||
                        cur.ScanType.StartsWith("EDSM", StringComparison.OrdinalIgnoreCase) ||
                        cur.ScanType.StartsWith("EDDN", StringComparison.OrdinalIgnoreCase) ||
                        cur.ScanType.StartsWith("Spansh", StringComparison.OrdinalIgnoreCase) ||
                        cur.ScanType.Contains("Synthesized", StringComparison.OrdinalIgnoreCase);

                    // Keep CMDR's own local Detailed / AutoScan body untouched,
                    // except upgrade legacy EDSM/EDDN/synthesized rows to Spansh exact ephemeris!
                    if (!curIsExternalOrPlaceholder)
                    {
                        // Still allow missing MeanAnomaly/AscendingNode or ring hotspots to enrich? No: CMDR local scan already has exact data!
                        continue;
                    }
                }

                string? rawJson = null;
                if (rawEpochByBodyId is not null && rawEpochByBodyId.TryGetValue(sb.BodyId, out var rj))
                {
                    rawJson = rj;
                }
                else if (sb.ScannedAt.HasValue)
                {
                    rawJson = $"{{\"timestamp\":\"{sb.ScannedAt.Value.ToUniversalTime():O}\",\"source\":\"Spansh\"}}";
                }

                bodiesToWrite.Add((sb, rawJson));
            }

            int addedOrUpgraded = 0;
            int expectedCount = spanshDetail.System.BodyCount;

            await _db.ExecuteWriteTransactionAsync((conn, tx) =>
            {
                if (expectedCount > 0)
                {
                    CartographyDatabase.UpsertSystem(
                        conn,
                        tx,
                        systemAddress,
                        string.IsNullOrWhiteSpace(systemName) ? spanshDetail.System.Name : systemName,
                        bodyCount: expectedCount);
                }

                foreach (var (body, rawJson) in bodiesToWrite)
                {
                    CartographyDatabase.UpsertBody(conn, tx, body, hasDiscoveryFlags: false, rawJson: rawJson);
                    addedOrUpgraded++;

                    // Persist Spansh ring hotspots onto BodyRings / RingHotspots!
                    foreach (var ring in body.Rings)
                    {
                        if (ring.Hotspots.Count > 0 && !string.IsNullOrWhiteSpace(ring.Name))
                        {
                            var sigs = ring.Hotspots.Select(h => new BodySignalRecord
                            {
                                Source = "SAA",
                                SignalType = h.SignalType,
                                LocalizedName = h.LocalizedName,
                                Count = h.Count
                            }).ToList();
                            CartographyDatabase.RecordRingScanOrHotspots(
                                conn,
                                tx,
                                systemAddress,
                                ring.RingBodyId ?? body.BodyId,
                                ring.Name,
                                markMapped: true,
                                incomingHotspots: sigs);
                        }
                    }
                }

                foreach (var st in spanshDetail.Stations)
                {
                    st.SystemAddress = systemAddress;
                    CartographyDatabase.UpsertStation(conn, tx, st);
                }

                if (addedOrUpgraded > 0)
                {
                    CartographyDatabase.RecalculateSystemTotals(conn, tx, systemAddress);
                }

                CartographyDatabase.MarkAllBodiesFoundIfComplete(conn, tx, systemAddress, expectedCount > 0 ? expectedCount : null);
            }, ct);

            return (true, addedOrUpgraded, isComplete);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            Console.WriteLine($"[Spansh] SyncVisitedSystemAsync error for {systemAddress}: {ex.Message}");
            return (false, 0, false);
        }
    }

    /// <summary>
    /// Batch gap-fills incomplete visited systems from Spansh (1 single GET /api/dump/{id64} per system,
    /// with a persistent checked-cooldown map so empty/unexplored systems aren't re-polled).
    /// </summary>
    public async Task<int> GapFillIncompleteSystemsAsync(int maxSystems = 10, CancellationToken ct = default)
    {
        var incomplete = _db.GetIncompleteSystems(maxSystems * 3);
        if (incomplete.Count == 0) return 0;

        var checkedMap = LoadSpanshCheckedMap();
        var cutoff = DateTime.UtcNow.AddDays(-7);
        int filled = 0;
        int queried = 0;

        foreach (var sys in incomplete)
        {
            if (queried >= maxSystems || ct.IsCancellationRequested) break;
            if (sys.SystemAddress <= 0) continue;
            if (checkedMap.TryGetValue(sys.SystemAddress, out var lastChk) && lastChk > cutoff)
                continue;

            queried++;
            var (Found, BodiesAddedOrUpgraded, IsComplete) = await SyncVisitedSystemAsync(sys.SystemAddress, sys.Name, onlyIfComplete: false, ct);
            checkedMap[sys.SystemAddress] = DateTime.UtcNow;
            if (BodiesAddedOrUpgraded > 0) filled++;
        }

        if (queried > 0)
        {
            await SaveSpanshCheckedMapAsync(checkedMap, ct);
        }

        return filled;
    }

    private async Task<long?> ResolveSystemId64ByNameAsync(string systemName, CancellationToken ct)
    {
        var payload = JsonSerializer.Serialize(new
        {
            filters = new
            {
                name = new { value = systemName }
            },
            size = 5
        });

        using var resp = await SendPoliteAsync(() =>
        {
            var req = new HttpRequestMessage(HttpMethod.Post, "https://spansh.co.uk/api/systems/search")
            {
                Content = new StringContent(payload, Encoding.UTF8, "application/json")
            };
            return req;
        }, ct);

        if (resp is null || !resp.IsSuccessStatusCode) return null;

        var json = await resp.Content.ReadAsStringAsync(ct);
        using var doc = JsonDocument.Parse(json);
        if (!doc.RootElement.TryGetProperty("results", out var results) || results.ValueKind != JsonValueKind.Array)
            return null;

        long? firstId = null;
        foreach (var item in results.EnumerateArray())
        {
            var rName = GetJsonString(item, "name");
            var rId = GetJsonLong(item, "id64");
            if (!rId.HasValue || rId.Value <= 0) continue;
            firstId ??= rId.Value;
            if (string.Equals(rName, systemName, StringComparison.OrdinalIgnoreCase))
                return rId.Value;
        }
        return firstId;
    }

    private async Task<(StarSystemDetail Detail, bool IsComplete, Dictionary<int, string> RawEpochJsonByBodyId)?> FetchSystemDumpById64Async(
        long id64,
        bool uppercaseSuffixes,
        string scanTypeTag,
        CancellationToken ct)
    {
        var url = $"https://spansh.co.uk/api/dump/{id64}";
        using var resp = await SendPoliteAsync(() => new HttpRequestMessage(HttpMethod.Get, url), ct);
        if (resp is null || resp.StatusCode == HttpStatusCode.NotFound || !resp.IsSuccessStatusCode)
            return null;

        var json = await resp.Content.ReadAsStringAsync(ct);
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        if (root.ValueKind != JsonValueKind.Object) return null;
        if (!root.TryGetProperty("system", out var sysEl) || sysEl.ValueKind != JsonValueKind.Object)
            return null;

        var canonicalName = GetJsonString(sysEl, "name") ?? $"System {id64}";
        var sysId64 = GetJsonLong(sysEl, "id64") ?? id64;
        int bodyCount = GetJsonInt(sysEl, "bodyCount") ?? 0;

        double x = 0, y = 0, z = 0;
        if (sysEl.TryGetProperty("coords", out var coordsEl) && coordsEl.ValueKind == JsonValueKind.Object)
        {
            x = GetJsonDouble(coordsEl, "x") ?? 0;
            y = GetJsonDouble(coordsEl, "y") ?? 0;
            z = GetJsonDouble(coordsEl, "z") ?? 0;
        }

        string? allegiance = GetJsonString(sysEl, "allegiance");
        string? economy = GetJsonString(sysEl, "primaryEconomy");
        string? government = GetJsonString(sysEl, "government");
        string? security = GetJsonString(sysEl, "security");
        long population = GetJsonLong(sysEl, "population") ?? 0;

        var bodies = new List<BodyRecord>();
        var rawEpochByBodyId = new Dictionary<int, string>();
        var stations = new List<StationRecord>();
        var seenStationNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        string? primaryStarClass = null;

        void ParseStationsElement(JsonElement parentEl, int? bodyId, string? bodyName)
        {
            if (!parentEl.TryGetProperty("stations", out var stArr) || stArr.ValueKind != JsonValueKind.Array)
                return;

            foreach (var sEl in stArr.EnumerateArray())
            {
                if (sEl.ValueKind != JsonValueKind.Object) continue;
                var sName = GetJsonString(sEl, "name");
                if (string.IsNullOrWhiteSpace(sName) || !seenStationNames.Add(sName)) continue;

                var sType = GetJsonString(sEl, "type") ?? "Orbital";
                var services = new List<string>();
                if (sEl.TryGetProperty("services", out var srvArr) && srvArr.ValueKind == JsonValueKind.Array)
                {
                    foreach (var sv in srvArr.EnumerateArray())
                    {
                        if (sv.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(sv.GetString()))
                            services.Add(sv.GetString()!);
                    }
                }

                string cat =
                    sType.Contains("Carrier", StringComparison.OrdinalIgnoreCase) ? "Carrier" :
                    (sType.Contains("Planetary", StringComparison.OrdinalIgnoreCase) ||
                     sType.Contains("Odyssey", StringComparison.OrdinalIgnoreCase) ||
                     sType.Contains("Settlement", StringComparison.OrdinalIgnoreCase) ||
                     sType.Contains("Outpost", StringComparison.OrdinalIgnoreCase) && bodyId.HasValue)
                        ? "Planetary"
                        : "Orbital";

                stations.Add(new StationRecord
                {
                    Id = GetJsonLong(sEl, "id") ?? 0,
                    SystemAddress = sysId64,
                    Name = sName,
                    StationType = sType,
                    Category = cat,
                    MarketId = GetJsonLong(sEl, "id"),
                    BodyId = bodyId,
                    BodyName = bodyName,
                    DistanceFromArrivalLS = GetJsonDouble(sEl, "distanceToArrival"),
                    Latitude = GetJsonDouble(sEl, "latitude"),
                    Longitude = GetJsonDouble(sEl, "longitude"),
                    Faction = GetJsonString(sEl, "controllingFaction"),
                    Economy = GetJsonString(sEl, "primaryEconomy"),
                    Government = GetJsonString(sEl, "government"),
                    Allegiance = GetJsonString(sEl, "allegiance"),
                    Services = services,
                    HasCartographics = services.Any(s => s.Contains("Cartographics", StringComparison.OrdinalIgnoreCase)),
                    HasVistaGenomics = services.Any(s => s.Contains("Vista Genomics", StringComparison.OrdinalIgnoreCase))
                });
            }
        }

        ParseStationsElement(sysEl, null, null);

        if (sysEl.TryGetProperty("bodies", out var bArr) && bArr.ValueKind == JsonValueKind.Array)
        {
            int fallbackId = 0;
            foreach (var bEl in bArr.EnumerateArray())
            {
                if (bEl.ValueKind != JsonValueKind.Object) continue;
                var bid = GetJsonInt(bEl, "bodyId") ?? fallbackId++;
                var bName = GetJsonString(bEl, "name") ?? canonicalName;
                var rawType = GetJsonString(bEl, "type") ?? "Planet";
                var rawSub = GetJsonString(bEl, "subType");

                bool isBary = rawType.Equals("Barycentre", StringComparison.OrdinalIgnoreCase) ||
                              rawType.Equals("Barycenter", StringComparison.OrdinalIgnoreCase);
                bool isStar = rawType.Equals("Star", StringComparison.OrdinalIgnoreCase);
                var category = isBary ? "Barycenter" : (isStar ? "Star" : "Planet");

                ParseStationsElement(bEl, bid, bName);

                string? normSub = isBary ? null : (isStar ? NormalizeStarClass(rawSub, GetJsonString(bEl, "spectralClass")) : NormalizePlanetSubType(rawSub));
                int? starSubclass = isStar ? ParseStarSubclass(GetJsonString(bEl, "spectralClass")) : null;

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
                    ? (GetJsonDouble(bEl, "solarRadius") is { } srv ? srv * SolarRadiusMeters : null)
                    : (GetJsonDouble(bEl, "radius") is { } radv ? radv * 1000.0 : null);
                double? gravity = GetJsonDouble(bEl, "gravity") is { } gv ? gv * EarthG : null;
                double? temp = GetJsonDouble(bEl, "surfaceTemperature");
                double? pressure = GetJsonDouble(bEl, "surfacePressure") is { } prv ? prv * AtmToPascals : null;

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

                double? semiMajor = GetJsonDouble(bEl, "semiMajorAxis") is { } smav ? smav * AuToMeters : null;
                double? ecc = GetJsonDouble(bEl, "orbitalEccentricity");
                double? inc = GetJsonDouble(bEl, "orbitalInclination");
                double? peri = GetJsonDouble(bEl, "argOfPeriapsis");
                double? ascNode = GetJsonDouble(bEl, "ascendingNode");
                double? meanAnomaly = GetJsonDouble(bEl, "meanAnomaly");
                double? period = GetJsonDouble(bEl, "orbitalPeriod") is { } opv ? opv * 86400.0 : null;
                double? rotPeriod = GetJsonDouble(bEl, "rotationalPeriod") is { } rpv ? rpv * 86400.0 : null;
                // Spansh dump axialTilt is ALREADY in radians (e.g. Earth = 0.401426 rad); guard if > 2π just in case
                double? axialTilt = GetJsonDouble(bEl, "axialTilt") is { } axv
                    ? (Math.Abs(axv) > 6.5 ? axv * (Math.PI / 180.0) : axv)
                    : null;

                // Exact MeanAnomaly epoch timestamp (timestamps.meanAnomaly -> updateTime)
                string? epochIso = null;
                if (bEl.TryGetProperty("timestamps", out var tsEl) && tsEl.ValueKind == JsonValueKind.Object)
                {
                    epochIso = GetJsonString(tsEl, "meanAnomaly") ?? GetJsonString(tsEl, "distanceToArrival");
                }
                epochIso ??= GetJsonString(bEl, "updateTime");
                DateTime? scannedAt = null;
                if (!string.IsNullOrWhiteSpace(epochIso) &&
                    DateTime.TryParse(epochIso, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var parsedDt))
                {
                    scannedAt = parsedDt.ToUniversalTime();
                    rawEpochByBodyId[bid] = $"{{\"timestamp\":\"{scannedAt.Value:O}\",\"source\":\"Spansh\"}}";
                }

                string? atmoCompJson = null;
                if (bEl.TryGetProperty("atmosphereComposition", out var acEl) && acEl.ValueKind == JsonValueKind.Object)
                {
                    var list = new List<object>();
                    foreach (var prop in acEl.EnumerateObject())
                    {
                        if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetDouble(out var pct))
                            list.Add(new { prop.Name, Percent = pct });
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
                void ParseSpanshRings(string propName)
                {
                    if (!bEl.TryGetProperty(propName, out var rArr) || rArr.ValueKind != JsonValueKind.Array) return;
                    foreach (var rEl in rArr.EnumerateArray())
                    {
                        if (rEl.ValueKind != JsonValueKind.Object) continue;
                        var rName = GetJsonString(rEl, "name") ?? "";
                        // Spansh dump innerRadius/outerRadius are ALREADY in METERS!
                        double inRad = GetJsonDouble(rEl, "innerRadius") ?? 0;
                        double outRad = GetJsonDouble(rEl, "outerRadius") ?? 0;

                        var hotspots = new List<RingHotspotRecord>();
                        if (rEl.TryGetProperty("signals", out var rsEl) &&
                            rsEl.ValueKind == JsonValueKind.Object &&
                            rsEl.TryGetProperty("signals", out var rsMap) &&
                            rsMap.ValueKind == JsonValueKind.Object)
                        {
                            foreach (var hp in rsMap.EnumerateObject())
                            {
                                if (hp.Value.ValueKind == JsonValueKind.Number && hp.Value.TryGetInt32(out var cnt) && cnt > 0)
                                {
                                    hotspots.Add(new RingHotspotRecord
                                    {
                                        SignalType = hp.Name,
                                        LocalizedName = hp.Name,
                                        Count = cnt
                                    });
                                }
                            }
                        }

                        rings.Add(new BodyRingRecord
                        {
                            Name = rName,
                            RingClass = GetJsonString(rEl, "type") ?? "",
                            MassMT = GetJsonDouble(rEl, "mass") ?? 0,
                            InnerRad = inRad,
                            OuterRad = outRad,
                            IsMapped = hotspots.Count > 0,
                            Hotspots = hotspots
                        });
                    }
                }
                ParseSpanshRings("rings");
                ParseSpanshRings("belts");

                var mats = new List<BodyMaterialRecord>();
                if (bEl.TryGetProperty("materials", out var mEl) && mEl.ValueKind == JsonValueKind.Object)
                {
                    foreach (var prop in mEl.EnumerateObject())
                    {
                        if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetDouble(out var pct))
                            mats.Add(new BodyMaterialRecord { Name = prop.Name, Percent = pct });
                    }
                }

                var signals = new List<BodySignalRecord>();
                if (bEl.TryGetProperty("signals", out var sigObj) && sigObj.ValueKind == JsonValueKind.Object)
                {
                    if (sigObj.TryGetProperty("signals", out var sigMap) && sigMap.ValueKind == JsonValueKind.Object)
                    {
                        foreach (var sp in sigMap.EnumerateObject())
                        {
                            if (sp.Value.ValueKind == JsonValueKind.Number && sp.Value.TryGetInt32(out var cnt) && cnt > 0)
                            {
                                signals.Add(new BodySignalRecord
                                {
                                    Source = "FSS",
                                    SignalType = sp.Name,
                                    LocalizedName = FormatSignalTypeName(sp.Name),
                                    Count = cnt
                                });
                            }
                        }
                    }
                }

                var vals = isBary
                    ? default
                    : BodyValueCalculator.Calculate(category, normSub, mass, terra, false, true, false, false);

                bodies.Add(new BodyRecord
                {
                    Id = bid,
                    SystemAddress = sysId64,
                    BodyId = bid,
                    Name = bName,
                    DisplayName = isBary ? bName : NameFormatter.FormatFullBodyDisplayName(bName, canonicalName, uppercaseSuffixes),
                    DisplaySuffix = isBary ? string.Empty : NameFormatter.ExtractBodySuffix(bName, canonicalName, uppercaseSuffixes),
                    Category = category,
                    SubType = normSub,
                    StarSubclass = starSubclass,
                    Luminosity = lum,
                    ScanType = scanTypeTag,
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
                    AscendingNode = ascNode,
                    MeanAnomaly = meanAnomaly,
                    RotationPeriod = rotPeriod,
                    AxialTilt = axialTilt,
                    ScannedAt = scannedAt,
                    WasDiscovered = true,
                    FirstDiscoveredByCmdr = false,
                    EstimatedFssValue = isBary ? 0 : vals.FssValue,
                    EstimatedCurrentValue = isBary ? 0 : vals.CurrentValue,
                    EstimatedPotentialDssValue = isBary ? 0 : vals.PotentialDssValue,
                    EstimatedHonkValue = isBary ? 0 : vals.HonkValue,
                    IsHighValue = !isBary && NameFormatter.IsHighValueBody(category, normSub, terra),
                    Rings = rings,
                    Materials = mats,
                    Signals = signals
                });
            }
        }

        // Back-fill ParentBodyId / ParentType / ParentsJson onto real Spansh Barycentre nodes
        // from their children's Parents chains (Elite's ScanBaryCentre event never carries its own Parents array!)
        RepairBarycenterParents(bodies);

        // Only synthesize any barycenter IDs that Spansh itself didn't already have real ScanBaryCentre records for
        var synthBarys = BarycenterSynthesizer.SynthesizeMissingBarycenters(canonicalName, sysId64, bodies, "Spansh_Synthesized");
        if (synthBarys.Count > 0)
        {
            bodies.AddRange(synthBarys);
            RepairBarycenterParents(bodies);
        }

        bodies.Sort((a, b) => a.BodyId.CompareTo(b.BodyId));

        var realBodies = bodies.Where(b => b.Category is "Star" or "Planet").ToList();
        int realCount = realBodies.Count;
        int effectiveBodyCount = Math.Max(bodyCount, realCount);
        bool isComplete = bodyCount > 0 && realCount >= bodyCount;

        var summary = new StarSystemSummary
        {
            SystemAddress = sysId64,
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
            BodyCount = effectiveBodyCount,
            ScannedBodyCount = realCount,
            IsHonked = bodyCount > 0,
            AllBodiesFound = isComplete,
            Visited = false,
            TotalEstimatedValue = realBodies.Sum(b => b.EstimatedCurrentValue),
            MaxPotentialValue = realBodies.Sum(b => b.EstimatedPotentialDssValue),
            TerraformableCount = realBodies.Count(b => !string.IsNullOrWhiteSpace(b.TerraformState)),
            UnmappedHighValueCount = realBodies.Count(b => b.IsHighValue && !b.IsMappedByCmdr),
            HasHighValueWorld = realBodies.Any(b => b.IsHighValue),
            StationCount = stations.Count(s => s.Category != "Carrier"),
            CarrierCount = stations.Count(s => s.Category == "Carrier"),
            HasCartographics = stations.Any(s => s.HasCartographics),
            SpanshStatus = isComplete ? "complete" : "partial",
            SpanshScannedBodies = realCount,
            SpanshBodyCount = effectiveBodyCount
        };

        var detail = new StarSystemDetail
        {
            System = summary,
            Bodies = bodies,
            Stations = stations
        };

        return (detail, isComplete, rawEpochByBodyId);
    }

    private double? ComputeDistanceFromShip(double x, double y, double z)
    {
        var snap = _db.GetCommanderSnapshot(false);
        if (!snap.CurrentSystemAddress.HasValue) return null;
        var shipPos = _db.GetSystemQuickInfo(snap.CurrentSystemAddress.Value);
        if (!shipPos.HasValue) return null;
        return Math.Sqrt(
            Math.Pow(x - shipPos.Value.X, 2) +
            Math.Pow(y - shipPos.Value.Y, 2) +
            Math.Pow(z - shipPos.Value.Z, 2));
    }

    /// <summary>
    /// Elite Dangerous's ScanBaryCentre event does not include a Parents array, so Spansh Barycentre
    /// objects arrive with ParentBodyId == null. Walk every child's Parents chain (e.g.
    /// [{"Null":55},{"Star":2},{"Null":1},{"Null":0}]) to attach each real Barycentre to its exact parent!
    /// </summary>
    private static bool RepairBarycenterParents(List<BodyRecord> bodies)
    {
        if (bodies.Count == 0) return false;
        var baryById = new Dictionary<int, BodyRecord>();
        foreach (var b in bodies)
        {
            if (b.Category == "Barycenter")
                baryById[b.BodyId] = b;
        }
        if (baryById.Count == 0) return false;

        bool changed = false;
        foreach (var b in bodies)
        {
            if (string.IsNullOrWhiteSpace(b.ParentsJson)) continue;
            try
            {
                using var doc = JsonDocument.Parse(b.ParentsJson);
                if (doc.RootElement.ValueKind != JsonValueKind.Array) continue;

                var chain = new List<(string Type, int Id, string Raw)>();
                foreach (var entry in doc.RootElement.EnumerateArray())
                {
                    if (entry.ValueKind != JsonValueKind.Object) continue;
                    foreach (var prop in entry.EnumerateObject())
                    {
                        if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetInt32(out var pid))
                        {
                            chain.Add((prop.Name, pid, entry.GetRawText()));
                        }
                        break;
                    }
                }

                for (int i = 0; i < chain.Count - 1; i++)
                {
                    var cur = chain[i];
                    var par = chain[i + 1];
                    if (baryById.TryGetValue(cur.Id, out var bary) && !bary.ParentBodyId.HasValue)
                    {
                        bary.ParentBodyId = par.Id;
                        bary.ParentType = par.Type;
                        bary.ParentsJson = "[" + string.Join(",", chain.Skip(i + 1).Select(x => x.Raw)) + "]";
                        changed = true;
                    }
                }
            }
            catch { }
        }
        return changed;
    }

    private static void ReformatDisplayNames(StarSystemDetail det, bool uppercaseSuffixes)
    {
        det.System.DisplayName = NameFormatter.FormatSystemName(det.System.Name, uppercaseSuffixes);
        foreach (var b in det.Bodies)
        {
            if (b.Category == "Barycenter") continue;
            b.DisplayName = NameFormatter.FormatFullBodyDisplayName(b.Name, det.System.Name, uppercaseSuffixes);
            b.DisplaySuffix = NameFormatter.ExtractBodySuffix(b.Name, det.System.Name, uppercaseSuffixes);
        }
    }

    private static string FormatSignalTypeName(string raw)
    {
        if (raw.Contains("Biological", StringComparison.OrdinalIgnoreCase)) return "Biological";
        if (raw.Contains("Geological", StringComparison.OrdinalIgnoreCase)) return "Geological";
        if (raw.Contains("Human", StringComparison.OrdinalIgnoreCase)) return "Human";
        if (raw.Contains("Thargoid", StringComparison.OrdinalIgnoreCase)) return "Thargoid";
        if (raw.Contains("Guardian", StringComparison.OrdinalIgnoreCase)) return "Guardian";
        if (raw.Contains("Mining", StringComparison.OrdinalIgnoreCase)) return "Mining";
        if (raw.Contains("Other", StringComparison.OrdinalIgnoreCase)) return "Other";
        return raw.Replace("$SAA_SignalType_", "").Replace(";", "").Trim();
    }

    private static int? ParseStarSubclass(string? spectralClass)
    {
        if (string.IsNullOrWhiteSpace(spectralClass)) return null;
        var m = MyRegex.Match(spectralClass);
        return m.Success && int.TryParse(m.Groups[1].Value, out var n) ? n : null;
    }

    private static string? NormalizeStarClass(string? rawSub, string? spectralClass)
    {
        if (string.IsNullOrWhiteSpace(rawSub)) return spectralClass;
        var s = rawSub.Trim();
        var l = s.ToLowerInvariant();

        if (l.Contains("supermassive")) return "SupermassiveBlackHole";
        if (l.Contains("black hole")) return "H";
        if (l.Contains("neutron")) return "N";
        if (l.Contains("herbig")) return "AeBe";
        if (l.Contains("t tauri")) return "TTS";
        if (l.Contains("wolf-rayet nc")) return "WNC";
        if (l.Contains("wolf-rayet n")) return "WN";
        if (l.Contains("wolf-rayet c")) return "WC";
        if (l.Contains("wolf-rayet o")) return "WO";
        if (l.Contains("wolf-rayet")) return "W";

        // White dwarfs: e.g. "White Dwarf (DA) Star" -> "DA"
        if (l.Contains("white dwarf"))
        {
            var m = MyRegex1.Match(s);
            if (m.Success) return m.Groups[1].Value;
            return "D";
        }

        // Carbon stars: e.g. "CN-type Star", "MS-type Star", "S-type Star"
        if (l.StartsWith("ms-type") || l == "ms") return "MS";
        if (l.StartsWith("s-type") || l == "s") return "S";
        if (l.StartsWith("cn-type") || l.StartsWith("cj-type") || l.StartsWith("chd-type") || l.StartsWith("ch-type") || l.StartsWith("cs-type") || l.StartsWith("c-type"))
        {
            var idx = s.IndexOf('-');
            return idx > 0 ? s[..idx] : "C";
        }

        if (l.Contains("m (red super giant)")) return "M_RedSuperGiant";
        if (l.Contains("m (red giant)")) return "M_RedGiant";
        if (l.Contains("k (yellow-orange giant)")) return "K_OrangeGiant";
        if (l.Contains("g (white-yellow super giant)")) return "G_WhiteYellowSuperGiant";
        if (l.Contains("f (white super giant)")) return "F_WhiteSuperGiant";
        if (l.Contains("a (blue-white super giant)")) return "A_BlueWhiteSuperGiant";
        if (l.Contains("b (blue-white super giant)")) return "B_BlueWhiteSuperGiant";

        // Standard main-sequence & brown dwarfs: "G (White-Yellow) Star", "L (Brown dwarf) Star", etc.
        var lead = MyRegex2.Match(s);
        if (lead.Success) return lead.Groups[1].Value;

        if (!string.IsNullOrWhiteSpace(spectralClass))
        {
            var sc = MyRegex3.Match(spectralClass.Trim());
            if (sc.Success) return sc.Groups[1].Value;
        }
        return s;
    }

    private static string? NormalizePlanetSubType(string? rawSub)
    {
        if (string.IsNullOrWhiteSpace(rawSub)) return null;
        var s = rawSub.Trim();
        return s switch
        {
            "Earth-like world" => "Earthlike body",
            "High metal content world" => "High metal content body",
            "Icy body" => "Icy body",
            "Rocky body" => "Rocky body",
            "Rocky Ice world" => "Rocky ice body",
            "Metal-rich body" => "Metal rich body",
            "Water world" => "Water world",
            "Water giant" => "Water giant",
            "Ammonia world" => "Ammonia world",
            "Class I gas giant" => "Sudarsky class I gas giant",
            "Class II gas giant" => "Sudarsky class II gas giant",
            "Class III gas giant" => "Sudarsky class III gas giant",
            "Class IV gas giant" => "Sudarsky class IV gas giant",
            "Class V gas giant" => "Sudarsky class V gas giant",
            "Gas giant with water-based life" => "Gas giant with water based life",
            "Gas giant with ammonia-based life" => "Gas giant with ammonia based life",
            "Helium-rich gas giant" => "Helium rich gas giant",
            "Helium gas giant" => "Helium gas giant",
            _ => s
        };
    }

    /// <summary>
    /// Fast (< 8 ms, 0 network) local SQLite spatial window query returning all indexed Spansh
    /// systems within radiusLy of (cx, cy, cz), automatically excluding anything outside range.
    /// </summary>
    public SpanshRadarSnapshot GetLocalRadarSnapshot(
        double cx,
        double cy,
        double cz,
        double radiusLy,
        bool uppercaseSuffixes = true,
        string? centerSystemName = null,
        int? totalInSphereOverride = null,
        bool? isSweepingOverride = null)
    {
        var r = Math.Clamp(radiusLy, 25.0, 1000.0);
        var (systems, total) = _db.QuerySpanshSectorWindow(cx, cy, cz, r, limit: SectorSweepMaxSystems, uppercaseSuffixes: uppercaseSuffixes);

        var history = LoadSweepHistory();
        var match = FindClosestSweepRecord(history, cx, cy, cz, r, maxDistLy: 100.0);

        bool sweepingHere;
        int? activeTotal;
        lock (_sweepLock)
        {
            var dActive = Math.Sqrt(
                Math.Pow(cx - _activeSweepX, 2) +
                Math.Pow(cy - _activeSweepY, 2) +
                Math.Pow(cz - _activeSweepZ, 2));
            sweepingHere = Volatile.Read(ref _isSweeping) == 1 && dActive < 5.0;
            activeTotal = sweepingHere ? _activeSweepTotalInSphere : null;
        }

        int? totalInSphere = totalInSphereOverride ?? activeTotal ?? match?.TotalInSphere;
        if (totalInSphere.HasValue && totalInSphere.Value < systems.Count)
            totalInSphere = systems.Count;

        return new SpanshRadarSnapshot
        {
            CenterX = cx,
            CenterY = cy,
            CenterZ = cz,
            CenterSystemName = centerSystemName ?? match?.SystemName,
            RadiusLy = r,
            TotalInSphere = totalInSphere,
            MaxSystemsCap = SectorSweepMaxSystems,
            TotalIndexedSystems = total,
            LastSweepAtUtc = match?.SweptAtUtc,
            IsSweeping = isSweepingOverride ?? sweepingHere,
            Systems = systems
        };
    }

    /// <summary>
    /// Returns true if (cx, cy, cz, radiusLy) already has a fresh sweep within 100 Ly covering this radius.
    /// </summary>
    public bool HasFreshSweepForRegion(double cx, double cy, double cz, double radiusLy)
    {
        var r = Math.Clamp(radiusLy, 25.0, 1000.0);
        var match = FindClosestSweepRecord(LoadSweepHistory(), cx, cy, cz, r, maxDistLy: 100.0);
        return match is not null &&
               match.RadiusLy >= r * 0.92 &&
               match.FetchedCount > 0 &&
               (DateTime.UtcNow - match.SweptAtUtc) <= TimeSpan.FromHours(24);
    }

    /// <summary>
    /// Starts a progressive concentric sonar sweep in the background (returning the immediate local snapshot)
    /// so HTTP callers and UI clicks never block while waves stream outward over SignalR.
    /// </summary>
    public SpanshRadarSnapshot StartProgressiveSweepInBackground(
        double cx,
        double cy,
        double cz,
        double radiusLy,
        bool force = false,
        string? centerSystemName = null)
    {
        var settings = _db.GetSettings();
        var r = Math.Clamp(radiusLy, 25.0, 1000.0);
        bool needsSweep = force || !HasFreshSweepForRegion(cx, cy, cz, r);

        if (!needsSweep)
        {
            // Cancel any unrelated previous sweep if user moved focus to an already-cached region
            CancelActiveSweepIfDifferentTarget(cx, cy, cz);
            var localSnap = GetLocalRadarSnapshot(cx, cy, cz, r, settings.UppercaseSuffixes, centerSystemName, isSweepingOverride: false);
            OnRadarUpdated?.Invoke(localSnap);
            return localSnap;
        }

        _ = Task.Run(() => EnsureSectorSweepAsync(cx, cy, cz, r, force: force, centerSystemName: centerSystemName));
        return GetLocalRadarSnapshot(cx, cy, cz, r, settings.UppercaseSuffixes, centerSystemName, isSweepingOverride: true);
    }

    private void CancelActiveSweepIfDifferentTarget(double cx, double cy, double cz)
    {
        lock (_sweepLock)
        {
            if (Volatile.Read(ref _isSweeping) == 0) return;
            var d = Math.Sqrt(
                Math.Pow(cx - _activeSweepX, 2) +
                Math.Pow(cy - _activeSweepY, 2) +
                Math.Pow(cz - _activeSweepZ, 2));
            if (d > 5.0)
            {
                Interlocked.Increment(ref _activeSweepGen);
                try { _activeSweepCts?.Cancel(); } catch { }
                Volatile.Write(ref _isSweeping, 0);
            }
        }
    }

    /// <summary>
    /// Progressive Concentric Sonar Sweeper: streams waves of up to 500 known systems outward from (cx, cy, cz)
    /// using distance-shell pagination (up to 5,000 stars max = 10 polite waves, spaced ~1.5s apart).
    /// Immediately cancels any prior in-flight sweep when centered on a new ship jump or past visited system,
    /// saves every wave to SQLite, and broadcasts live SpanshRadarUpdated snapshots wave-by-wave.
    /// </summary>
    public async Task<SpanshRadarSnapshot> EnsureSectorSweepAsync(
        double cx,
        double cy,
        double cz,
        double radiusLy,
        bool force = false,
        string? centerSystemName = null,
        CancellationToken ct = default)
    {
        var settings = _db.GetSettings();
        var r = Math.Clamp(radiusLy, 25.0, 1000.0);

        if (!force && HasFreshSweepForRegion(cx, cy, cz, r))
        {
            return GetLocalRadarSnapshot(cx, cy, cz, r, settings.UppercaseSuffixes, centerSystemName);
        }

        long myGen;
        CancellationTokenSource linkedCts;
        lock (_sweepLock)
        {
            // If an identical sweep is already actively running for this exact center & radius, let it finish!
            if (!force && Volatile.Read(ref _isSweeping) == 1)
            {
                var dSame = Math.Sqrt(
                    Math.Pow(cx - _activeSweepX, 2) +
                    Math.Pow(cy - _activeSweepY, 2) +
                    Math.Pow(cz - _activeSweepZ, 2));
                if (dSame < 5.0)
                {
                    return GetLocalRadarSnapshot(cx, cy, cz, r, settings.UppercaseSuffixes, centerSystemName, isSweepingOverride: true);
                }
            }

            try { _activeSweepCts?.Cancel(); } catch { }
            try { _activeSweepCts?.Dispose(); } catch { }

            _activeSweepCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            linkedCts = _activeSweepCts;
            myGen = Interlocked.Increment(ref _activeSweepGen);
            _activeSweepX = cx;
            _activeSweepY = cy;
            _activeSweepZ = cz;
            _activeSweepTotalInSphere = null;
            Volatile.Write(ref _isSweeping, 1);
        }

        var linkedCt = linkedCts.Token;
        int? totalInSphere = null;
        int totalFetched = 0;
        var seenIds = new HashSet<long>();
        double shellMin = 0.0;
        bool completedSuccessfully = false;

        try
        {
            // Immediately emit pulsing "sweeping" status with any already-cached stars in this sphere
            OnRadarUpdated?.Invoke(GetLocalRadarSnapshot(
                cx, cy, cz, r, settings.UppercaseSuffixes, centerSystemName,
                totalInSphereOverride: null, isSweepingOverride: true));

            const int maxWaves = SectorSweepMaxSystems / SectorSweepPageSize; // 10 waves max
            for (int wave = 0; wave < maxWaves; wave++)
            {
                if (linkedCt.IsCancellationRequested || Volatile.Read(ref _activeSweepGen) != myGen)
                    break;

                if (wave > 0)
                {
                    // Gentle inter-wave breathing room on top of SendPoliteAsync's 900ms spacing (~1.45s/wave)
                    await Task.Delay(550, linkedCt);
                    if (linkedCt.IsCancellationRequested || Volatile.Read(ref _activeSweepGen) != myGen)
                        break;
                }

                var payload = JsonSerializer.Serialize(new
                {
                    filters = new
                    {
                        distance = new { min = shellMin, max = r }
                    },
                    sort = new[]
                    {
                        new { distance = new { direction = "asc" } }
                    },
                    reference_coords = new { x = cx, y = cy, z = cz },
                    size = SectorSweepPageSize
                });

                using var resp = await SendPoliteAsync(() =>
                    new HttpRequestMessage(HttpMethod.Post, "https://spansh.co.uk/api/systems/search")
                    {
                        Content = new StringContent(payload, Encoding.UTF8, "application/json")
                    }, linkedCt);

                if (resp is null || !resp.IsSuccessStatusCode)
                    break;

                var json = await resp.Content.ReadAsStringAsync(linkedCt);
                using var doc = JsonDocument.Parse(json);

                // Wave 0 gives the authoritative total explored systems inside [0, r] from Spansh!
                if (wave == 0)
                {
                    var cnt = GetJsonInt(doc.RootElement, "count");
                    if (cnt.HasValue && cnt.Value >= 0)
                    {
                        totalInSphere = cnt.Value;
                        lock (_sweepLock)
                        {
                            if (Volatile.Read(ref _activeSweepGen) == myGen)
                                _activeSweepTotalInSphere = totalInSphere;
                        }
                    }
                }

                if (!doc.RootElement.TryGetProperty("results", out var arr) || arr.ValueKind != JsonValueKind.Array)
                    break;

                int rawCount = 0;
                int newInWave = 0;
                double waveMaxDist = shellMin;
                var batch = new List<SpanshSectorStarRecord>(SectorSweepPageSize);

                foreach (var el in arr.EnumerateArray())
                {
                    if (el.ValueKind != JsonValueKind.Object) continue;
                    rawCount++;

                    var id64 = GetJsonLong(el, "id64") ?? 0;
                    var sName = GetJsonString(el, "name");
                    var sx = GetJsonDouble(el, "x");
                    var sy = GetJsonDouble(el, "y");
                    var sz = GetJsonDouble(el, "z");
                    if (id64 <= 0 || string.IsNullOrWhiteSpace(sName) || !sx.HasValue || !sy.HasValue || !sz.HasValue)
                        continue;

                    var dist = Math.Sqrt(
                        Math.Pow(sx.Value - cx, 2) +
                        Math.Pow(sy.Value - cy, 2) +
                        Math.Pow(sz.Value - cz, 2));
                    if (dist > waveMaxDist) waveMaxDist = dist;

                    if (!seenIds.Add(id64))
                        continue;

                    newInWave++;
                    int bodyCount = GetJsonInt(el, "body_count") ?? 0;
                    int scannedBodies = 0;
                    string? mainStarClass = null;
                    if (el.TryGetProperty("bodies", out var bArr) && bArr.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var bEl in bArr.EnumerateArray())
                        {
                            var bType = GetJsonString(bEl, "type");
                            if (string.Equals(bType, "Star", StringComparison.OrdinalIgnoreCase) ||
                                string.Equals(bType, "Planet", StringComparison.OrdinalIgnoreCase))
                            {
                                scannedBodies++;
                            }
                            if (string.Equals(bType, "Star", StringComparison.OrdinalIgnoreCase))
                            {
                                bool isMain = bEl.TryGetProperty("is_main_star", out var msEl) && msEl.ValueKind == JsonValueKind.True;
                                if (isMain || mainStarClass is null)
                                {
                                    mainStarClass = NormalizeStarClass(GetJsonString(bEl, "subtype"), null) ?? mainStarClass;
                                }
                            }
                        }
                    }

                    long estVal = GetJsonLong(el, "estimated_mapping_value")
                        ?? GetJsonLong(el, "estimated_scan_value")
                        ?? 0;
                    bool complete = bodyCount > 0 && scannedBodies >= bodyCount;

                    batch.Add(new SpanshSectorStarRecord
                    {
                        SystemAddress = id64,
                        Name = sName,
                        X = sx.Value,
                        Y = sy.Value,
                        Z = sz.Value,
                        PrimaryStarClass = mainStarClass,
                        BodyCount = Math.Max(bodyCount, scannedBodies),
                        ScannedBodies = scannedBodies,
                        IsComplete = complete,
                        EstimatedValue = estVal
                    });
                }

                if (batch.Count > 0)
                {
                    await _db.UpsertSpanshSectorSystemsAsync(batch, linkedCt);
                }

                totalFetched += newInWave;
                completedSuccessfully = true;

                bool willStop =
                    rawCount < SectorSweepPageSize ||
                    newInWave == 0 ||
                    totalFetched >= SectorSweepMaxSystems ||
                    (totalInSphere.HasValue && totalFetched >= totalInSphere.Value) ||
                    waveMaxDist >= r - 0.001 ||
                    (wave > 0 && waveMaxDist <= shellMin + 0.0005) ||
                    wave + 1 >= maxWaves;

                if (Volatile.Read(ref _activeSweepGen) == myGen && !linkedCt.IsCancellationRequested)
                {
                    var waveSnap = GetLocalRadarSnapshot(
                        cx, cy, cz, r, settings.UppercaseSuffixes, centerSystemName,
                        totalInSphereOverride: totalInSphere,
                        isSweepingOverride: !willStop);
                    OnRadarUpdated?.Invoke(waveSnap);
                }

                if (willStop)
                    break;

                // Advance concentric shell outward with tiny 0.001 Ly overlap so boundary ties never slip through
                shellMin = Math.Max(0.0, waveMaxDist - 0.001);
            }

            if (completedSuccessfully && Volatile.Read(ref _activeSweepGen) == myGen && !linkedCt.IsCancellationRequested)
            {
                await RecordCompletedSweepAsync(new SectorSweepRecord
                {
                    X = cx,
                    Y = cy,
                    Z = cz,
                    SystemName = centerSystemName,
                    RadiusLy = r,
                    TotalInSphere = totalInSphere,
                    FetchedCount = Math.Max(1, totalFetched),
                    SweptAtUtc = DateTime.UtcNow
                }, CancellationToken.None);
            }
        }
        catch (OperationCanceledException)
        {
            // Superseded by a newer jump or selected system click — exit silently!
        }
        catch (Exception ex)
        {
            Console.WriteLine($"[Spansh] EnsureSectorSweepAsync error: {ex.Message}");
        }
        finally
        {
            bool stillActive = Volatile.Read(ref _activeSweepGen) == myGen;
            if (stillActive)
            {
                Volatile.Write(ref _isSweeping, 0);
            }
        }

        if (Volatile.Read(ref _activeSweepGen) == myGen)
        {
            var finalSnap = GetLocalRadarSnapshot(
                cx, cy, cz, r, settings.UppercaseSuffixes, centerSystemName,
                totalInSphereOverride: totalInSphere,
                isSweepingOverride: false);
            OnRadarUpdated?.Invoke(finalSnap);
            return finalSnap;
        }

        return GetLocalRadarSnapshot(cx, cy, cz, r, settings.UppercaseSuffixes, centerSystemName);
    }

    private List<SectorSweepRecord> LoadSweepHistory()
    {
        try
        {
            var list = _db.GetJsonBlob<List<SectorSweepRecord>>("spansh_sector_sweep_history");
            if (list is { Count: > 0 }) return list;

            // Graceful fallback from legacy single-record blob
            var legacy = _db.GetJsonBlob<SectorSweepRecord>("spansh_last_sector_sweep");
            return legacy is not null ? [legacy] : [];
        }
        catch
        {
            return [];
        }
    }

    private static SectorSweepRecord? FindClosestSweepRecord(
        List<SectorSweepRecord> history,
        double cx,
        double cy,
        double cz,
        double r,
        double maxDistLy)
    {
        SectorSweepRecord? best = null;
        double bestDist = maxDistLy;
        foreach (var rec in history)
        {
            var d = Math.Sqrt(
                Math.Pow(cx - rec.X, 2) +
                Math.Pow(cy - rec.Y, 2) +
                Math.Pow(cz - rec.Z, 2));
            if (d <= bestDist)
            {
                // Prefer records whose swept radius covers the requested radius
                if (best is null || (rec.RadiusLy >= r * 0.92 && best.RadiusLy < r * 0.92) || d < bestDist)
                {
                    best = rec;
                    bestDist = d;
                }
            }
        }
        return best;
    }

    private async Task RecordCompletedSweepAsync(SectorSweepRecord rec, CancellationToken ct)
    {
        try
        {
            var history = LoadSweepHistory();
            // Replace any older entry within 80 Ly so the region list stays compact
            history.RemoveAll(h =>
                Math.Sqrt(Math.Pow(h.X - rec.X, 2) + Math.Pow(h.Y - rec.Y, 2) + Math.Pow(h.Z - rec.Z, 2)) <= 80.0);
            history.Insert(0, rec);
            if (history.Count > SectorSweepMaxHistory)
                history.RemoveRange(SectorSweepMaxHistory, history.Count - SectorSweepMaxHistory);

            await _db.ExecuteWriteTransactionAsync((conn, tx) =>
                CartographyDatabase.SaveJsonBlob(conn, tx, "spansh_sector_sweep_history", history), ct);
        }
        catch { }
    }

    private Dictionary<long, DateTime> LoadSpanshCheckedMap()
    {
        try
        {
            return _db.GetJsonBlob<Dictionary<long, DateTime>>("spansh_gapfill_checked") ?? [];
        }
        catch
        {
            return [];
        }
    }

    private async Task SaveSpanshCheckedMapAsync(Dictionary<long, DateTime> map, CancellationToken ct)
    {
        try
        {
            await _db.ExecuteWriteTransactionAsync((conn, tx) =>
                CartographyDatabase.SaveJsonBlob(conn, tx, "spansh_gapfill_checked", map), ct);
        }
        catch { }
    }

    private static string? GetJsonString(JsonElement el, string prop)
        => el.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static int? GetJsonInt(JsonElement el, string prop)
        => el.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var i) ? i : null;

    private static long? GetJsonLong(JsonElement el, string prop)
        => el.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var l) ? l : null;

    private static double? GetJsonDouble(JsonElement el, string prop)
        => el.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetDouble(out var d) && double.IsFinite(d) ? d : null;

    public void Dispose()
    {
        try { _activeSweepCts?.Cancel(); } catch { }
        try { _activeSweepCts?.Dispose(); } catch { }
        _http.Dispose();
        _rateGate.Dispose();
    }

    [GeneratedRegex(@"(\d+)$")]
    private static partial Regex MyRegex { get; }

    [GeneratedRegex(@"\((D[A-Za-z]*)\)")]
    private static partial Regex MyRegex1 { get; }

    [GeneratedRegex(@"^([OBAFGKMLTY])\s*\(")]
    private static partial Regex MyRegex2 { get; }

    [GeneratedRegex(@"^([A-Za-z]+)")]
    private static partial Regex MyRegex3 { get; }
}
