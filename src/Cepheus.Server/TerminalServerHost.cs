using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using Cepheus.Core.Data;
using Cepheus.Core.Formatting;
using Cepheus.Core.Journal;
using Cepheus.Core.Models;
using Cepheus.Core.Services;
using Cepheus.Server.Hubs;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.FileProviders;

namespace Cepheus.Server;

public sealed record NotesUpdateRequest(string Notes);
public sealed record EdsmTestRequest(string CommanderName, string ApiKey);
public sealed record ImportFolderRequest(string FolderPath);
public sealed record CreateExpeditionRequest(string Name, DateTime StartedAt, DateTime? EndedAt, string Notes, bool CloseActiveExpeditions = true);
public sealed record UpdateExpeditionRequest(string Name, DateTime StartedAt, DateTime? EndedAt, string Notes);
public sealed record AddMissionWaypointRequest(string SystemName, string? SuggestedBy, string? Notes, string? Status);
public sealed record UpdateMissionWaypointStatusRequest(string Status);
public sealed record SaveCartoSnapshotRequest(
    long SystemAddress,
    string SystemName,
    int? BodyId,
    string BodyName,
    string Headline,
    string WhyInteresting,
    List<string>? Tags,
    bool IsAutoCaptured,
    string ImagePngBase64,
    int Width,
    int Height,
    string? ThumbnailWebpBase64 = null);
public sealed record ExportPicturesPlateRequest(
    string SystemName,
    string? BodyName,
    string? Headline,
    string ImagePngBase64);
public sealed record ReplaceSnapshotThumbnailRequest(
    string ThumbnailWebpBase64,
    int Width,
    int Height);
public sealed record RepostSnapshotDiscordRequest(
    string? ImagePngBase64 = null);
public sealed record DiscordWebhookTestRequest(
    string WebhookUrl,
    string? ImageFormat = null,
    bool? IncludeDescription = null,
    bool? AutoPostPlates = null,
    bool? SendTextDiscoveries = null,
    string? ImagePngBase64 = null,
    string? Title = null,
    string? Headline = null,
    string? Description = null,
    string? FileName = null);
public sealed record EdsmBulkRequest(bool AutoTrilaterateAfter);
public sealed record PullAnchorsRequest(int? Count, double? NearX, double? NearY, double? NearZ);
public sealed record StorageDirectoryRequest(string TargetDirectory, bool CopyExistingData = true);
internal sealed record StoragePointerConfig(string? DataDirectory);

public sealed class TerminalServerHost : IAsyncDisposable
{
    private readonly WebApplication _app;
    public string BaseUrl { get; }
    public CartographyDatabase Database { get; }
    public JournalSyncService SyncService { get; }
    public EdsmService EdsmService { get; }
    public SpanshService SpanshService { get; }
    public NasaExoplanetService NasaService { get; }
    public EddnService EddnService { get; }
    public TwitchChatService TwitchService { get; }
    public DiscordIntegrationService DiscordService { get; }

    private TerminalServerHost(
        WebApplication app,
        string baseUrl,
        CartographyDatabase db,
        JournalSyncService sync,
        EdsmService edsm,
        SpanshService spansh,
        NasaExoplanetService nasa,
        EddnService eddn,
        TwitchChatService twitch,
        DiscordIntegrationService discord)
    {
        _app = app;
        BaseUrl = baseUrl;
        Database = db;
        SyncService = sync;
        EdsmService = edsm;
        SpanshService = spansh;
        NasaService = nasa;
        EddnService = eddn;
        TwitchService = twitch;
        DiscordService = discord;
    }

    public static async Task<TerminalServerHost> StartAsync(
        string? databasePath = null,
        string? staticAssetsPath = null,
        int? preferredPort = null,
        Func<string?, Task<string?>>? pickFolderHandler = null,
        CancellationToken ct = default)
    {
        EnsureLegacyStorageMigrated();
        var activeDataDir = !string.IsNullOrWhiteSpace(databasePath)
            ? (Path.GetDirectoryName(Path.GetFullPath(databasePath)) ?? GetDefaultDataDirectory())
            : GetConfiguredDataDirectory();
        Directory.CreateDirectory(activeDataDir);
        var shipsOverrideDir = Path.Combine(activeDataDir, "models", "ships");
        Directory.CreateDirectory(shipsOverrideDir);
        var dbPath = databasePath ?? ResolveDatabaseFilePath(activeDataDir);
        var db = new CartographyDatabase(dbPath);
        var settings = db.GetSettings();
        var port = FindAvailablePort(preferredPort ?? settings.ServerPort);
        var baseUrl = $"http://127.0.0.1:{port}";

        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            Args = []
        });
        builder.WebHost.UseUrls(baseUrl);
        builder.Logging.SetMinimumLevel(LogLevel.Warning);

        var sync = new JournalSyncService(db);
        var edsm = new EdsmService(db);
        var spansh = new SpanshService(db);
        var nasa = new NasaExoplanetService();
        var eddn = new EddnService(db, edsm)
        {
            IsInHyperspaceProvider = () => sync.Processor.IsInHyperspace
        };
        ActiveViewSnapshot? activeView = null;
        var twitch = new TwitchChatService(db)
        {
            IsInHyperspaceProvider = () => sync.Processor.IsInHyperspace,
            ShipTelemetryProvider = () => sync.GetShipTelemetryBundle(),
            ActiveViewProvider = () => activeView
        };
        var discord = new DiscordIntegrationService(db);
        var latestIntegrity = db.RunArchiveIntegrityCheck(settings.UppercaseSuffixes);

        builder.Services.AddSingleton(db);
        builder.Services.AddSingleton(sync);
        builder.Services.AddSingleton(edsm);
        builder.Services.AddSingleton(spansh);
        builder.Services.AddSingleton(eddn);
        builder.Services.AddSingleton(twitch);
        builder.Services.AddSingleton(discord);
        builder.Services.AddSignalR();
        builder.Services.AddCors(o => o.AddDefaultPolicy(p => p
            .SetIsOriginAllowed(_ => true)
            .AllowAnyHeader()
            .AllowAnyMethod()
            .AllowCredentials()));

        var app = builder.Build();
        app.UseCors();

        var hub = app.Services.GetRequiredService<IHubContext<TerminalHub>>();

        // Snapshot current personal records so live FSS scans / FSDJumps can trigger "NEW PERSONAL RECORD!" moments
        static double? TryParseDistanceLy(string? display)
        {
            if (string.IsNullOrWhiteSpace(display)) return null;
            var cleaned = display.Replace("Ly", "", StringComparison.OrdinalIgnoreCase).Replace(",", "").Trim();
            return double.TryParse(cleaned, NumberStyles.Float, CultureInfo.InvariantCulture, out var val) ? val : null;
        }

        var initialRecords = db.GetGalacticRecords(db.GetSettings().UppercaseSuffixes);
        var lastKnownRecordValues = initialRecords
            .ToDictionary(r => r.Key, r => r.ValueDisplay, StringComparer.OrdinalIgnoreCase);

        // Gate FARTHEST FROM SOL announcements to every +1,000 Ly milestone so outbound travel stays spam-free
        long lastAnnouncedFarthestSolBucket = 0;
        var initFarthest = initialRecords.FirstOrDefault(r => string.Equals(r.Key, "farthest_sol", StringComparison.OrdinalIgnoreCase));
        if (initFarthest is not null && TryParseDistanceLy(initFarthest.ValueDisplay) is double initDist)
        {
            lastAnnouncedFarthestSolBucket = (long)Math.Floor(initDist / 1000.0);
        }

        // Wire live backend events -> SignalR hub + Discord Rich Presence / Discovery Webhooks
        // HARD GUARD: Never touch GUI, EDDN, EDSM, Twitch, or Discord while a local archive import/rebuild is running!
        sync.OnLiveEvent += ev =>
        {
            if (sync.IsImporting) return;
            if (ev.SystemAddress.HasValue && ev.SystemAddress.Value > 0)
            {
                eddn.RecordLocalPlayerActivity(ev.SystemAddress.Value, ev.SystemName);
                if (ev.Type == "FSDJump")
                {
                    _ = twitch.AnnounceSystemArrivalAsync(ev.SystemAddress.Value);
                    _ = Task.Run(async () =>
                    {
                        var visited = await db.MarkMissionWaypointVisitedAsync(ev.SystemName, ev.SystemAddress);
                        if (visited)
                        {
                            await hub.Clients.All.SendAsync("AtlasUpdated");
                        }
                    });
                }

                // Real-Time Spansh Auto-Sync on Arrival + Sliding-Window Sector Radar (background mini-dump every 100 Ly)
                if (ev.Type is "FSDJump" or "CarrierJump" or "Location")
                {
                    var eddnCfg = db.GetSettings().Eddn;
                    var jumpAddr = ev.SystemAddress.Value;
                    var jumpName = ev.SystemName ?? string.Empty;

                    if (eddnCfg.AutoSyncSpanshOnArrival)
                    {
                        _ = Task.Run(async () =>
                        {
                            await spansh.SyncVisitedSystemAsync(jumpAddr, jumpName, onlyIfComplete: false);
                            // Always broadcast SystemsUpdated so the Spansh Discovered/Partial/Uncharted pill updates live!
                            await hub.Clients.All.SendAsync("SystemsUpdated");
                        });
                    }

                    // Immediately slide the local Galaxy Map radar window around our new coords (< 2ms, unloads distant stars),
                    // then run the background Spansh mini-dump sweeper if we moved >= 100 Ly!
                    _ = Task.Run(async () =>
                    {
                        var shipPos = db.GetSystemQuickInfo(jumpAddr);
                        if (shipPos.HasValue)
                        {
                            var curCfg = db.GetSettings();
                            var radius = curCfg.Eddn.SpanshSectorRadiusLy > 0 ? curCfg.Eddn.SpanshSectorRadiusLy : 250.0;
                            var centerLabel = NameFormatter.FormatSystemName(jumpName, curCfg.UppercaseSuffixes);
                            var localSnap = spansh.GetLocalRadarSnapshot(shipPos.Value.X, shipPos.Value.Y, shipPos.Value.Z, radius, curCfg.UppercaseSuffixes, centerLabel);
                            await hub.Clients.All.SendAsync("SpanshRadarUpdated", localSnap);
                            if (curCfg.Eddn.ShowSpanshSectorRadar)
                            {
                                await spansh.EnsureSectorSweepAsync(shipPos.Value.X, shipPos.Value.Y, shipPos.Value.Z, radius, force: false, centerSystemName: centerLabel);
                            }
                        }
                    });
                }
            }

            if (ev.Type is "Scan" or "FSDJump" or "SAAScanComplete" or "FSSDiscoveryScan" or "FSSAllBodiesFound")
            {
                try
                {
                    var curRecords = db.GetGalacticRecords(db.GetSettings().UppercaseSuffixes);
                    foreach (var rec in curRecords)
                    {
                        bool isNewOrBeaten = lastKnownRecordValues.TryGetValue(rec.Key, out var prevVal) &&
                                             !string.Equals(prevVal, rec.ValueDisplay, StringComparison.Ordinal);
                        lastKnownRecordValues[rec.Key] = rec.ValueDisplay;

                        if (isNewOrBeaten && ev.SystemAddress.HasValue && rec.SystemAddress == ev.SystemAddress.Value)
                        {
                            // Keep FARTHEST FROM SOL updated silently in Atlas, only announcing every +1,000 Ly milestone!
                            string recBannerTitle = $"🏆 NEW PERSONAL RECORD // {rec.Title}";
                            if (string.Equals(rec.Key, "farthest_sol", StringComparison.OrdinalIgnoreCase))
                            {
                                var distLy = TryParseDistanceLy(rec.ValueDisplay);
                                if (distLy.HasValue)
                                {
                                    var bucket = (long)Math.Floor(distLy.Value / 1000.0);
                                    if (bucket <= lastAnnouncedFarthestSolBucket)
                                    {
                                        _ = hub.Clients.All.SendAsync("AtlasUpdated");
                                        continue;
                                    }
                                    lastAnnouncedFarthestSolBucket = bucket;
                                    recBannerTitle = $"🏆 DISTANCE MILESTONE // {(bucket * 1000):N0} LY FROM SOL";
                                }
                            }

                            var recTarget = !string.IsNullOrWhiteSpace(rec.BodyDisplayName) ? rec.BodyDisplayName : rec.SystemDisplayName;
                            _ = hub.Clients.All.SendAsync("LiveEvent", new LiveEventEnvelope
                            {
                                Type = "PersonalRecord",
                                SystemAddress = rec.SystemAddress,
                                SystemName = rec.SystemDisplayName,
                                BodyId = rec.BodyId,
                                Title = recBannerTitle,
                                Subtitle = $"{rec.ValueDisplay} · {recTarget}",
                                Severity = "highlight",
                                AudioKey = "first_discovery",
                                Payload = new
                                {
                                    recordKey = rec.Key,
                                    recordTitle = rec.Title,
                                    recordValue = rec.ValueDisplay,
                                    isSystemRecord = !rec.BodyId.HasValue
                                }
                            });
                            _ = twitch.AnnouncePersonalRecordAsync(rec);
                            _ = hub.Clients.All.SendAsync("AtlasUpdated");

                            var discordCfgRec = db.GetSettings().Discord;
                            if (discordCfgRec.WebhookEnabled && discordCfgRec.WebhookSendTextRecords)
                            {
                                _ = discord.SendDiscoveryWebhookAsync(
                                    recBannerTitle,
                                    $"{rec.ValueDisplay} · {recTarget}",
                                    rec.SystemDisplayName);
                            }
                        }
                    }
                }
                catch { }
            }

            _ = hub.Clients.All.SendAsync("LiveEvent", ev);
            _ = BroadcastCommanderAsync(hub, db, sync);
            _ = UpdateDiscordPresenceAsync(discord, db, sync);

            // Auto-post text-only discovery embeds ONLY when explicitly opted in (safe for image-only channels!)
            var discordCfg = db.GetSettings().Discord;
            if (discordCfg.WebhookEnabled &&
                discordCfg.WebhookSendTextDiscoveries &&
                ev.AudioKey is "earthlike" or "blackhole" or "phenomenon" &&
                !string.IsNullOrWhiteSpace(ev.Title))
            {
                _ = discord.SendDiscoveryWebhookAsync(ev.Title, ev.Subtitle ?? string.Empty, ev.DisplayName);
            }
        };
        sync.OnTerminalCommand += cmd =>
        {
            if (sync.IsImporting) return;
            _ = hub.Clients.All.SendAsync("TerminalCommand", cmd);
        };
        sync.OnImportProgress += prog =>
        {
            _ = hub.Clients.All.SendAsync("ImportProgress", prog);
        };
        sync.OnNavRouteUpdated += route =>
        {
            if (sync.IsImporting) return;
            _ = Task.Run(async () =>
            {
                if (route.Count > 0)
                    await edsm.LookupSystemsBatchAsync(route.Select(r => r.StarSystem));
                await BroadcastCommanderAsync(hub, db, sync);
            });
        };
        sync.OnShipTelemetryUpdated += bundle =>
        {
            if (sync.IsImporting) return;
            _ = hub.Clients.All.SendAsync("ShipTelemetryUpdated", bundle);
        };
        sync.OnEdsmRealtimeEventQueued += () =>
        {
            if (sync.IsImporting) return;
            _ = Task.Run(async () =>
            {
                await edsm.FlushUplinkQueueAsync();
                await BroadcastCommanderAsync(hub, db, sync);
            });
        };
        sync.OnEdsmUplinkFlushRequested += () =>
        {
            if (sync.IsImporting) return;
            _ = Task.Run(async () =>
            {
                await edsm.FlushUplinkQueueAsync();
                await BroadcastCommanderAsync(hub, db, sync);
            });
        };
        sync.OnLiveRawLineProcessed += (rawLine, sysAddr) =>
        {
            if (sync.IsImporting) return;
            _ = Task.Run(async () =>
            {
                var curSys = sysAddr.HasValue ? db.GetSystemQuickInfo(sysAddr.Value) : null;
                double[]? pos = curSys.HasValue ? [curSys.Value.X, curSys.Value.Y, curSys.Value.Z] : null;
                await eddn.TransmitLiveJournalEventAsync(rawLine, sysAddr, curSys?.Name, pos);
            });
        };
        sync.OnSystemArrivedLive += (sysAddr, sysName, x, y, z, rawJson) =>
        {
            if (sync.IsImporting) return;
            eddn.RecordLocalPlayerActivity(sysAddr, sysName, x, y, z);
            _ = Task.Run(async () =>
            {
                var changed = await edsm.PreemptiveArriveSystemAsync(sysAddr, sysName, x, y, z, rawJson);
                if (changed)
                {
                    await BroadcastCommanderAsync(hub, db, sync);
                    await hub.Clients.All.SendAsync("SystemsUpdated");
                }
            });
        };
        edsm.OnUplinkNotification += ev =>
        {
            _ = hub.Clients.All.SendAsync("LiveEvent", ev);
            _ = hub.Clients.All.SendAsync("SystemsUpdated");
        };
        edsm.OnBulkProgress += prog =>
        {
            _ = hub.Clients.All.SendAsync("EdsmBulkProgress", prog);
        };
        edsm.OnAnchorsUpdated += anchors =>
        {
            _ = hub.Clients.All.SendAsync("EdsmAnchorsUpdated", anchors);
        };
        edsm.OnSystemsStatusChanged += () =>
        {
            _ = hub.Clients.All.SendAsync("SystemsUpdated");
        };
        edsm.OnRateLimitUpdated += snap =>
        {
            _ = hub.Clients.All.SendAsync("EdsmRateLimitUpdated", snap);
        };
        eddn.OnStatusChanged += status =>
        {
            _ = hub.Clients.All.SendAsync("EddnStatusUpdated", status);
        };
        eddn.OnBlipReceived += blip =>
        {
            _ = hub.Clients.All.SendAsync("EddnBlip", blip);
        };
        spansh.OnRadarUpdated += snap =>
        {
            _ = hub.Clients.All.SendAsync("SpanshRadarUpdated", snap);
        };
        twitch.OnControlStateChanged += st =>
        {
            _ = hub.Clients.All.SendAsync("TwitchControlUpdated", st);
        };
        eddn.OnLiveAlert += ev =>
        {
            _ = hub.Clients.All.SendAsync("LiveEvent", ev);
        };
        eddn.OnProximityCommand += cmd =>
        {
            _ = hub.Clients.All.SendAsync("TerminalCommand", cmd);
        };
        twitch.OnCommandDispatched += cmd =>
        {
            _ = hub.Clients.All.SendAsync("TerminalCommand", cmd);
        };
        twitch.OnChatFeedback += ev =>
        {
            _ = hub.Clients.All.SendAsync("LiveEvent", ev);
        };
        twitch.OnStatusChanged += (connected, msg) =>
        {
            _ = hub.Clients.All.SendAsync("TwitchStatusUpdated", new { connected, message = msg });
        };
        twitch.OnAtlasUpdated += () =>
        {
            _ = hub.Clients.All.SendAsync("AtlasUpdated");
        };
        discord.OnStatusChanged += (connected, msg) =>
        {
            _ = hub.Clients.All.SendAsync("DiscordStatusUpdated", new { connected, message = msg });
        };

        MapEndpoints(app, baseUrl, db, sync, edsm, spansh, nasa, eddn, twitch, discord, hub, () => latestIntegrity, r => latestIntegrity = r, v => activeView = v, activeDataDir, dbPath, pickFolderHandler);
        app.MapHub<TerminalHub>("/hub/terminal");

        // Resolve built React UI static files & persistent user drop-in ship models directory
        var contentTypes = new FileExtensionContentTypeProvider();
        contentTypes.Mappings[".glb"] = "model/gltf-binary";
        contentTypes.Mappings[".gltf"] = "model/gltf+json";
        contentTypes.Mappings[".stl"] = "model/stl";

        // Serve custom drop-in ship models from <DataDir>\models\ships\ ahead of bundled wwwroot so user models survive upgrades!
        if (Directory.Exists(shipsOverrideDir))
        {
            app.UseStaticFiles(new StaticFileOptions
            {
                FileProvider = new PhysicalFileProvider(shipsOverrideDir),
                RequestPath = "/models/ships",
                ContentTypeProvider = contentTypes
            });
        }

        var wwwroot = ResolveStaticAssetsPath(staticAssetsPath);
        if (wwwroot is not null && Directory.Exists(wwwroot))
        {
            var provider = new PhysicalFileProvider(wwwroot);
            app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = provider });
            app.UseStaticFiles(new StaticFileOptions
            {
                FileProvider = provider,
                ContentTypeProvider = contentTypes,
                OnPrepareResponse = ctx =>
                {
                    if (string.Equals(ctx.File.Name, "index.html", StringComparison.OrdinalIgnoreCase))
                    {
                        ctx.Context.Response.Headers.CacheControl = "no-cache, no-store, must-revalidate";
                        ctx.Context.Response.Headers.Pragma = "no-cache";
                        ctx.Context.Response.Headers.Expires = "0";
                    }
                }
            });
            app.MapFallback(async ctx =>
            {
                var reqPath = ctx.Request.Path.Value ?? string.Empty;
                // Never serve index.html for missing API, SignalR hub, voice audio, or static asset files!
                if (reqPath.StartsWith("/voice/", StringComparison.OrdinalIgnoreCase) ||
                    reqPath.StartsWith("/api/", StringComparison.OrdinalIgnoreCase) ||
                    reqPath.StartsWith("/hub/", StringComparison.OrdinalIgnoreCase) ||
                    Path.HasExtension(reqPath))
                {
                    ctx.Response.StatusCode = 404;
                    return;
                }

                var indexFile = Path.Combine(wwwroot, "index.html");
                if (File.Exists(indexFile))
                {
                    ctx.Response.ContentType = "text/html; charset=utf-8";
                    await ctx.Response.SendFileAsync(indexFile);
                }
                else
                {
                    ctx.Response.StatusCode = 404;
                }
            });
        }

        await app.StartAsync(ct);

        // Start Twitch chat listener immediately; EDDN listener starts right after startup gap-check finishes
        twitch.Start();

        var lastEddnEnrichEmitUtc = DateTime.MinValue;
        eddn.OnArchiveEnriched += () =>
        {
            var now = DateTime.UtcNow;
            if ((now - lastEddnEnrichEmitUtc).TotalSeconds < 3.0) return;
            lastEddnEnrichEmitUtc = now;
            _ = hub.Clients.All.SendAsync("SystemsUpdated");
        };

        // Background initial incremental import + local integrity check -> immediate EDDN listener -> gentle EDSM startup tasks
        _ = Task.Run(async () =>
        {
            bool eddnStarted = false;
            try
            {
                await sync.ImportAllLogsAsync(forceRebuild: false);
                sync.StartLiveWatcher();

                // Run full local SQLite PRAGMA & system completeness audit (< 1s)
                var curSettings = db.GetSettings();
                latestIntegrity = db.RunArchiveIntegrityCheck(curSettings.UppercaseSuffixes);
                await hub.Clients.All.SendAsync("IntegrityReportUpdated", latestIntegrity);

                // Open live EDDN ZeroMQ listener right away now that the local archive integrity check is complete!
                // EDDN passively populates incomplete local systems (0 EDSM tokens) and only queries EDSM on FSSAllBodiesFound.
                eddn.Start();
                eddnStarted = true;

                var snap = BuildCommanderSnapshot(db, sync);
                if (snap.ActiveNavRoute.Count > 0)
                {
                    await edsm.LookupSystemsBatchAsync(snap.ActiveNavRoute.Select(w => w.StarSystem));
                }
                await BroadcastCommanderAsync(hub, db, sync);
                await UpdateDiscordPresenceAsync(discord, db, sync);

                // Startup EDSM reconciliation: flush lingering uplinks, check unchecked systems, seed locked anchors & auto-trilaterate
                await edsm.RunStartupReconciliationAsync();

                // Batch startup gap-fill: try Spansh (exact ephemeris) first, then EDSM fallback
                if (curSettings.Eddn.AutoGapFillFromEdsm && latestIntegrity.IncompleteSystems > 0)
                {
                    latestIntegrity.GapFillQueued = Math.Min(10, latestIntegrity.IncompleteSystems);
                    await hub.Clients.All.SendAsync("IntegrityReportUpdated", latestIntegrity);
                    var filled = await spansh.GapFillIncompleteSystemsAsync(maxSystems: 10);
                    if (filled < 10)
                    {
                        filled += await edsm.GapFillIncompleteSystemsAsync(maxSystems: Math.Max(1, 10 - filled));
                    }
                    latestIntegrity = db.RunArchiveIntegrityCheck(curSettings.UppercaseSuffixes);
                    latestIntegrity.GapFillCompleted = filled;
                    await hub.Clients.All.SendAsync("IntegrityReportUpdated", latestIntegrity);
                }

                await BroadcastCommanderAsync(hub, db, sync);
                await hub.Clients.All.SendAsync("SystemsUpdated");
                await hub.Clients.All.SendAsync("EdsmAnchorsUpdated", db.GetEdsmAnchors(db.GetSettings().UppercaseSuffixes));

                // Background Spansh Sector Radar sweep around the ship's current position (only queries Spansh if >= 100 Ly moved or first run)
                if (curSettings.Eddn.ShowSpanshSectorRadar)
                {
                    var snapShip = BuildCommanderSnapshot(db, sync);
                    if (snapShip.CurrentSystemAddress.HasValue)
                    {
                        var shipPos = db.GetSystemQuickInfo(snapShip.CurrentSystemAddress.Value);
                        if (shipPos.HasValue)
                        {
                            var radius = curSettings.Eddn.SpanshSectorRadiusLy > 0 ? curSettings.Eddn.SpanshSectorRadiusLy : 250.0;
                            var centerLabel = !string.IsNullOrWhiteSpace(snapShip.CurrentSystemDisplayName)
                                ? snapShip.CurrentSystemDisplayName
                                : snapShip.CurrentSystemName;
                            await spansh.EnsureSectorSweepAsync(shipPos.Value.X, shipPos.Value.Y, shipPos.Value.Z, radius, force: false, centerSystemName: centerLabel);
                        }
                    }
                }
            }
            finally
            {
                if (!eddnStarted)
                    eddn.Start();
            }
        }, ct);

        return new TerminalServerHost(app, baseUrl, db, sync, edsm, spansh, nasa, eddn, twitch, discord);
    }

    private static void MapEndpoints(
        WebApplication app,
        string serverUrl,
        CartographyDatabase db,
        JournalSyncService sync,
        EdsmService edsm,
        SpanshService spansh,
        NasaExoplanetService nasa,
        EddnService eddn,
        TwitchChatService twitch,
        DiscordIntegrationService discord,
        IHubContext<TerminalHub> hub,
        Func<ArchiveIntegrityReport> getIntegrity,
        Action<ArchiveIntegrityReport> setIntegrity,
        Action<ActiveViewSnapshot?> setActiveView,
        string activeDataDir,
        string dbPath,
        Func<string?, Task<string?>>? pickFolderHandler)
    {
        const string MaskedSentinel = "__MASKED__";

        app.MapGet("/api/health", () => Results.Ok(new { status = "online", app = "C.E.P.H.E.U.S. v2", author = "404NyanFound" }));

        app.MapGet("/api/bootstrap", () =>
        {
            var settings = db.GetSettings();
            var safeSettings = MaskSensitiveSettings(settings, MaskedSentinel);
            var cmdrSnap = BuildCommanderSnapshot(db, sync);
            var radarSnap = BuildShipSpanshRadarSnapshot(db, spansh, cmdrSnap, settings);
            return Results.Ok(new
            {
                serverUrl,
                settings = safeSettings,
                hasEdsmApiKey = !string.IsNullOrWhiteSpace(settings.Edsm.ApiKey),
                commander = cmdrSnap,
                shipTelemetry = sync.GetShipTelemetryBundle(),
                atlas = db.GetExplorationAtlas(settings.UppercaseSuffixes),
                twitchStatus = new { connected = twitch.IsConnected, message = twitch.StatusMessage },
                twitchControl = twitch.GetControlStateSnapshot(),
                discordStatus = new { connected = discord.IsRpcConnected, message = discord.RpcStatusMessage },
                eddnStatus = eddn.GetStatusSnapshot(),
                integrityReport = getIntegrity(),
                stats = db.GetStats(),
                systems = db.GetGalaxySystems(settings.UppercaseSuffixes),
                edsmAnchors = db.GetEdsmAnchors(settings.UppercaseSuffixes),
                spanshRadar = radarSnap,
                jumpHistory = db.GetJumpHistory(settings.UppercaseSuffixes),
                importProgress = sync.CurrentProgress,
                edsmBulkProgress = edsm.CurrentBulkProgress,
                edsmRateLimit = edsm.GetRateLimitSnapshot()
            });
        });

        app.MapGet("/api/spansh/radar", (double? x, double? y, double? z, double? radiusLy, string? centerName) =>
        {
            var settings = db.GetSettings();
            var r = radiusLy ?? (settings.Eddn.SpanshSectorRadiusLy > 0 ? settings.Eddn.SpanshSectorRadiusLy : 250.0);
            if (x.HasValue && y.HasValue && z.HasValue)
            {
                return Results.Ok(spansh.GetLocalRadarSnapshot(x.Value, y.Value, z.Value, r, settings.UppercaseSuffixes, centerName));
            }
            var cmdrSnap = BuildCommanderSnapshot(db, sync);
            return Results.Ok(BuildShipSpanshRadarSnapshot(db, spansh, cmdrSnap, settings));
        });

        app.MapPost("/api/spansh/sweep", (double? x, double? y, double? z, double? radiusLy, string? centerName, bool? force) =>
        {
            var settings = db.GetSettings();
            var cmdrSnap = BuildCommanderSnapshot(db, sync);
            var r = radiusLy ?? (settings.Eddn.SpanshSectorRadiusLy > 0 ? settings.Eddn.SpanshSectorRadiusLy : 250.0);
            double cx, cy, cz;
            string? label;
            if (x.HasValue && y.HasValue && z.HasValue)
            {
                cx = x.Value;
                cy = y.Value;
                cz = z.Value;
                label = centerName;
            }
            else
            {
                (cx, cy, cz) = ResolveShipCoords(db, cmdrSnap);
                label = !string.IsNullOrWhiteSpace(cmdrSnap.CurrentSystemDisplayName)
                    ? cmdrSnap.CurrentSystemDisplayName
                    : cmdrSnap.CurrentSystemName;
            }
            var snap = spansh.StartProgressiveSweepInBackground(cx, cy, cz, r, force: force ?? true, centerSystemName: label);
            return Results.Ok(snap);
        });

        app.MapGet("/api/edsm/rate-limit", () => Results.Ok(edsm.GetRateLimitSnapshot()));

        app.MapGet("/api/systems", () =>
        {
            var settings = db.GetSettings();
            return Results.Ok(db.GetGalaxySystems(settings.UppercaseSuffixes));
        });

        app.MapGet("/api/systems/{systemAddress:long}", (long systemAddress) =>
        {
            var settings = db.GetSettings();
            var detail = db.GetSystemDetail(systemAddress, settings.UppercaseSuffixes);
            return detail is null ? Results.NotFound() : Results.Ok(detail);
        });

        app.MapPost("/api/systems/{systemAddress:long}/notes", async (long systemAddress, NotesUpdateRequest req) =>
        {
            await db.SaveSystemNotesAsync(systemAddress, req.Notes ?? string.Empty);
            return Results.Ok(new { saved = true });
        });

        app.MapPost("/api/systems/{systemAddress:long}/edsm-check", async (long systemAddress) =>
        {
            var settings = db.GetSettings();
            var detail = db.GetSystemDetail(systemAddress, settings.UppercaseSuffixes);
            if (detail is null) return Results.NotFound();

            // 1) Try Spansh first for full-ephemeris bodies, real barycenters, ring hotspots & signals (1 single call!)
            var (Found, BodiesAddedOrUpgraded, IsComplete) = await spansh.SyncVisitedSystemAsync(systemAddress, detail.System.Name, onlyIfComplete: false);
            detail = db.GetSystemDetail(systemAddress, settings.UppercaseSuffixes) ?? detail;

            // 2) Check EDSM coordinate lock (if not yet Green) + fall back to EDSM bodies only if Spansh didn't complete it
            if (detail.System.EdsmCoordsLocked != true)
            {
                await edsm.LookupSystemsBatchAsync([detail.System.Name], skipAlreadyLocked: true);
            }
            bool found = Found;
            bool isIncomplete = !detail.System.AllBodiesFound && (detail.System.BodyCount == 0 || detail.System.ScannedBodyCount < detail.System.BodyCount);
            if (!IsComplete)
            {
                found = await edsm.LookupSystemBodiesAsync(detail.System.Name, systemAddress) || found;
                bool hasLegacyGapFill = detail.Bodies.Any(b =>
                    string.Equals(b.ScanType, "EDSM_GapFill", StringComparison.OrdinalIgnoreCase) &&
                    (string.IsNullOrWhiteSpace(b.ParentsJson) || !b.Radius.HasValue || !b.Mass.HasValue));
                if (hasLegacyGapFill || isIncomplete)
                {
                    await edsm.GapFillSingleSystemAsync(detail.System.Name, systemAddress, reason: $"Sync/Repair EDSM Bodies: {detail.System.Name}");
                }
            }
            var refreshed = db.GetSystemDetail(systemAddress, settings.UppercaseSuffixes);

            if (settings.Edsm.AutoTrilaterateUnlocked && refreshed is not null && refreshed.System.EdsmCoordsLocked == false)
            {
                await edsm.SubmitTrilaterationAsync(refreshed.System.Name, systemAddress, refreshed.System.X, refreshed.System.Y, refreshed.System.Z);
                refreshed = db.GetSystemDetail(systemAddress, settings.UppercaseSuffixes);
            }

            return Results.Ok(new { found, detail = refreshed });
        });

        app.MapPost("/api/systems/{systemAddress:long}/edsm-trilaterate", async (long systemAddress) =>
        {
            var settings = db.GetSettings();
            var detail = db.GetSystemDetail(systemAddress, settings.UppercaseSuffixes);
            if (detail is null) return Results.NotFound();

            var res = await edsm.SubmitTrilaterationAsync(detail.System.Name, systemAddress, detail.System.X, detail.System.Y, detail.System.Z);
            var refreshed = db.GetSystemDetail(systemAddress, settings.UppercaseSuffixes);
            return Results.Ok(new { result = res, detail = refreshed });
        });

        app.MapGet("/api/atlas", () =>
        {
            var settings = db.GetSettings();
            return Results.Ok(db.GetExplorationAtlas(settings.UppercaseSuffixes));
        });

        app.MapGet("/api/screenshots/{id:long}/image", (long id) =>
        {
            var path = db.GetScreenshotPathById(id);
            if (string.IsNullOrWhiteSpace(path) || !File.Exists(path)) return Results.NotFound();
            var ext = Path.GetExtension(path).ToLowerInvariant();
            var mime = ext switch
            {
                ".png" => "image/png",
                ".jpg" or ".jpeg" => "image/jpeg",
                ".bmp" => "image/bmp",
                _ => "application/octet-stream"
            };
            return Results.File(path, mime);
        });

        app.MapPost("/api/expeditions", async (CreateExpeditionRequest req) =>
        {
            if (string.IsNullOrWhiteSpace(req.Name)) return Results.BadRequest("Expedition name required.");
            var id = await db.CreateExpeditionAsync(
                req.Name.Trim(),
                req.StartedAt,
                req.EndedAt,
                req.Notes ?? "",
                req.CloseActiveExpeditions);
            return Results.Ok(new { id, expeditions = db.GetExpeditions() });
        });

        app.MapPut("/api/expeditions/{id:long}", async (long id, UpdateExpeditionRequest req) =>
        {
            if (id <= 0 || string.IsNullOrWhiteSpace(req.Name)) return Results.BadRequest("Valid expedition id and name required.");
            var updated = await db.UpdateExpeditionAsync(id, req.Name.Trim(), req.StartedAt, req.EndedAt, req.Notes ?? "");
            if (!updated) return Results.NotFound();
            return Results.Ok(new { updated = true, expeditions = db.GetExpeditions() });
        });

        app.MapDelete("/api/expeditions/{id:long}", async (long id) =>
        {
            await db.DeleteExpeditionAsync(id);
            return Results.Ok(new { deleted = true, expeditions = db.GetExpeditions() });
        });

        app.MapPost("/api/mission-waypoints", async (AddMissionWaypointRequest req) =>
        {
            var settings = db.GetSettings();
            var (added, message, id) = await db.AddMissionWaypointAsync(
                req.SystemName,
                req.SuggestedBy ?? "CMDR",
                req.Notes,
                req.Status ?? "Accepted");
            if (added)
                await hub.Clients.All.SendAsync("AtlasUpdated");
            return Results.Ok(new
            {
                added,
                id,
                message,
                missionWaypoints = db.GetMissionWaypoints(settings.UppercaseSuffixes)
            });
        });

        app.MapPut("/api/mission-waypoints/{id:long}/status", async (long id, UpdateMissionWaypointStatusRequest req) =>
        {
            var settings = db.GetSettings();
            await db.UpdateMissionWaypointStatusAsync(id, req.Status);
            await hub.Clients.All.SendAsync("AtlasUpdated");
            return Results.Ok(new { updated = true, missionWaypoints = db.GetMissionWaypoints(settings.UppercaseSuffixes) });
        });

        app.MapDelete("/api/mission-waypoints/{id:long}", async (long id) =>
        {
            var settings = db.GetSettings();
            await db.DeleteMissionWaypointAsync(id);
            await hub.Clients.All.SendAsync("AtlasUpdated");
            return Results.Ok(new { deleted = true, missionWaypoints = db.GetMissionWaypoints(settings.UppercaseSuffixes) });
        });

        // Ephemeral in-memory full-resolution PNG buffer for Stream View FIFO showcase & immediate Discord posts.
        // Local disk (Snapshots/) stores only compact 640x360 WebP thumbnails; full PNGs are discarded from RAM
        // right after Stream View finishes displaying them (or automatically after 5 minutes).
        var ephemeralFullPlates = new ConcurrentDictionary<long, (byte[] PngBytes, DateTime ExpiresUtc)>();

        void PruneEphemeralPlates()
        {
            var now = DateTime.UtcNow;
            foreach (var kv in ephemeralFullPlates)
            {
                if (kv.Value.ExpiresUtc <= now)
                    ephemeralFullPlates.TryRemove(kv.Key, out _);
            }
            if (ephemeralFullPlates.Count > 12)
            {
                foreach (var oldKey in ephemeralFullPlates
                    .OrderBy(kv => kv.Value.ExpiresUtc)
                    .Take(ephemeralFullPlates.Count - 12)
                    .Select(kv => kv.Key)
                    .ToList())
                {
                    ephemeralFullPlates.TryRemove(oldKey, out _);
                }
            }
        }

        static byte[]? TryDecodeDataUrlBase64(string? dataUrlOrBase64)
        {
            if (string.IsNullOrWhiteSpace(dataUrlOrBase64)) return null;
            var raw = dataUrlOrBase64;
            var commaIdx = raw.IndexOf(',');
            if (commaIdx >= 0) raw = raw[(commaIdx + 1)..];
            try { return Convert.FromBase64String(raw); }
            catch { return null; }
        }

        static string GetSnapshotMime(string filePath) =>
            Path.GetExtension(filePath).ToLowerInvariant() switch
            {
                ".webp" => "image/webp",
                ".jpg" or ".jpeg" => "image/jpeg",
                _ => "image/png"
            };

        // NASA-Style Cartographic Telemetry Plate Snapshots
        app.MapPost("/api/snapshots", async (SaveCartoSnapshotRequest req) =>
        {
            if (string.IsNullOrWhiteSpace(req.ImagePngBase64))
                return Results.BadRequest(new { error = "ImagePngBase64 is required." });

            // Avoid duplicate automatic captures for the exact same body + plate class (allows portrait + close binary + multi-remnant system overview!)
            if (req.IsAutoCaptured && db.HasCartoSnapshotForBody(req.SystemAddress, req.BodyId, req.Headline))
            {
                return Results.Ok(new { saved = false, duplicate = true, message = "Auto-snapshot already archived for this body." });
            }

            var fullPngBytes = TryDecodeDataUrlBase64(req.ImagePngBase64);
            if (fullPngBytes is null)
                return Results.BadRequest(new { error = "Invalid PNG base64 payload." });

            var thumbWebpBytes = TryDecodeDataUrlBase64(req.ThumbnailWebpBase64);

            var snapDir = Path.Combine(activeDataDir, "Snapshots");
            Directory.CreateDirectory(snapDir);

            var slugBase = string.IsNullOrWhiteSpace(req.BodyName) ? req.SystemName : req.BodyName;
            var safeSlug = new string([.. slugBase.Select(ch => char.IsLetterOrDigit(ch) ? ch : '_')]).Trim('_');
            if (safeSlug.Length > 48) safeSlug = safeSlug[..48];
            var tsStamp = DateTime.UtcNow.ToString("yyyyMMdd_HHmmss");
            var fullPngFileName = $"CEPHEUS_{tsStamp}_{safeSlug}.png";

            // Store ONLY compact WebP thumbnail locally for Atlas gallery when provided; keep full PNG in RAM only!
            var diskBytes = thumbWebpBytes ?? fullPngBytes;
            var diskExt = thumbWebpBytes is not null ? ".webp" : ".png";
            var fileName = $"CEPHEUS_{tsStamp}_{safeSlug}{diskExt}";
            var filePath = Path.Combine(snapDir, fileName);
            await File.WriteAllBytesAsync(filePath, diskBytes);

            var id = await db.InsertCartoSnapshotAsync(
                req.SystemAddress,
                req.SystemName,
                req.BodyId,
                req.BodyName,
                req.Headline,
                req.WhyInteresting,
                req.Tags ?? [],
                req.IsAutoCaptured,
                filePath,
                req.Width > 0 ? req.Width : 1280,
                req.Height > 0 ? req.Height : 720);

            // Cache full-res PNG in RAM temporarily for Stream View FIFO queue (?full=1)
            PruneEphemeralPlates();
            ephemeralFullPlates[id] = (fullPngBytes, DateTime.UtcNow.AddMinutes(5));

            await hub.Clients.All.SendAsync("AtlasUpdated");
            var settings = db.GetSettings();
            var savedSnap = db.GetCartoSnapshotById(id, settings.UppercaseSuffixes);
            if (savedSnap is not null)
            {
                bool isFreak = savedSnap.Tags.Any(t =>
                    t.Contains("HIGH-G", StringComparison.OrdinalIgnoreCase) ||
                    t.Contains("COMET", StringComparison.OrdinalIgnoreCase) ||
                    t.Contains("POTATO", StringComparison.OrdinalIgnoreCase) ||
                    t.Contains("HYPER-SPIN", StringComparison.OrdinalIgnoreCase) ||
                    t.Contains("BLACK HOLE", StringComparison.OrdinalIgnoreCase) ||
                    t.Contains("PHENOMENA", StringComparison.OrdinalIgnoreCase) ||
                    t.Contains("RECORD", StringComparison.OrdinalIgnoreCase));
                await hub.Clients.All.SendAsync("LiveEvent", new LiveEventEnvelope
                {
                    Type = "SnapshotCaptured",
                    Timestamp = DateTime.UtcNow,
                    SystemAddress = savedSnap.SystemAddress,
                    SystemName = savedSnap.SystemName,
                    DisplayName = savedSnap.SystemDisplayName,
                    BodyId = savedSnap.BodyId,
                    BodyName = savedSnap.BodyDisplayName,
                    Title = savedSnap.Headline,
                    Subtitle = savedSnap.WhyInteresting,
                    Severity = isFreak ? "phenomenon" : "highlight",
                    Payload = new
                    {
                        id = savedSnap.Id,
                        bodyDisplayName = savedSnap.BodyDisplayName,
                        systemDisplayName = savedSnap.SystemDisplayName,
                        headline = savedSnap.Headline,
                        whyInteresting = savedSnap.WhyInteresting,
                        tags = savedSnap.Tags,
                        isFreakOfNature = isFreak,
                        isAutoCaptured = savedSnap.IsAutoCaptured,
                        imageUrl = $"/api/snapshots/{savedSnap.Id}/image?full=1"
                    }
                });
            }
            var autoPostedToDiscord = false;
            if (savedSnap is not null &&
                settings.Discord.WebhookEnabled &&
                settings.Discord.WebhookAutoPostPlates &&
                !string.IsNullOrWhiteSpace(settings.Discord.WebhookUrl))
            {
                autoPostedToDiscord = true;
                // Upload FULL-RES PNG straight from RAM to Discord!
                _ = discord.SendSnapshotWebhookAsync(
                    savedSnap,
                    overrideImageBytes: fullPngBytes,
                    overrideFileName: fullPngFileName);
            }
            return Results.Ok(new
            {
                saved = true,
                id,
                autoPostedToDiscord,
                storedThumbnailKb = Math.Round(diskBytes.Length / 1024.0, 1),
                snapshot = savedSnap
            });
        });

        app.MapGet("/api/snapshots/{id:long}/image", (long id, int? full) =>
        {
            if (full == 1 && ephemeralFullPlates.TryGetValue(id, out var eph))
            {
                if (eph.ExpiresUtc > DateTime.UtcNow)
                    return Results.File(eph.PngBytes, "image/png");
                ephemeralFullPlates.TryRemove(id, out _);
            }
            var snap = db.GetCartoSnapshotById(id, uppercaseSuffixes: true);
            if (snap is null)
                return Results.NotFound();
            var resolvedPath = snap.FilePath;
            if (!File.Exists(resolvedPath))
            {
                var movedCandidate = Path.Combine(activeDataDir, "Snapshots", Path.GetFileName(resolvedPath));
                if (File.Exists(movedCandidate))
                    resolvedPath = movedCandidate;
                else
                    return Results.NotFound();
            }
            return Results.File(resolvedPath, GetSnapshotMime(resolvedPath));
        });

        // Stream View calls this once a queued plate finishes its 10s display so full PNG is immediately freed from RAM
        app.MapDelete("/api/snapshots/{id:long}/ephemeral-full", (long id) =>
        {
            var removed = ephemeralFullPlates.TryRemove(id, out _);
            PruneEphemeralPlates();
            return Results.Ok(new { discarded = removed });
        });

        // Export a fresh full-resolution lossless PNG directly to the user's Pictures\CEPHEUS\ folder
        app.MapPost("/api/snapshots/export-pictures", async (ExportPicturesPlateRequest req) =>
        {
            var pngBytes = TryDecodeDataUrlBase64(req.ImagePngBase64);
            if (pngBytes is null)
                return Results.BadRequest(new { ok = false, message = "Invalid PNG payload." });

            var picturesRoot = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures);
            if (string.IsNullOrWhiteSpace(picturesRoot))
                picturesRoot = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Pictures");
            var exportDir = Path.Combine(picturesRoot, "CEPHEUS");
            Directory.CreateDirectory(exportDir);

            var slugBase = string.IsNullOrWhiteSpace(req.BodyName) ? req.SystemName : req.BodyName;
            var safeSlug = new string([.. slugBase.Select(ch => char.IsLetterOrDigit(ch) ? ch : '_')]).Trim('_');
            if (string.IsNullOrWhiteSpace(safeSlug)) safeSlug = "Plate";
            if (safeSlug.Length > 52) safeSlug = safeSlug[..52];
            var fileName = $"CEPHEUS_{DateTime.Now:yyyyMMdd_HHmmss}_{safeSlug}.png";
            var filePath = Path.Combine(exportDir, fileName);
            await File.WriteAllBytesAsync(filePath, pngBytes);

            return Results.Ok(new
            {
                ok = true,
                fileName,
                filePath,
                folderPath = exportDir,
                sizeKb = Math.Round(pngBytes.Length / 1024.0, 1),
                message = $"Saved full PNG ({pngBytes.Length / 1024.0:N0} KB) → Pictures\\CEPHEUS\\{fileName}"
            });
        });

        app.MapPost("/api/snapshots/open-pictures-folder", () =>
        {
            var picturesRoot = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures);
            if (string.IsNullOrWhiteSpace(picturesRoot))
                picturesRoot = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Pictures");
            var exportDir = Path.Combine(picturesRoot, "CEPHEUS");
            Directory.CreateDirectory(exportDir);
            try
            {
                Process.Start(new ProcessStartInfo("explorer.exe", $"\"{exportDir}\"") { UseShellExecute = true });
                return Results.Ok(new { ok = true, folderPath = exportDir });
            }
            catch (Exception ex)
            {
                return Results.Ok(new { ok = false, folderPath = exportDir, message = ex.Message });
            }
        });

        // Replace an existing legacy PNG snapshot with a compact WebP thumbnail and reclaim disk space
        app.MapPost("/api/snapshots/{id:long}/replace-thumbnail", async (long id, ReplaceSnapshotThumbnailRequest req) =>
        {
            var snap = db.GetCartoSnapshotById(id, uppercaseSuffixes: true);
            if (snap is null) return Results.NotFound(new { ok = false, message = "Snapshot not found." });
            var webpBytes = TryDecodeDataUrlBase64(req.ThumbnailWebpBase64);
            if (webpBytes is null) return Results.BadRequest(new { ok = false, message = "Invalid WebP thumbnail payload." });

            var oldPath = snap.FilePath;
            long oldBytes = File.Exists(oldPath) ? new FileInfo(oldPath).Length : 0;
            var snapDir = Path.Combine(activeDataDir, "Snapshots");
            Directory.CreateDirectory(snapDir);
            var baseName = Path.GetFileNameWithoutExtension(oldPath);
            var newPath = Path.Combine(snapDir, $"{baseName}.webp");
            await File.WriteAllBytesAsync(newPath, webpBytes);
            await db.UpdateCartoSnapshotFileAsync(id, newPath, req.Width > 0 ? req.Width : 640, req.Height > 0 ? req.Height : 360);

            if (!string.Equals(oldPath, newPath, StringComparison.OrdinalIgnoreCase) && File.Exists(oldPath))
            {
                try { File.Delete(oldPath); } catch { }
            }

            return Results.Ok(new
            {
                ok = true,
                oldBytes,
                newBytes = (long)webpBytes.Length,
                savedBytes = Math.Max(0L, oldBytes - webpBytes.Length)
            });
        });

        app.MapPost("/api/snapshots/{id:long}/discord", async (long id, HttpRequest httpReq) =>
        {
            var settings = db.GetSettings();
            var snap = db.GetCartoSnapshotById(id, settings.UppercaseSuffixes);
            if (snap is null) return Results.NotFound(new { ok = false, message = "Snapshot not found." });

            byte[]? fullBytes = null;
            string? fullName = null;

            // 1) Optional freshly re-rendered full-res PNG in POST body
            if (httpReq.ContentLength is > 0)
            {
                try
                {
                    var bodyReq = await httpReq.ReadFromJsonAsync<RepostSnapshotDiscordRequest>();
                    var decoded = TryDecodeDataUrlBase64(bodyReq?.ImagePngBase64);
                    if (decoded is not null)
                    {
                        fullBytes = decoded;
                        fullName = Path.ChangeExtension(Path.GetFileName(snap.FilePath), ".png");
                    }
                }
                catch { }
            }
            // 2) Otherwise check ephemeral full-PNG RAM cache if still hot
            if (fullBytes is null && ephemeralFullPlates.TryGetValue(id, out var eph) && eph.ExpiresUtc > DateTime.UtcNow)
            {
                fullBytes = eph.PngBytes;
                fullName = Path.ChangeExtension(Path.GetFileName(snap.FilePath), ".png");
            }

            var (ok, message) = await discord.SendSnapshotWebhookAsync(
                snap,
                overrideImageBytes: fullBytes,
                overrideFileName: fullName);
            return Results.Ok(new { ok, message });
        });

        app.MapDelete("/api/snapshots/{id:long}", async (long id) =>
        {
            ephemeralFullPlates.TryRemove(id, out _);
            await db.DeleteCartoSnapshotAsync(id);
            await hub.Clients.All.SendAsync("AtlasUpdated");
            return Results.Ok(new { deleted = true });
        });

        app.MapGet("/api/twitch/status", () => Results.Ok(new { connected = twitch.IsConnected, message = twitch.StatusMessage }));
        app.MapPost("/api/twitch/reconnect", () =>
        {
            twitch.Start();
            return Results.Ok(new { connected = twitch.IsConnected, message = twitch.StatusMessage });
        });

        app.MapPost("/api/twitch/release-control", async (bool? clearQueue) =>
        {
            await twitch.ReleaseControlAsync(clearQueue: clearQueue ?? true, reason: "cmdr_override");
            return Results.Ok(twitch.GetControlStateSnapshot());
        });
        app.MapPost("/api/twitch/refresh-token", async () =>
        {
            var (ok, message) = await twitch.RefreshOAuthTokenAsync();
            if (ok) twitch.Start();
            return Results.Ok(new { ok, message, connected = twitch.IsConnected, status = twitch.StatusMessage });
        });

        app.MapPost("/api/archive/backup", async () =>
        {
            var backupDir = Path.Combine(activeDataDir, "Backups");
            var (filePath, sizeBytes) = await db.CreateOnlineBackupAsync(backupDir);
            return Results.Ok(new { filePath, sizeBytes, message = $"Backup saved ({sizeBytes / 1024.0:N0} KB): {filePath}" });
        });

        app.MapGet("/api/storage/info", () =>
        {
            var defaultDir = GetDefaultDataDirectory();
            var configuredDir = GetConfiguredDataDirectory();
            var dbFileSize = File.Exists(dbPath) ? new FileInfo(dbPath).Length : 0L;
            var restartRequired = !string.Equals(
                Path.TrimEndingDirectorySeparator(Path.GetFullPath(configuredDir)),
                Path.TrimEndingDirectorySeparator(Path.GetFullPath(activeDataDir)),
                StringComparison.OrdinalIgnoreCase);

            return Results.Ok(new
            {
                currentDirectory = activeDataDir,
                configuredDirectory = configuredDir,
                defaultDirectory = defaultDir,
                isCustom = !string.Equals(
                    Path.TrimEndingDirectorySeparator(Path.GetFullPath(configuredDir)),
                    Path.TrimEndingDirectorySeparator(Path.GetFullPath(defaultDir)),
                    StringComparison.OrdinalIgnoreCase),
                databasePath = dbPath,
                databaseSizeBytes = dbFileSize,
                snapshotsDirectory = Path.Combine(activeDataDir, "Snapshots"),
                backupsDirectory = Path.Combine(activeDataDir, "Backups"),
                shipsDirectory = Path.Combine(activeDataDir, "models", "ships"),
                restartRequired,
                canBrowse = pickFolderHandler is not null
            });
        });

        app.MapPost("/api/storage/open", (string? sub) =>
        {
            var target = (sub ?? string.Empty).Trim().ToLowerInvariant() switch
            {
                "snapshots" => Path.Combine(activeDataDir, "Snapshots"),
                "backups" => Path.Combine(activeDataDir, "Backups"),
                "ships" => Path.Combine(activeDataDir, "models", "ships"),
                "configured" => GetConfiguredDataDirectory(),
                _ => activeDataDir
            };
            try
            {
                Directory.CreateDirectory(target);
                Process.Start(new ProcessStartInfo("explorer.exe", $"\"{target}\"") { UseShellExecute = true });
                return Results.Ok(new { ok = true, folderPath = target });
            }
            catch (Exception ex)
            {
                return Results.Ok(new { ok = false, folderPath = target, message = ex.Message });
            }
        });

        app.MapPost("/api/storage/pick-folder", async () =>
        {
            if (pickFolderHandler is null)
                return Results.Ok(new { supported = false, selectedPath = (string?)null });

            try
            {
                var chosen = await pickFolderHandler(GetConfiguredDataDirectory());
                return Results.Ok(new { supported = true, selectedPath = chosen });
            }
            catch (Exception ex)
            {
                return Results.Ok(new { supported = true, selectedPath = (string?)null, message = ex.Message });
            }
        });

        app.MapPost("/api/storage/directory", async (StorageDirectoryRequest req, CancellationToken reqCt) =>
        {
            var raw = (req.TargetDirectory ?? string.Empty).Trim();
            if (string.IsNullOrWhiteSpace(raw))
                return Results.BadRequest(new { ok = false, message = "Target directory cannot be empty." });

            string fullTarget;
            try
            {
                fullTarget = Path.TrimEndingDirectorySeparator(Path.GetFullPath(raw));
                if (!Path.IsPathRooted(fullTarget))
                    return Results.BadRequest(new { ok = false, message = "Please enter an absolute folder path (e.g. D:\\CepheusData)." });
            }
            catch (Exception ex)
            {
                return Results.BadRequest(new { ok = false, message = $"Invalid path: {ex.Message}" });
            }

            try
            {
                Directory.CreateDirectory(fullTarget);
                // Verify write permissions with a temporary probe file
                var probeFile = Path.Combine(fullTarget, $".cepheus_write_test_{Guid.NewGuid():N}.tmp");
                await File.WriteAllTextAsync(probeFile, "ok", reqCt);
                File.Delete(probeFile);
            }
            catch (Exception ex)
            {
                return Results.BadRequest(new { ok = false, message = $"Folder is not writable: {ex.Message}" });
            }

            var currentFull = Path.TrimEndingDirectorySeparator(Path.GetFullPath(activeDataDir));
            var defaultFull = Path.TrimEndingDirectorySeparator(Path.GetFullPath(GetDefaultDataDirectory()));
            var sameAsActive = string.Equals(fullTarget, currentFull, StringComparison.OrdinalIgnoreCase);

            int copiedFiles = 0;
            bool copiedDb = false;

            if (!sameAsActive && req.CopyExistingData)
            {
                try
                {
                    var destDb = Path.Combine(fullTarget, "cepheus.db");
                    if (File.Exists(destDb))
                    {
                        // Preserve any pre-existing database in the destination before copying
                        var prevStamp = DateTime.Now.ToString("yyyyMMdd-HHmmss");
                        File.Move(destDb, Path.Combine(fullTarget, $"cepheus.prev-{prevStamp}.db"));
                    }
                    await db.CreateOnlineBackupToFileAsync(destDb, reqCt);
                    copiedDb = true;
                    copiedFiles++;

                    foreach (var subDirRel in new[] { "Snapshots", "Backups", Path.Combine("models", "ships") })
                    {
                        var srcSub = Path.Combine(activeDataDir, subDirRel);
                        if (!Directory.Exists(srcSub)) continue;
                        var dstSub = Path.Combine(fullTarget, subDirRel);
                        Directory.CreateDirectory(dstSub);
                        foreach (var srcFile in Directory.EnumerateFiles(srcSub, "*", SearchOption.TopDirectoryOnly))
                        {
                            var dstFile = Path.Combine(dstSub, Path.GetFileName(srcFile));
                            if (!File.Exists(dstFile))
                            {
                                File.Copy(srcFile, dstFile, overwrite: false);
                                copiedFiles++;
                            }
                        }
                    }

                    // Rewrite CartoSnapshots.FilePath rows inside the migrated DB so Discord reposts,
                    // Atlas thumbnails, and deletions all point directly at the new Snapshots folder!
                    CartographyDatabase.RewriteSnapshotPathsInFile(destDb, Path.Combine(fullTarget, "Snapshots"));
                }
                catch (Exception ex)
                {
                    return Results.BadRequest(new { ok = false, message = $"Failed copying data to new folder: {ex.Message}" });
                }
            }

            var isDefaultTarget = string.Equals(fullTarget, defaultFull, StringComparison.OrdinalIgnoreCase);
            SaveConfiguredDataDirectory(isDefaultTarget ? null : fullTarget);

            var msg = sameAsActive
                ? $"Data directory confirmed: {fullTarget}"
                : copiedDb
                    ? $"Copied database & {Math.Max(0, copiedFiles - 1)} file(s) to {fullTarget}. Restart C.E.P.H.E.U.S. to switch active storage."
                    : $"Storage pointer updated to {fullTarget}. Restart C.E.P.H.E.U.S. to load from the new directory.";

            return Results.Ok(new
            {
                ok = true,
                currentDirectory = activeDataDir,
                configuredDirectory = fullTarget,
                defaultDirectory = defaultFull,
                isCustom = !isDefaultTarget,
                restartRequired = !sameAsActive,
                copiedFiles,
                message = msg
            });
        });

        app.MapPost("/api/storage/reset", () =>
        {
            var defaultFull = Path.TrimEndingDirectorySeparator(Path.GetFullPath(GetDefaultDataDirectory()));
            var currentFull = Path.TrimEndingDirectorySeparator(Path.GetFullPath(activeDataDir));
            SaveConfiguredDataDirectory(null);
            var restartRequired = !string.Equals(defaultFull, currentFull, StringComparison.OrdinalIgnoreCase);
            return Results.Ok(new
            {
                ok = true,
                currentDirectory = activeDataDir,
                configuredDirectory = defaultFull,
                defaultDirectory = defaultFull,
                isCustom = false,
                restartRequired,
                message = restartRequired
                    ? $"Reset storage pointer to default ({defaultFull}). Restart C.E.P.H.E.U.S. to switch back."
                    : $"Already using the default data directory ({defaultFull})."
            });
        });

        app.MapGet("/api/archive/export-csv", () =>
        {
            var settings = db.GetSettings();
            var csv = db.ExportDiscoveriesCsv(settings.UppercaseSuffixes);
            var bytes = System.Text.Encoding.UTF8.GetBytes(csv);
            return Results.File(bytes, "text/csv; charset=utf-8", $"Cepheus-Discoveries-{DateTime.Now:yyyyMMdd}.csv");
        });

        app.MapPost("/api/archive/query", (ArchiveQueryRequest req) =>
        {
            var settings = db.GetSettings();
            return Results.Ok(db.QueryArchive(req, settings.UppercaseSuffixes));
        });

        app.MapGet("/api/archive/nasa/lookup", async (string name, CancellationToken ct) =>
        {
            var resp = await nasa.LookupSystemAsync(name, ct);
            return Results.Ok(resp);
        });

        app.MapGet("/api/archive/lookup", async (string name, bool? forceEdsm, CancellationToken ct) =>
        {
            var settings = db.GetSettings();
            var q = (name ?? string.Empty).Trim();
            if (string.IsNullOrWhiteSpace(q))
            {
                return Results.Ok(new ArchiveSystemLookupResponse
                {
                    Found = false,
                    DataSource = "local",
                    Message = "Enter a system name to search."
                });
            }

            if (forceEdsm != true)
            {
                var localAddr = db.FindSystemAddressByName(q);
                if (localAddr.HasValue)
                {
                    var det = db.GetSystemDetail(localAddr.Value, settings.UppercaseSuffixes);
                    if (det is not null)
                    {
                        double? distShip = null;
                        var snap = db.GetCommanderSnapshot(false);
                        if (snap.CurrentSystemAddress.HasValue)
                        {
                            var shipPos = db.GetSystemQuickInfo(snap.CurrentSystemAddress.Value);
                            if (shipPos.HasValue)
                            {
                                distShip = Math.Sqrt(
                                    Math.Pow(det.System.X - shipPos.Value.X, 2) +
                                    Math.Pow(det.System.Y - shipPos.Value.Y, 2) +
                                    Math.Pow(det.System.Z - shipPos.Value.Z, 2));
                            }
                        }

                        return Results.Ok(new ArchiveSystemLookupResponse
                        {
                            Found = true,
                            DataSource = "local",
                            PhaseEstimated = false,
                            DistanceFromShip = distShip,
                            Message = $"Loaded from local CMDR archive ({det.Bodies.Count} bodies).",
                            Detail = det
                        });
                    }
                }
            }

            // Spansh-first remote lookup (local RemoteSystemCache -> Spansh live dump -> EDSM fallback only if Spansh has no/empty data)
            var spanshRemote = await spansh.FetchRemoteSystemPreviewAsync(q, settings.UppercaseSuffixes, ct);
            if (spanshRemote.Found && spanshRemote.Detail is not null && spanshRemote.Detail.Bodies.Count > 0)
            {
                return Results.Ok(spanshRemote);
            }

            var remote = await edsm.FetchRemoteSystemPreviewAsync(q, settings.UppercaseSuffixes, ct);
            if (!remote.Found && spanshRemote.Found)
            {
                return Results.Ok(spanshRemote);
            }
            return Results.Ok(remote);
        });

        app.MapPost("/api/discord/sync", async () =>
        {
            await UpdateDiscordPresenceAsync(discord, db, sync);
            return Results.Ok(new { connected = discord.IsRpcConnected, message = discord.RpcStatusMessage });
        });

        app.MapPost("/api/discord/test-webhook", async (DiscordWebhookTestRequest req) =>
        {
            var existing = db.GetSettings();
            var url = req.WebhookUrl == MaskedSentinel ? existing.Discord.WebhookUrl : req.WebhookUrl;
            var (ok, message) = await discord.SendTestWebhookAsync(
                overrideWebhookUrl: url,
                overrideImageFormat: req.ImageFormat,
                overrideIncludeDescription: req.IncludeDescription,
                overrideAutoPostPlates: req.AutoPostPlates,
                overrideSendTextDiscoveries: req.SendTextDiscoveries,
                systemDisplayName: BuildCommanderSnapshot(db, sync).CurrentSystemDisplayName ?? "Deep Space",
                customPngBase64: req.ImagePngBase64,
                customTitle: req.Title,
                customHeadline: req.Headline,
                customDescription: req.Description,
                customFileName: req.FileName);
            return Results.Ok(new { ok, message });
        });

        app.MapGet("/api/jumps", () =>
        {
            var settings = db.GetSettings();
            return Results.Ok(db.GetJumpHistory(settings.UppercaseSuffixes));
        });

        app.MapGet("/api/commander", () => Results.Ok(BuildCommanderSnapshot(db, sync)));
        app.MapGet("/api/ship", () => Results.Ok(sync.GetShipTelemetryBundle()));
        app.MapGet("/api/stats", () => Results.Ok(db.GetStats()));

        app.MapGet("/api/settings", () =>
        {
            var settings = db.GetSettings();
            return Results.Ok(new
            {
                settings = MaskSensitiveSettings(settings, MaskedSentinel),
                hasEdsmApiKey = !string.IsNullOrWhiteSpace(settings.Edsm.ApiKey)
            });
        });

        app.MapPut("/api/settings", async (AppSettings incoming) =>
        {
            var existing = db.GetSettings();
            // Preserve masked secrets if unchanged
            if (incoming.Edsm.ApiKey == MaskedSentinel)
                incoming.Edsm.ApiKey = existing.Edsm.ApiKey;
            if (incoming.Discord.WebhookUrl == MaskedSentinel)
                incoming.Discord.WebhookUrl = existing.Discord.WebhookUrl;
            if (incoming.Twitch.OAuthToken == MaskedSentinel)
                incoming.Twitch.OAuthToken = existing.Twitch.OAuthToken;
            if (incoming.Twitch.RefreshToken == MaskedSentinel)
                incoming.Twitch.RefreshToken = existing.Twitch.RefreshToken;
            // Enforce safe Turn-Taking bounds (idle timeout >= 5s especially when Max Turn == 0 unlimited!)
            incoming.Twitch.TurnIdleTimeoutSeconds = Math.Clamp(incoming.Twitch.TurnIdleTimeoutSeconds, 5, 300);
            incoming.Twitch.TurnMaxSeconds = Math.Clamp(incoming.Twitch.TurnMaxSeconds, 0, 600);
            incoming.Twitch.MaxQueueSize = Math.Clamp(incoming.Twitch.MaxQueueSize, 1, 20);
            incoming.Graphics ??= existing.Graphics;
            incoming.Graphics?.TargetFps = incoming.Graphics.TargetFps is 0 or 30 or 60 or 120 or 165
                    ? incoming.Graphics.TargetFps
                    : 0;

            await db.SaveSettingsAsync(incoming);
            twitch.Start();
            eddn.Start();
            _ = UpdateDiscordPresenceAsync(discord, db, sync);
            var safe = MaskSensitiveSettings(incoming, MaskedSentinel);
            await hub.Clients.All.SendAsync("SettingsUpdated", safe);
            var updatedRadar = BuildShipSpanshRadarSnapshot(db, spansh, BuildCommanderSnapshot(db, sync), incoming);
            await hub.Clients.All.SendAsync("SpanshRadarUpdated", updatedRadar);
            if (incoming.Eddn.ShowSpanshSectorRadar &&
                (existing.Eddn.SpanshSectorRadiusLy != incoming.Eddn.SpanshSectorRadiusLy || !existing.Eddn.ShowSpanshSectorRadar))
            {
                var cmdrNow = BuildCommanderSnapshot(db, sync);
                var (cx, cy, cz) = ResolveShipCoords(db, cmdrNow);
                var r = incoming.Eddn.SpanshSectorRadiusLy > 0 ? incoming.Eddn.SpanshSectorRadiusLy : 250.0;
                var label = !string.IsNullOrWhiteSpace(cmdrNow.CurrentSystemDisplayName)
                    ? cmdrNow.CurrentSystemDisplayName
                    : cmdrNow.CurrentSystemName;
                spansh.StartProgressiveSweepInBackground(cx, cy, cz, r, force: false, centerSystemName: label);
            }
            return Results.Ok(new
            {
                settings = safe,
                hasEdsmApiKey = !string.IsNullOrWhiteSpace(incoming.Edsm.ApiKey)
            });
        });

        app.MapPost("/api/import", async (bool? rebuild) =>
        {
            var prog = await sync.ImportAllLogsAsync(forceRebuild: rebuild == true);
            await BroadcastCommanderAsync(hub, db, sync);
            return Results.Ok(new
            {
                progress = prog,
                stats = db.GetStats()
            });
        });

        app.MapPost("/api/edsm/test", async (EdsmTestRequest req) =>
        {
            var existing = db.GetSettings();
            var key = req.ApiKey == MaskedSentinel ? existing.Edsm.ApiKey : req.ApiKey;
            var (ok, message) = await edsm.TestConnectionAsync(req.CommanderName, key);
            return Results.Ok(new { ok, message });
        });

        app.MapPost("/api/edsm/check-route", async () =>
        {
            var snap = BuildCommanderSnapshot(db, sync);
            var names = snap.ActiveNavRoute.Select(w => w.StarSystem).ToList();
            var count = await edsm.LookupSystemsBatchAsync(names);
            var updated = BuildCommanderSnapshot(db, sync);
            await hub.Clients.All.SendAsync("CommanderUpdated", updated);
            return Results.Ok(new { checkedCount = count, commander = updated });
        });

        app.MapPost("/api/edsm/uplink", async () =>
        {
            var (sent, message) = await edsm.FlushUplinkQueueAsync();
            await BroadcastCommanderAsync(hub, db, sync);
            return Results.Ok(new { sent, message });
        });

        app.MapPost("/api/edsm/import-logs", async () =>
        {
            var (imported, message) = await edsm.ImportEdsmFlightLogsAsync();
            await BroadcastCommanderAsync(hub, db, sync);
            return Results.Ok(new { imported, message, stats = db.GetStats() });
        });

        app.MapGet("/api/edsm/bulk-status", () => Results.Ok(edsm.CurrentBulkProgress));

        app.MapPost("/api/edsm/bulk-uplink", (EdsmBulkRequest? req) =>
        {
            var autoTril = req?.AutoTrilaterateAfter ?? db.GetSettings().Edsm.AutoTrilaterateUnlocked;
            var (started, message) = edsm.StartBulkUplinkArchive(autoTril);
            return Results.Ok(new { started, message, progress = edsm.CurrentBulkProgress });
        });

        app.MapPost("/api/edsm/sync-all", (EdsmBulkRequest? req) =>
        {
            var autoTril = req?.AutoTrilaterateAfter ?? db.GetSettings().Edsm.AutoTrilaterateUnlocked;
            var (started, message) = edsm.StartSyncAllSystemsStatus(autoTril);
            return Results.Ok(new { started, message, progress = edsm.CurrentBulkProgress });
        });

        app.MapPost("/api/edsm/retrilaterate-legacy", () =>
        {
            var (started, message) = edsm.StartRetrilaterateLegacySystems();
            return Results.Ok(new { started, message, progress = edsm.CurrentBulkProgress });
        });

        app.MapPost("/api/edsm/bulk-cancel", () =>
        {
            edsm.CancelBulkOperation();
            return Results.Ok(new { cancelled = true, progress = edsm.CurrentBulkProgress });
        });

        app.MapGet("/api/edsm/anchors", () =>
        {
            var settings = db.GetSettings();
            return Results.Ok(db.GetEdsmAnchors(settings.UppercaseSuffixes));
        });

        app.MapPost("/api/edsm/anchors/pull", async (PullAnchorsRequest? req) =>
        {
            var snap = BuildCommanderSnapshot(db, sync);
            double? nx = req?.NearX, ny = req?.NearY, nz = req?.NearZ;
            if (!nx.HasValue && snap.CurrentSystemAddress.HasValue)
            {
                var cur = db.GetGalaxySystems(false).FirstOrDefault(s => s.SystemAddress == snap.CurrentSystemAddress.Value);
                if (cur is not null) { nx = cur.X; ny = cur.Y; nz = cur.Z; }
            }
            var (added, anchors, message) = await edsm.FetchRandomLockedAnchorsAsync(req?.Count);
            return Results.Ok(new { added, anchors, message });
        });

        app.MapDelete("/api/edsm/anchors/dynamic", async () =>
        {
            await db.ClearDynamicEdsmAnchorsAsync();
            var anchors = db.GetEdsmAnchors(db.GetSettings().UppercaseSuffixes);
            await hub.Clients.All.SendAsync("EdsmAnchorsUpdated", anchors);
            return Results.Ok(new { anchors, message = "Reset to 6 canonical locked galactic anchors." });
        });

        app.MapGet("/api/eddn/status", () => Results.Ok(eddn.GetStatusSnapshot()));
        app.MapPost("/api/eddn/reconnect", () =>
        {
            eddn.Start();
            return Results.Ok(eddn.GetStatusSnapshot());
        });

        app.MapPost("/api/integrity/check", async (bool? gapFill) =>
        {
            var settings = db.GetSettings();
            var report = db.RunArchiveIntegrityCheck(settings.UppercaseSuffixes);
            if (gapFill == true && report.IncompleteSystems > 0)
            {
                var filled = await spansh.GapFillIncompleteSystemsAsync(maxSystems: 15);
                if (filled < 15)
                {
                    filled += await edsm.GapFillIncompleteSystemsAsync(maxSystems: Math.Max(1, 15 - filled));
                }
                report = db.RunArchiveIntegrityCheck(settings.UppercaseSuffixes);
                report.GapFillCompleted = filled;
            }
            setIntegrity(report);
            await hub.Clients.All.SendAsync("IntegrityReportUpdated", report);
            return Results.Ok(report);
        });

        app.MapPost("/api/import-folder", async (ImportFolderRequest req) =>
        {
            var prog = await sync.ImportDirectoryAsync(req.FolderPath);
            await BroadcastCommanderAsync(hub, db, sync);
            return Results.Ok(new { progress = prog, stats = db.GetStats() });
        });

        // Unified Command Bus endpoint (ready for Phase 2 Twitch bot / Stream Deck / external triggers)
        app.MapPost("/api/active-view", (ActiveViewSnapshot snapshot) =>
        {
            setActiveView(snapshot);
            return Results.Ok(new { ok = true });
        });

        app.MapPost("/api/command", async (TerminalCommand command) =>
        {
            if (command.SystemAddress is null && !string.IsNullOrWhiteSpace(command.SystemName))
                command.SystemAddress = db.FindSystemAddressByName(command.SystemName);

            await hub.Clients.All.SendAsync("TerminalCommand", command);
            return Results.Ok(new { dispatched = true, command });
        });

        // Built-in Stream Overlay & Audio Simulation Triggers
        app.MapPost("/api/simulate/{scenario}", async (string scenario) =>
        {
            var settings = db.GetSettings();
            var snap = BuildCommanderSnapshot(db, sync);
            var targetSys = snap.CurrentSystemDisplayName ?? "Eodgorph NX-R D5-45";
            var targetAddr = snap.CurrentSystemAddress;

            // Resolve a realistic next-hop target for Hyperspace simulation (next NavRoute waypoint, or +48 Ly vector from current ship)
            var curQuick = targetAddr.HasValue ? db.GetSystemQuickInfo(targetAddr.Value) : null;
            var curIdx = targetAddr.HasValue ? snap.ActiveNavRoute.FindIndex(w => w.SystemAddress == targetAddr.Value) : -1;
            var simNextWp = (curIdx >= 0 && curIdx + 1 < snap.ActiveNavRoute.Count)
                ? snap.ActiveNavRoute[curIdx + 1]
                : snap.ActiveNavRoute.Skip(1).FirstOrDefault();
            var simJumpDestName = simNextWp?.DisplayName ?? "Preae Ain KT-Q E5-6";
            var simJumpStarClass = simNextWp?.StarClass ?? "A";
            var simJumpScoopable = simNextWp?.IsScoopable ?? true;
            double simTargetX = simNextWp?.X ?? ((curQuick?.X ?? 0) + 38.5);
            double simTargetY = simNextWp?.Y ?? ((curQuick?.Y ?? 0) + 12.2);
            double simTargetZ = simNextWp?.Z ?? ((curQuick?.Z ?? 0) + 28.4);

            // Resolve a realistic landable moon/planet in the current system for surface simulations
            var curDetail = targetAddr.HasValue ? db.GetSystemDetail(targetAddr.Value, settings.UppercaseSuffixes) : null;
            var simSurfaceBody = curDetail?.Bodies.FirstOrDefault(b => b.Category == "Planet" && b.Landable == true)
                ?? curDetail?.Bodies.FirstOrDefault(b => b.Category == "Planet")
                ?? curDetail?.Bodies.FirstOrDefault();
            int? simBodyId = simSurfaceBody?.BodyId;
            var simBodyRaw = simSurfaceBody?.Name ?? $"{targetSys} 1 a";
            var simBodyDisplay = simSurfaceBody?.DisplayName
                ?? $"{NameFormatter.FormatSystemName(targetSys, settings.UppercaseSuffixes)} 1 A";

            var ev = scenario.ToLowerInvariant() switch
            {
                "hyperspace" or "hyperspace_vector" or "hyperspace_tunnel" => new LiveEventEnvelope
                {
                    Type = "StartJump",
                    SystemAddress = simNextWp?.SystemAddress ?? targetAddr,
                    SystemName = simNextWp?.StarSystem ?? simJumpDestName,
                    DisplayName = NameFormatter.FormatSystemName(simJumpDestName, settings.UppercaseSuffixes),
                    Title = "HYPERSPACE TRANSIT INITIATED",
                    Subtitle = $"{NameFormatter.FormatSystemName(simJumpDestName, settings.UppercaseSuffixes)} (Class {simJumpStarClass})",
                    Severity = "highlight",
                    AudioKey = "jumping",
                    Payload = new
                    {
                        starClass = simJumpStarClass,
                        isScoopable = simJumpScoopable,
                        remainingJumps = snap.RemainingJumpsInRoute ?? (snap.ActiveNavRoute.Count > 1 ? snap.ActiveNavRoute.Count - 1 : 6),
                        fuelLevel = snap.FuelLevel > 0 ? snap.FuelLevel : 52.2,
                        fuelCapacity = snap.FuelCapacity,
                        targetX = simTargetX,
                        targetY = simTargetY,
                        targetZ = simTargetZ,
                        visualModeOverride = scenario.Equals("hyperspace_vector", StringComparison.OrdinalIgnoreCase)
                            ? "galaxy_vector"
                            : scenario.Equals("hyperspace_tunnel", StringComparison.OrdinalIgnoreCase)
                                ? "tunnel"
                                : null,
                        simulated = true
                    }
                },
                "arrival" => new LiveEventEnvelope
                {
                    Type = "FSDJump",
                    SystemAddress = targetAddr,
                    SystemName = targetSys,
                    DisplayName = NameFormatter.FormatSystemName(targetSys, settings.UppercaseSuffixes),
                    Title = "HYPERSPACE TRANSIT COMPLETE",
                    Subtitle = $"Arrived in {NameFormatter.FormatSystemName(targetSys, settings.UppercaseSuffixes)} (35.15 Ly)",
                    Severity = "highlight",
                    AudioKey = "dropping"
                },
                "honk" => new LiveEventEnvelope
                {
                    Type = "FSSDiscoveryScan",
                    SystemAddress = targetAddr,
                    DisplayName = NameFormatter.FormatSystemName(targetSys, settings.UppercaseSuffixes),
                    Title = "FSS DISCOVERY SCAN COMPLETE",
                    Subtitle = "14 orbital bodies · 2 non-bodies detected",
                    Severity = "info",
                    AudioKey = "honk"
                },
                "terraformable" => new LiveEventEnvelope
                {
                    Type = "Scan",
                    SystemAddress = targetAddr,
                    BodyName = $"{NameFormatter.FormatSystemName(targetSys, settings.UppercaseSuffixes)} 4",
                    Title = "TERRAFORMABLE CANDIDATE DETECTED",
                    Subtitle = $"{NameFormatter.FormatSystemName(targetSys, settings.UppercaseSuffixes)} 4 · High Metal Content · ★ FIRST DISCOVERY",
                    Severity = "highlight",
                    AudioKey = "terraformable"
                },
                "earthlike" => new LiveEventEnvelope
                {
                    Type = "Scan",
                    SystemAddress = targetAddr,
                    BodyName = $"{NameFormatter.FormatSystemName(targetSys, settings.UppercaseSuffixes)} 5",
                    Title = "EARTH-LIKE WORLD DETECTED",
                    Subtitle = $"{NameFormatter.FormatSystemName(targetSys, settings.UppercaseSuffixes)} 5 · Suitable for water-based life · ★ FIRST DISCOVERY",
                    Severity = "highlight",
                    AudioKey = "earthlike"
                },
                "dss" => new LiveEventEnvelope
                {
                    Type = "SAAScanComplete",
                    SystemAddress = targetAddr,
                    Title = "DSS COMPLETE · EFFICIENCY BONUS +25%",
                    Subtitle = $"{NameFormatter.FormatSystemName(targetSys, settings.UppercaseSuffixes)} 4 · Probes 5 / 6",
                    Severity = "success",
                    AudioKey = "dss_efficiency"
                },
                "all_identified" => new LiveEventEnvelope
                {
                    Type = "FSSAllBodiesFound",
                    SystemAddress = targetAddr,
                    Title = "ALL BODIES & SIGNALS IDENTIFIED",
                    Subtitle = $"{NameFormatter.FormatSystemName(targetSys, settings.UppercaseSuffixes)} — System Scan 100% Complete",
                    Severity = "success",
                    AudioKey = "all_identified"
                },
                "phenomenon" => new LiveEventEnvelope
                {
                    Type = "NotablePhenomenon",
                    SystemAddress = targetAddr,
                    Title = "NOTABLE STELLAR PHENOMENA DETECTED",
                    Subtitle = "Lagrange Cloud POI Signal Logged in Current System",
                    Severity = "phenomenon",
                    AudioKey = "phenomenon"
                },
                "edsm_uplink" => new LiveEventEnvelope
                {
                    Type = "EdsmUplink",
                    SystemAddress = targetAddr,
                    Title = "EDSM CARTOGRAPHY UPLINK COMPLETE",
                    Subtitle = "Transmitted system telemetry & locked coordinates on EDSM",
                    Severity = "success",
                    AudioKey = "edsm_uplink"
                },
                "proximity" => new LiveEventEnvelope
                {
                    Type = "EddnNearby",
                    SystemName = "Preae Ain ZV-E D11-42",
                    DisplayName = "Preae Ain ZV-E D11-42",
                    Title = "EDDN PROXIMITY ALERT // DEEP-SPACE CONTACT",
                    Subtitle = "FSDJump in Preae Ain ZV-E D11-42 (184 Ly from ship)",
                    Severity = "warning",
                    AudioKey = "proximity"
                },
                "touchdown" => new LiveEventEnvelope
                {
                    Type = "Touchdown",
                    SystemAddress = targetAddr,
                    Title = "SURFACE TOUCHDOWN CONFIRMED",
                    Subtitle = $"{simBodyDisplay} · 42.18° / -118.42° · Landed",
                    Severity = "success",
                    AudioKey = "touchdown"
                },
                "glide" => new LiveEventEnvelope
                {
                    Type = "ApproachBody",
                    SystemAddress = targetAddr,
                    Title = "ORBITAL GLIDE ENGAGED",
                    Subtitle = $"{simBodyDisplay} · Alt 18.4 km · Locking planetary approach",
                    Severity = "highlight",
                    AudioKey = "approach"
                },
                "liftoff" => new LiveEventEnvelope
                {
                    Type = "Liftoff",
                    SystemAddress = targetAddr,
                    Title = "PLANETARY LIFTOFF // ASCENDING TO ORBIT",
                    Subtitle = $"{simBodyDisplay} · Thrusters nominal",
                    Severity = "info",
                    AudioKey = "liftoff"
                },
                "srv" => new LiveEventEnvelope
                {
                    Type = "LaunchSRV",
                    SystemAddress = targetAddr,
                    Title = "SRV SCARAB DEPLOYED",
                    Subtitle = $"Surface reconnaissance vehicle active on {simBodyDisplay}",
                    Severity = "highlight",
                    AudioKey = "srv_eva"
                },
                "onfoot" => new LiveEventEnvelope
                {
                    Type = "Disembark",
                    SystemAddress = targetAddr,
                    Title = "CMDR DISEMBARKED ON FOOT",
                    Subtitle = $"Surface EVA telemetry active on {simBodyDisplay}",
                    Severity = "highlight",
                    AudioKey = "srv_eva"
                },
                "jetcone" => new LiveEventEnvelope
                {
                    Type = "JetConeBoost",
                    SystemAddress = targetAddr,
                    Title = "FSD SUPERCHARGED // +300% JUMP RANGE",
                    Subtitle = "Neutron jet-cone boost active — 4.0× range multiplier",
                    Severity = "highlight",
                    AudioKey = "jetcone_boost"
                },
                "scooping" => new LiveEventEnvelope
                {
                    Type = "ScoopingFuel",
                    SystemAddress = targetAddr,
                    Title = "FUEL SCOOPING ENGAGED",
                    Subtitle = "Harvesting stellar hydrogen — 1.24 t/s",
                    Severity = "info",
                    AudioKey = "fuel_scooping"
                },
                "heat" => new LiveEventEnvelope
                {
                    Type = "HeatWarning",
                    SystemAddress = targetAddr,
                    Title = "THERMAL ALERT // HEAT WARNING",
                    Subtitle = "Ship thermal load exceeding 80% — deploy heat sink",
                    Severity = "warning",
                    AudioKey = "heat_warning"
                },
                "hull" => new LiveEventEnvelope
                {
                    Type = "HullDamage",
                    SystemAddress = targetAddr,
                    Title = "HULL INTEGRITY WARNING // 76%",
                    Subtitle = "Structural hull integrity drop detected",
                    Severity = "warning",
                    AudioKey = "hull_damage"
                },
                "sell_data" => new LiveEventEnvelope
                {
                    Type = "MultiSellExplorationData",
                    SystemAddress = targetAddr,
                    Title = "CARTOGRAPHIC DATA SOLD // 14,820,500 cr",
                    Subtitle = "18 systems redeemed · First Discovery Bonus: 4,210,000 cr",
                    Severity = "success",
                    AudioKey = "carto_sold"
                },
                "station_orbital" => new LiveEventEnvelope
                {
                    Type = "StationSimulated",
                    SystemAddress = targetAddr,
                    Title = "ORBITAL STARPORT DETECTED // CEPHEID ORBITAL",
                    Subtitle = $"Coriolis Starport orbiting {simBodyDisplay} · Universal Cartographics Online",
                    Severity = "info",
                    AudioKey = "station_detected",
                    Payload = new
                    {
                        simulatedStations = new[]
                        {
                            new StationRecord
                            {
                                Id = -101,
                                SystemAddress = targetAddr ?? 0,
                                Name = "Cepheid Orbital",
                                StationType = "Coriolis",
                                Category = "Orbital",
                                BodyId = simBodyId,
                                BodyName = simBodyDisplay,
                                DistanceFromArrivalLS = simSurfaceBody?.DistanceFromArrivalLS ?? 428.5,
                                Faction = "Deep Space Cartography Guild",
                                Economy = "High Tech / Exploration",
                                Government = "Cooperative",
                                Allegiance = "Independent",
                                Services = ["dock", "exploration", "repair", "refuel", "rearm", "outfitting"],
                                HasCartographics = true,
                                HasRepair = true,
                                HasRefuel = true,
                                FirstSeenAt = DateTime.UtcNow,
                                LastSeenAt = DateTime.UtcNow,
                                IsSimulated = true
                            }
                        }
                    }
                },
                "station_carrier" => new LiveEventEnvelope
                {
                    Type = "FleetCarrierDetected",
                    SystemAddress = targetAddr,
                    Title = "FLEET CARRIER SIGNAL // DSSA HORIZON [X4K-92M]",
                    Subtitle = $"Drake-Class Fleet Carrier orbiting {simBodyDisplay} · Cartographics · Repair · Refuel",
                    Severity = "highlight",
                    AudioKey = "station_detected",
                    Payload = new
                    {
                        simulatedStations = new[]
                        {
                            new StationRecord
                            {
                                Id = -102,
                                SystemAddress = targetAddr ?? 0,
                                Name = "DSSA Horizon X4K-92M",
                                StationType = "FleetCarrier",
                                Category = "Carrier",
                                BodyId = simBodyId,
                                BodyName = simBodyDisplay,
                                DistanceFromArrivalLS = simSurfaceBody?.DistanceFromArrivalLS ?? 612.0,
                                Faction = "Fleet Carrier Support Network",
                                Economy = "Private Enterprise",
                                Allegiance = "Independent",
                                Services = ["dock", "exploration", "exobiology", "repair", "refuel", "rearm"],
                                HasCartographics = true,
                                HasVistaGenomics = true,
                                HasRepair = true,
                                HasRefuel = true,
                                FirstSeenAt = DateTime.UtcNow,
                                LastSeenAt = DateTime.UtcNow,
                                IsSimulated = true
                            }
                        }
                    }
                },
                "station_planetary" => new LiveEventEnvelope
                {
                    Type = "ApproachSettlement",
                    SystemAddress = targetAddr,
                    BodyId = simBodyId,
                    BodyName = simBodyDisplay,
                    Title = "PLANETARY STARPORT // NYAN RESEARCH BASE",
                    Subtitle = $"Crater Port on {simBodyDisplay} · 28.45° / -64.12° · Universal Cartographics",
                    Severity = "highlight",
                    AudioKey = "approach",
                    Payload = new
                    {
                        simulatedStations = new[]
                        {
                            new StationRecord
                            {
                                Id = -103,
                                SystemAddress = targetAddr ?? 0,
                                Name = "Nyan Research Base",
                                StationType = "CraterPort",
                                Category = "Planetary",
                                BodyId = simBodyId,
                                BodyName = simBodyDisplay,
                                DistanceFromArrivalLS = simSurfaceBody?.DistanceFromArrivalLS ?? 315.4,
                                Latitude = 28.45,
                                Longitude = -64.12,
                                Faction = "Frontier Exoplanet Research",
                                Economy = "Extraction / Science",
                                Allegiance = "Independent",
                                Services = ["dock", "exploration", "exobiology", "repair", "refuel"],
                                HasCartographics = true,
                                HasVistaGenomics = true,
                                HasRepair = true,
                                HasRefuel = true,
                                FirstSeenAt = DateTime.UtcNow,
                                LastSeenAt = DateTime.UtcNow,
                                IsSimulated = true
                            }
                        }
                    }
                },
                "station_docked" => new LiveEventEnvelope
                {
                    Type = "Docked",
                    SystemAddress = targetAddr,
                    BodyId = simBodyId,
                    Title = "DOCKED // CEPHEID ORBITAL",
                    Subtitle = "Coriolis Starport · Universal Cartographics Online · Fleet Carrier & Planetary Port in system",
                    Severity = "success",
                    AudioKey = "docked",
                    Payload = new
                    {
                        stationName = "Cepheid Orbital",
                        stationType = "Coriolis",
                        category = "Orbital",
                        hasCartographics = true,
                        simulatedStations = new[]
                        {
                            new StationRecord
                            {
                                Id = -101,
                                SystemAddress = targetAddr ?? 0,
                                Name = "Cepheid Orbital",
                                StationType = "Coriolis",
                                Category = "Orbital",
                                BodyId = simBodyId,
                                BodyName = simBodyDisplay,
                                DistanceFromArrivalLS = simSurfaceBody?.DistanceFromArrivalLS ?? 428.5,
                                Faction = "Deep Space Cartography Guild",
                                Economy = "High Tech / Exploration",
                                Services = ["dock", "exploration", "repair", "refuel"],
                                HasCartographics = true,
                                HasRepair = true,
                                HasRefuel = true,
                                FirstSeenAt = DateTime.UtcNow,
                                LastSeenAt = DateTime.UtcNow,
                                IsSimulated = true
                            },
                            new StationRecord
                            {
                                Id = -102,
                                SystemAddress = targetAddr ?? 0,
                                Name = "DSSA Horizon X4K-92M",
                                StationType = "FleetCarrier",
                                Category = "Carrier",
                                BodyId = curDetail?.Bodies.FirstOrDefault(b => b.Category == "Star")?.BodyId ?? simBodyId,
                                BodyName = curDetail?.Bodies.FirstOrDefault(b => b.Category == "Star")?.DisplayName ?? simBodyDisplay,
                                DistanceFromArrivalLS = 94.0,
                                Economy = "Private Enterprise",
                                Services = ["dock", "exploration", "exobiology", "repair", "refuel"],
                                HasCartographics = true,
                                HasVistaGenomics = true,
                                HasRepair = true,
                                HasRefuel = true,
                                FirstSeenAt = DateTime.UtcNow,
                                LastSeenAt = DateTime.UtcNow,
                                IsSimulated = true
                            },
                            new StationRecord
                            {
                                Id = -103,
                                SystemAddress = targetAddr ?? 0,
                                Name = "Nyan Research Base",
                                StationType = "CraterPort",
                                Category = "Planetary",
                                BodyId = simBodyId,
                                BodyName = simBodyDisplay,
                                DistanceFromArrivalLS = simSurfaceBody?.DistanceFromArrivalLS ?? 315.4,
                                Latitude = 28.45,
                                Longitude = -64.12,
                                Economy = "Science",
                                Services = ["dock", "exploration", "repair", "refuel"],
                                HasCartographics = true,
                                HasRepair = true,
                                HasRefuel = true,
                                FirstSeenAt = DateTime.UtcNow,
                                LastSeenAt = DateTime.UtcNow,
                                IsSimulated = true
                            }
                        }
                    }
                },
                "transit" or "transit_short" or "transit_deep" => new LiveEventEnvelope
                {
                    Type = "BodyTargetLocked",
                    SystemAddress = targetAddr,
                    BodyId = simBodyId,
                    BodyName = simBodyDisplay,
                    Title = scenario.Equals("transit_deep", StringComparison.OrdinalIgnoreCase)
                        ? "DEEP-SYSTEM SUPERCRUISE TRANSIT // 48,500 LS"
                        : scenario.Equals("transit_short", StringComparison.OrdinalIgnoreCase)
                            ? "INNER-SYSTEM SUPERCRUISE TRANSIT // 420 LS"
                            : "SUPERCRUISE TRANSIT VECTOR LOCKED",
                    Subtitle = $"E.X.V. Cepheid Horizon (Type-10 Defender) → {simBodyDisplay} · Snapped to LIVE 1× Ephemeris",
                    Severity = "highlight",
                    AudioKey = "approach",
                    Payload = new
                    {
                        simulatedTransitDistLs = scenario.Equals("transit_deep", StringComparison.OrdinalIgnoreCase)
                            ? 48500.0
                            : scenario.Equals("transit_short", StringComparison.OrdinalIgnoreCase)
                                ? 420.0
                                : (double?)null
                    }
                },
                _ => new LiveEventEnvelope
                {
                    Type = "Info",
                    Title = "C.E.P.H.E.U.S. TELEMETRY CHECK",
                    Subtitle = "All cartography systems nominal",
                    Severity = "info",
                    AudioKey = "standby"
                }
            };

            if (scenario.Equals("transit", StringComparison.OrdinalIgnoreCase) ||
                scenario.Equals("transit_short", StringComparison.OrdinalIgnoreCase) ||
                scenario.Equals("transit_deep", StringComparison.OrdinalIgnoreCase))
            {
                if (targetAddr.HasValue)
                {
                    var originStar = curDetail?.Bodies.FirstOrDefault(b => b.Category == "Star") ?? curDetail?.Bodies.FirstOrDefault();
                    var planets = curDetail?.Bodies
                        .Where(b => b.Category == "Planet" && b.BodyId != originStar?.BodyId)
                        .OrderBy(b => b.DistanceFromArrivalLS ?? 0)
                        .ToList() ?? [];
                    var targetPlanet = scenario.Equals("transit_deep", StringComparison.OrdinalIgnoreCase)
                        ? (planets.LastOrDefault() ?? simSurfaceBody)
                        : scenario.Equals("transit_short", StringComparison.OrdinalIgnoreCase)
                            ? (planets.FirstOrDefault() ?? simSurfaceBody)
                            : (planets.FirstOrDefault(b => b.IsHighValue) ?? planets.FirstOrDefault() ?? simSurfaceBody);
                    await hub.Clients.All.SendAsync("TerminalCommand", new TerminalCommand
                    {
                        Action = "OpenSystemMap",
                        SystemAddress = targetAddr.Value,
                        BodyId = targetPlanet?.BodyId,
                        ViewMode = "orrery",
                        Source = "simulator"
                    });
                    // Kick simulation immediately into LIVE 1× real-time positioning
                    await hub.Clients.All.SendAsync("TerminalCommand", new TerminalCommand
                    {
                        Action = "OrreryControl",
                        Parameter = "warp:live",
                        Source = "simulator"
                    });
                    if (targetPlanet is not null)
                    {
                        var realBundle = sync.GetShipTelemetryBundle();
                        var baseLive = realBundle.LiveStatus;
                        var simLive = new LiveShipStatus
                        {
                            Timestamp = DateTime.UtcNow,
                            Flags = (1u << 3) | (1u << 4) | (1u << 24),
                            Flags2 = 0u,
                            Pips = baseLive.Pips,
                            FireGroup = baseLive.FireGroup,
                            GuiFocus = 0,
                            FuelMain = baseLive.FuelMain,
                            FuelReservoir = baseLive.FuelReservoir,
                            CargoTons = baseLive.CargoTons,
                            DestinationSystem = targetAddr.Value,
                            DestinationBody = targetPlanet.BodyId,
                            DestinationName = targetPlanet.Name,
                            ShipOriginBodyId = originStar?.BodyId,
                            LegalState = baseLive.LegalState
                        };
                        await hub.Clients.All.SendAsync("ShipTelemetryUpdated", new ShipTelemetryBundle
                        {
                            LiveStatus = simLive,
                            Loadout = realBundle.Loadout,
                            Cargo = realBundle.Cargo,
                            CareerStats = realBundle.CareerStats
                        });
                        _ = Task.Run(async () =>
                        {
                            await Task.Delay(20000);
                            await hub.Clients.All.SendAsync("ShipTelemetryUpdated", sync.GetShipTelemetryBundle());
                        });
                    }
                }
            }

            if (scenario.Equals("station_orbital", StringComparison.OrdinalIgnoreCase) ||
                scenario.Equals("station_carrier", StringComparison.OrdinalIgnoreCase) ||
                scenario.Equals("station_planetary", StringComparison.OrdinalIgnoreCase) ||
                scenario.Equals("station_docked", StringComparison.OrdinalIgnoreCase))
            {
                if (targetAddr.HasValue)
                {
                    await hub.Clients.All.SendAsync("TerminalCommand", new TerminalCommand
                    {
                        Action = "OpenSystemMap",
                        SystemAddress = targetAddr.Value,
                        BodyId = simBodyId,
                        ViewMode = "orrery",
                        Source = "simulator"
                    });
                }

                if (scenario.Equals("station_docked", StringComparison.OrdinalIgnoreCase))
                {
                    var realBundle = sync.GetShipTelemetryBundle();
                    var baseLive = realBundle.LiveStatus;
                    var simLive = new LiveShipStatus
                    {
                        Timestamp = DateTime.UtcNow,
                        Flags = (1u << 0) | (1u << 2) | (1u << 3) | (1u << 16) | (1u << 24),
                        Flags2 = 0u,
                        Pips = baseLive.Pips,
                        FireGroup = baseLive.FireGroup,
                        GuiFocus = baseLive.GuiFocus,
                        FuelMain = baseLive.FuelMain,
                        FuelReservoir = baseLive.FuelReservoir,
                        CargoTons = baseLive.CargoTons,
                        BodyName = "Cepheid Orbital",
                        LegalState = baseLive.LegalState
                    };
                    await hub.Clients.All.SendAsync("ShipTelemetryUpdated", new ShipTelemetryBundle
                    {
                        LiveStatus = simLive,
                        Loadout = realBundle.Loadout,
                        Cargo = realBundle.Cargo,
                        CareerStats = realBundle.CareerStats
                    });
                    _ = Task.Run(async () =>
                    {
                        await Task.Delay(14000);
                        await hub.Clients.All.SendAsync("ShipTelemetryUpdated", sync.GetShipTelemetryBundle());
                    });
                }
            }

            if (scenario.Equals("touchdown", StringComparison.OrdinalIgnoreCase) ||
                scenario.Equals("glide", StringComparison.OrdinalIgnoreCase) ||
                scenario.Equals("srv", StringComparison.OrdinalIgnoreCase) ||
                scenario.Equals("onfoot", StringComparison.OrdinalIgnoreCase) ||
                scenario.Equals("scooping", StringComparison.OrdinalIgnoreCase))
            {
                var scLower = scenario.ToLowerInvariant();
                if (targetAddr.HasValue && simBodyId.HasValue && scLower is "touchdown" or "glide" or "srv" or "onfoot")
                {
                    await hub.Clients.All.SendAsync("TerminalCommand", new TerminalCommand
                    {
                        Action = "OpenSystemMap",
                        SystemAddress = targetAddr.Value,
                        BodyId = simBodyId.Value,
                        ViewMode = "orrery",
                        Source = "simulator"
                    });
                }

                var realBundle = sync.GetShipTelemetryBundle();
                var baseLive = realBundle.LiveStatus;
                uint simFlags = 0u;
                uint simFlags2 = 0u;
                if (scLower == "touchdown")
                    simFlags = (1u << 1) | (1u << 2) | (1u << 3) | (1u << 16) | (1u << 21) | (1u << 24);
                else if (scLower == "glide")
                    simFlags = (1u << 3) | (1u << 21) | (1u << 24) | (1u << 29);
                else if (scLower == "srv")
                    simFlags = (1u << 1) | (1u << 3) | (1u << 16) | (1u << 21) | (1u << 26);
                else if (scLower == "onfoot")
                    simFlags = (1u << 1) | (1u << 21);
                else if (scLower == "scooping")
                    simFlags = (1u << 3) | (1u << 4) | (1u << 11) | (1u << 24);

                if (scLower == "glide") simFlags2 |= (1u << 11);
                if (scLower == "onfoot") simFlags2 |= (1u << 0);

                var simLive = new LiveShipStatus
                {
                    Timestamp = DateTime.UtcNow,
                    Flags = simFlags,
                    Flags2 = simFlags2,
                    Pips = baseLive.Pips,
                    FireGroup = baseLive.FireGroup,
                    GuiFocus = baseLive.GuiFocus,
                    FuelMain = baseLive.FuelMain,
                    FuelReservoir = baseLive.FuelReservoir,
                    CargoTons = baseLive.CargoTons,
                    Latitude = scLower is "touchdown" or "srv" or "onfoot" ? 42.18 : (scLower == "glide" ? 14.62 : null),
                    Longitude = scLower is "touchdown" or "srv" or "onfoot" ? -118.42 : (scLower == "glide" ? 68.09 : null),
                    Altitude = scLower == "glide" ? 18420 : (scLower == "srv" ? 2 : (scLower is "touchdown" or "onfoot" ? 0 : null)),
                    Heading = scLower is "touchdown" or "glide" or "srv" or "onfoot" ? 127 : null,
                    BodyName = scLower is "touchdown" or "glide" or "srv" or "onfoot" ? simBodyRaw : baseLive.BodyName,
                    LegalState = baseLive.LegalState,
                    DestinationSystem = baseLive.DestinationSystem,
                    DestinationBody = baseLive.DestinationBody,
                    DestinationName = baseLive.DestinationName,
                    ShipOriginBodyId = baseLive.ShipOriginBodyId
                };
                var simBundle = new ShipTelemetryBundle
                {
                    LiveStatus = simLive,
                    Loadout = realBundle.Loadout,
                    Cargo = realBundle.Cargo,
                    CareerStats = realBundle.CareerStats
                };
                await hub.Clients.All.SendAsync("ShipTelemetryUpdated", simBundle);
                _ = Task.Run(async () =>
                {
                    await Task.Delay(16000);
                    await hub.Clients.All.SendAsync("ShipTelemetryUpdated", sync.GetShipTelemetryBundle());
                });
            }

            if (scenario.Equals("proximity", StringComparison.OrdinalIgnoreCase))
            {
                var cur = targetAddr.HasValue
                    ? db.GetGalaxySystems(false).FirstOrDefault(s => s.SystemAddress == targetAddr.Value)
                    : null;
                double px = (cur?.X ?? 0) + 145.0;
                double py = (cur?.Y ?? 0) + 38.0;
                double pz = (cur?.Z ?? 0) - 108.0;
                var simBlip = new EddnBlip
                {
                    Id = $"sim-{DateTime.UtcNow.Ticks}",
                    TimestampUtc = DateTime.UtcNow,
                    SystemName = "Preae Ain ZV-E D11-42",
                    X = px,
                    Y = py,
                    Z = pz,
                    EventType = "FSDJump",
                    Detail = "Simulated CMDR Contact",
                    Kind = "nearby",
                    DistanceFromCmdrLy = 184.7
                };
                await hub.Clients.All.SendAsync("EddnBlip", simBlip);
                if (settings.AutoDirector.AutoZoomOnEddnProximity)
                {
                    await hub.Clients.All.SendAsync("TerminalCommand", new TerminalCommand
                    {
                        Action = "ProximityZoom",
                        SystemName = simBlip.SystemName,
                        Parameter = FormattableString.Invariant($"{px:F2},{py:F2},{pz:F2},184.7"),
                        Source = "auto_director"
                    });
                }
            }

            if (scenario.Equals("snapshot_showcase", StringComparison.OrdinalIgnoreCase))
            {
                var latestSnap = db.GetCartoSnapshots(settings.UppercaseSuffixes).FirstOrDefault(s => s.FileExists);
                if (latestSnap is null)
                    return Results.Ok(new { simulated = false, message = "No saved telemetry plates in Archive yet — capture a plate first!" });

                bool isFreak = latestSnap.Tags.Any(t =>
                    t.Contains("HIGH-G", StringComparison.OrdinalIgnoreCase) ||
                    t.Contains("COMET", StringComparison.OrdinalIgnoreCase) ||
                    t.Contains("POTATO", StringComparison.OrdinalIgnoreCase) ||
                    t.Contains("HYPER-SPIN", StringComparison.OrdinalIgnoreCase) ||
                    t.Contains("BLACK HOLE", StringComparison.OrdinalIgnoreCase) ||
                    t.Contains("PHENOMENA", StringComparison.OrdinalIgnoreCase) ||
                    t.Contains("RECORD", StringComparison.OrdinalIgnoreCase));
                var snapEv = new LiveEventEnvelope
                {
                    Type = "SnapshotCaptured",
                    Timestamp = DateTime.UtcNow,
                    SystemAddress = latestSnap.SystemAddress,
                    SystemName = latestSnap.SystemName,
                    DisplayName = latestSnap.SystemDisplayName,
                    BodyId = latestSnap.BodyId,
                    BodyName = latestSnap.BodyDisplayName,
                    Title = latestSnap.Headline,
                    Subtitle = latestSnap.WhyInteresting,
                    Severity = isFreak ? "phenomenon" : "highlight",
                    Payload = new
                    {
                        id = latestSnap.Id,
                        bodyDisplayName = latestSnap.BodyDisplayName,
                        systemDisplayName = latestSnap.SystemDisplayName,
                        headline = latestSnap.Headline,
                        whyInteresting = latestSnap.WhyInteresting,
                        tags = latestSnap.Tags,
                        isFreakOfNature = isFreak,
                        isAutoCaptured = latestSnap.IsAutoCaptured,
                        imageUrl = $"/api/snapshots/{latestSnap.Id}/image",
                        simulated = true
                    }
                };
                await hub.Clients.All.SendAsync("LiveEvent", snapEv);
                return Results.Ok(snapEv);
            }

            await hub.Clients.All.SendAsync("LiveEvent", ev);
            return Results.Ok(ev);
        });
    }

    private static CommanderSnapshot BuildCommanderSnapshot(CartographyDatabase db, JournalSyncService sync)
    {
        var settings = db.GetSettings();
        var snap = db.GetCommanderSnapshot(settings.UppercaseSuffixes);
        snap.Session = sync.Processor.SessionStats;
        snap.IsInHyperspace = sync.Processor.IsInHyperspace;
        snap.NextJumpSystemName = NameFormatter.FormatSystemName(sync.Processor.NextJumpSystemName, settings.UppercaseSuffixes);
        snap.NextJumpStarClass = sync.Processor.NextJumpStarClass;
        snap.RemainingJumpsInRoute = sync.Processor.RemainingJumpsInRoute;
        return snap;
    }

    private static async Task BroadcastCommanderAsync(IHubContext<TerminalHub> hub, CartographyDatabase db, JournalSyncService sync)
    {
        await hub.Clients.All.SendAsync("CommanderUpdated", BuildCommanderSnapshot(db, sync));
    }

    private static async Task UpdateDiscordPresenceAsync(DiscordIntegrationService discord, CartographyDatabase db, JournalSyncService sync)
    {
        var snap = BuildCommanderSnapshot(db, sync);
        var settings = db.GetSettings();
        StarSystemSummary? curSys = null;
        if (snap.CurrentSystemAddress.HasValue)
            curSys = db.GetSystemDetail(snap.CurrentSystemAddress.Value, settings.UppercaseSuffixes)?.System;
        var unsold = db.GetUnsoldCartographicsSummary();
        await discord.UpdatePresenceAsync(snap, curSys, unsold);
    }

    private static (double X, double Y, double Z) ResolveShipCoords(CartographyDatabase db, CommanderSnapshot snap)
    {
        if (snap.CurrentSystemAddress.HasValue)
        {
            var pos = db.GetSystemQuickInfo(snap.CurrentSystemAddress.Value);
            if (pos.HasValue) return (pos.Value.X, pos.Value.Y, pos.Value.Z);
        }
        return (0.0, 0.0, 0.0);
    }

    private static SpanshRadarSnapshot BuildShipSpanshRadarSnapshot(
        CartographyDatabase db,
        SpanshService spansh,
        CommanderSnapshot snap,
        AppSettings settings)
    {
        var (cx, cy, cz) = ResolveShipCoords(db, snap);
        var radius = settings.Eddn.SpanshSectorRadiusLy > 0 ? settings.Eddn.SpanshSectorRadiusLy : 250.0;
        var label = !string.IsNullOrWhiteSpace(snap.CurrentSystemDisplayName)
            ? snap.CurrentSystemDisplayName
            : snap.CurrentSystemName;
        return spansh.GetLocalRadarSnapshot(cx, cy, cz, radius, settings.UppercaseSuffixes, label);
    }

    private static AppSettings MaskSensitiveSettings(AppSettings s, string sentinel)
    {
        return new AppSettings
        {
            JournalPath = s.JournalPath,
            Theme = s.Theme,
            UppercaseSuffixes = s.UppercaseSuffixes,
            AutoOrbitDrift = s.AutoOrbitDrift,
            ShowBootSplash = s.ShowBootSplash,
            StreamMode = s.StreamMode,
            ServerPort = s.ServerPort,
            AutoDirector = s.AutoDirector,
            Audio = s.Audio,
            Graphics = s.Graphics,
            Edsm = new EdsmSettings
            {
                PublicLookupsEnabled = s.Edsm.PublicLookupsEnabled,
                CommanderName = s.Edsm.CommanderName,
                ApiKey = string.IsNullOrWhiteSpace(s.Edsm.ApiKey) ? string.Empty : sentinel,
                UplinkMode = s.Edsm.UplinkMode,
                AutoTrilaterateUnlocked = s.Edsm.AutoTrilaterateUnlocked,
                AutoPullMoreAnchorsOnRetry = s.Edsm.AutoPullMoreAnchorsOnRetry,
                SyncOnStartup = s.Edsm.SyncOnStartup,
                PreemptiveArrivalUpload = s.Edsm.PreemptiveArrivalUpload,
                AnchorPullCount = s.Edsm.AnchorPullCount,
                ShowAnchorsOnMap = s.Edsm.ShowAnchorsOnMap
            },
            Eddn = new EddnSettings
            {
                ListenEnabled = s.Eddn.ListenEnabled,
                TransmitEnabled = s.Eddn.TransmitEnabled,
                UseTestSchema = s.Eddn.UseTestSchema,
                AnonymizeUploaderId = s.Eddn.AnonymizeUploaderId,
                ShowBlipsOnMap = s.Eddn.ShowBlipsOnMap,
                ShowTransmissionsTerminal = s.Eddn.ShowTransmissionsTerminal,
                AutoGapFillFromEdsm = s.Eddn.AutoGapFillFromEdsm,
                AutoSyncSpanshOnArrival = s.Eddn.AutoSyncSpanshOnArrival,
                ShowSpanshSectorRadar = s.Eddn.ShowSpanshSectorRadar,
                ShowDensityTunnels = s.Eddn.ShowDensityTunnels,
                SpanshSectorRadiusLy = s.Eddn.SpanshSectorRadiusLy,
                NearbyAlertRadiusLy = s.Eddn.NearbyAlertRadiusLy
            },
            Discord = new DiscordSettings
            {
                RichPresenceEnabled = s.Discord.RichPresenceEnabled,
                ApplicationId = s.Discord.ApplicationId,
                HideSystemName = s.Discord.HideSystemName,
                ShowUnsoldValue = s.Discord.ShowUnsoldValue,
                WebhookEnabled = s.Discord.WebhookEnabled,
                WebhookUrl = string.IsNullOrWhiteSpace(s.Discord.WebhookUrl) ? string.Empty : sentinel,
                WebhookAutoPostPlates = s.Discord.WebhookAutoPostPlates,
                WebhookSendTextDiscoveries = s.Discord.WebhookSendTextDiscoveries,
                WebhookSendTextRecords = s.Discord.WebhookSendTextRecords,
                WebhookImageFormat = s.Discord.WebhookImageFormat,
                WebhookIncludeDescription = s.Discord.WebhookIncludeDescription
            },
            Twitch = new TwitchSettings
            {
                Enabled = s.Twitch.Enabled,
                Channel = s.Twitch.Channel,
                BotUsername = s.Twitch.BotUsername,
                OAuthToken = string.IsNullOrWhiteSpace(s.Twitch.OAuthToken) ? string.Empty : sentinel,
                RefreshToken = string.IsNullOrWhiteSpace(s.Twitch.RefreshToken) ? string.Empty : sentinel,
                ClientId = s.Twitch.ClientId,
                CommandCooldownSeconds = s.Twitch.CommandCooldownSeconds,
                AutoReturnSeconds = s.Twitch.AutoReturnSeconds,
                TurnQueueEnabled = s.Twitch.TurnQueueEnabled,
                TurnIdleTimeoutSeconds = s.Twitch.TurnIdleTimeoutSeconds,
                TurnMaxSeconds = s.Twitch.TurnMaxSeconds,
                MaxQueueSize = s.Twitch.MaxQueueSize,
                LockDuringHyperspace = s.Twitch.LockDuringHyperspace,
                AnnounceSystemArrival = s.Twitch.AnnounceSystemArrival,
                AllowEdsmSystemLookup = s.Twitch.AllowEdsmSystemLookup,
                AutoDetectProceduralSystemsInChat = s.Twitch.AutoDetectProceduralSystemsInChat,
                StreamViewOnly = s.Twitch.StreamViewOnly
            }
        };
    }

    private static string GetDefaultDataDirectory()
    {
        var appData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        return Path.Combine(appData, "Cepheus");
    }

    private static string ResolveDatabaseFilePath(string dataDir)
    {
        var canonical = Path.Combine(dataDir, "cepheus.db");
        if (File.Exists(canonical)) return canonical;
        // Graceful fallback if pointing at an older pre-rename archive directory
        var legacy = Path.Combine(dataDir, "edgps.db");
        if (File.Exists(legacy))
        {
            try
            {
                File.Copy(legacy, canonical, overwrite: false);
                foreach (var suffix in new[] { "-wal", "-shm" })
                {
                    if (File.Exists(legacy + suffix) && !File.Exists(canonical + suffix))
                        File.Copy(legacy + suffix, canonical + suffix, overwrite: false);
                }
                return canonical;
            }
            catch
            {
                return legacy;
            }
        }
        return canonical;
    }

    /// <summary>
    /// One-time non-destructive upgrade migration from legacy %LOCALAPPDATA%\EdGPS to %LOCALAPPDATA%\Cepheus.
    /// Runs only when the new Cepheus folder does not yet contain cepheus.db or storage.json.
    /// </summary>
    private static void EnsureLegacyStorageMigrated()
    {
        try
        {
            var appData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            var newDir = Path.Combine(appData, "Cepheus");
            var newDb = Path.Combine(newDir, "cepheus.db");
            var newCfg = Path.Combine(newDir, "storage.json");
            if (File.Exists(newDb) || File.Exists(newCfg)) return;

            var legacyDir = Path.Combine(appData, "EdGPS");
            if (!Directory.Exists(legacyDir)) return;

            Directory.CreateDirectory(newDir);

            var legacyCfg = Path.Combine(legacyDir, "storage.json");
            if (File.Exists(legacyCfg))
            {
                File.Copy(legacyCfg, newCfg, overwrite: false);
                return;
            }

            var legacyDb = Path.Combine(legacyDir, "edgps.db");
            if (!File.Exists(legacyDb)) return;

            File.Copy(legacyDb, newDb, overwrite: false);
            foreach (var suffix in new[] { "-wal", "-shm" })
            {
                if (File.Exists(legacyDb + suffix) && !File.Exists(newDb + suffix))
                    File.Copy(legacyDb + suffix, newDb + suffix, overwrite: false);
            }

            foreach (var subDirRel in new[] { "Snapshots", "Backups", Path.Combine("models", "ships") })
            {
                var srcSub = Path.Combine(legacyDir, subDirRel);
                if (!Directory.Exists(srcSub)) continue;
                var dstSub = Path.Combine(newDir, subDirRel);
                Directory.CreateDirectory(dstSub);
                foreach (var srcFile in Directory.EnumerateFiles(srcSub, "*", SearchOption.TopDirectoryOnly))
                {
                    var dstFile = Path.Combine(dstSub, Path.GetFileName(srcFile));
                    if (!File.Exists(dstFile))
                        File.Copy(srcFile, dstFile, overwrite: false);
                }
            }

            CartographyDatabase.RewriteSnapshotPathsInFile(newDb, Path.Combine(newDir, "Snapshots"));
        }
        catch { }
    }

    private static string GetStorageConfigPath()
        => Path.Combine(GetDefaultDataDirectory(), "storage.json");

    public static string GetConfiguredDataDirectory()
    {
        var defaultDir = GetDefaultDataDirectory();
        try
        {
            var cfgPath = GetStorageConfigPath();
            if (File.Exists(cfgPath))
            {
                var json = File.ReadAllText(cfgPath);
                var cfg = System.Text.Json.JsonSerializer.Deserialize<StoragePointerConfig>(
                    json,
                    new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true });
                if (!string.IsNullOrWhiteSpace(cfg?.DataDirectory))
                {
                    var candidate = Path.TrimEndingDirectorySeparator(Path.GetFullPath(cfg.DataDirectory.Trim()));
                    if (Path.IsPathRooted(candidate))
                        return candidate;
                }
            }
        }
        catch { }
        return defaultDir;
    }

    private static void SaveConfiguredDataDirectory(string? targetDirectory)
    {
        var cfgPath = GetStorageConfigPath();
        if (string.IsNullOrWhiteSpace(targetDirectory))
        {
            if (File.Exists(cfgPath))
            {
                try { File.Delete(cfgPath); } catch { }
            }
            return;
        }
        Directory.CreateDirectory(GetDefaultDataDirectory());
        var payload = System.Text.Json.JsonSerializer.Serialize(
            new StoragePointerConfig(Path.TrimEndingDirectorySeparator(Path.GetFullPath(targetDirectory))),
            new System.Text.Json.JsonSerializerOptions { WriteIndented = true });
        File.WriteAllText(cfgPath, payload);
    }

    private static string? ResolveStaticAssetsPath(string? overridePath)
    {
        if (!string.IsNullOrWhiteSpace(overridePath) && Directory.Exists(overridePath))
            return overridePath;

        var candidates = new[]
        {
            Path.Combine(AppContext.BaseDirectory, "wwwroot"),
            Path.Combine(Directory.GetCurrentDirectory(), "wwwroot"),
            Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "cepheus-ui", "dist")),
            Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), "src", "cepheus-ui", "dist"))
        };

        return candidates.FirstOrDefault(Directory.Exists);
    }

    private static int FindAvailablePort(int preferred)
    {
        if (preferred is < 1024 or > 65535) preferred = 47840;
        for (int p = preferred; p < preferred + 20; p++)
        {
            try
            {
                using var listener = new TcpListener(IPAddress.Loopback, p);
                listener.Start();
                listener.Stop();
                return p;
            }
            catch { }
        }
        using var any = new TcpListener(IPAddress.Loopback, 0);
        any.Start();
        var assigned = ((IPEndPoint)any.LocalEndpoint).Port;
        any.Stop();
        return assigned;
    }

    public async ValueTask DisposeAsync()
    {
        DiscordService.Dispose();
        TwitchService.Dispose();
        EddnService.Dispose();
        SyncService.Dispose();
        SpanshService.Dispose();
        NasaService.Dispose();
        EdsmService.Dispose();
        await _app.StopAsync();
        await _app.DisposeAsync();
        Database.Dispose();
    }
}
