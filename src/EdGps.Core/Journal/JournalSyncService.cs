using System.Text;
using System.Text.Json;
using EdGps.Core.Data;
using EdGps.Core.Formatting;
using EdGps.Core.Models;

namespace EdGps.Core.Journal;

/// <summary>
/// Manages incremental bulk journal log import, live tailing with safe newline-aligned byte offsets,
/// and live NavRoute.json synchronization.
/// </summary>
public sealed class JournalSyncService : IDisposable
{
    private readonly CartographyDatabase _db;
    private readonly JournalEventProcessor _processor = new();
    private readonly SemaphoreSlim _importLock = new(1, 1);
    private int _importDepth;
    private CancellationTokenSource? _watchCts;
    private Task? _watchTask;

    private static readonly JsonSerializerOptions JsonOpts = new(JsonSerializerDefaults.Web);

    public bool IsImporting => Volatile.Read(ref _importDepth) > 0;
    public ImportProgress CurrentProgress { get; private set; } = new();
    public JournalEventProcessor Processor => _processor;

    public event Action<LiveEventEnvelope>? OnLiveEvent;
    public event Action<TerminalCommand>? OnTerminalCommand;
    public event Action<ImportProgress>? OnImportProgress;
    public event Action<List<NavRouteWaypoint>>? OnNavRouteUpdated;
    public event Action<ShipTelemetryBundle>? OnShipTelemetryUpdated;
    public event Action? OnEdsmUplinkFlushRequested;
    public event Action? OnEdsmRealtimeEventQueued;
    public event Action<string, long?>? OnLiveRawLineProcessed;
    public event Action<long, string, double, double, double, string>? OnSystemArrivedLive;

    private LiveShipStatus _liveStatus = new();
    private CargoSnapshot _cargo = new();
    private int _prevGuiFocus = -1;
    private long? _prevDestinationSystem;
    private int? _prevDestinationBody;
    private long? _shipOriginSystemAddress;
    private int? _shipOriginBodyId;
    private int? _activeDssBodyId;
    private bool _wasGameOnline;
    private bool _wasSurfaceEngaged;
    private bool _wasScoopingFuel;
    private string _lastStatusJson = string.Empty;
    private string _lastCargoJson = string.Empty;
    private string _lastNavRouteJson = string.Empty;

    public ShipTelemetryBundle GetShipTelemetryBundle() => new()
    {
        LiveStatus = _liveStatus,
        Loadout = _db.GetJsonBlob<ShipLoadoutSnapshot>("ship_loadout"),
        Cargo = _cargo,
        CareerStats = _db.GetJsonBlob<CommanderCareerStats>("career_stats")
    };

    public async Task<ImportProgress> ImportDirectoryAsync(string directoryPath, CancellationToken ct = default)
    {
        Interlocked.Increment(ref _importDepth);
        bool lockAcquired = false;
        try
        {
            await _importLock.WaitAsync(ct);
            lockAcquired = true;
            var settings = _db.GetSettings();
            if (string.IsNullOrWhiteSpace(directoryPath) || !Directory.Exists(directoryPath))
                return new ImportProgress { IsImporting = false };

            var files = new DirectoryInfo(directoryPath)
                .GetFiles("Journal.*.log")
                .OrderBy(f => f.LastWriteTimeUtc)
                .ThenBy(f => f.Name, StringComparer.OrdinalIgnoreCase)
                .ToList();

            var progress = new ImportProgress { IsImporting = true, TotalFiles = files.Count };
            CurrentProgress = progress;
            OnImportProgress?.Invoke(progress);

            int totalEvents = 0;
            foreach (var file in files)
            {
                ct.ThrowIfCancellationRequested();
                progress.CurrentFile = file.Name;
                OnImportProgress?.Invoke(progress);

                var (lines, _) = ReadCompleteLinesFromOffset(file.FullName, 0);
                if (lines.Count > 0)
                {
                    await _db.ExecuteWriteTransactionAsync((conn, tx) =>
                    {
                        foreach (var line in lines)
                        {
                            _processor.ProcessLine(conn, tx, line, isLive: false, settings);
                            totalEvents++;
                        }
                    }, ct);
                }

                progress.ProcessedFiles++;
                progress.EventsProcessed = totalEvents;
                OnImportProgress?.Invoke(progress);
            }

            var stats = _db.GetStats();
            progress.SystemsImported = stats.TotalSystems;
            progress.BodiesImported = stats.TotalBodies;
            progress.IsImporting = false;
            CurrentProgress = progress;
            OnImportProgress?.Invoke(progress);
            return progress;
        }
        finally
        {
            Interlocked.Decrement(ref _importDepth);
            if (lockAcquired) _importLock.Release();
        }
    }

    public JournalSyncService(CartographyDatabase db)
    {
        _db = db;
    }

    public async Task<ImportProgress> ImportAllLogsAsync(bool forceRebuild = false, CancellationToken ct = default)
    {
        Interlocked.Increment(ref _importDepth);
        bool lockAcquired = false;
        try
        {
            await _importLock.WaitAsync(ct);
            lockAcquired = true;
            Dictionary<long, string>? preservedNotes = null;
            if (forceRebuild)
                preservedNotes = await _db.ResetCartographyDataAsync(ct);

            var settings = _db.GetSettings();
            var dir = settings.JournalPath;
            if (string.IsNullOrWhiteSpace(dir) || !Directory.Exists(dir))
            {
                CurrentProgress = new ImportProgress { IsImporting = false };
                return CurrentProgress;
            }

            var files = new DirectoryInfo(dir)
                .GetFiles("Journal.*.log")
                .OrderBy(f => f.LastWriteTimeUtc)
                .ThenBy(f => f.Name, StringComparer.OrdinalIgnoreCase)
                .ToList();

            var progress = new ImportProgress
            {
                IsImporting = true,
                TotalFiles = files.Count
            };
            CurrentProgress = progress;
            OnImportProgress?.Invoke(progress);

            int totalEvents = 0;

            for (int fi = 0; fi < files.Count; fi++)
            {
                var file = files[fi];
                bool isRecentFile = fi >= files.Count - 2;
                ct.ThrowIfCancellationRequested();
                progress.CurrentFile = file.Name;
                OnImportProgress?.Invoke(progress);

                var saved = _db.GetImportedLogState(file.Name);
                long startOffset = saved?.LastByteOffset ?? 0;
                int prevEvents = saved?.EventsProcessed ?? 0;

                if (!isRecentFile && file.Length <= startOffset)
                {
                    progress.ProcessedFiles++;
                    OnImportProgress?.Invoke(progress);
                    continue;
                }

                var (lines, newOffset) = ReadCompleteLinesFromOffset(file.FullName, startOffset);
                if (lines.Count > 0)
                {
                    await _db.ExecuteWriteTransactionAsync((conn, tx) =>
                    {
                        foreach (var line in lines)
                        {
                            _processor.ProcessLine(conn, tx, line, isLive: false, settings);
                            totalEvents++;
                        }

                        CartographyDatabase.SaveImportedLogState(
                            conn, tx, file.Name, newOffset, Math.Max(file.Length, newOffset), DateTime.UtcNow, prevEvents + lines.Count);
                    }, ct);
                }

                progress.ProcessedFiles++;
                progress.EventsProcessed = totalEvents;
                OnImportProgress?.Invoke(progress);
            }

            if (preservedNotes is { Count: > 0 })
                await _db.RestoreSystemNotesAsync(preservedNotes, ct);

            // Strictly local-only post-import refresh: NEVER emit live nav/EDSM/telemetry events during rebuild!
            await RefreshNavRouteAsync(ct, suppressEvent: true);
            await RefreshStatusAndCargoAsync(ct, suppressEvent: true);
            _processor.SyncFromState(_db.GetCommanderSnapshot(false));

            var stats = _db.GetStats();
            progress.SystemsImported = stats.TotalSystems;
            progress.BodiesImported = stats.TotalBodies;
            progress.IsImporting = false;
            CurrentProgress = progress;
            OnImportProgress?.Invoke(progress);
            return progress;
        }
        finally
        {
            Interlocked.Decrement(ref _importDepth);
            if (lockAcquired) _importLock.Release();
        }
    }

    public async Task<List<NavRouteWaypoint>> RefreshNavRouteAsync(CancellationToken ct = default, bool suppressEvent = false)
    {
        var settings = _db.GetSettings();
        var navPath = Path.Combine(settings.JournalPath ?? string.Empty, "NavRoute.json");
        var waypoints = new List<NavRouteWaypoint>();

        if (!File.Exists(navPath))
            return waypoints;

        try
        {
            using var fs = new FileStream(navPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            using var sr = new StreamReader(fs, Encoding.UTF8);
            var json = await sr.ReadToEndAsync(ct);
            if (string.IsNullOrWhiteSpace(json)) return waypoints;

            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.TryGetProperty("Route", out var routeEl) && routeEl.ValueKind == JsonValueKind.Array)
            {
                int idx = 0;
                foreach (var item in routeEl.EnumerateArray())
                {
                    var name = item.TryGetProperty("StarSystem", out var n) ? n.GetString() ?? "" : "";
                    var addr = item.TryGetProperty("SystemAddress", out var a) && a.TryGetInt64(out var al) ? al : 0;
                    var sc = item.TryGetProperty("StarClass", out var s) ? s.GetString() ?? "" : "";
                    double x = 0, y = 0, z = 0;
                    if (item.TryGetProperty("StarPos", out var pos) && pos.ValueKind == JsonValueKind.Array && pos.GetArrayLength() >= 3)
                    {
                        x = pos[0].GetDouble();
                        y = pos[1].GetDouble();
                        z = pos[2].GetDouble();
                    }

                    waypoints.Add(new NavRouteWaypoint
                    {
                        Index = idx++,
                        SystemAddress = addr,
                        StarSystem = name,
                        DisplayName = NameFormatter.FormatSystemName(name, settings.UppercaseSuffixes),
                        X = x,
                        Y = y,
                        Z = z,
                        StarClass = sc,
                        IsScoopable = NameFormatter.IsScoopable(sc)
                    });
                }
            }

            var serialized = JsonSerializer.Serialize(waypoints, JsonOpts);
            await _db.ExecuteWriteTransactionAsync((conn, tx) =>
            {
                CartographyDatabase.UpsertCommanderState(conn, tx, activeNavRouteJson: serialized);
            }, ct);

            _processor.SyncFromState(_db.GetCommanderSnapshot(false), waypoints);
            if (!suppressEvent)
                OnNavRouteUpdated?.Invoke(waypoints);
        }
        catch
        {
            // Ignore transient file lock/write contention from Elite Dangerous
        }

        return waypoints;
    }

    public void StartLiveWatcher()
    {
        StopLiveWatcher();
        // Hydrate processor immediately from saved CommanderState & NavRoute so the very first jump after restart
        // already knows exact RemainingJumpsInRoute and FuelLevel!
        _processor.SyncFromState(_db.GetCommanderSnapshot(false));
        _watchCts = new CancellationTokenSource();
        var token = _watchCts.Token;
        _watchTask = Task.Run(() => WatchLoopAsync(token), token);
    }

    public void StopLiveWatcher()
    {
        _watchCts?.Cancel();
        _watchCts?.Dispose();
        _watchCts = null;
    }

    private async Task WatchLoopAsync(CancellationToken ct)
    {
        int tick = 0;

        while (!ct.IsCancellationRequested)
        {
            try
            {
                // HARD GUARD: Never poll journals, Status.json, or emit live events while a local archive
                // import/rebuild is running. Mutually exclusive with ImportAllLogsAsync via _importLock.
                if (IsImporting)
                {
                    tick++;
                    await Task.Delay(350, ct);
                    continue;
                }

                if (!await _importLock.WaitAsync(0, ct))
                {
                    tick++;
                    await Task.Delay(350, ct);
                    continue;
                }

                try
                {
                    if (IsImporting)
                        continue;

                    var settings = _db.GetSettings();
                    var dir = settings.JournalPath;
                    if (!string.IsNullOrWhiteSpace(dir) && Directory.Exists(dir))
                    {
                        // Poll Status.json directly via FileShare.ReadWrite + content diff
                        // (avoids Windows NTFS delayed LastWriteTimeUtc metadata caching!)
                        bool shipChanged = false;
                        var statusPath = Path.Combine(dir, "Status.json");
                        if (File.Exists(statusPath))
                        {
                            if (await ReadStatusFileAsync(statusPath, ct, emitTransitions: true)) shipChanged = true;
                        }

                        // Check Cargo.json every ~3rd tick (~1s) using content diff
                        if (tick % 3 == 0)
                        {
                            var cargoPath = Path.Combine(dir, "Cargo.json");
                            if (File.Exists(cargoPath))
                            {
                                if (await ReadCargoFileAsync(cargoPath, ct)) shipChanged = true;
                            }
                        }

                        if (shipChanged && !IsImporting)
                            OnShipTelemetryUpdated?.Invoke(GetShipTelemetryBundle());

                        // Sort Journal.*.log by filename descending (Elite's ISO timestamp filenames are always chronological,
                        // even when Windows NTFS hasn't flushed LastWriteTimeUtc or FileInfo.Length yet!).
                        // Open FileStream directly via ReadCompleteLinesFromOffset so we read the TRUE live kernel fs.Length!
                        var recentLogs = new DirectoryInfo(dir)
                            .GetFiles("Journal.*.log")
                            .OrderByDescending(f => f.Name, StringComparer.OrdinalIgnoreCase)
                            .ThenByDescending(f => f.LastWriteTimeUtc)
                            .Take(2)
                            .Reverse()
                            .ToList();

                        foreach (var newest in recentLogs)
                        {
                            if (IsImporting) break;

                            var saved = _db.GetImportedLogState(newest.Name);
                            long offset = saved?.LastByteOffset ?? 0;
                            int prevCount = saved?.EventsProcessed ?? 0;

                            var (lines, newOffset) = ReadCompleteLinesFromOffset(newest.FullName, offset);
                            if (lines.Count > 0)
                            {
                                // BULK CATCHUP GUARD: If more than 25 lines arrive in a single 350ms poll
                                // (e.g. brand-new unindexed historical log or rapid catch-up), ingest strictly
                                // locally with isLive: false so we NEVER thrash the GUI or flood EDSM/EDDN/Twitch!
                                bool treatAsLive = lines.Count <= 25 && !IsImporting;
                                var outcomes = new List<ProcessedEventOutcome>();
                                await _db.ExecuteWriteTransactionAsync((conn, tx) =>
                                {
                                    foreach (var line in lines)
                                    {
                                        outcomes.Add(_processor.ProcessLine(conn, tx, line, isLive: treatAsLive, settings));
                                    }

                                    CartographyDatabase.SaveImportedLogState(
                                        conn, tx, newest.Name, newOffset, newOffset, DateTime.UtcNow, prevCount + lines.Count);
                                }, ct);

                                if (!treatAsLive || IsImporting)
                                    continue;

                                // FRESHNESS GUARD: Never emit live GUI transitions, audio alerts, or external
                                // EDSM/EDDN/Twitch/Discord traffic for historical journal entries (> 5 min old).
                                var freshCutoffUtc = DateTime.UtcNow.AddMinutes(-5);
                                bool flushEdsm = false;
                                bool queuedRealtime = false;
                                bool refreshNav = false;

                                foreach (var o in outcomes)
                                {
                                    bool hasFreshEvent = false;
                                    foreach (var ev in o.LiveEvents)
                                    {
                                        bool isFresh = ev.Timestamp.ToUniversalTime() >= freshCutoffUtc;
                                        // Track last known in-system ship anchor body for 3D Orrery supercruise transit vectors
                                        if (ev.Type is "FSDJump" or "CarrierJump" && ev.SystemAddress.HasValue)
                                        {
                                            _shipOriginSystemAddress = ev.SystemAddress.Value;
                                            _shipOriginBodyId = null; // Starts at arrival star
                                            _liveStatus.ShipOriginBodyId = null;
                                        }
                                        else if (ev.Type is "ApproachBody" or "SAAScanComplete" && ev.SystemAddress.HasValue && ev.BodyId.HasValue)
                                        {
                                            _shipOriginSystemAddress = ev.SystemAddress.Value;
                                            _shipOriginBodyId = ev.BodyId.Value;
                                            _liveStatus.ShipOriginBodyId = ev.BodyId.Value;
                                            if (isFresh)
                                                OnShipTelemetryUpdated?.Invoke(GetShipTelemetryBundle());
                                        }

                                        if (isFresh)
                                        {
                                            hasFreshEvent = true;
                                            OnLiveEvent?.Invoke(ev);
                                        }
                                    }

                                    bool candFresh = o.EdsmUplinkCandidate is { } fc && fc.Timestamp.ToUniversalTime() >= freshCutoffUtc;
                                    if (hasFreshEvent || (o.LiveEvents.Count == 0 && o.Commands.Count > 0 && (o.EdsmUplinkCandidate is null || candFresh)))
                                    {
                                        foreach (var cmd in o.Commands) OnTerminalCommand?.Invoke(cmd);
                                    }

                                    if (o.ShouldRefreshNavRoute) refreshNav = true;
                                    if (o.ShouldTriggerEdsmUplinkFlush && hasFreshEvent) flushEdsm = true;

                                    if (o.PreemptiveEdsmArrival is { } arr && (hasFreshEvent || candFresh))
                                    {
                                        OnSystemArrivedLive?.Invoke(arr.SystemAddress, arr.SystemName, arr.X, arr.Y, arr.Z, arr.RawJson);
                                    }

                                    if (o.EdsmUplinkCandidate is { } cand && cand.Timestamp.ToUniversalTime() >= freshCutoffUtc)
                                    {
                                        OnLiveRawLineProcessed?.Invoke(cand.RawJson, cand.SystemAddress);
                                        if (settings.Edsm.UplinkMode is "realtime" or "departure" &&
                                            !string.IsNullOrWhiteSpace(settings.Edsm.ApiKey))
                                        {
                                            await _db.EnqueueEdsmUplinkEventAsync(cand.SystemAddress, cand.Timestamp, cand.EventName, cand.RawJson, ct);
                                            if (settings.Edsm.UplinkMode == "realtime") queuedRealtime = true;
                                        }
                                    }
                                }

                                if (refreshNav && !IsImporting) await RefreshNavRouteAsync(ct);
                                if (queuedRealtime && !IsImporting) OnEdsmRealtimeEventQueued?.Invoke();
                                else if (flushEdsm && !IsImporting) OnEdsmUplinkFlushRequested?.Invoke();
                            }
                        }

                        // Poll NavRoute.json content directly every ~3rd tick (~1s)
                        if (tick % 3 == 0 && !IsImporting)
                        {
                            var navPath = Path.Combine(dir, "NavRoute.json");
                            if (File.Exists(navPath))
                            {
                                await RefreshNavRouteIfChangedAsync(navPath, ct);
                            }
                        }
                    }
                }
                finally
                {
                    _importLock.Release();
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch
            {
                // Keep watcher resilient against transient IO errors
            }

            tick++;
            try
            {
                await Task.Delay(350, ct);
            }
            catch (OperationCanceledException)
            {
                break;
            }
        }
    }

    private async Task RefreshNavRouteIfChangedAsync(string navPath, CancellationToken ct)
    {
        try
        {
            using var fs = new FileStream(navPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            using var sr = new StreamReader(fs, Encoding.UTF8);
            var json = await sr.ReadToEndAsync(ct);
            if (string.IsNullOrWhiteSpace(json) || string.Equals(json, _lastNavRouteJson, StringComparison.Ordinal))
                return;
            _lastNavRouteJson = json;
            await RefreshNavRouteAsync(ct);
        }
        catch { }
    }

    /// <summary>
    /// Reads only complete '\n'-terminated UTF-8 lines starting from startOffset so a half-flushed line
    /// at EOF never corrupts parsing or skips data.
    /// </summary>
    public static (List<string> Lines, long NewOffset) ReadCompleteLinesFromOffset(string path, long startOffset)
    {
        var lines = new List<string>();
        using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        if (startOffset >= fs.Length)
            return (lines, startOffset);

        fs.Seek(startOffset, SeekOrigin.Begin);
        var bytesToRead = (int)Math.Min(fs.Length - startOffset, 64 * 1024 * 1024);
        var buffer = new byte[bytesToRead];
        int totalRead = 0;
        while (totalRead < bytesToRead)
        {
            int n = fs.Read(buffer, totalRead, bytesToRead - totalRead);
            if (n <= 0) break;
            totalRead += n;
        }

        // Find last newline so partial trailing lines stay unread until flushed
        int lastNewline = -1;
        for (int i = totalRead - 1; i >= 0; i--)
        {
            if (buffer[i] == (byte)'\n')
            {
                lastNewline = i;
                break;
            }
        }

        if (lastNewline < 0)
            return (lines, startOffset);

        int sliceLen = lastNewline + 1;
        var text = Encoding.UTF8.GetString(buffer, 0, sliceLen);
        using var reader = new StringReader(text);
        string? line;
        while ((line = reader.ReadLine()) is not null)
        {
            if (!string.IsNullOrWhiteSpace(line))
                lines.Add(line);
        }

        return (lines, startOffset + sliceLen);
    }

    public async Task RefreshStatusAndCargoAsync(CancellationToken ct = default, bool suppressEvent = false)
    {
        var dir = _db.GetSettings().JournalPath;
        if (string.IsNullOrWhiteSpace(dir) || !Directory.Exists(dir)) return;

        var statusPath = Path.Combine(dir, "Status.json");
        if (File.Exists(statusPath)) await ReadStatusFileAsync(statusPath, ct);

        var cargoPath = Path.Combine(dir, "Cargo.json");
        if (File.Exists(cargoPath)) await ReadCargoFileAsync(cargoPath, ct);

        if (!suppressEvent)
            OnShipTelemetryUpdated?.Invoke(GetShipTelemetryBundle());
    }

    private async Task<bool> ReadStatusFileAsync(string path, CancellationToken ct, bool emitTransitions = false)
    {
        try
        {
            using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            using var sr = new StreamReader(fs, Encoding.UTF8);
            var json = await sr.ReadToEndAsync(ct);
            if (string.IsNullOrWhiteSpace(json)) return false;
            if (emitTransitions && string.Equals(json, _lastStatusJson, StringComparison.Ordinal))
                return false;
            _lastStatusJson = json;

            using var doc = JsonDocument.Parse(json);
            var r = doc.RootElement;
            var status = new LiveShipStatus
            {
                Timestamp = r.TryGetProperty("timestamp", out var ts) && DateTime.TryParse(ts.GetString(), out var dt) ? dt : DateTime.UtcNow,
                Flags = r.TryGetProperty("Flags", out var f) && f.TryGetUInt32(out var fv) ? fv : 0,
                Flags2 = r.TryGetProperty("Flags2", out var f2) && f2.TryGetUInt32(out var f2v) ? f2v : 0,
                FireGroup = r.TryGetProperty("FireGroup", out var fg) && fg.TryGetInt32(out var fgv) ? fgv : 0,
                GuiFocus = r.TryGetProperty("GuiFocus", out var gf) && gf.TryGetInt32(out var gfv) ? gfv : 0,
                CargoTons = r.TryGetProperty("Cargo", out var cg) && cg.TryGetDouble(out var cgv) ? cgv : null,
                Latitude = r.TryGetProperty("Latitude", out var lat) && lat.TryGetDouble(out var latv) ? latv : null,
                Longitude = r.TryGetProperty("Longitude", out var lon) && lon.TryGetDouble(out var lonv) ? lonv : null,
                Altitude = r.TryGetProperty("Altitude", out var alt) && alt.TryGetDouble(out var altv) ? altv : null,
                Heading = r.TryGetProperty("Heading", out var hdg) && hdg.TryGetDouble(out var hdgv) ? hdgv : null,
                BodyName = r.TryGetProperty("BodyName", out var bn) ? bn.GetString() : null,
                LegalState = r.TryGetProperty("LegalState", out var ls) ? ls.GetString() : null
            };

            if (r.TryGetProperty("Pips", out var pips) && pips.ValueKind == JsonValueKind.Array && pips.GetArrayLength() >= 3)
            {
                status.Pips = [pips[0].GetInt32(), pips[1].GetInt32(), pips[2].GetInt32()];
            }

            if (r.TryGetProperty("Fuel", out var fuel) && fuel.ValueKind == JsonValueKind.Object)
            {
                if (fuel.TryGetProperty("FuelMain", out var fm) && fm.TryGetDouble(out var fmv)) status.FuelMain = fmv;
                if (fuel.TryGetProperty("FuelReservoir", out var fr) && fr.TryGetDouble(out var frv)) status.FuelReservoir = frv;
            }

            if (r.TryGetProperty("Destination", out var dest) && dest.ValueKind == JsonValueKind.Object)
            {
                if (dest.TryGetProperty("System", out var ds) && ds.TryGetInt64(out var dsv)) status.DestinationSystem = dsv;
                if (dest.TryGetProperty("Body", out var db) && db.TryGetInt32(out var dbv)) status.DestinationBody = dbv;
                if (dest.TryGetProperty("Name", out var dn)) status.DestinationName = dn.GetString();
            }

            // Resolve ship's last known in-system origin body (if near a planet via BodyName, update anchor)
            var curSnap = _db.GetCommanderSnapshot(false);
            var curSysAddr = curSnap.CurrentSystemAddress;
            if (curSysAddr.HasValue)
            {
                if (_shipOriginSystemAddress != curSysAddr.Value)
                {
                    _shipOriginSystemAddress = curSysAddr.Value;
                    _shipOriginBodyId = null;
                }
                if (!string.IsNullOrWhiteSpace(status.BodyName))
                {
                    var detForOrigin = _db.GetSystemDetail(curSysAddr.Value, false);
                    var matchedBody = detForOrigin?.Bodies.FirstOrDefault(b =>
                        b.Name.Equals(status.BodyName, StringComparison.OrdinalIgnoreCase));
                    if (matchedBody is not null)
                        _shipOriginBodyId = matchedBody.BodyId;
                }
            }
            status.ShipOriginBodyId = _shipOriginBodyId;

            int prevFocus = _prevGuiFocus;
            long? prevDestSys = _prevDestinationSystem;
            int? prevDestBody = _prevDestinationBody;
            bool wasOnline = _wasGameOnline;
            bool wasSurface = _wasSurfaceEngaged;
            bool wasScooping = _wasScoopingFuel;
            _prevGuiFocus = status.GuiFocus;
            _prevDestinationSystem = status.DestinationSystem;
            _prevDestinationBody = status.DestinationBody;
            _wasGameOnline = status.Online;
            _wasSurfaceEngaged = status.SurfaceEngaged;
            _wasScoopingFuel = status.ScoopingFuel;
            _liveStatus = status;

            if (emitTransitions && !wasScooping && status.ScoopingFuel)
            {
                OnLiveEvent?.Invoke(new LiveEventEnvelope
                {
                    Type = "ScoopingFuel",
                    Timestamp = status.Timestamp,
                    SystemAddress = curSysAddr,
                    Title = "FUEL SCOOPING ENGAGED",
                    Subtitle = "Harvesting stellar hydrogen",
                    Severity = "info",
                    AudioKey = "fuel_scooping"
                });
            }

            // Resync view if Elite Dangerous boots up AFTER C.E.P.H.E.U.S. was already running
            if (emitTransitions && !wasOnline && status.Online && curSysAddr.HasValue)
            {
                _ = RefreshNavRouteAsync(ct);
                if (status.SurfaceEngaged && _shipOriginBodyId.HasValue)
                {
                    OnTerminalCommand?.Invoke(new TerminalCommand
                    {
                        Action = "OpenSystemMap",
                        SystemAddress = curSysAddr.Value,
                        BodyId = _shipOriginBodyId.Value,
                        ViewMode = "orrery",
                        Source = "auto_director"
                    });
                }
                else
                {
                    OnTerminalCommand?.Invoke(new TerminalCommand
                    {
                        Action = "FocusSystem",
                        SystemAddress = curSysAddr.Value,
                        Source = "auto_director"
                    });
                }
            }

            // Keep body in focus on the 3D Orrery when entering Orbital Glide or landing on a moon/planet
            if (emitTransitions && !wasSurface && status.SurfaceEngaged && curSysAddr.HasValue && _shipOriginBodyId.HasValue)
            {
                var settings = _db.GetSettings();
                if (settings.AutoDirector.AutoSwitchOnFssMode)
                {
                    OnTerminalCommand?.Invoke(new TerminalCommand
                    {
                        Action = "OpenSystemMap",
                        SystemAddress = curSysAddr.Value,
                        BodyId = _shipOriginBodyId.Value,
                        ViewMode = "orrery",
                        Source = "auto_director"
                    });
                }
            }

            // Detect newly locked in-system destination body (e.g. targeting a planet to fly over for DSS!)
            if (emitTransitions &&
                curSysAddr.HasValue &&
                status.DestinationSystem == curSysAddr.Value &&
                status.DestinationBody.HasValue &&
                (status.DestinationBody != prevDestBody || status.DestinationSystem != prevDestSys))
            {
                var settings = _db.GetSettings();
                var detail = _db.GetSystemDetail(curSysAddr.Value, settings.UppercaseSuffixes);
                var targetBody = detail?.Bodies.FirstOrDefault(b => b.BodyId == status.DestinationBody.Value);
                if (targetBody is not null)
                {
                    OnLiveEvent?.Invoke(new LiveEventEnvelope
                    {
                        Type = "BodyTargetLocked",
                        Timestamp = status.Timestamp,
                        SystemAddress = curSysAddr.Value,
                        SystemName = detail?.System.Name,
                        DisplayName = detail?.System.DisplayName,
                        BodyId = targetBody.BodyId,
                        BodyName = targetBody.DisplayName,
                        Payload = new
                        {
                            bodyId = targetBody.BodyId,
                            bodySuffix = targetBody.DisplaySuffix,
                            category = targetBody.Category,
                            isHighValue = targetBody.IsHighValue || !string.IsNullOrWhiteSpace(targetBody.TerraformState),
                            isMapped = targetBody.IsMappedByCmdr
                        }
                    });

                    // If locking onto a planet in-system (e.g. for DSS transit), open the 3D Orrery so the transit route is visible!
                    if (settings.AutoDirector.AutoSwitchOnFssMode && targetBody.Category == "Planet")
                    {
                        OnTerminalCommand?.Invoke(new TerminalCommand
                        {
                            Action = "OpenSystemMap",
                            SystemAddress = curSysAddr.Value,
                            SystemName = detail?.System.Name,
                            BodyId = targetBody.BodyId,
                            ViewMode = "orrery",
                            Source = "auto_director"
                        });
                    }
                }
            }

            // Track Elite Dangerous FSS Mode entry/exit (GuiFocus == 9)
            if (emitTransitions && prevFocus >= 0 && prevFocus != status.GuiFocus)
            {
                var settings = _db.GetSettings();
                var snap = _db.GetCommanderSnapshot(settings.UppercaseSuffixes);
                var curAddr = snap.CurrentSystemAddress;
                var detail = curAddr.HasValue ? _db.GetSystemDetail(curAddr.Value, settings.UppercaseSuffixes) : null;

                int planetCount = detail?.Bodies.Count(b => b.Category == "Planet") ?? 0;
                int starCount = detail?.Bodies.Count(b => b.Category == "Star") ?? 0;
                int bodyCount = detail?.System.BodyCount ?? 0;
                int scannedCount = detail?.System.ScannedBodyCount ?? 0;
                int unmappedHighValue = detail?.Bodies.Count(b => b.Category == "Planet" && !b.IsMappedByCmdr && b.IsHighValue) ?? 0;
                bool isStarOnly = (detail?.System.AllBodiesFound == true && planetCount == 0)
                               || (bodyCount > 0 && bodyCount <= starCount && planetCount == 0);

                if (prevFocus != 9 && status.GuiFocus == 9)
                {
                    OnLiveEvent?.Invoke(new LiveEventEnvelope
                    {
                        Type = "FssModeEntered",
                        Timestamp = status.Timestamp,
                        SystemAddress = curAddr,
                        SystemName = detail?.System.Name,
                        DisplayName = detail?.System.DisplayName,
                        Payload = new { isStarOnly, bodyCount, scannedCount, unmappedHighValue }
                    });

                    // Auto-open 3D Orrery when entering FSS unless the system only contains stars
                    if (settings.AutoDirector.AutoSwitchOnFssMode && curAddr.HasValue && !isStarOnly)
                    {
                        OnTerminalCommand?.Invoke(new TerminalCommand
                        {
                            Action = "OpenSystemMap",
                            SystemAddress = curAddr.Value,
                            SystemName = detail?.System.Name,
                            ViewMode = "orrery",
                            Source = "auto_director"
                        });
                    }
                }
                else if (prevFocus == 9 && status.GuiFocus != 9)
                {
                    OnLiveEvent?.Invoke(new LiveEventEnvelope
                    {
                        Type = "FssModeExited",
                        Timestamp = status.Timestamp,
                        SystemAddress = curAddr,
                        SystemName = detail?.System.Name,
                        DisplayName = detail?.System.DisplayName,
                        Payload = new { isStarOnly, bodyCount, scannedCount, unmappedHighValue }
                    });

                    // When exiting FSS, stay on the 3D Orrery if valuable worlds still need DSS;
                    // otherwise return smoothly to Galaxy View!
                    if (settings.AutoDirector.AutoSwitchOnFssMode && unmappedHighValue == 0)
                    {
                        OnTerminalCommand?.Invoke(new TerminalCommand
                        {
                            Action = "ReturnToGalaxy",
                            SystemAddress = curAddr,
                            SystemName = detail?.System.Name,
                            Source = "auto_director"
                        });
                    }
                }
                else if (prevFocus != 10 && status.GuiFocus == 10)
                {
                    // Entered DSS / SAA Probe Mode: record the body being scanned & focus it on the 3D Orrery
                    int? dssBodyId = (status.DestinationSystem == curAddr ? status.DestinationBody : null) ?? _shipOriginBodyId;
                    _activeDssBodyId = dssBodyId;
                    OnLiveEvent?.Invoke(new LiveEventEnvelope
                    {
                        Type = "DssModeEntered",
                        Timestamp = status.Timestamp,
                        SystemAddress = curAddr,
                        SystemName = detail?.System.Name,
                        DisplayName = detail?.System.DisplayName,
                        BodyId = dssBodyId,
                        Payload = new { bodyId = dssBodyId, unmappedHighValue }
                    });

                    if (settings.AutoDirector.AutoSwitchOnFssMode && curAddr.HasValue)
                    {
                        OnTerminalCommand?.Invoke(new TerminalCommand
                        {
                            Action = "OpenSystemMap",
                            SystemAddress = curAddr.Value,
                            SystemName = detail?.System.Name,
                            BodyId = dssBodyId,
                            ViewMode = "orrery",
                            Source = "auto_director"
                        });
                    }
                }
                else if (prevFocus == 10 && status.GuiFocus != 10)
                {
                    // Exited DSS / SAA Probe Mode: promote the scanned body to our new ship origin anchor
                    // so plotting the next DSS target draws the transit route directly from here!
                    int? completedBodyId = _activeDssBodyId
                        ?? (status.DestinationSystem == curAddr ? status.DestinationBody : null)
                        ?? _shipOriginBodyId;
                    if (completedBodyId.HasValue)
                    {
                        _shipOriginBodyId = completedBodyId.Value;
                        _liveStatus.ShipOriginBodyId = completedBodyId.Value;
                    }
                    _activeDssBodyId = null;

                    OnLiveEvent?.Invoke(new LiveEventEnvelope
                    {
                        Type = "DssModeExited",
                        Timestamp = status.Timestamp,
                        SystemAddress = curAddr,
                        SystemName = detail?.System.Name,
                        DisplayName = detail?.System.DisplayName,
                        BodyId = completedBodyId,
                        Payload = new
                        {
                            bodyId = completedBodyId,
                            unmappedHighValue,
                            allBodiesFound = detail?.System.AllBodiesFound ?? false
                        }
                    });
                }
            }

            return true;
        }
        catch
        {
            return false;
        }
    }

    private async Task<bool> ReadCargoFileAsync(string path, CancellationToken ct)
    {
        try
        {
            using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            using var sr = new StreamReader(fs, Encoding.UTF8);
            var json = await sr.ReadToEndAsync(ct);
            if (string.IsNullOrWhiteSpace(json) || string.Equals(json, _lastCargoJson, StringComparison.Ordinal)) return false;
            _lastCargoJson = json;

            using var doc = JsonDocument.Parse(json);
            var r = doc.RootElement;
            var snap = new CargoSnapshot
            {
                Count = r.TryGetProperty("Count", out var c) && c.TryGetInt32(out var cv) ? cv : 0
            };

            if (r.TryGetProperty("Inventory", out var inv) && inv.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in inv.EnumerateArray())
                {
                    var name = item.TryGetProperty("Name", out var np) ? np.GetString() ?? "" : "";
                    var loc = item.TryGetProperty("Name_Localised", out var lp) ? lp.GetString() ?? name : name;
                    snap.Inventory.Add(new CargoItemRecord
                    {
                        Name = name,
                        LocalizedName = loc,
                        Count = item.TryGetProperty("Count", out var ic) && ic.TryGetInt32(out var icv) ? icv : 0,
                        Stolen = item.TryGetProperty("Stolen", out var st) && st.TryGetInt32(out var stv) ? stv : 0
                    });
                }
            }

            _cargo = snap;
            return true;
        }
        catch
        {
            return false;
        }
    }

    public void Dispose()
    {
        StopLiveWatcher();
        _importLock.Dispose();
    }
}
