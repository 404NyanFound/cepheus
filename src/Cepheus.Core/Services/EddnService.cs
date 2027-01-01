using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Cepheus.Core.Calculation;
using Cepheus.Core.Data;
using Cepheus.Core.Models;
using NetMQ;
using NetMQ.Sockets;

namespace Cepheus.Core.Services;

/// <summary>
/// Dual-mode EDDN (Elite Dangerous Data Network) service:
/// - Listens on tcp://eddn.edcd.io:9500 via ZeroMQ (NetMQ), selectively processing exploration/cartography
///   telemetry while immediately abandoning market/outfitting/shipyard/BGS noise.
/// - Transmits strictly LIVE, schema-sanitized exploration journal events to https://eddn.edcd.io:4430/upload/.
/// - Optionally triggers non-destructive real-time EDSM gap-filling when incomplete local systems are spotted.
/// </summary>
public sealed class EddnService : IDisposable
{
    private const string RelayEndpoint = "tcp://eddn.edcd.io:9500";
    private const string UploadEndpoint = "https://eddn.edcd.io:4430/upload/";

    private static readonly HashSet<string> ForbiddenPersonalKeys =
    [
        with(StringComparer.OrdinalIgnoreCase),
        "ActiveFine", "CockpitBreach", "BoostUsed", "FuelLevel", "FuelUsed", "JumpDist",
        "Latitude", "Longitude", "Wanted", "MyReputation", "SquadronFaction", "Happiest",
        "HomeSystem", "Multicrew", "OnFoot", "Taxi", "Dropship", "Factions", "SystemFaction"
    ];

    private readonly CartographyDatabase _db;
    private readonly EdsmService _edsm;
    private readonly HttpClient _http;
    private readonly Lock _stateLock = new();
    private readonly Queue<EddnBlip> _recentBlips = new();
    private readonly Queue<DateTime> _rxWindowUtc = new();
    private readonly Queue<DateTime> _txWindowUtc = new();
    private readonly HashSet<long> _gapFillAttempted = [];
    private CancellationTokenSource? _listenCts;
    private Task? _listenTask;

    private bool _listenerConnected;
    private string _statusMessage = "Standby";
    private long _rxTotal;
    private long _rxProcessed;
    private long _rxDropped;
    private long _txSent;
    private long _txErrors;
    private int _gapFillsCompleted;
    private DateTime? _lastRxAtUtc;
    private DateTime? _lastTxAtUtc;
    private string? _lastError;
    private DateTime _lastStatusEmitUtc = DateTime.MinValue;
    private DateTime _lastBlipEmitUtc = DateTime.MinValue;

    // Lightweight 3-second in-memory cache so high-rate EDDN packets (10-30/s) never hammer SQLite!
    private DateTime _contextCacheUtc = DateTime.MinValue;
    private AppSettings _cachedSettings = new();
    private (double X, double Y, double Z, double DistSol)? _cachedCmdrPos;
    private long? _cachedCurrentSystemAddress;
    private HashSet<long> _cachedIncompleteAddresses = [];
    private readonly HashSet<string> _selfUploaderIds = [with(StringComparer.OrdinalIgnoreCase)];
    private readonly Dictionary<long, DateTime> _recentSelfAddresses = [];
    private readonly Dictionary<string, DateTime> _recentSelfNames = [with(StringComparer.OrdinalIgnoreCase)];

    /// <summary>
    /// Records the local commander's own live jumps/scans so EDDN never triggers a self-echo proximity alert
    /// (even when running EDMC/EDDiscovery with an anonymized uploaderID alongside C.E.P.H.E.U.S.).
    /// </summary>
    public void RecordLocalPlayerActivity(long systemAddress, string? systemName, double? x = null, double? y = null, double? z = null)
    {
        var now = DateTime.UtcNow;
        lock (_stateLock)
        {
            _cachedCurrentSystemAddress = systemAddress;
            _recentSelfAddresses[systemAddress] = now;
            if (!string.IsNullOrWhiteSpace(systemName))
                _recentSelfNames[systemName] = now;

            if (x.HasValue && y.HasValue && z.HasValue)
            {
                var distSol = Math.Sqrt(x.Value * x.Value + y.Value * y.Value + z.Value * z.Value);
                _cachedCmdrPos = (x.Value, y.Value, z.Value, distSol);
            }

            // Prune entries older than 15 minutes
            foreach (var k in _recentSelfAddresses.Where(kv => (now - kv.Value).TotalMinutes > 15).Select(kv => kv.Key).ToList())
                _recentSelfAddresses.Remove(k);
            foreach (var k in _recentSelfNames.Where(kv => (now - kv.Value).TotalMinutes > 15).Select(kv => kv.Key).ToList())
                _recentSelfNames.Remove(k);
        }
    }

    private static string ComputeAnonUploaderId(string commanderName)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes($"CEPHEUS-EDDN:{commanderName}"));
        return Convert.ToHexString(hash)[..16];
    }

    private void RefreshCachedContextIfStale(DateTime now)
    {
        if ((now - _contextCacheUtc).TotalSeconds < 3.0)
            return;
        try
        {
            var settings = _db.GetSettings();
            var snap = _db.GetCommanderSnapshot(false);
            (double X, double Y, double Z, double DistSol)? pos = null;
            if (snap.CurrentSystemAddress.HasValue)
            {
                var info = _db.GetSystemQuickInfo(snap.CurrentSystemAddress.Value);
                if (info.HasValue)
                    pos = (info.Value.X, info.Value.Y, info.Value.Z, info.Value.DistanceFromSol);
            }
            var incomplete = settings.Eddn.AutoGapFillFromEdsm ? _db.GetIncompleteSystemAddresses() : [];

            lock (_stateLock)
            {
                _cachedSettings = settings;
                if (pos.HasValue) _cachedCmdrPos = pos;
                if (snap.CurrentSystemAddress.HasValue)
                {
                    _cachedCurrentSystemAddress = snap.CurrentSystemAddress.Value;
                    _recentSelfAddresses[snap.CurrentSystemAddress.Value] = now;
                }
                if (!string.IsNullOrWhiteSpace(snap.CurrentSystemName))
                    _recentSelfNames[snap.CurrentSystemName] = now;

                if (!string.IsNullOrWhiteSpace(snap.CommanderName))
                {
                    _selfUploaderIds.Add(snap.CommanderName);
                    _selfUploaderIds.Add(ComputeAnonUploaderId(snap.CommanderName));
                }
                if (!string.IsNullOrWhiteSpace(settings.Edsm.CommanderName))
                {
                    _selfUploaderIds.Add(settings.Edsm.CommanderName);
                    _selfUploaderIds.Add(ComputeAnonUploaderId(settings.Edsm.CommanderName));
                }

                _cachedIncompleteAddresses = incomplete;
                _contextCacheUtc = now;
            }
        }
        catch
        {
            _contextCacheUtc = now;
        }
    }

    private bool IsSelfEcho(string? uploaderId, long? sysAddr, string sysName, double? distFromCmdr, DateTime now)
    {
        lock (_stateLock)
        {
            if (!string.IsNullOrWhiteSpace(uploaderId) && _selfUploaderIds.Contains(uploaderId))
                return true;

            bool matchesRecentSelf =
                (sysAddr.HasValue && _cachedCurrentSystemAddress.HasValue && sysAddr.Value == _cachedCurrentSystemAddress.Value) ||
                (sysAddr.HasValue && _recentSelfAddresses.TryGetValue(sysAddr.Value, out var t1) && (now - t1).TotalMinutes <= 15) ||
                (!string.IsNullOrWhiteSpace(sysName) && _recentSelfNames.TryGetValue(sysName, out var t2) && (now - t2).TotalMinutes <= 15) ||
                (distFromCmdr.HasValue && distFromCmdr.Value < 0.5);

            if (matchesRecentSelf)
            {
                // Automatically learn our own EDMC/EDDiscovery hashed uploaderID for the rest of this session!
                if (!string.IsNullOrWhiteSpace(uploaderId))
                    _selfUploaderIds.Add(uploaderId);
                return true;
            }

            return false;
        }
    }

    public event Action<EddnStatusSnapshot>? OnStatusChanged;
    public event Action<EddnBlip>? OnBlipReceived;
    public event Action<LiveEventEnvelope>? OnLiveAlert;
    public event Action<TerminalCommand>? OnProximityCommand;
    public event Action? OnArchiveEnriched;
    public Func<bool>? IsInHyperspaceProvider { get; set; }

    public EddnService(CartographyDatabase db, EdsmService edsm, HttpClient? httpClient = null)
    {
        _db = db;
        _edsm = edsm;
        _http = httpClient ?? new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("CEPHEUS/2.0 (by 404NyanFound)");
    }

    public EddnStatusSnapshot GetStatusSnapshot()
    {
        var cfg = _db.GetSettings().Eddn;
        var now = DateTime.UtcNow;
        lock (_stateLock)
        {
            PruneRateWindowsLocked(now);
            int rxLast10s = _rxWindowUtc.Count(t => (now - t).TotalSeconds <= 10.0);
            double rxPerSec = Math.Round(rxLast10s / 10.0, 1);

            return new EddnStatusSnapshot
            {
                ListenerConnected = _listenerConnected,
                TransmitEnabled = cfg.TransmitEnabled,
                UseTestSchema = cfg.UseTestSchema,
                StatusMessage = _statusMessage,
                RxTotal = _rxTotal,
                RxProcessed = _rxProcessed,
                RxDropped = _rxDropped,
                RxPerSecond = rxPerSec,
                RxPerMinute = _rxWindowUtc.Count,
                TxSent = _txSent,
                TxPerMinute = _txWindowUtc.Count,
                TxErrors = _txErrors,
                GapFillsCompleted = _gapFillsCompleted,
                LastRxAtUtc = _lastRxAtUtc,
                LastTxAtUtc = _lastTxAtUtc,
                LastError = _lastError,
                RecentBlips = [.. _recentBlips.Reverse()]
            };
        }
    }

    private void PruneRateWindowsLocked(DateTime now)
    {
        while (_rxWindowUtc.Count > 0 && (now - _rxWindowUtc.Peek()).TotalSeconds > 60.0)
            _rxWindowUtc.Dequeue();
        while (_txWindowUtc.Count > 0 && (now - _txWindowUtc.Peek()).TotalSeconds > 60.0)
            _txWindowUtc.Dequeue();
    }

    public void Start()
    {
        Stop();
        var cfg = _db.GetSettings().Eddn;
        if (!cfg.ListenEnabled)
        {
            SetListenerState(false, cfg.TransmitEnabled ? "TX Ready (RX Off)" : "Disabled");
            return;
        }

        _listenCts = new CancellationTokenSource();
        var ct = _listenCts.Token;
        _listenTask = Task.Run(() => RunRelayListenerLoop(ct), ct);
    }

    public void Stop()
    {
        _listenCts?.Cancel();
        try { _listenTask?.Wait(TimeSpan.FromMilliseconds(900)); } catch { }
        _listenCts?.Dispose();
        _listenCts = null;
        _listenTask = null;
        SetListenerState(false, "Disconnected");
    }

    private void RunRelayListenerLoop(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                SetListenerState(false, "Connecting to EDDN relay...");
                using var sub = new SubscriberSocket();
                sub.Options.ReceiveHighWatermark = 256;
                sub.Options.Linger = TimeSpan.Zero;
                sub.Connect(RelayEndpoint);
                sub.SubscribeToAnyTopic();

                SetListenerState(true, "Streaming EDDN Relay");

                while (!ct.IsCancellationRequested)
                {
                    if (!sub.TryReceiveFrameBytes(TimeSpan.FromMilliseconds(400), out var compressed))
                    {
                        // Refresh decaying per-second/per-minute rates even during quiet lulls
                        EmitStatusIfIdleDecay();
                        continue;
                    }

                    ProcessCompressedFrame(compressed, ct);
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                lock (_stateLock) { _lastError = ex.Message; }
                SetListenerState(false, "Reconnecting to EDDN...");
                try { Task.Delay(4000, ct).Wait(ct); } catch { break; }
            }
        }

        SetListenerState(false, "Disconnected");
    }

    private void ProcessCompressedFrame(byte[] compressed, CancellationToken ct)
    {
        Interlocked.Increment(ref _rxTotal);

        string json;
        try
        {
            using var ms = new MemoryStream(compressed);
            using var zlib = new ZLibStream(ms, CompressionMode.Decompress);
            using var sr = new StreamReader(zlib, Encoding.UTF8);
            json = sr.ReadToEnd();
        }
        catch
        {
            Interlocked.Increment(ref _rxDropped);
            return;
        }

        // Fast pre-filter before full JSON DOM allocation: abandon market/outfitting/shipyard/BGS traffic immediately!
        bool isExplorationSchema =
            json.Contains("/schemas/journal/1", StringComparison.OrdinalIgnoreCase) ||
            json.Contains("/schemas/fssdiscoveryscan/1", StringComparison.OrdinalIgnoreCase) ||
            json.Contains("/schemas/fssallbodiesfound/1", StringComparison.OrdinalIgnoreCase) ||
            json.Contains("/schemas/fssbodysignals/1", StringComparison.OrdinalIgnoreCase) ||
            json.Contains("/schemas/scanbarycentre/1", StringComparison.OrdinalIgnoreCase);

        if (!isExplorationSchema)
        {
            Interlocked.Increment(ref _rxDropped);
            EmitStatusThrottled();
            return;
        }

        try
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            var schemaRef = root.TryGetProperty("$schemaRef", out var srp) ? srp.GetString() ?? "" : "";
            if (schemaRef.EndsWith("/test", StringComparison.OrdinalIgnoreCase))
            {
                Interlocked.Increment(ref _rxDropped);
                return;
            }

            if (!root.TryGetProperty("message", out var msg) || msg.ValueKind != JsonValueKind.Object)
            {
                Interlocked.Increment(ref _rxDropped);
                return;
            }

            var evName = msg.TryGetProperty("event", out var evp) ? evp.GetString() ?? "" : "";
            if (evName is not ("FSDJump" or "Location" or "CarrierJump" or "Scan" or "FSSDiscoveryScan" or "FSSAllBodiesFound" or "SAASignalsFound" or "FSSBodySignals" or "ScanBaryCentre"))
            {
                Interlocked.Increment(ref _rxDropped);
                EmitStatusThrottled();
                return;
            }

            var sysName = msg.TryGetProperty("StarSystem", out var ssp) ? ssp.GetString() : null;
            if (string.IsNullOrWhiteSpace(sysName))
            {
                sysName = msg.TryGetProperty("SystemName", out var snp) ? snp.GetString() : null;
            }
            if (string.IsNullOrWhiteSpace(sysName))
            {
                Interlocked.Increment(ref _rxDropped);
                return;
            }

            long? sysAddr = msg.TryGetProperty("SystemAddress", out var sap) && sap.TryGetInt64(out var sav) ? sav : null;
            string? uploaderId = root.TryGetProperty("header", out var hdr) && hdr.ValueKind == JsonValueKind.Object &&
                                 hdr.TryGetProperty("uploaderID", out var up) ? up.GetString() : null;
            double? x = null, y = null, z = null;
            if (msg.TryGetProperty("StarPos", out var sp) && sp.ValueKind == JsonValueKind.Array && sp.GetArrayLength() >= 3)
            {
                x = sp[0].GetDouble();
                y = sp[1].GetDouble();
                z = sp[2].GetDouble();
            }

            // Accepted exploration packet!
            Interlocked.Increment(ref _rxProcessed);
            var now = DateTime.UtcNow;
            lock (_stateLock)
            {
                _rxWindowUtc.Enqueue(now);
                PruneRateWindowsLocked(now);
            }

            string kind = "jump";
            string detail = evName;

            if (evName == "Scan")
            {
                var starType = msg.TryGetProperty("StarType", out var stp) ? stp.GetString() : null;
                var planetClass = msg.TryGetProperty("PlanetClass", out var pcp) ? pcp.GetString() : null;
                var terra = msg.TryGetProperty("TerraformState", out var tfp) ? tfp.GetString() : null;

                if (starType is "H" or "SupermassiveBlackHole" or "N" || (starType?.StartsWith('W') == true))
                {
                    kind = "exotic";
                    detail = starType == "H" || starType == "SupermassiveBlackHole" ? "Black Hole" : starType == "N" ? "Neutron Star" : $"Wolf-Rayet ({starType})";
                }
                else if (planetClass is "Earthlike body" or "Water world" or "Ammonia world" || !string.IsNullOrWhiteSpace(terra))
                {
                    kind = "highvalue";
                    detail = !string.IsNullOrWhiteSpace(terra) ? $"Terraformable {planetClass}" : (planetClass ?? "High-Value World");
                }
                else
                {
                    detail = planetClass ?? (starType is not null ? $"Class {starType} Star" : "Body Scan");
                }
            }
            else if (evName == "FSSDiscoveryScan")
            {
                var bc = msg.TryGetProperty("BodyCount", out var bcp) && bcp.TryGetInt32(out var bcv) ? bcv : 0;
                detail = bc > 0 ? $"Honk ({bc} bodies)" : "FSS Honk";
            }

            // Compute distance from CMDR using lightweight 3s in-memory cache (0 SQLite queries per packet!)
            RefreshCachedContextIfStale(now);
            double? distFromCmdr = null;
            AppSettings settings;
            (double X, double Y, double Z, double DistSol)? cmdrPos;
            HashSet<long> incompleteSet;
            lock (_stateLock)
            {
                settings = _cachedSettings;
                cmdrPos = _cachedCmdrPos;
                incompleteSet = _cachedIncompleteAddresses;
            }

            if (x.HasValue && y.HasValue && z.HasValue && cmdrPos.HasValue)
            {
                distFromCmdr = Math.Sqrt(
                    Math.Pow(x.Value - cmdrPos.Value.X, 2) +
                    Math.Pow(y.Value - cmdrPos.Value.Y, 2) +
                    Math.Pow(z.Value - cmdrPos.Value.Z, 2));
            }

            // Ignore our own EDDN echoes completely so jumping/scanning never triggers a false proximity alert!
            if (IsSelfEcho(uploaderId, sysAddr, sysName, distFromCmdr, now))
            {
                EmitStatusThrottled();
                return;
            }

            if (distFromCmdr.HasValue && cmdrPos.HasValue &&
                cmdrPos.Value.DistSol > 500 &&
                distFromCmdr.Value >= 0.5 &&
                distFromCmdr.Value <= settings.Eddn.NearbyAlertRadiusLy)
            {
                kind = "nearby";
            }

            // Passive live EDDN enrichment for incomplete local archive systems (0 EDSM tokens!):
            // - Scan / ScanBaryCentre / FSSDiscoveryScan / FSSBodySignals populate our local DB directly from the stream
            //   (synthesizing missing "Null" barycenters as needed) and emit a notable "archive_fill" blip.
            // - ONLY FSSAllBodiesFound triggers a single EDSM confirmation call for that specific system and emits "edsm_sync"!
            if (settings.Eddn.AutoGapFillFromEdsm &&
                sysAddr.HasValue && sysAddr.Value > 0 &&
                incompleteSet.Contains(sysAddr.Value))
            {
                if (evName is "Scan" or "ScanBaryCentre" or "FSSDiscoveryScan" or "FSSBodySignals" or "FSSAllBodiesFound")
                {
                    var rawMsg = msg.GetRawText();
                    var addrVal = sysAddr.Value;
                    var capturedDetail = detail;
                    var capturedX = x;
                    var capturedY = y;
                    var capturedZ = z;
                    _ = Task.Run(async () =>
                    {
                        try
                        {
                            var sysInfo = _db.GetSystemQuickInfo(addrVal);
                            double bx = capturedX ?? sysInfo?.X ?? 0;
                            double by = capturedY ?? sysInfo?.Y ?? 0;
                            double bz = capturedZ ?? sysInfo?.Z ?? 0;

                            bool changed = await IngestLiveEddnMessageAsync(evName, addrVal, sysName, rawMsg, ct);
                            if (changed)
                            {
                                Interlocked.Increment(ref _gapFillsCompleted);
                                EmitStatusImmediate();
                                OnArchiveEnriched?.Invoke();

                                if (evName != "FSSAllBodiesFound")
                                {
                                    EmitNotableArchiveBlip(
                                        sysName, bx, by, bz, evName,
                                        $"Archive Fill · {capturedDetail} (0 EDSM)",
                                        "archive_fill",
                                        DateTime.UtcNow);
                                }
                            }

                            if (evName == "FSSAllBodiesFound")
                            {
                                TryScheduleAllBodiesEdsmConfirm(addrVal, sysName, bx, by, bz, ct);
                            }
                        }
                        catch { }
                    }, ct);
                }
            }

            if (x.HasValue && y.HasValue && z.HasValue)
            {
                var blip = new EddnBlip
                {
                    Id = $"{now.Ticks}-{Random.Shared.Next(1000, 9999)}",
                    TimestampUtc = now,
                    SystemName = sysName,
                    X = x.Value,
                    Y = y.Value,
                    Z = z.Value,
                    EventType = evName,
                    Detail = detail,
                    Kind = kind,
                    DistanceFromCmdrLy = distFromCmdr.HasValue ? Math.Round(distFromCmdr.Value, 1) : null
                };

                bool shouldEmitBlip;
                lock (_stateLock)
                {
                    _lastRxAtUtc = now;
                    _recentBlips.Enqueue(blip);
                    while (_recentBlips.Count > 24) _recentBlips.Dequeue();

                    // Always emit exotic/highvalue/nearby immediately; throttle routine jumps to ~2.5/sec to avoid React churn
                    shouldEmitBlip = kind is "exotic" or "highvalue" or "nearby" || (now - _lastBlipEmitUtc).TotalMilliseconds >= 400;
                    if (shouldEmitBlip) _lastBlipEmitUtc = now;
                }

                if (shouldEmitBlip)
                    OnBlipReceived?.Invoke(blip);

                if (kind == "nearby" && distFromCmdr.HasValue)
                {
                    OnLiveAlert?.Invoke(new LiveEventEnvelope
                    {
                        Type = "EddnNearby",
                        SystemName = sysName,
                        DisplayName = sysName,
                        Title = "EDDN PROXIMITY ALERT // DEEP-SPACE CONTACT",
                        Subtitle = $"{detail} in {sysName} ({distFromCmdr.Value:F0} Ly from ship)",
                        Severity = "warning",
                        AudioKey = "proximity"
                    });

                    if (settings.AutoDirector.AutoZoomOnEddnProximity && IsInHyperspaceProvider?.Invoke() != true)
                    {
                        OnProximityCommand?.Invoke(new TerminalCommand
                        {
                            Action = "ProximityZoom",
                            SystemName = sysName,
                            Parameter = FormattableString.Invariant($"{x.Value:F2},{y.Value:F2},{z.Value:F2},{distFromCmdr.Value:F1}"),
                            Source = "auto_director"
                        });
                    }
                }
            }
            else
            {
                lock (_stateLock) { _lastRxAtUtc = now; }
            }

            EmitStatusThrottled();
        }
        catch
        {
            Interlocked.Increment(ref _rxDropped);
        }
    }

    /// <summary>
    /// Passively ingests live EDDN exploration telemetry directly into an existing incomplete local system
    /// with ZERO EDSM API requests, never overwriting the commander's own scans or First Discovery flags.
    /// Synthesizes any missing "Null" barycenter refs automatically so the 3D Orrery stays intact even when partial.
    /// </summary>
    public async Task<bool> IngestLiveEddnMessageAsync(
        string evName,
        long systemAddress,
        string systemName,
        string messageJson,
        CancellationToken ct = default)
    {
        var local = _db.GetSystemQuickInfo(systemAddress);
        if (!local.HasValue) return false;
        bool isIncomplete = !local.Value.AllBodiesFound && (local.Value.BodyCount == 0 || local.Value.ScannedBodyCount < local.Value.BodyCount);
        if (!isIncomplete) return false;

        using var doc = JsonDocument.Parse(messageJson);
        var msg = doc.RootElement;
        if (msg.ValueKind != JsonValueKind.Object) return false;

        bool changed = false;

        switch (evName)
        {
            case "FSSDiscoveryScan":
            {
                int? bc = GetJsonInt(msg, "BodyCount");
                int? nbc = GetJsonInt(msg, "NonBodyCount");
                if (bc.HasValue && bc.Value > local.Value.BodyCount)
                {
                    await _db.ExecuteWriteTransactionAsync((conn, tx) =>
                    {
                        CartographyDatabase.UpsertSystem(conn, tx, systemAddress, systemName, bodyCount: bc.Value, nonBodyCount: nbc);
                        CartographyDatabase.MarkAllBodiesFoundIfComplete(conn, tx, systemAddress, bc.Value);
                    }, ct);
                    changed = true;
                }
                break;
            }

            case "FSSAllBodiesFound":
            {
                int? count = GetJsonInt(msg, "Count");
                if (count.HasValue && count.Value > local.Value.BodyCount)
                {
                    await _db.ExecuteWriteTransactionAsync((conn, tx) =>
                    {
                        CartographyDatabase.UpsertSystem(conn, tx, systemAddress, systemName, bodyCount: count.Value);
                        CartographyDatabase.MarkAllBodiesFoundIfComplete(conn, tx, systemAddress, count.Value);
                    }, ct);
                    changed = true;
                }
                break;
            }

            case "ScanBaryCentre":
            {
                int? bodyId = GetJsonInt(msg, "BodyID");
                if (!bodyId.HasValue) break;

                var bary = new BodyRecord
                {
                    SystemAddress = systemAddress,
                    BodyId = bodyId.Value,
                    Name = $"{systemName} Barycenter #{bodyId.Value}",
                    Category = "Barycenter",
                    SubType = "Barycenter",
                    ScanType = "EDDN_Live",
                    SemiMajorAxis = GetJsonDouble(msg, "SemiMajorAxis"),
                    Eccentricity = GetJsonDouble(msg, "Eccentricity"),
                    OrbitalInclination = GetJsonDouble(msg, "OrbitalInclination"),
                    Periapsis = GetJsonDouble(msg, "Periapsis"),
                    OrbitalPeriod = GetJsonDouble(msg, "OrbitalPeriod"),
                    AscendingNode = GetJsonDouble(msg, "AscendingNode"),
                    MeanAnomaly = GetJsonDouble(msg, "MeanAnomaly"),
                    WasDiscovered = true
                };

                await _db.ExecuteWriteTransactionAsync((conn, tx) =>
                {
                    CartographyDatabase.UpsertBody(conn, tx, bary, hasDiscoveryFlags: false);
                }, ct);
                changed = true;
                break;
            }

            case "Scan":
            {
                int? bodyId = GetJsonInt(msg, "BodyID");
                if (!bodyId.HasValue) break;

                var existingDetail = _db.GetSystemDetail(systemAddress, false);
                var existingBodies = existingDetail?.Bodies.ToList() ?? [];
                // Never overwrite an already-scanned real body from the commander's own journal
                if (existingBodies.Any(b => b.BodyId == bodyId.Value && b.Category is "Star" or "Planet" && !string.IsNullOrWhiteSpace(b.SubType)))
                    break;

                var starType = GetJsonString(msg, "StarType");
                var planetClass = GetJsonString(msg, "PlanetClass");
                var category = !string.IsNullOrEmpty(starType) ? "Star"
                             : !string.IsNullOrEmpty(planetClass) ? "Planet"
                             : "Belt";
                if (category == "Belt") break;

                int? parentBodyId = null;
                string? parentType = null;
                string? parentsJson = null;
                if (msg.TryGetProperty("Parents", out var pArr) && pArr.ValueKind == JsonValueKind.Array && pArr.GetArrayLength() > 0)
                {
                    parentsJson = pArr.GetRawText();
                    var first = pArr[0];
                    if (first.ValueKind == JsonValueKind.Object)
                    {
                        foreach (var prop in first.EnumerateObject())
                        {
                            parentType = prop.Name;
                            if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetInt32(out var pid))
                                parentBodyId = pid;
                            break;
                        }
                    }
                }

                var terra = GetJsonString(msg, "TerraformState");
                if (string.Equals(terra, "Not terraformable", StringComparison.OrdinalIgnoreCase)) terra = null;

                var rec = new BodyRecord
                {
                    SystemAddress = systemAddress,
                    BodyId = bodyId.Value,
                    Name = GetJsonString(msg, "BodyName") ?? string.Empty,
                    Category = category,
                    SubType = starType ?? planetClass,
                    StarSubclass = GetJsonInt(msg, "Subclass"),
                    Luminosity = GetJsonString(msg, "Luminosity"),
                    ScanType = "EDDN_Live",
                    ParentBodyId = parentBodyId,
                    ParentType = parentType,
                    ParentsJson = parentsJson,
                    DistanceFromArrivalLS = GetJsonDouble(msg, "DistanceFromArrivalLS"),
                    Mass = category == "Star" ? GetJsonDouble(msg, "StellarMass") : GetJsonDouble(msg, "MassEM"),
                    Radius = GetJsonDouble(msg, "Radius"),
                    SurfaceGravity = GetJsonDouble(msg, "SurfaceGravity"),
                    SurfaceTemperature = GetJsonDouble(msg, "SurfaceTemperature"),
                    SurfacePressure = GetJsonDouble(msg, "SurfacePressure"),
                    Atmosphere = GetJsonString(msg, "Atmosphere"),
                    AtmosphereType = GetJsonString(msg, "AtmosphereType"),
                    AtmosphereCompositionJson = msg.TryGetProperty("AtmosphereComposition", out var ac) && ac.ValueKind is JsonValueKind.Array or JsonValueKind.Object ? ac.GetRawText() : null,
                    CompositionJson = msg.TryGetProperty("Composition", out var cmp) && cmp.ValueKind is JsonValueKind.Array or JsonValueKind.Object ? cmp.GetRawText() : null,
                    Volcanism = GetJsonString(msg, "Volcanism"),
                    ReserveLevel = GetJsonString(msg, "ReserveLevel"),
                    TerraformState = terra,
                    Landable = GetJsonBool(msg, "Landable"),
                    TidalLock = GetJsonBool(msg, "TidalLock"),
                    AgeMY = GetJsonDouble(msg, "Age_MY"),
                    AbsoluteMagnitude = GetJsonDouble(msg, "AbsoluteMagnitude"),
                    SemiMajorAxis = GetJsonDouble(msg, "SemiMajorAxis"),
                    Eccentricity = GetJsonDouble(msg, "Eccentricity"),
                    OrbitalInclination = GetJsonDouble(msg, "OrbitalInclination"),
                    Periapsis = GetJsonDouble(msg, "Periapsis"),
                    OrbitalPeriod = GetJsonDouble(msg, "OrbitalPeriod"),
                    AscendingNode = GetJsonDouble(msg, "AscendingNode"),
                    MeanAnomaly = GetJsonDouble(msg, "MeanAnomaly"),
                    RotationPeriod = GetJsonDouble(msg, "RotationPeriod"),
                    AxialTilt = GetJsonDouble(msg, "AxialTilt"),
                    WasDiscovered = true,
                    FirstDiscoveredByCmdr = false
                };

                if (msg.TryGetProperty("Rings", out var rArr) && rArr.ValueKind == JsonValueKind.Array)
                {
                    foreach (var rEl in rArr.EnumerateArray())
                    {
                        if (rEl.ValueKind != JsonValueKind.Object) continue;
                        var rName = GetJsonString(rEl, "Name");
                        if (string.IsNullOrWhiteSpace(rName)) continue;
                        rec.Rings.Add(new BodyRingRecord
                        {
                            Name = rName,
                            RingClass = GetJsonString(rEl, "RingClass") ?? "",
                            MassMT = GetJsonDouble(rEl, "MassMT") ?? 0,
                            InnerRad = GetJsonDouble(rEl, "InnerRad") ?? 0,
                            OuterRad = GetJsonDouble(rEl, "OuterRad") ?? 0
                        });
                    }
                }

                if (msg.TryGetProperty("Materials", out var mArr) && mArr.ValueKind == JsonValueKind.Array)
                {
                    foreach (var mEl in mArr.EnumerateArray())
                    {
                        if (mEl.ValueKind != JsonValueKind.Object) continue;
                        var mName = GetJsonString(mEl, "Name");
                        var mPct = GetJsonDouble(mEl, "Percent");
                        if (!string.IsNullOrWhiteSpace(mName) && mPct.HasValue)
                            rec.Materials.Add(new BodyMaterialRecord { Name = mName, Percent = mPct.Value });
                    }
                }

                // Synthesize any missing "Null" barycenters referenced by this EDDN body's parent chain
                existingBodies.RemoveAll(b => b.BodyId == rec.BodyId);
                existingBodies.Add(rec);
                var synthesizedBarycenters = BarycenterSynthesizer.SynthesizeMissingBarycenters(
                    systemName, systemAddress, existingBodies, "EDDN_Synthesized");

                await _db.ExecuteWriteTransactionAsync((conn, tx) =>
                {
                    foreach (var b in synthesizedBarycenters)
                        CartographyDatabase.UpsertBody(conn, tx, b, hasDiscoveryFlags: false);
                    CartographyDatabase.UpsertBody(conn, tx, rec, hasDiscoveryFlags: false);
                    CartographyDatabase.RecalculateSystemTotals(conn, tx, systemAddress);
                    CartographyDatabase.MarkAllBodiesFoundIfComplete(conn, tx, systemAddress);
                }, ct);
                changed = true;
                break;
            }

            case "FSSBodySignals":
            {
                int? bodyId = GetJsonInt(msg, "BodyID");
                if (!bodyId.HasValue) break;
                if (!msg.TryGetProperty("Signals", out var sigArr) || sigArr.ValueKind != JsonValueKind.Array) break;

                var signals = new List<BodySignalRecord>();
                foreach (var sEl in sigArr.EnumerateArray())
                {
                    if (sEl.ValueKind != JsonValueKind.Object) continue;
                    var sType = GetJsonString(sEl, "Type") ?? "";
                    var sLoc = GetJsonString(sEl, "Type_Localised") ?? sType;
                    var cnt = GetJsonInt(sEl, "Count") ?? 0;
                    if (!string.IsNullOrWhiteSpace(sType) && cnt > 0)
                        signals.Add(new BodySignalRecord { Source = "FSS", SignalType = sType, LocalizedName = sLoc, Count = cnt });
                }

                if (signals.Count > 0)
                {
                    await _db.ExecuteWriteTransactionAsync((conn, tx) =>
                    {
                        using var find = conn.CreateCommand();
                        find.Transaction = tx;
                        find.CommandText = "SELECT Id FROM Bodies WHERE SystemAddress = $addr AND BodyId = $bid LIMIT 1;";
                        find.Parameters.AddWithValue("$addr", systemAddress);
                        find.Parameters.AddWithValue("$bid", bodyId.Value);
                        var rowObj = find.ExecuteScalar();
                        if (rowObj is long rowId)
                        {
                            foreach (var sig in signals)
                                CartographyDatabase.UpsertBodySignal(conn, tx, rowId, sig);
                            changed = true;
                        }
                    }, ct);
                }
                break;
            }
        }

        return changed;
    }

    private void EmitNotableArchiveBlip(
        string systemName,
        double x,
        double y,
        double z,
        string eventType,
        string detail,
        string kind,
        DateTime now)
    {
        double? distFromCmdr = null;
        lock (_stateLock)
        {
            if (_cachedCmdrPos.HasValue)
            {
                distFromCmdr = Math.Sqrt(
                    Math.Pow(x - _cachedCmdrPos.Value.X, 2) +
                    Math.Pow(y - _cachedCmdrPos.Value.Y, 2) +
                    Math.Pow(z - _cachedCmdrPos.Value.Z, 2));
            }
        }

        var blip = new EddnBlip
        {
            Id = $"{now.Ticks}-{Random.Shared.Next(1000, 9999)}",
            TimestampUtc = now,
            SystemName = systemName,
            X = x,
            Y = y,
            Z = z,
            EventType = eventType,
            Detail = detail,
            Kind = kind,
            DistanceFromCmdrLy = distFromCmdr.HasValue ? Math.Round(distFromCmdr.Value, 1) : null
        };

        lock (_stateLock)
        {
            _lastRxAtUtc = now;
            _recentBlips.Enqueue(blip);
            while (_recentBlips.Count > 24) _recentBlips.Dequeue();
        }

        OnBlipReceived?.Invoke(blip);
    }

    private void TryScheduleAllBodiesEdsmConfirm(long systemAddress, string systemName, double x, double y, double z, CancellationToken ct)
    {
        lock (_gapFillAttempted)
        {
            if (!_gapFillAttempted.Add(systemAddress))
                return;
        }

        EmitNotableArchiveBlip(
            systemName, x, y, z, "FSSAllBodiesFound",
            "All Bodies Found → EDSM Sync Queued",
            "edsm_sync",
            DateTime.UtcNow);

        _ = Task.Run(async () =>
        {
            try
            {
                // Give EDSM 5s to ingest the CMDR's AllBodiesFound upload before confirming & completing the system
                await Task.Delay(TimeSpan.FromSeconds(5), ct);

                var local = _db.GetSystemQuickInfo(systemAddress);
                if (!local.HasValue) return;
                bool isIncomplete = !local.Value.AllBodiesFound && (local.Value.BodyCount == 0 || local.Value.ScannedBodyCount < local.Value.BodyCount);
                if (!isIncomplete) return;

                var filled = await _edsm.GapFillSingleSystemAsync(
                    systemName,
                    systemAddress,
                    reason: $"EDDN AllBodiesFound: {systemName}",
                    ct: ct);
                if (filled)
                {
                    Interlocked.Increment(ref _gapFillsCompleted);
                    EmitStatusImmediate();
                    OnArchiveEnriched?.Invoke();
                    EmitNotableArchiveBlip(
                        systemName, local.Value.X, local.Value.Y, local.Value.Z, "EDSMGapFill",
                        "EDSM Gap-Fill Complete",
                        "edsm_sync",
                        DateTime.UtcNow);
                }
            }
            catch { }
        }, ct);
    }

    private static double? GetJsonDouble(JsonElement el, string prop) =>
        el.TryGetProperty(prop, out var p) && p.ValueKind == JsonValueKind.Number && p.TryGetDouble(out var v) ? v : null;

    private static int? GetJsonInt(JsonElement el, string prop) =>
        el.TryGetProperty(prop, out var p) && p.ValueKind == JsonValueKind.Number && p.TryGetInt32(out var v) ? v : null;

    private static bool? GetJsonBool(JsonElement el, string prop) =>
        el.TryGetProperty(prop, out var p) && p.ValueKind is JsonValueKind.True or JsonValueKind.False ? p.GetBoolean() : null;

    private static string? GetJsonString(JsonElement el, string prop) =>
        el.TryGetProperty(prop, out var p) && p.ValueKind == JsonValueKind.String ? p.GetString() : null;

    /// <summary>
    /// Transmits a single LIVE Elite Dangerous exploration journal event to EDDN
    /// following strict EDDN schema sanitization rules. Never call for historical/bulk log imports!
    /// </summary>
    public async Task<bool> TransmitLiveJournalEventAsync(
        string rawLine,
        long? fallbackSystemAddress,
        string? fallbackSystemName,
        double[]? fallbackStarPos,
        CancellationToken ct = default)
    {
        var settings = _db.GetSettings();
        if (!settings.Eddn.TransmitEnabled || string.IsNullOrWhiteSpace(rawLine))
            return false;

        JsonNode? parsed;
        try { parsed = JsonNode.Parse(rawLine); } catch { return false; }
        if (parsed is not JsonObject msgObj) return false;

        var evName = msgObj["event"]?.GetValue<string>();
        if (string.IsNullOrWhiteSpace(evName)) return false;

        // HARD EDDN POLICY GUARD: Never transmit historical/rebuilt events older than 5 minutes!
        var tsRaw = msgObj["timestamp"]?.GetValue<string>();
        if (string.IsNullOrWhiteSpace(tsRaw) ||
            !DateTime.TryParse(tsRaw, null, System.Globalization.DateTimeStyles.RoundtripKind, out var evUtc) ||
            Math.Abs((DateTime.UtcNow - evUtc.ToUniversalTime()).TotalMinutes) > 5.0)
        {
            return false;
        }

        string? schemaBase = evName switch
        {
            "FSDJump" or "Location" or "CarrierJump" or "Scan" or "SAASignalsFound" => "https://eddn.edcd.io/schemas/journal/1",
            "FSSDiscoveryScan" => "https://eddn.edcd.io/schemas/fssdiscoveryscan/1",
            "FSSAllBodiesFound" => "https://eddn.edcd.io/schemas/fssallbodiesfound/1",
            "FSSBodySignals" => "https://eddn.edcd.io/schemas/fssbodysignals/1",
            "ScanBaryCentre" => "https://eddn.edcd.io/schemas/scanbarycentre/1",
            _ => null
        };
        if (schemaBase is null) return false;

        // Sanitize personal and localised fields strictly per EDDN Developer Docs
        SanitizeMessageForEddn(msgObj);

        // Attach required galactic coordinates/address context if missing on the raw event
        if (fallbackSystemAddress.HasValue && msgObj["SystemAddress"] is null)
            msgObj["SystemAddress"] = fallbackSystemAddress.Value;
        if (!string.IsNullOrWhiteSpace(fallbackSystemName) && msgObj["StarSystem"] is null && evName is not "FSSDiscoveryScan" and not "FSSAllBodiesFound")
            msgObj["StarSystem"] = fallbackSystemName;
        if (fallbackStarPos is { Length: >= 3 } && msgObj["StarPos"] is null && schemaBase.EndsWith("/journal/1", StringComparison.Ordinal))
            msgObj["StarPos"] = new JsonArray(fallbackStarPos[0], fallbackStarPos[1], fallbackStarPos[2]);

        if (schemaBase.EndsWith("/journal/1", StringComparison.Ordinal))
        {
            msgObj["horizons"] ??= true;
            msgObj["odyssey"] ??= true;
        }

        var schemaRef = settings.Eddn.UseTestSchema ? $"{schemaBase}/test" : schemaBase;
        var cmdr = _db.GetCommanderSnapshot(false).CommanderName;
        if (string.IsNullOrWhiteSpace(cmdr)) cmdr = "404NyanFound";
        var uploaderId = settings.Eddn.AnonymizeUploaderId
            ? Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes($"CEPHEUS:{cmdr}")))[..16]
            : cmdr;

        var gvBlob = _db.GetJsonBlob<Dictionary<string, string>>("game_version");
        var gameVersion = gvBlob is not null && gvBlob.TryGetValue("gameVersion", out var v) && !string.IsNullOrWhiteSpace(v) ? v : "4.0.0.1800";
        var gameBuild = gvBlob is not null && gvBlob.TryGetValue("gameBuild", out var b) && !string.IsNullOrWhiteSpace(b) ? b : "r300000/r0";

        var envelope = new JsonObject
        {
            ["$schemaRef"] = schemaRef,
            ["header"] = new JsonObject
            {
                ["uploaderID"] = uploaderId,
                ["softwareName"] = "C.E.P.H.E.U.S.",
                ["softwareVersion"] = "2.0.0",
                ["gameversion"] = gameVersion,
                ["gamebuild"] = gameBuild
            },
            ["message"] = msgObj
        };

        try
        {
            var payload = envelope.ToJsonString();
            using var content = new StringContent(payload, Encoding.UTF8, "application/json");
            using var resp = await _http.PostAsync(UploadEndpoint, content, ct);
            if (resp.IsSuccessStatusCode)
            {
                Interlocked.Increment(ref _txSent);
                var now = DateTime.UtcNow;
                lock (_stateLock)
                {
                    _lastTxAtUtc = now;
                    _txWindowUtc.Enqueue(now);
                    PruneRateWindowsLocked(now);
                    _lastError = null;
                }
                EmitStatusImmediate();
                return true;
            }
            else
            {
                var err = await resp.Content.ReadAsStringAsync(ct);
                Interlocked.Increment(ref _txErrors);
                lock (_stateLock) { _lastError = $"TX HTTP {(int)resp.StatusCode}: {err}"; }
                EmitStatusImmediate();
                return false;
            }
        }
        catch (Exception ex)
        {
            Interlocked.Increment(ref _txErrors);
            lock (_stateLock) { _lastError = $"TX Error: {ex.Message}"; }
            EmitStatusImmediate();
            return false;
        }
    }

    private static void SanitizeMessageForEddn(JsonObject obj)
    {
        var keysToRemove = new List<string>();
        foreach (var kv in obj)
        {
            if (kv.Key.EndsWith("_Localised", StringComparison.OrdinalIgnoreCase) ||
                ForbiddenPersonalKeys.Contains(kv.Key))
            {
                keysToRemove.Add(kv.Key);
            }
            else if (kv.Value is JsonObject childObj)
            {
                SanitizeMessageForEddn(childObj);
            }
            else if (kv.Value is JsonArray arr)
            {
                foreach (var item in arr)
                {
                    if (item is JsonObject arrObj)
                        SanitizeMessageForEddn(arrObj);
                }
            }
        }

        foreach (var k in keysToRemove)
            obj.Remove(k);
    }

    private void SetListenerState(bool connected, string message)
    {
        lock (_stateLock)
        {
            _listenerConnected = connected;
            _statusMessage = message;
        }
        EmitStatusImmediate();
    }

    private void EmitStatusThrottled()
    {
        var now = DateTime.UtcNow;
        lock (_stateLock)
        {
            if ((now - _lastStatusEmitUtc).TotalMilliseconds < 1200)
                return;
            _lastStatusEmitUtc = now;
        }
        OnStatusChanged?.Invoke(GetStatusSnapshot());
    }

    private void EmitStatusIfIdleDecay()
    {
        var now = DateTime.UtcNow;
        lock (_stateLock)
        {
            if ((now - _lastStatusEmitUtc).TotalSeconds < 2.5)
                return;
            if (_rxWindowUtc.Count == 0 && _txWindowUtc.Count == 0)
                return;
            _lastStatusEmitUtc = now;
        }
        OnStatusChanged?.Invoke(GetStatusSnapshot());
    }

    private void EmitStatusImmediate()
    {
        lock (_stateLock) { _lastStatusEmitUtc = DateTime.UtcNow; }
        OnStatusChanged?.Invoke(GetStatusSnapshot());
    }

    public void Dispose()
    {
        Stop();
        _http.Dispose();
    }
}
