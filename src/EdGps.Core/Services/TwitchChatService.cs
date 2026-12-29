using System.Net.Security;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using EdGps.Core.Data;
using EdGps.Core.Models;

namespace EdGps.Core.Services;

public sealed class ActiveViewBodySummary
{
    public int BodyId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public string DisplaySuffix { get; set; } = string.Empty;
    public string Category { get; set; } = string.Empty;
    public string? SubType { get; set; }
    public string? TerraformState { get; set; }
    public long EstimatedCurrentValue { get; set; }
    public long EstimatedPotentialDssValue { get; set; }
    public bool IsHighValue { get; set; }
    public bool IsMappedByCmdr { get; set; }
}

public sealed class ActiveViewSnapshot
{
    public string Mode { get; set; } = "galaxy";
    public long? SystemAddress { get; set; }
    public string? SystemName { get; set; }
    public string? SystemDisplayName { get; set; }
    public long TotalEstimatedValue { get; set; }
    public List<ActiveViewBodySummary> Bodies { get; set; } = [];
}

/// <summary>
/// Native zero-dependency TLS Twitch IRC bot that listens for viewer cartography commands
/// (tab views, 3D camera/orrery controls, live stats, and per-command --help docs)
/// and dispatches them safely onto the unified Terminal Command Bus with cooldowns &amp; auto-return.
/// Auto-announcements (such as system arrival) automatically check if the Twitch stream is LIVE
/// so offline channels are never spammed, while chat commands continue working at all times.
/// </summary>
public sealed partial class TwitchChatService : IDisposable
{
    private const string DefaultTokenGenClientId = "gp762nuuoqcoxypju8c569th9wz7q5";

    private readonly CartographyDatabase _db;
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(15) };
    private CancellationTokenSource? _cts;
    private Task? _loopTask;
    private Task? _turnWatcherTask;
    private long _generation;
    private DateTime _lastTokenRefreshUtc = DateTime.UtcNow;
    private readonly Dictionary<string, DateTime> _userCooldowns = new(StringComparer.OrdinalIgnoreCase);
    private DateTime _lastGlobalUiCommandUtc = DateTime.MinValue;
    private string? _lastGlobalUiCommandUser;

    // Viewer Turn-Taking Control Queue State (camera/perspective commands only; info commands stay open!)
    private sealed record QueuedControlRequest(string Sender, string Message, DateTime QueuedAtUtc);
    private readonly object _controlLock = new();
    private string? _activeController;
    private DateTime? _turnStartedUtc;
    private DateTime? _idleExpiresUtc;
    private DateTime? _maxTurnExpiresUtc;
    private int _activeIdleTimeoutSec = 20;
    private int _activeMaxTurnSec = 60;
    private readonly List<QueuedControlRequest> _controlQueue = [];
    private readonly Dictionary<string, (string SystemName, DateTime SpottedAtUtc)> _lastSpottedSystemByUser = new(StringComparer.OrdinalIgnoreCase);
    private DateTime _lastExternalEdsmLookupUtc = DateTime.MinValue;
    private DateTime _lastProceduralSpotUtc = DateTime.MinValue;
    private readonly SemaphoreSlim _writeLock = new(1, 1);
    private StreamWriter? _activeWriter;
    private string? _activeChannel;
    private bool _activeCanReply;
    private bool _cachedStreamLive;
    private string? _cachedStreamChannel;
    private DateTime _cachedStreamCheckedUtc = DateTime.MinValue;

    public bool IsConnected { get; private set; }
    public string StatusMessage { get; private set; } = "Disconnected";
    public Func<bool>? IsInHyperspaceProvider { get; set; }
    public Func<ShipTelemetryBundle?>? ShipTelemetryProvider { get; set; }
    public Func<ActiveViewSnapshot?>? ActiveViewProvider { get; set; }
    /// <summary>Optional test/override hook for live-stream detection (defaults to Helix + DecAPI check).</summary>
    public Func<string, CancellationToken, Task<bool>>? StreamLiveChecker { get; set; }

    public event Action<TerminalCommand>? OnCommandDispatched;
    public event Action<LiveEventEnvelope>? OnChatFeedback;
    public event Action<bool, string>? OnStatusChanged;
    public event Action<TwitchControlStateSnapshot>? OnControlStateChanged;
    public event Action? OnAtlasUpdated;

    [GeneratedRegex(@"^:(?<user>[^!]+)![^\s]+ PRIVMSG #(?<chan>[^\s]+) :(?<msg>.+)$", RegexOptions.Compiled)]
    private static partial Regex PrivMsgRegex();

    // Matches unmistakable Elite Dangerous procedural sector names (e.g. "Blo Aerb VU-G c10-12", "Col 173 Sector FR-R b35-4")
    [GeneratedRegex(@"\b(?<sys>[A-Z][a-zA-Z0-9'\-]+(?:\s+[A-Za-z0-9'\-]+){0,3}\s+[A-Za-z]{2}-[A-Za-z]\s+[a-hA-H]\d+(?:-\d+)?)\b", RegexOptions.Compiled)]
    private static partial Regex ProceduralSystemRegex();

    public static string? ExtractProceduralSystemName(string? chatMessage)
    {
        if (string.IsNullOrWhiteSpace(chatMessage)) return null;
        var m = ProceduralSystemRegex().Match(chatMessage);
        if (!m.Success) return null;
        var raw = m.Groups["sys"].Value.Trim();
        // Trim any accidental leading common English filler words before the sector name
        raw = Regex.Replace(raw, @"^(?:check|out|visit|try|go|to|in|at|see|look|system|from|near|headed|heading)\s+", "", RegexOptions.IgnoreCase).Trim();
        return raw.Length >= 8 ? raw : null;
    }

    public TwitchChatService(CartographyDatabase db)
    {
        _db = db;
    }

    public void Start()
    {
        Stop();
        var cfg = _db.GetSettings().Twitch;
        if (!cfg.Enabled || string.IsNullOrWhiteSpace(cfg.Channel))
        {
            SetStatus(false, "Disabled");
            return;
        }

        var myGen = Interlocked.Increment(ref _generation);
        _cts = new CancellationTokenSource();
        var ct = _cts.Token;
        _loopTask = Task.Run(() => RunIrcLoopAsync(cfg, myGen, ct), ct);
        _turnWatcherTask = Task.Run(() => RunTurnWatcherLoopAsync(myGen, ct), ct);
    }

    public void Stop()
    {
        Interlocked.Increment(ref _generation);
        _activeWriter = null;
        _activeChannel = null;
        _activeCanReply = false;
        _cts?.Cancel();
        _cts?.Dispose();
        _cts = null;
        lock (_controlLock)
        {
            _activeController = null;
            _turnStartedUtc = null;
            _idleExpiresUtc = null;
            _maxTurnExpiresUtc = null;
            _controlQueue.Clear();
        }
        OnControlStateChanged?.Invoke(GetControlStateSnapshot());
        SetStatus(false, "Disconnected");
    }

    public TwitchControlStateSnapshot GetControlStateSnapshot()
    {
        lock (_controlLock)
        {
            return new TwitchControlStateSnapshot
            {
                Active = !string.IsNullOrWhiteSpace(_activeController),
                ControllerName = _activeController,
                TurnStartedUtc = _turnStartedUtc,
                IdleExpiresUtc = _idleExpiresUtc,
                MaxTurnExpiresUtc = _maxTurnExpiresUtc,
                IdleTimeoutSeconds = _activeIdleTimeoutSec,
                MaxTurnSeconds = _activeMaxTurnSec,
                Queue = _controlQueue.Select(q => q.Sender).ToList()
            };
        }
    }

    /// <summary>
    /// Releases the active viewer's camera control (optionally clearing the entire queue, e.g. CMDR "TAKE BACK").
    /// Promotes the next queued viewer and executes their opening command, or restores CMDR's live view if queue is empty.
    /// </summary>
    public async Task ReleaseControlAsync(bool clearQueue = false, string? reason = null)
    {
        QueuedControlRequest? promoted = null;
        string? prevController;
        bool hadActive;
        TwitchSettings cfg = _db.GetSettings().Twitch;
        int idleSec = Math.Clamp(cfg.TurnIdleTimeoutSeconds, 5, 300);
        int maxSec = Math.Clamp(cfg.TurnMaxSeconds, 0, 600);

        lock (_controlLock)
        {
            prevController = _activeController;
            hadActive = !string.IsNullOrWhiteSpace(prevController);
            if (clearQueue) _controlQueue.Clear();

            if (!clearQueue && _controlQueue.Count > 0)
            {
                promoted = _controlQueue[0];
                _controlQueue.RemoveAt(0);
                var now = DateTime.UtcNow;
                _activeController = promoted.Sender;
                _turnStartedUtc = now;
                _idleExpiresUtc = now.AddSeconds(idleSec);
                _maxTurnExpiresUtc = maxSec > 0 ? now.AddSeconds(maxSec) : null;
                _activeIdleTimeoutSec = idleSec;
                _activeMaxTurnSec = maxSec;
            }
            else
            {
                _activeController = null;
                _turnStartedUtc = null;
                _idleExpiresUtc = null;
                _maxTurnExpiresUtc = null;
            }
        }

        OnControlStateChanged?.Invoke(GetControlStateSnapshot());

        if (promoted is not null)
        {
            var maxHint = maxSec > 0 ? $" · max {maxSec}s" : "";
            await SendChatMessageAsync($"🎮 @{promoted.Sender} now has C.E.P.H.E.U.S. control! (Idle timeout {idleSec}s{maxHint} · type !done when finished)");
            var writer = _activeWriter;
            if (writer is not null)
            {
                await HandleChatCommandAsync(promoted.Sender, promoted.Message, cfg, writer, _activeCanReply, Interlocked.Read(ref _generation), isPromotedFromQueue: true);
            }
        }
        else if (hadActive)
        {
            OnCommandDispatched?.Invoke(new TerminalCommand
            {
                Action = "RestoreLiveView",
                Parameter = reason ?? "idle_timeout",
                Source = "twitch:release"
            });
        }
    }

    private async Task RunTurnWatcherLoopAsync(long myGen, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested && Interlocked.Read(ref _generation) == myGen)
        {
            try
            {
                await Task.Delay(500, ct);
            }
            catch
            {
                break;
            }

            string? expiredReason = null;
            lock (_controlLock)
            {
                if (!string.IsNullOrWhiteSpace(_activeController))
                {
                    var now = DateTime.UtcNow;
                    if (_maxTurnExpiresUtc.HasValue && now >= _maxTurnExpiresUtc.Value)
                        expiredReason = "max_turn";
                    else if (_idleExpiresUtc.HasValue && now >= _idleExpiresUtc.Value)
                        expiredReason = "idle_timeout";
                }
            }

            if (expiredReason is not null)
            {
                await ReleaseControlAsync(clearQueue: false, reason: expiredReason);
            }
        }
    }

    public async Task SendChatMessageAsync(string message)
    {
        var writer = _activeWriter;
        var chan = _activeChannel;
        if (writer is null || string.IsNullOrWhiteSpace(chan) || !_activeCanReply || string.IsNullOrWhiteSpace(message))
            return;

        if (message.Length > 470) message = message[..467] + "...";
        await _writeLock.WaitAsync();
        try
        {
            if (_activeWriter != writer) return;
            await writer.WriteLineAsync($"PRIVMSG #{chan} :{message}");
            await writer.FlushAsync();
        }
        catch (Exception ex)
        {
            SetStatus(false, $"Twitch TX Error: {ex.Message}");
        }
        finally
        {
            _writeLock.Release();
        }
    }

    /// <summary>
    /// Checks whether the configured Twitch channel is currently streaming LIVE (cached 60s).
    /// Fails closed (returns false / offline) on errors so auto-posts never spam an offline channel.
    /// </summary>
    public async Task<bool> IsChannelLiveAsync(TwitchSettings cfg, CancellationToken ct = default)
    {
        var channel = cfg.Channel?.Trim().TrimStart('#').ToLowerInvariant() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(channel))
            return false;

        if (StreamLiveChecker is not null)
            return await StreamLiveChecker(channel, ct);

        if (string.Equals(_cachedStreamChannel, channel, StringComparison.OrdinalIgnoreCase) &&
            (DateTime.UtcNow - _cachedStreamCheckedUtc).TotalSeconds < 60)
        {
            return _cachedStreamLive;
        }

        bool isLive = false;
        bool resolved = false;

        // 1) Official Twitch Helix API check (when OAuth token is present)
        var rawToken = cfg.OAuthToken?.Trim() ?? string.Empty;
        if (rawToken.StartsWith("oauth:", StringComparison.OrdinalIgnoreCase))
            rawToken = rawToken[6..];
        var clientId = string.IsNullOrWhiteSpace(cfg.ClientId) ? DefaultTokenGenClientId : cfg.ClientId.Trim();

        if (!string.IsNullOrWhiteSpace(rawToken))
        {
            try
            {
                using var req = new HttpRequestMessage(HttpMethod.Get, $"https://api.twitch.tv/helix/streams?user_login={Uri.EscapeDataString(channel)}");
                req.Headers.TryAddWithoutValidation("Authorization", $"Bearer {rawToken}");
                req.Headers.TryAddWithoutValidation("Client-Id", clientId);
                using var resp = await _http.SendAsync(req, ct);
                if (resp.IsSuccessStatusCode)
                {
                    var json = await resp.Content.ReadAsStringAsync(ct);
                    using var doc = JsonDocument.Parse(json);
                    if (doc.RootElement.TryGetProperty("data", out var dataEl) && dataEl.ValueKind == JsonValueKind.Array)
                    {
                        isLive = dataEl.GetArrayLength() > 0;
                        resolved = true;
                    }
                }
            }
            catch
            {
                // Fall through to zero-auth public uptime check
            }
        }

        // 2) Fallback: public Twitch stream-uptime endpoint (zero-auth)
        if (!resolved)
        {
            try
            {
                using var resp = await _http.GetAsync($"https://decapi.me/twitch/uptime/{Uri.EscapeDataString(channel)}", ct);
                if (resp.IsSuccessStatusCode)
                {
                    var body = (await resp.Content.ReadAsStringAsync(ct)).Trim();
                    isLive = !string.IsNullOrWhiteSpace(body) &&
                             !body.Contains("offline", StringComparison.OrdinalIgnoreCase) &&
                             !body.Contains("not found", StringComparison.OrdinalIgnoreCase) &&
                             !body.Contains("error", StringComparison.OrdinalIgnoreCase);
                }
            }
            catch
            {
                isLive = false;
            }
        }

        _cachedStreamChannel = channel;
        _cachedStreamLive = isLive;
        _cachedStreamCheckedUtc = DateTime.UtcNow;
        return isLive;
    }

    /// <summary>
    /// Optional opt-in chat announcement when CMDR arrives in a new star system,
    /// giving viewers a copy-pasteable system name and quick !bodies / !body hints.
    /// Automatically skips posting whenever the Twitch stream is offline.
    /// </summary>
    public async Task AnnounceSystemArrivalAsync(long systemAddress)
    {
        var settings = _db.GetSettings();
        var cfg = settings.Twitch;
        if (!cfg.Enabled || !cfg.AnnounceSystemArrival || !_activeCanReply || _activeWriter is null)
            return;

        if (!await IsChannelLiveAsync(cfg))
            return;

        var det = _db.GetSystemDetail(systemAddress, settings.UppercaseSuffixes);
        if (det is null) return;
        var s = det.System;
        var starTxt = !string.IsNullOrWhiteSpace(s.PrimaryStarClass) ? $" · Class {s.PrimaryStarClass}" : "";
        var statusTxt = s.EdsmKnown == false ? " · ★ UNDISCOVERED ON EDSM" : "";
        var msg = $"» Arrived in {s.DisplayName} ({s.DistanceFromSol:N0} Ly from Sol{starTxt}{statusTxt}) · Type !bodies or !body <suffix> to inspect!";
        await SendChatMessageAsync(msg);
    }

    public async Task AnnouncePersonalRecordAsync(GalacticRecordEntry record)
    {
        var settings = _db.GetSettings();
        var cfg = settings.Twitch;
        if (!cfg.Enabled || !cfg.AnnounceSystemArrival || !_activeCanReply || _activeWriter is null)
            return;

        if (!await IsChannelLiveAsync(cfg))
            return;

        var target = !string.IsNullOrWhiteSpace(record.BodyDisplayName) ? record.BodyDisplayName : record.SystemDisplayName;
        var msg = $"🏆 NEW PERSONAL RECORD · {record.Title}: {record.ValueDisplay} ({target})! Type !records to inspect.";
        await SendChatMessageAsync(msg);
    }

    public static string BuildCompactHelpList(string sender) =>
        $"@{sender} C.E.P.H.E.U.S. | Tabs: !galaxy !system !archive !search !ship !atlas | Views: !orrery !schematic !lineup !sys !bodies !body !terra !latest !replay | 3D: !cam !scale !1:1 !hz !astro !genesis !warp | Turns: !turn !done !leave | Info: !cepheus !science !here !mission !route !next !fuel !unsold !stats !records !edsm !suggest | Use \"!<cmd> --help\" for details.";

    public static string? GetCommandHelp(string rawCommand)
    {
        var key = rawCommand.Trim().ToLowerInvariant();
        if (!key.StartsWith('!')) key = "!" + key;

        return key switch
        {
            "!help" or "!commands" =>
                "Usage: !help [cmd] or !<cmd> --help — Lists all C.E.P.H.E.U.S. commands, or shows detailed usage and tab behavior for one command (e.g. !stats --help).",
            "!cepheus" or "!about" =>
                "Usage: !cepheus (alias: !about) — Explains what C.E.P.H.E.U.S. is (30 real-time astrophysics simulations, 64-bit 1:1 orrery, multi-inset telemetry plates) and total cataloged systems, bodies, and terraformables.",
            "!disclaimer" or "!science" or "!accuracy" or "!realism" =>
                "Usage: !disclaimer (aliases: !science !accuracy !realism) — Explains C.E.P.H.E.U.S.'s scientific accuracy breakdown (64-bit orbits & eclipses, 30 dynamic astrophysics phenomena, CIE atmospheres, GR lensing, Gaia DR3 Milky Way) vs. procedural terrain.",
            "!galaxy" =>
                "Usage: !galaxy — Switches the on-screen terminal to the 3D Galactic Map tab with Gaia DR3 Milky Way, 1,000 Ly Spansh sector radar, 3D exploration density highways, and active route.",
            "!system" or "!sys" =>
                "Usage: !system (opens current 3D System Map) | !sys <name> (focuses a visited system in Galaxy, or pulls Spansh/EDSM full-ephemeris telemetry into Archive Simulator if unvisited).",
            "!archive" =>
                "Usage: !archive [system name] — Opens the Cartographic Archive tab on screen. Add a system name (e.g. !archive Sol) to search local logs or simulate any system via Spansh/EDSM full ephemeris. Use !search <filter> to filter by world or star type!",
            "!search" or "!filter" =>
                "Usage: !search <filter> [#N|random] [recent|nearest] (alias: !filter) — Filters the CMDR's local archive & opens the match in 3D! Filters: elw, ww, ammonia, terra, bio, geo, lava, black hole, neutron, white dwarf, wolf rayet, giant, ringed, landable, gas giant, tritium, phenomena, 1st (combine e.g. !search bio terra random).",
            "!ship" =>
                "Usage: !ship — Opens the Ship Systems tab on screen and replies with ship name, hull %, jump range, fuel, and cargo.",
            "!atlas" =>
                "Usage: !atlas — Opens the Exploration Atlas tab on screen showing unsold cartographics, personal galactic records, multi-inset Telemetry Plates, survival mats, and expeditions.",
            "!orrery" =>
                "Usage: !orrery — Opens the live True-Keplerian 3D System Orrery view for the current star system.",
            "!schematic" =>
                "Usage: !schematic [lineup|1:1] — Opens the Orbital Hierarchy & Barycenter Schematic tree (or add 1:1/lineup for the True 1:1 Scale Body Lineup).",
            "!lineup" or "!sizes" =>
                "Usage: !lineup (alias: !sizes) — Opens the System Schematic directly onto the interactive 1:1 True-Scale Body Lineup with Sol/Jupiter/Earth benchmarks.",
            "!bodies" =>
                "Usage: !bodies [system] — Lists stars & planets with [ELW]/[WW]/[TERRA] tags for !body <name|suffix>. Automatically uses the currently viewed Archive system when browsing Archive!",
            "!body" =>
                "Usage: !body <name|suffix|id> (e.g. !body A 3 or !body Earth) — Focuses that planet or star in the 3D Orrery (stays inside Archive when viewing an archived system!).",
            "!terra" or "!valuable" or "!dss" =>
                "Usage: !terra — Lists high-value & terraformable DSS targets in the active system (live or Archive) and zooms the 3D Orrery onto the top world.",
            "!latest" or "!find" or "!weird" or "!discovery" =>
                "Usage: !latest [1..5] (aliases: !find !weird) — Showcases the CMDR's most recent standout or 'freak of nature' find (ELW, Ammonia/Water World, Black Hole, Neutron, High-G, Tiny Potato Moon, Comet Orbit, Ringed Landable, Phenomena) and opens it in 3D!",
            "!replay" =>
                "Usage: !replay — Switches to the 3D Galactic Map and plays an animated Flight Recorder timelapse of the entire expedition jump-by-jump.",
            "!cam" or "!camera" or "!sol" or "!colonia" or "!saga" or "!core" or "!beagle" =>
                "Usage: !cam <ship|route|sol|colonia|saga|beagle|all> (or shortcuts !sol !colonia !saga !beagle) — Pans the 3D Galactic Map camera to a landmark or your route.",
            "!scale" or "!au" or "!trueau" or "!log" or "!kepler" or "!1:1" or "!1to1" =>
                "Usage: !scale [log|au|1:1] (or !au / !log / !1:1) — Switches the 3D Orrery between Log-Kepler, True Astronomical AU, and True 1:1 real-space scale.",
            "!hz" or "!goldilocks" =>
                "Usage: !hz — Toggles the Stefan-Boltzmann Goldilocks Earth-like & Terraformable Habitable Zone bands in the 3D Orrery.",
            "!astro" or "!phenomena" =>
                "Usage: !astro [on|off] (alias: !phenomena) — Toggles C.E.P.H.E.U.S.'s 30 real-time synthetic & theoretical astrophysics effects (microquasars, Kerr ergospheres, magnetars, circumbinary disks, 3D ring waves, aurorae & bow shocks) in the 3D Orrery.",
            "!genesis" or "!future" or "!epoch" =>
                "Usage: !genesis [on|off|now|10m|50m|100m|500m|1g|5g] (aliases: !future !epoch) — Toggles the Theoretical Planetary Genesis & Formation Forecast overlay (snow lines, Hill nurseries, binary cavities, Roche moonlets) or scrubs forward in cosmic time (+10 MY to +5 GY) non-destructively.",
            "!warp" or "!speed" =>
                "Usage: !warp <pause|1x|10kx|100kx|1mx|10mx> (or !speed) — Adjusts 3D Orrery orbital simulation speed, or snaps back to live real-time (1x).",
            "!where" or "!here" or "!loc" or "!location" =>
                "Usage: !here — Replies with the CMDR's current star system, scan progress, and distances to Sol, Colonia, and Sagittarius A*, and focuses the ship on Galaxy Map.",
            "!route" or "!nav" =>
                "Usage: !route — Shows plotted NavRoute destination, jumps left, total Ly, and non-scoopable hops, and frames the route on the 3D Galaxy Map.",
            "!next" =>
                "Usage: !next — Shows the next waypoint in the plotted NavRoute (star class, scoopability, and whether it is uncharted on EDSM).",
            "!fuel" =>
                "Usage: !fuel — Opens the Ship tab on screen and replies with current fuel tons/percentage plus whether the next jump star is scoopable.",
            "!stats" or "!progress" =>
                "Usage: !stats — Opens the Exploration Atlas tab on screen and replies with total systems, bodies, terraformables, DSS scans, 1st discoveries, and estimated value.",
            "!mission" or "!goal" =>
                "Usage: !mission (or !goal) — Shows the active expedition objective, next accepted mission waypoint, and current plotted NavRoute destination, and frames the route on the 3D Galaxy Map.",
            "!suggest" or "!yes" or "!queue" =>
                "Usage: !suggest <system name> [note] (or !yes after chat spots a system) — Nominates a star system into the CMDR's Mission Waypoint Queue in Atlas for review!",
            "!records" or "!record" =>
                "Usage: !records [furthest|richest|moons|highestg|hottest|coldest|largest|smallest|eccentric|inclined|oldest|youngest|heaviest|largeststar|hotteststar|brightest|fastest] — Opens Atlas Records or jumps straight to a record in 3D!",
            "!unsold" =>
                "Usage: !unsold — Opens the Exploration Atlas tab on screen and reports total unsold Universal Cartographics value currently at risk on board.",
            "!edsm" =>
                "Usage: !edsm — Opens the current system card on the Galaxy Map and reports its EDSM status (Known/First, Green/Orange coordinate lock, and 1st discoverer).",
            "!turn" or "!control" =>
                "Usage: !turn (alias: !control) — Shows who currently holds interactive camera control, their remaining idle time, and the turn queue.",
            "!done" or "!pass" or "!release" or "!leave" =>
                "Usage: !done (aliases: !pass !release !leave) — Releases your active terminal control turn early (or removes you from the control queue).",
            _ => null
        };
    }

    /// <summary>
    /// Automatically rotates an expired Twitch 4-hour Access Token without requiring manual user re-paste!
    /// Supports both TwitchTokenGenerator tokens (gp762nuuoqcoxypju8c569th9wz7q5 via twitchtokengenerator.com/api/refresh)
    /// and custom public Twitch Dev App client IDs (via id.twitch.tv/oauth2/token).
    /// </summary>
    public async Task<(bool Ok, string Message)> RefreshOAuthTokenAsync(CancellationToken ct = default)
    {
        var settings = _db.GetSettings();
        var cfg = settings.Twitch;
        if (string.IsNullOrWhiteSpace(cfg.RefreshToken))
            return (false, "Refresh Token is required for auto-refresh.");

        var refresh = cfg.RefreshToken.Trim();
        var clientId = cfg.ClientId?.Trim() ?? string.Empty;

        try
        {
            string? newAccess = null;
            string? newRefresh = null;

            bool isTokenGenerator = string.IsNullOrWhiteSpace(clientId) ||
                clientId.Equals("gp762nuuoqcoxypju8c569th9wz7q5", StringComparison.OrdinalIgnoreCase);

            if (isTokenGenerator)
            {
                var url = $"https://twitchtokengenerator.com/api/refresh/{Uri.EscapeDataString(refresh)}";
                using var resp = await _http.GetAsync(url, ct);
                var json = await resp.Content.ReadAsStringAsync(ct);
                if (!resp.IsSuccessStatusCode)
                    return (false, $"TwitchTokenGenerator refresh failed (HTTP {(int)resp.StatusCode}): {json}");

                using var doc = JsonDocument.Parse(json);
                var root = doc.RootElement;
                if (root.TryGetProperty("success", out var okEl) && okEl.ValueKind == JsonValueKind.False)
                {
                    var errMsg = root.TryGetProperty("message", out var m) ? m.GetString() : json;
                    return (false, $"TwitchTokenGenerator refresh rejected: {errMsg}");
                }
                newAccess = root.TryGetProperty("token", out var tk) ? tk.GetString() : null;
                newRefresh = root.TryGetProperty("refresh", out var rf) ? rf.GetString() : null;
            }
            else
            {
                var form = new Dictionary<string, string>
                {
                    ["grant_type"] = "refresh_token",
                    ["refresh_token"] = refresh,
                    ["client_id"] = clientId
                };
                using var content = new FormUrlEncodedContent(form);
                using var resp = await _http.PostAsync("https://id.twitch.tv/oauth2/token", content, ct);
                var json = await resp.Content.ReadAsStringAsync(ct);

                if (!resp.IsSuccessStatusCode)
                    return (false, $"Twitch token refresh failed (HTTP {(int)resp.StatusCode}): {json}");

                using var doc = JsonDocument.Parse(json);
                var root = doc.RootElement;
                newAccess = root.TryGetProperty("access_token", out var at) ? at.GetString() : null;
                newRefresh = root.TryGetProperty("refresh_token", out var rt) ? rt.GetString() : null;
            }

            if (string.IsNullOrWhiteSpace(newAccess))
                return (false, "Refresh endpoint returned an empty access token.");

            // Persist rotated tokens cleanly into SQLite
            settings.Twitch.OAuthToken = newAccess;
            if (!string.IsNullOrWhiteSpace(newRefresh))
                settings.Twitch.RefreshToken = newRefresh;
            await _db.SaveSettingsAsync(settings, ct);
            _lastTokenRefreshUtc = DateTime.UtcNow;

            return (true, "Twitch OAuth access token refreshed automatically.");
        }
        catch (Exception ex)
        {
            return (false, $"Twitch refresh error: {ex.Message}");
        }
    }

    private async Task RunIrcLoopAsync(TwitchSettings cfg, long myGen, CancellationToken ct)
    {
        while (!ct.IsCancellationRequested && Interlocked.Read(ref _generation) == myGen)
        {
            // Reload latest token on each connect cycle so rotated OAuth tokens are picked up immediately
            cfg = _db.GetSettings().Twitch;
            var channel = cfg.Channel.Trim().TrimStart('#').ToLowerInvariant();
            var token = cfg.OAuthToken?.Trim() ?? string.Empty;
            if (!string.IsNullOrEmpty(token) && !token.StartsWith("oauth:", StringComparison.OrdinalIgnoreCase))
                token = $"oauth:{token}";

            // If an OAuth token is provided but BotUsername was left blank, default NICK to the channel login
            // (Twitch requires NICK to match the token's account; justinfan is strictly read-only!)
            var user = !string.IsNullOrWhiteSpace(cfg.BotUsername)
                ? cfg.BotUsername.Trim().ToLowerInvariant()
                : (!string.IsNullOrEmpty(token) ? channel : $"justinfan{Random.Shared.Next(10000, 99999)}");
            bool canReply = !string.IsNullOrEmpty(token) && !user.StartsWith("justinfan", StringComparison.OrdinalIgnoreCase);

            try
            {
                // Proactive refresh if > 3 hours elapsed and refresh token is configured
                if (canReply &&
                    !string.IsNullOrWhiteSpace(cfg.RefreshToken) &&
                    (DateTime.UtcNow - _lastTokenRefreshUtc).TotalHours >= 3.0)
                {
                    var (refOk, _) = await RefreshOAuthTokenAsync(ct);
                    if (refOk)
                    {
                        cfg = _db.GetSettings().Twitch;
                        token = cfg.OAuthToken?.Trim() ?? string.Empty;
                        if (!string.IsNullOrEmpty(token) && !token.StartsWith("oauth:", StringComparison.OrdinalIgnoreCase))
                            token = $"oauth:{token}";
                    }
                }

                SetStatus(false, $"Connecting to #{channel}...", myGen);
                using var tcp = new TcpClient();
                await tcp.ConnectAsync("irc.chat.twitch.tv", 6697, ct);
                using var ssl = new SslStream(tcp.GetStream(), false);
                await ssl.AuthenticateAsClientAsync("irc.chat.twitch.tv");

                using var writer = new StreamWriter(ssl, new UTF8Encoding(false), leaveOpen: true) { AutoFlush = true, NewLine = "\r\n" };
                using var reader = new StreamReader(ssl, Encoding.UTF8, leaveOpen: true);

                if (canReply)
                    await writer.WriteLineAsync($"PASS {token}");
                await writer.WriteLineAsync($"NICK {user}");
                await writer.WriteLineAsync("CAP REQ :twitch.tv/commands");
                await writer.WriteLineAsync($"JOIN #{channel}");

                _activeWriter = writer;
                _activeChannel = channel;
                _activeCanReply = canReply;

                SetStatus(true, canReply ? $"Connected #{channel} (TX+RX)" : $"Connected #{channel} (Read-Only)", myGen);

                try
                {
                while (!ct.IsCancellationRequested)
                {
                    var line = await reader.ReadLineAsync(ct);
                    if (line is null) break;

                    if (line.StartsWith("PING ", StringComparison.Ordinal))
                    {
                        await _writeLock.WaitAsync(ct);
                        try { await writer.WriteLineAsync("PONG " + line[5..]); }
                        finally { _writeLock.Release(); }
                        // Proactive 3-hour refresh check during long streams
                        if (canReply &&
                            !string.IsNullOrWhiteSpace(cfg.RefreshToken) &&
                            (DateTime.UtcNow - _lastTokenRefreshUtc).TotalHours >= 3.0)
                        {
                            var (refOk, _) = await RefreshOAuthTokenAsync(ct);
                            if (refOk) break; // Reconnect cleanly with fresh access token
                        }
                        continue;
                    }

                    // Surface Twitch IRC auth / PRIVMSG error notices clearly in status — and auto-refresh on auth expiry!
                    if (line.Contains(" NOTICE ", StringComparison.Ordinal))
                    {
                        var idx = line.IndexOf(" :", StringComparison.Ordinal);
                        var noticeText = idx >= 0 ? line[(idx + 2)..].Trim() : line;
                        if (noticeText.Contains("authentication failed", StringComparison.OrdinalIgnoreCase) ||
                            noticeText.Contains("Improperly formatted", StringComparison.OrdinalIgnoreCase))
                        {
                            if (!string.IsNullOrWhiteSpace(cfg.RefreshToken))
                            {
                                SetStatus(false, "Twitch token expired — auto-refreshing...", myGen);
                                var (refOk, refMsg) = await RefreshOAuthTokenAsync(ct);
                                if (refOk)
                                {
                                    SetStatus(false, "Token refreshed — reconnecting...", myGen);
                                    break; // Loop reconnects immediately with newly saved access_token!
                                }
                                SetStatus(false, refMsg, myGen);
                            }
                            else
                            {
                                canReply = false;
                                _activeCanReply = false;
                                SetStatus(false, $"Twitch Auth Error: {noticeText}", myGen);
                            }
                        }
                        else if (!string.IsNullOrWhiteSpace(noticeText))
                        {
                            SetStatus(true, $"Twitch Notice: {noticeText}", myGen);
                        }
                        continue;
                    }

                    var match = PrivMsgRegex().Match(line);
                    if (!match.Success) continue;

                    var sender = match.Groups["user"].Value;
                    var message = match.Groups["msg"].Value.Trim();
                    if (message.StartsWith('!'))
                    {
                        await HandleChatCommandAsync(sender, message, cfg, writer, canReply, myGen);
                    }
                    else if (cfg.AutoDetectProceduralSystemsInChat)
                    {
                        await HandleProceduralMentionAsync(sender, message, cfg, writer, canReply, myGen);
                    }
                }
                }
                finally
                {
                    if (_activeWriter == writer)
                    {
                        _activeWriter = null;
                        _activeChannel = null;
                        _activeCanReply = false;
                    }
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                SetStatus(false, $"Reconnecting ({ex.Message})...", myGen);
                try { await Task.Delay(5000, ct); } catch { break; }
            }
        }

        // Only emit Disconnected if this loop is still the active generation (never clobber a newer live reconnect!)
        if (Interlocked.Read(ref _generation) == myGen)
            SetStatus(false, "Disconnected", myGen);
    }

    private async Task HandleChatCommandAsync(string sender, string message, TwitchSettings cfg, StreamWriter writer, bool canReply, long myGen, bool isPromotedFromQueue = false)
    {
        var parts = message.Split(' ', 2, StringSplitOptions.RemoveEmptyEntries);
        var cmd = parts[0].ToLowerInvariant();
        var arg = parts.Length > 1 ? parts[1].Trim() : string.Empty;

        // Per-command expanded help: "!<cmd> --help", "!<cmd> -h", or "!help <cmd>"
        bool wantsInlineHelp = arg.Equals("--help", StringComparison.OrdinalIgnoreCase) ||
                               arg.Equals("-h", StringComparison.OrdinalIgnoreCase) ||
                               arg.Equals("help", StringComparison.OrdinalIgnoreCase);

        bool inHyperspaceLocked = cfg.LockDuringHyperspace && IsInHyperspaceProvider?.Invoke() == true;

        // Info & stats commands always answer in chat (even mid-hyperspace), suppressing only UI tab switches while jumping
        bool isInfoCapable = wantsInlineHelp || cmd is "!help" or "!commands" or "!cepheus" or "!about" or "!disclaimer" or "!science" or "!accuracy" or "!realism"
            or "!here" or "!where" or "!loc" or "!location"
            or "!fuel" or "!next" or "!route" or "!nav" or "!mission" or "!goal" or "!suggest" or "!yes" or "!queue"
            or "!stats" or "!progress" or "!records" or "!record" or "!unsold" or "!edsm" or "!bodies" or "!ship" or "!atlas"
            or "!latest" or "!find" or "!weird" or "!discovery" or "!search" or "!filter"
            or "!turn" or "!control" or "!done" or "!pass" or "!release" or "!leave";
        if (!isInfoCapable && inHyperspaceLocked)
            return;

        var now = DateTime.UtcNow;
        var chanLoginEarly = cfg.Channel.Trim().TrimStart('#').ToLowerInvariant();
        bool isBroadcasterEarly = sender.Equals(chanLoginEarly, StringComparison.OrdinalIgnoreCase);

        // Handle Turn-Taking Meta Commands immediately (!done / !pass / !release / !leave / !turn / !control)
        if (!wantsInlineHelp && cmd is "!done" or "!pass" or "!release" or "!leave")
        {
            string? turnMsg = null;
            bool shouldRelease = false;
            bool clearAll = isBroadcasterEarly && arg.Equals("all", StringComparison.OrdinalIgnoreCase);
            lock (_controlLock)
            {
                if (_activeController is not null && (_activeController.Equals(sender, StringComparison.OrdinalIgnoreCase) || isBroadcasterEarly))
                {
                    shouldRelease = true;
                    turnMsg = clearAll
                        ? $"@{sender} Cleared C.E.P.H.E.U.S. control & queue — returning to live view."
                        : $"@{sender} Released C.E.P.H.E.U.S. control.";
                }
                else
                {
                    int removed = _controlQueue.RemoveAll(q => q.Sender.Equals(sender, StringComparison.OrdinalIgnoreCase));
                    if (removed > 0)
                    {
                        turnMsg = $"@{sender} Removed from the C.E.P.H.E.U.S. control queue.";
                    }
                    else
                    {
                        turnMsg = $"@{sender} You are not currently controlling or queued.";
                    }
                }
            }
            if (shouldRelease)
            {
                await ReleaseControlAsync(clearQueue: clearAll, reason: "released");
            }
            else
            {
                OnControlStateChanged?.Invoke(GetControlStateSnapshot());
            }
            if (canReply && !string.IsNullOrWhiteSpace(turnMsg))
            {
                await SendChatMessageAsync(turnMsg);
            }
            return;
        }

        if (!wantsInlineHelp && cmd is "!turn" or "!control")
        {
            var st = GetControlStateSnapshot();
            string statusMsg;
            if (!st.Active || string.IsNullOrWhiteSpace(st.ControllerName))
            {
                statusMsg = $"@{sender} C.E.P.H.E.U.S. controls are FREE! Run any view/camera command (e.g. !archive Sol, !body A 3, !1:1) to take control.";
            }
            else
            {
                var idleLeft = st.IdleExpiresUtc.HasValue ? Math.Max(0, (int)Math.Ceiling((st.IdleExpiresUtc.Value - now).TotalSeconds)) : 0;
                var maxPart = st.MaxTurnExpiresUtc.HasValue
                    ? $" · max {Math.Max(0, (int)Math.Ceiling((st.MaxTurnExpiresUtc.Value - now).TotalSeconds))}s"
                    : "";
                var qPart = st.Queue.Count > 0 ? $" | Queue ({st.Queue.Count}): {string.Join(", ", st.Queue.Select(u => "@" + u))}" : " | Queue: empty";
                statusMsg = $"@{sender} Active controller: @{st.ControllerName} (idle {idleLeft}s{maxPart}){qPart}";
            }
            if (canReply) await SendChatMessageAsync(statusMsg);
            return;
        }

        // Cooldown gate:
        // - When TurnQueueEnabled == true: NO cooldown for the active controller's combo commands!
        //   Only apply a lightweight 1.2s anti-flood guard for non-controller chat spam.
        // - When TurnQueueEnabled == false: classic per-user CommandCooldownSeconds applies.
        if (!isPromotedFromQueue && !isBroadcasterEarly)
        {
            bool isActiveCtrl;
            lock (_controlLock)
            {
                isActiveCtrl = _activeController is not null && _activeController.Equals(sender, StringComparison.OrdinalIgnoreCase);
            }
            if (cfg.TurnQueueEnabled)
            {
                if (!isActiveCtrl && _userCooldowns.TryGetValue(sender, out var lastInfo) && (now - lastInfo).TotalSeconds < 1.2)
                    return;
            }
            else
            {
                if (_userCooldowns.TryGetValue(sender, out var last) && (now - last).TotalSeconds < Math.Max(2, cfg.CommandCooldownSeconds))
                    return;
            }
        }

        var upper = _db.GetSettings().UppercaseSuffixes;
        var snap = _db.GetCommanderSnapshot(upper);
        TerminalCommand? dispatched = null;
        string? chatReply = null;
        bool handled = true;

        if (wantsInlineHelp)
        {
            var doc = GetCommandHelp(cmd);
            if (doc is not null)
            {
                chatReply = $"@{sender} {doc}";
            }
            else
            {
                handled = false;
            }
        }
        else switch (cmd)
        {
            case "!help":
            case "!commands":
            {
                if (!string.IsNullOrWhiteSpace(arg))
                {
                    var doc = GetCommandHelp(arg);
                    chatReply = doc is not null
                        ? $"@{sender} {doc}"
                        : $"@{sender} Unknown command \"{arg}\". Type !help to see all C.E.P.H.E.U.S. commands.";
                }
                else
                {
                    chatReply = BuildCompactHelpList(sender);
                }
                break;
            }

            case "!archive":
            {
                if (!string.IsNullOrWhiteSpace(arg))
                {
                    var localAddr = _db.FindSystemAddressByName(arg);
                    if (localAddr.HasValue)
                    {
                        var det = _db.GetSystemDetail(localAddr.Value, upper);
                        dispatched = new TerminalCommand
                        {
                            Action = "ArchiveLookup",
                            SystemAddress = localAddr.Value,
                            SystemName = det?.System.Name ?? arg,
                            Parameter = "local",
                            Source = $"twitch:{sender}"
                        };
                        chatReply = det is not null
                            ? $"@{sender} Opening Archive for {det.System.DisplayName} ({det.System.ScannedBodyCount}/{Math.Max(det.System.BodyCount, det.System.ScannedBodyCount)} bodies · Est. {det.System.TotalEstimatedValue:N0} cr)."
                            : $"@{sender} Opening Cartographic Archive for \"{arg}\".";
                    }
                    else if (cfg.AllowEdsmSystemLookup && _db.GetSettings().Edsm.PublicLookupsEnabled)
                    {
                        var sinceLast = (DateTime.UtcNow - _lastExternalEdsmLookupUtc).TotalSeconds;
                        if (sinceLast < 20)
                        {
                            chatReply = $"@{sender} External EDSM Archive lookup cooling down ({Math.Ceiling(20 - sinceLast)}s) — try again shortly.";
                        }
                        else
                        {
                            _lastExternalEdsmLookupUtc = DateTime.UtcNow;
                            dispatched = new TerminalCommand
                            {
                                Action = "ArchiveLookup",
                                SystemName = arg,
                                Parameter = "edsm",
                                Source = $"twitch:{sender}"
                            };
                            chatReply = $"@{sender} Opening Archive Simulator → querying Spansh/EDSM full-ephemeris telemetry for \"{arg}\"...";
                        }
                    }
                    else
                    {
                        dispatched = new TerminalCommand { Action = "SetViewMode", ViewMode = "archive", Source = $"twitch:{sender}" };
                        chatReply = $"@{sender} Opening Cartographic Archive (\"{arg}\" not found in local log).";
                    }
                }
                else
                {
                    var st = _db.GetStats();
                    dispatched = new TerminalCommand { Action = "SetViewMode", ViewMode = "archive", Source = $"twitch:{sender}" };
                    chatReply = $"@{sender} Opening Cartographic Archive ({st.TotalSystems:N0} systems · {st.TotalBodies:N0} bodies · {st.TotalTerraformables:N0} terraformables). Tip: !archive <system name> to inspect a system.";
                }
                break;
            }

            case "!search":
            case "!filter":
            {
                if (string.IsNullOrWhiteSpace(arg))
                {
                    chatReply = $"@{sender} Usage: !search <filter> [#N|random] [recent|nearest] — Try: !search black hole, !search elw, !search bio, !search neutron, !search lava, !search ringed landable, !search bio terra random.";
                    break;
                }

                var parsed = ParseArchiveSearchQuery(arg);
                var res = _db.QueryArchive(parsed.Request, upper);
                if (res.Results.Count == 0)
                {
                    chatReply = $"@{sender} No systems in the archive matched \"{parsed.Label}\". Try: elw, ww, ammonia, terra, bio, geo, lava, black hole, neutron, white dwarf, giant, ringed landable, phenomena.";
                    break;
                }

                int chosenIdx = parsed.PickRandom
                    ? Random.Shared.Next(0, res.Results.Count)
                    : Math.Clamp(parsed.PickIndex - 1, 0, res.Results.Count - 1);
                var hit = res.Results[chosenIdx];
                var topBody = hit.MatchingBodies.FirstOrDefault();
                var targetName = topBody is not null ? topBody.DisplayName : hit.System.DisplayName;
                var tags = topBody is { Tags.Count: > 0 }
                    ? string.Join(" · ", topBody.Tags.Take(3))
                    : string.Join(" · ", hit.MatchReasons.Take(3));
                var tagChunk = !string.IsNullOrWhiteSpace(tags) ? $" [{tags}]" : "";
                var valChunk = hit.System.TotalEstimatedValue > 0 ? $" · Est. {hit.System.TotalEstimatedValue:N0} cr" : "";
                var distChunk = parsed.Request.SortBy == "dist_ship" && hit.DistanceFromShip.HasValue
                    ? $" · {hit.DistanceFromShip.Value:N0} Ly away"
                    : $" · {hit.System.DistanceFromSol:N0} Ly from Sol";
                var navHint = res.TotalMatchingSystems > 1
                    ? $" · Tip: !search {parsed.CleanFilterHint} {Math.Min(chosenIdx + 2, res.TotalMatchingSystems)} or random"
                    : "";

                chatReply = $"@{sender} Archive [{parsed.Label}] #{chosenIdx + 1}/{res.TotalMatchingSystems:N0}: {targetName}{tagChunk}{valChunk}{distChunk}{navHint}";

                var isCurrentSys = snap.CurrentSystemAddress.HasValue && snap.CurrentSystemAddress.Value == hit.System.SystemAddress;
                if (isCurrentSys && topBody is not null)
                {
                    dispatched = new TerminalCommand
                    {
                        Action = "InspectBody",
                        SystemAddress = hit.System.SystemAddress,
                        SystemName = hit.System.Name,
                        BodyId = topBody.BodyId,
                        Source = $"twitch:{sender}"
                    };
                }
                else
                {
                    dispatched = new TerminalCommand
                    {
                        Action = "ArchiveLookup",
                        SystemAddress = hit.System.SystemAddress,
                        SystemName = hit.System.Name,
                        BodyId = topBody?.BodyId,
                        Parameter = "local",
                        Source = $"twitch:{sender}"
                    };
                }
                break;
            }

            case "!latest":
            case "!find":
            case "!weird":
            case "!discovery":
            {
                int pick = 1;
                if (!string.IsNullOrWhiteSpace(arg) && int.TryParse(arg.TrimStart('#'), out var parsedIdx))
                    pick = Math.Clamp(parsedIdx, 1, 5);

                var notables = _db.GetLatestNotableDiscoveries(limit: 5, uppercaseSuffixes: upper);
                if (notables.Count == 0)
                {
                    chatReply = $"@{sender} No rare worlds or freaks of nature logged in the archive yet — keep scanning!";
                }
                else
                {
                    var idx = Math.Min(pick - 1, notables.Count - 1);
                    var hit = notables[idx];
                    var rankTag = idx == 0 ? (hit.IsFreakOfNature ? "Latest Freak of Nature" : "Latest Notable Find") : $"Notable Find #{idx + 1}";
                    var tagStr = string.Join(" · ", hit.Tags.Take(4));
                    var valStr = hit.EstimatedValue > 0 ? $" · Est. {hit.EstimatedValue:N0} cr" : "";
                    var isCurrentSys = snap.CurrentSystemAddress.HasValue && snap.CurrentSystemAddress.Value == hit.SystemAddress;

                    chatReply = $"@{sender} {rankTag}: {hit.BodyDisplayName} [{tagStr}]{valStr} ({hit.DistanceFromSol:N0} Ly from Sol) · Tip: !latest 2..{Math.Min(5, notables.Count)}";

                    if (isCurrentSys)
                    {
                        dispatched = hit.BodyId.HasValue
                            ? new TerminalCommand
                            {
                                Action = "InspectBody",
                                SystemAddress = hit.SystemAddress,
                                SystemName = hit.SystemName,
                                BodyId = hit.BodyId.Value,
                                Source = $"twitch:{sender}"
                            }
                            : new TerminalCommand
                            {
                                Action = "OpenSystemMap",
                                SystemAddress = hit.SystemAddress,
                                SystemName = hit.SystemName,
                                ViewMode = "orrery",
                                Source = $"twitch:{sender}"
                            };
                    }
                    else
                    {
                        dispatched = new TerminalCommand
                        {
                            Action = "ArchiveLookup",
                            SystemAddress = hit.SystemAddress,
                            SystemName = hit.SystemName,
                            BodyId = hit.BodyId,
                            Parameter = "local",
                            Source = $"twitch:{sender}"
                        };
                    }
                }
                break;
            }

            case "!replay":
            {
                dispatched = new TerminalCommand { Action = "CameraBookmark", Parameter = "replay", Source = $"twitch:{sender}" };
                chatReply = $"@{sender} Launching 3D Galactic Expedition Flight Recorder Replay!";
                break;
            }

            case "!cepheus":
            case "!about":
            {
                var st = _db.GetStats();
                chatReply = $"@{sender} C.E.P.H.E.U.S. = Cartographic Exploration, Planetary Hierarchy & Exoplanet Utility Suite (by CMDR 404NyanFound) — live 3D astrophysics & E:D telemetry terminal with 30 dynamic physics phenomena, 64-bit 1:1 orbits & eclipses, and multi-inset Telemetry Plates. Archive: {st.TotalSystems:N0} sys · {st.TotalBodies:N0} bodies · {st.TotalTerraformables:N0} terra | Type !science for breakdown.";
                break;
            }

            case "!disclaimer":
            case "!science":
            case "!accuracy":
            case "!realism":
            {
                chatReply = $"@{sender} [SCIENCE & REALISM] Live 3D astrophysics engine rendered from Journal + Spansh/EDDN telemetry (NOT game capture): 64-bit 1:1 Keplerian orbits & eclipses (~99%), 30 dynamic synthetic/theoretical astrophysics phenomena (~99%), CIE 1931 atmospheres & 3D ring waves (~96%), Gaia DR3 Milky Way + 1kLy density highways (~90%). Surface terrain is procedural & E:D omits Prime Meridian (W₀).";
                break;
            }

            case "!where":
            case "!here":
            case "!loc":
            case "!location":
            {
                if (snap.CurrentSystemAddress.HasValue)
                {
                    var det = _db.GetSystemDetail(snap.CurrentSystemAddress.Value, upper);
                    if (det is not null)
                    {
                        var s = det.System;
                        var distColonia = Math.Sqrt(Math.Pow(s.X - (-9530.5), 2) + Math.Pow(s.Y - (-910.28125), 2) + Math.Pow(s.Z - 19808.125, 2));
                        var distSagA = Math.Sqrt(Math.Pow(s.X - 25.21875, 2) + Math.Pow(s.Y - (-20.90625), 2) + Math.Pow(s.Z - 25899.96875, 2));
                        chatReply = $"@{sender} Currently in {s.DisplayName} ({s.ScannedBodyCount}/{Math.Max(s.BodyCount, s.ScannedBodyCount)} bodies) | Sol: {s.DistanceFromSol:N0} Ly · Colonia: {distColonia:N0} Ly · Sag A*: {distSagA:N0} Ly.";
                        dispatched = new TerminalCommand { Action = "CameraBookmark", Parameter = "ship", Source = $"twitch:{sender}" };
                    }
                }
                else
                {
                    chatReply = $"@{sender} Current commander location unavailable.";
                }
                break;
            }

            case "!galaxy":
                dispatched = new TerminalCommand { Action = "ReturnToGalaxy", Source = $"twitch:{sender}" };
                chatReply = $"@{sender} Switching C.E.P.H.E.U.S. to 3D Galactic Map.";
                break;

            case "!orrery":
                dispatched = new TerminalCommand { Action = "SetViewMode", ViewMode = "orrery", Source = $"twitch:{sender}" };
                chatReply = $"@{sender} Opening True-Keplerian 3D System Orrery.";
                break;

            case "!schematic":
            {
                var subArg = arg.ToLowerInvariant();
                if (subArg is "1:1" or "1to1" or "lineup" or "sizes" or "scale")
                {
                    dispatched = new TerminalCommand { Action = "SetViewMode", ViewMode = "lineup", Source = $"twitch:{sender}" };
                    chatReply = $"@{sender} Opening System 1:1 True-Scale Body Lineup (Sol / Jupiter / Earth benchmarks).";
                }
                else
                {
                    dispatched = new TerminalCommand { Action = "SetViewMode", ViewMode = "schematic", Source = $"twitch:{sender}" };
                    chatReply = $"@{sender} Opening System Orbital Hierarchy Schematic.";
                }
                break;
            }

            case "!lineup":
            case "!sizes":
                dispatched = new TerminalCommand { Action = "SetViewMode", ViewMode = "lineup", Source = $"twitch:{sender}" };
                chatReply = $"@{sender} Opening System 1:1 True-Scale Body Lineup (Sol / Jupiter / Earth benchmarks).";
                break;

            case "!scale":
            {
                var scaleArg = arg.ToLowerInvariant();
                if (scaleArg is "1:1" or "1to1" or "true_1to1" or "real" or "realistic")
                {
                    dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = "scale:true_1to1", Source = $"twitch:{sender}" };
                    chatReply = $"@{sender} Switched 3D Orrery scale → TRUE 1:1 REAL-SPACE SCALE (1 unit = 100,000 km).";
                }
                else if (scaleArg is "au" or "true" or "true_au" or "full")
                {
                    dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = "scale:true_au", Source = $"twitch:{sender}" };
                    chatReply = $"@{sender} Switched 3D Orrery scale → TRUE AU SCALE.";
                }
                else if (scaleArg is "log" or "kepler" or "log-kepler")
                {
                    dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = "scale:log", Source = $"twitch:{sender}" };
                    chatReply = $"@{sender} Switched 3D Orrery scale → LOG-KEPLER.";
                }
                else
                {
                    dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = "scale", Source = $"twitch:{sender}" };
                    chatReply = $"@{sender} Cycled 3D Orrery orbital scale (Log-Kepler / True AU / True 1:1).";
                }
                break;
            }

            case "!1:1":
            case "!1to1":
                dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = "scale:true_1to1", Source = $"twitch:{sender}" };
                chatReply = $"@{sender} Switched 3D Orrery scale → TRUE 1:1 REAL-SPACE SCALE (1 unit = 100,000 km).";
                break;

            case "!au":
            case "!trueau":
                dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = "scale:true_au", Source = $"twitch:{sender}" };
                chatReply = $"@{sender} Switched 3D Orrery scale → TRUE AU SCALE.";
                break;

            case "!log":
            case "!kepler":
                dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = "scale:log", Source = $"twitch:{sender}" };
                chatReply = $"@{sender} Switched 3D Orrery scale → LOG-KEPLER.";
                break;

            case "!hz":
            case "!goldilocks":
                dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = "hz", Source = $"twitch:{sender}" };
                chatReply = $"@{sender} Toggled 3D Orrery Stefan-Boltzmann Goldilocks Habitable Zone.";
                break;

            case "!astro":
            case "!phenomena":
            {
                var modeArg = arg.ToLowerInvariant();
                if (modeArg is "on" or "enable" or "show" or "1")
                {
                    dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = "astro:on", Source = $"twitch:{sender}" };
                    chatReply = $"@{sender} Enabled 3D Orrery Synthetic Astrophysics (30 dynamic phenomena).";
                }
                else if (modeArg is "off" or "disable" or "hide" or "0")
                {
                    dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = "astro:off", Source = $"twitch:{sender}" };
                    chatReply = $"@{sender} Disabled 3D Orrery Synthetic Astrophysics overlay.";
                }
                else
                {
                    dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = "astro", Source = $"twitch:{sender}" };
                    chatReply = $"@{sender} Toggled 3D Orrery Synthetic Astrophysics (30 dynamic phenomena).";
                }
                break;
            }

            case "!genesis":
            case "!future":
            case "!epoch":
            {
                var gArg = arg.Trim().ToLowerInvariant().Replace("+", "").Replace(" ", "");
                if (gArg is "on" or "enable" or "show")
                {
                    dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = "genesis:on", Source = $"twitch:{sender}" };
                    chatReply = $"@{sender} Enabled Theoretical Planetary Genesis & Formation Forecast overlay.";
                }
                else if (gArg is "off" or "disable" or "hide")
                {
                    dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = "genesis:off", Source = $"twitch:{sender}" };
                    chatReply = $"@{sender} Disabled Planetary Genesis overlay and returned to Present Observed Epoch.";
                }
                else if (gArg is "now" or "present" or "reset" or "0" or "0m" or "0my")
                {
                    dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = "genesis:epoch:0", Source = $"twitch:{sender}" };
                    chatReply = $"@{sender} Returned Future Epoch Simulator to Present Observed Epoch (NOW).";
                }
                else if (!string.IsNullOrWhiteSpace(gArg))
                {
                    double? parsedMY = null;
                    if (gArg.EndsWith("gy") && double.TryParse(gArg[..^2], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var gy1))
                        parsedMY = gy1 * 1000.0;
                    else if (gArg.EndsWith("g") && double.TryParse(gArg[..^1], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var gy2))
                        parsedMY = gy2 * 1000.0;
                    else if (gArg.EndsWith("my") && double.TryParse(gArg[..^2], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var my1))
                        parsedMY = my1;
                    else if (gArg.EndsWith("m") && double.TryParse(gArg[..^1], System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var my2))
                        parsedMY = my2;
                    else if (double.TryParse(gArg, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var my3))
                        parsedMY = my3;

                    if (parsedMY is > 0 and <= 10000)
                    {
                        var roundedMY = Math.Round(parsedMY.Value);
                        var fmt = roundedMY >= 1000 ? $"+{roundedMY / 1000.0:0.##} GY" : $"+{roundedMY:0} MY";
                        dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = $"genesis:epoch:{roundedMY:0}", Source = $"twitch:{sender}" };
                        chatReply = $"@{sender} Projected 3D Orrery forward to Theoretical Future Epoch {fmt} (read-only simulation).";
                    }
                    else
                    {
                        chatReply = $"@{sender} Usage: !genesis [on|off|now|10m|50m|100m|500m|1g|5g] (max 10g).";
                    }
                }
                else
                {
                    dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = "genesis", Source = $"twitch:{sender}" };
                    chatReply = $"@{sender} Toggled Theoretical Planetary Genesis & Formation Forecast overlay.";
                }
                break;
            }

            case "!warp":
            case "!speed":
            {
                var mode = string.IsNullOrWhiteSpace(arg) ? "next" : arg.ToLowerInvariant();
                if (mode is "next" or "pause" or "stop" or "0" or "toggle" or "play" or "resume"
                    or "1x" or "1" or "live" or "realtime" or "now"
                    or "10kx" or "10k" or "100kx" or "100k" or "100x"
                    or "1mx" or "1m" or "10mx" or "10m")
                {
                    dispatched = new TerminalCommand { Action = "OrreryControl", Parameter = $"warp:{mode}", Source = $"twitch:{sender}" };
                    chatReply = $"@{sender} 3D Orrery simulation speed updated ({mode}).";
                }
                else
                {
                    chatReply = $"@{sender} Invalid speed \"{arg}\". Usage: !warp <pause|play|1x|10kx|100kx|1mx|10mx>";
                }
                break;
            }

            case "!bodies":
            {
                static string FormatBodyListReply(string who, string sysLabel, IReadOnlyList<ActiveViewBodySummary> list, bool isArchive)
                {
                    var nonBary = list
                        .Where(b => b.Category is "Star" or "Planet")
                        .OrderBy(b => b.BodyId)
                        .ToList();
                    if (nonBary.Count == 0)
                        return $"@{who} {sysLabel}: No bodies cataloged yet.";

                    var items = nonBary.Take(22).Select(b =>
                    {
                        var tag = "";
                        var sub = b.SubType ?? "";
                        if (sub.Contains("Earthlike", StringComparison.OrdinalIgnoreCase)) tag = "[ELW]";
                        else if (sub.Contains("Water world", StringComparison.OrdinalIgnoreCase)) tag = string.IsNullOrWhiteSpace(b.TerraformState) ? "[WW]" : "[WW★]";
                        else if (sub.Contains("Ammonia", StringComparison.OrdinalIgnoreCase)) tag = "[AW]";
                        else if (!string.IsNullOrWhiteSpace(b.TerraformState)) tag = "[TERRA]";
                        else if (b.Category == "Star") tag = "★";
                        var suf = !string.IsNullOrWhiteSpace(b.DisplaySuffix)
                            ? b.DisplaySuffix
                            : (!string.IsNullOrWhiteSpace(b.DisplayName) ? b.DisplayName : b.BodyId.ToString());
                        return $"{suf}{tag}";
                    });
                    var extra = nonBary.Count > 22 ? $" (+{nonBary.Count - 22} more)" : "";
                    var prefix = isArchive ? "[Archive] " : "";
                    return $"@{who} {prefix}{sysLabel} ({nonBary.Count} bodies): {string.Join(", ", items)}{extra} · Use !body <name|suffix>";
                }

                // 1) Explicit system name: "!bodies Sol" -> query local archive without yanking active tab
                if (!string.IsNullOrWhiteSpace(arg))
                {
                    var namedAddr = _db.FindSystemAddressByName(arg);
                    if (namedAddr.HasValue)
                    {
                        var det = _db.GetSystemDetail(namedAddr.Value, upper);
                        if (det is not null)
                        {
                            var list = det.Bodies.Select(ToActiveBodySummary).ToList();
                            chatReply = FormatBodyListReply(sender, det.System.DisplayName, list, isArchive: namedAddr.Value != snap.CurrentSystemAddress);
                        }
                    }
                    else
                    {
                        chatReply = $"@{sender} System \"{arg}\" not found in local archive. Try !archive {arg} first to load it via Spansh/EDSM.";
                    }
                    break;
                }

                // 2) Currently viewing an Archive system on screen -> stay inside Archive & list THAT system's bodies!
                var av = ActiveViewProvider?.Invoke();
                if (av is not null &&
                    string.Equals(av.Mode, "archive", StringComparison.OrdinalIgnoreCase) &&
                    av.Bodies.Count > 0 &&
                    !string.IsNullOrWhiteSpace(av.SystemDisplayName ?? av.SystemName))
                {
                    chatReply = FormatBodyListReply(sender, av.SystemDisplayName ?? av.SystemName!, av.Bodies, isArchive: true);
                    break;
                }

                // 3) Default: ship's current live system -> open System Map & list bodies
                var curAddr = snap.CurrentSystemAddress;
                if (curAddr.HasValue)
                {
                    var det = _db.GetSystemDetail(curAddr.Value, upper);
                    if (det is not null)
                    {
                        dispatched = new TerminalCommand { Action = "OpenSystemMap", SystemAddress = curAddr.Value, ViewMode = "orrery", Source = $"twitch:{sender}" };
                        var list = det.Bodies.Select(ToActiveBodySummary).ToList();
                        chatReply = FormatBodyListReply(sender, det.System.DisplayName, list, isArchive: false);
                    }
                }
                else
                {
                    chatReply = $"@{sender} Current system unavailable.";
                }
                break;
            }

            case "!cam":
            case "!camera":
            {
                var target = arg.ToLowerInvariant() switch
                {
                    "ship" or "me" => "ship",
                    "route" or "nav" => "route",
                    "sol" or "bubble" => "sol",
                    "colonia" => "colonia",
                    "saga" or "sgr" or "sagittarius" or "core" => "saga",
                    "beagle" => "beagle",
                    "all" or "galaxy" => "all",
                    _ => "ship"
                };
                dispatched = new TerminalCommand { Action = "CameraBookmark", Parameter = target, Source = $"twitch:{sender}" };
                chatReply = $"@{sender} Shifting Galactic Map camera → {target.ToUpperInvariant()}.";
                break;
            }

            case "!sol":
                dispatched = new TerminalCommand { Action = "CameraBookmark", Parameter = "sol", Source = $"twitch:{sender}" };
                chatReply = $"@{sender} Panning 3D Galaxy Map → SOL.";
                break;

            case "!colonia":
                dispatched = new TerminalCommand { Action = "CameraBookmark", Parameter = "colonia", Source = $"twitch:{sender}" };
                chatReply = $"@{sender} Panning 3D Galaxy Map → COLONIA.";
                break;

            case "!saga":
            case "!core":
                dispatched = new TerminalCommand { Action = "CameraBookmark", Parameter = "saga", Source = $"twitch:{sender}" };
                chatReply = $"@{sender} Panning 3D Galaxy Map → SAGITTARIUS A*.";
                break;

            case "!beagle":
                dispatched = new TerminalCommand { Action = "CameraBookmark", Parameter = "beagle", Source = $"twitch:{sender}" };
                chatReply = $"@{sender} Panning 3D Galaxy Map → BEAGLE POINT.";
                break;

            case "!ship":
            {
                var tel = ShipTelemetryProvider?.Invoke();
                var shipName = !string.IsNullOrWhiteSpace(snap.ShipName) ? $"{snap.ShipName} [{snap.ShipIdent}]" : (snap.ShipType ?? "Exploration Vessel");
                var jumpTxt = tel?.Loadout is { MaxJumpRange: > 0 } ? $" · Max Jump: {tel.Loadout.MaxJumpRange:F2} Ly" : "";
                var hullTxt = tel?.Loadout is not null ? $" · Hull: {Math.Round(tel.Loadout.HullHealth * 100)}%" : "";
                var cargoTxt = tel?.Cargo is not null ? $" · Cargo: {tel.Cargo.Count}t" : "";
                chatReply = $"@{sender} {shipName} ({snap.ShipType}){jumpTxt} · Fuel: {snap.FuelLevel:F1}/{snap.FuelCapacity:F0}t{hullTxt}{cargoTxt}.";
                dispatched = new TerminalCommand { Action = "SetViewMode", ViewMode = "ship", Source = $"twitch:{sender}" };
                break;
            }

            case "!fuel":
            {
                var pct = snap.FuelCapacity > 0 ? Math.Round((snap.FuelLevel / snap.FuelCapacity) * 100) : 0;
                var nextWp = snap.ActiveNavRoute.Skip(1).FirstOrDefault();
                var scoopNote = nextWp is not null
                    ? $" · Next jump ({nextWp.DisplayName}, Class {nextWp.StarClass}): {(nextWp.IsScoopable ? "SCOOPABLE" : "NON-SCOOPABLE!")}"
                    : "";
                chatReply = $"@{sender} Fuel: {snap.FuelLevel:F1}t / {snap.FuelCapacity:F0}t ({pct}%){scoopNote}.";
                dispatched = new TerminalCommand { Action = "SetViewMode", ViewMode = "ship", Source = $"twitch:{sender}" };
                break;
            }

            case "!route":
            case "!nav":
            {
                if (snap.ActiveNavRoute.Count >= 2)
                {
                    var dest = snap.ActiveNavRoute[^1];
                    var first = snap.ActiveNavRoute[0];
                    var dist = Math.Sqrt(Math.Pow(dest.X - first.X, 2) + Math.Pow(dest.Y - first.Y, 2) + Math.Pow(dest.Z - first.Z, 2));
                    var nonScoop = snap.ActiveNavRoute.Skip(1).Count(w => !w.IsScoopable);
                    chatReply = $"@{sender} NavRoute → {dest.DisplayName} (Class {dest.StarClass}) · {snap.ActiveNavRoute.Count - 1} jumps (~{dist:N0} Ly) · Non-scoopable hops: {nonScoop}.";
                    dispatched = new TerminalCommand { Action = "CameraBookmark", Parameter = "route", Source = $"twitch:{sender}" };
                }
                else
                {
                    chatReply = $"@{sender} No multi-jump NavRoute currently plotted.";
                }
                break;
            }

            case "!next":
            {
                var nextWp = snap.ActiveNavRoute.Skip(1).FirstOrDefault();
                if (nextWp is not null)
                {
                    var edsmTag = nextWp.EdsmKnown == true ? "EDSM Known" : nextWp.EdsmKnown == false ? "Uncharted on EDSM!" : "EDSM Unchecked";
                    chatReply = $"@{sender} Next Waypoint: {nextWp.DisplayName} (Class {nextWp.StarClass}, {(nextWp.IsScoopable ? "Scoopable" : "Non-Scoopable")}) · {edsmTag} · {snap.ActiveNavRoute.Count - 1} jumps remaining.";
                }
                else
                {
                    chatReply = $"@{sender} No next waypoint in NavRoute.";
                }
                break;
            }

            case "!terra":
            case "!valuable":
            case "!dss":
            {
                var avTerra = ActiveViewProvider?.Invoke();
                if (avTerra is not null &&
                    string.Equals(avTerra.Mode, "archive", StringComparison.OrdinalIgnoreCase) &&
                    avTerra.Bodies.Count > 0)
                {
                    var prio = avTerra.Bodies
                        .Where(b => b.IsHighValue || !string.IsNullOrWhiteSpace(b.TerraformState))
                        .OrderByDescending(b => b.EstimatedPotentialDssValue)
                        .ToList();
                    var label = avTerra.SystemDisplayName ?? avTerra.SystemName ?? "Archive System";
                    if (prio.Count > 0)
                    {
                        var topList = string.Join(", ", prio.Take(4).Select(b =>
                            $"{(string.IsNullOrWhiteSpace(b.DisplaySuffix) ? b.DisplayName : b.DisplaySuffix)} ({b.SubType}{(b.IsMappedByCmdr ? " ✓DSS" : " ★DSS")})"));
                        chatReply = $"@{sender} [Archive] {label} High-Value ({prio.Count}): {topList}.";
                        dispatched = new TerminalCommand
                        {
                            Action = "InspectBody",
                            SystemAddress = avTerra.SystemAddress ?? 0,
                            BodyId = prio[0].BodyId,
                            Parameter = "archive",
                            Source = $"twitch:{sender}"
                        };
                    }
                    else
                    {
                        chatReply = $"@{sender} [Archive] No high-value or terraformable worlds cataloged in {label}.";
                    }
                    break;
                }

                if (snap.CurrentSystemAddress.HasValue)
                {
                    var det = _db.GetSystemDetail(snap.CurrentSystemAddress.Value, upper);
                    if (det is not null)
                    {
                        var prio = det.Bodies
                            .Where(b => b.IsHighValue || !string.IsNullOrWhiteSpace(b.TerraformState))
                            .OrderByDescending(b => b.EstimatedPotentialDssValue)
                            .ToList();
                        if (prio.Count > 0)
                        {
                            var topList = string.Join(", ", prio.Take(4).Select(b =>
                                $"{b.DisplaySuffix} ({b.SubType}{(b.IsMappedByCmdr ? " ✓DSS" : " ★DSS")})"));
                            chatReply = $"@{sender} {det.System.DisplayName} High-Value ({prio.Count}): {topList} | System Est: {det.System.TotalEstimatedValue:N0} cr.";
                            dispatched = new TerminalCommand
                            {
                                Action = "InspectBody",
                                SystemAddress = snap.CurrentSystemAddress.Value,
                                BodyId = prio[0].BodyId,
                                Source = $"twitch:{sender}"
                            };
                        }
                        else
                        {
                            chatReply = $"@{sender} No high-value or terraformable worlds detected in {det.System.DisplayName} yet.";
                        }
                    }
                }
                break;
            }

            case "!mission":
            case "!goal":
            {
                var atlas = _db.GetExplorationAtlas(upper);
                var activeExp = atlas.Expeditions.FirstOrDefault(e => e.Id > 0 && e.EndedAt is null)
                             ?? atlas.Expeditions.FirstOrDefault(e => e.EndedAt is null);
                var nextQueued = atlas.MissionWaypoints.FirstOrDefault(w => w.Status == "Accepted");

                var partsOut = new List<string>();
                if (activeExp is not null && activeExp.Id > 0)
                {
                    var noteTxt = !string.IsNullOrWhiteSpace(activeExp.Notes) ? $" — {activeExp.Notes}" : "";
                    partsOut.Add($"Expedition: {activeExp.Name}{noteTxt}");
                }
                if (nextQueued is not null)
                {
                    var byTxt = !string.IsNullOrWhiteSpace(nextQueued.SuggestedBy) && !nextQueued.SuggestedBy.Equals("CMDR", StringComparison.OrdinalIgnoreCase)
                        ? $" (nominated by @{nextQueued.SuggestedBy})"
                        : "";
                    partsOut.Add($"Next Queued Target: {nextQueued.DisplayName}{byTxt}");
                }
                if (snap.ActiveNavRoute.Count >= 2)
                {
                    var dest = snap.ActiveNavRoute[^1];
                    var first = snap.ActiveNavRoute[0];
                    var dist = Math.Sqrt(Math.Pow(dest.X - first.X, 2) + Math.Pow(dest.Y - first.Y, 2) + Math.Pow(dest.Z - first.Z, 2));
                    partsOut.Add($"Active Route Goal: {dest.DisplayName} ({snap.ActiveNavRoute.Count - 1} jumps · ~{dist:N0} Ly)");
                    dispatched = new TerminalCommand { Action = "CameraBookmark", Parameter = "route", Source = $"twitch:{sender}" };
                }
                else
                {
                    dispatched = new TerminalCommand { Action = "CameraBookmark", Parameter = "ship", Source = $"twitch:{sender}" };
                }

                chatReply = partsOut.Count > 0
                    ? $"@{sender} Mission Status | {string.Join(" · ", partsOut)}."
                    : $"@{sender} Free-roam deep-space exploration (no active expedition or route plotted). Nominate a target with !suggest <system>!";
                break;
            }

            case "!suggest":
            case "!yes":
            case "!queue":
            {
                string targetSys = string.Empty;
                string note = string.Empty;

                if (!string.IsNullOrWhiteSpace(arg))
                {
                    var procName = ExtractProceduralSystemName(arg);
                    if (procName is not null)
                    {
                        targetSys = procName;
                        var idxAfter = arg.IndexOf(procName, StringComparison.OrdinalIgnoreCase);
                        if (idxAfter >= 0)
                            note = arg[(idxAfter + procName.Length)..].Trim(' ', '-', ':', '|');
                    }
                    else
                    {
                        // Support "System Name | reason" or just "System Name"
                        var split = arg.Split('|', 2, StringSplitOptions.TrimEntries);
                        targetSys = split[0];
                        note = split.Length > 1 ? split[1] : string.Empty;
                    }
                }
                else if (_lastSpottedSystemByUser.TryGetValue(sender, out var spotted) &&
                         (DateTime.UtcNow - spotted.SpottedAtUtc).TotalSeconds <= 120)
                {
                    targetSys = spotted.SystemName;
                    _lastSpottedSystemByUser.Remove(sender);
                }

                if (string.IsNullOrWhiteSpace(targetSys))
                {
                    chatReply = $"@{sender} Usage: !suggest <system name> [| reason] (or type !yes right after mentioning a system in chat).";
                    break;
                }

                var (added, msg, _) = await _db.AddMissionWaypointAsync(targetSys, sender, note, status: "Pending");
                if (added)
                {
                    OnAtlasUpdated?.Invoke();
                    chatReply = $"@{sender} ✓ {msg} (CMDR can accept or dismiss it in Atlas → Expeditions.)";
                }
                else
                {
                    chatReply = $"@{sender} {msg}";
                }
                break;
            }

            case "!atlas":
            {
                var atlas = _db.GetExplorationAtlas(upper);
                var highlights = atlas.Records.Take(3).Select(r => $"{r.Title}: {r.ValueDisplay} ({r.SystemDisplayName})");
                chatReply = $"@{sender} Exploration Atlas | {string.Join(" · ", highlights)} · Type !records <category> to jump straight to a record!";
                dispatched = new TerminalCommand { Action = "SetViewMode", ViewMode = "atlas", Source = $"twitch:{sender}" };
                break;
            }

            case "!records":
            case "!record":
            {
                var atlas = _db.GetExplorationAtlas(upper);
                if (!string.IsNullOrWhiteSpace(arg))
                {
                    var rec = MatchGalacticRecord(atlas.Records, arg);
                    if (rec is not null)
                    {
                        var targetLabel = !string.IsNullOrWhiteSpace(rec.BodyDisplayName) ? rec.BodyDisplayName : rec.SystemDisplayName;
                        chatReply = $"@{sender} 🏆 Personal Record — {rec.Title}: {rec.ValueDisplay} · {targetLabel} ({rec.Subtitle})!";
                        var isCur = snap.CurrentSystemAddress.HasValue && snap.CurrentSystemAddress.Value == rec.SystemAddress;
                        if (isCur && rec.BodyId.HasValue)
                        {
                            dispatched = new TerminalCommand
                            {
                                Action = "InspectBody",
                                SystemAddress = rec.SystemAddress,
                                BodyId = rec.BodyId.Value,
                                Source = $"twitch:{sender}"
                            };
                        }
                        else
                        {
                            dispatched = new TerminalCommand
                            {
                                Action = "ArchiveLookup",
                                SystemAddress = rec.SystemAddress,
                                SystemName = rec.SystemDisplayName,
                                BodyId = rec.BodyId,
                                Parameter = "local",
                                Source = $"twitch:{sender}"
                            };
                        }
                    }
                    else
                    {
                        chatReply = $"@{sender} Record \"{arg}\" not found. Try: !records furthest | richest | moons | highestg | hottest | largest | oldest | youngest | heaviest | largeststar | hotteststar | brightest | fastest";
                    }
                }
                else
                {
                    var highlights = atlas.Records.Take(3).Select(r => $"{r.Title}: {r.ValueDisplay} ({r.SystemDisplayName})");
                    chatReply = $"@{sender} Personal Galactic Records | {string.Join(" · ", highlights)} · Try !records <furthest|highestg|hottest|richest>!";
                    dispatched = new TerminalCommand { Action = "SetViewMode", ViewMode = "atlas", Source = $"twitch:{sender}" };
                }
                break;
            }

            case "!stats":
            case "!progress":
            {
                var st = _db.GetStats();
                chatReply = $"@{sender} Archive Stats: {st.TotalSystems:N0} systems · {st.TotalBodies:N0} bodies · {st.TotalTerraformables:N0} terraformables · {st.TotalDssMapped:N0} DSS mapped · {st.TotalFirstDiscoveries:N0} 1st discoveries · Est. {st.TotalEstimatedValue:N0} cr.";
                dispatched = new TerminalCommand { Action = "SetViewMode", ViewMode = "atlas", Source = $"twitch:{sender}" };
                break;
            }

            case "!unsold":
            {
                var unsold = _db.GetUnsoldCartographicsSummary();
                chatReply = $"@{sender} Unsold Cartographics: {unsold.UnsoldEstimatedValue:N0} cr across {unsold.UnsoldSystemsCount} systems ({unsold.UnsoldTerraformablesCount} terraformables).";
                dispatched = new TerminalCommand { Action = "SetViewMode", ViewMode = "atlas", Source = $"twitch:{sender}" };
                break;
            }

            case "!edsm":
            {
                if (snap.CurrentSystemAddress.HasValue)
                {
                    var det = _db.GetSystemDetail(snap.CurrentSystemAddress.Value, upper);
                    if (det is not null)
                    {
                        var s = det.System;
                        var knownTxt = s.EdsmKnown == true ? "Known on EDSM" : s.EdsmKnown == false ? "NOT on EDSM (First!)" : "Not checked yet";
                        var lockTxt = s.EdsmCoordsLocked == true ? "Coords Locked (Green)" : s.EdsmCoordsLocked == false ? "Coords Unlocked (Orange)" : "Lock status unknown";
                        var discTxt = !string.IsNullOrWhiteSpace(s.EdsmFirstDiscoverer) ? $" · EDSM 1st: {s.EdsmFirstDiscoverer}" : "";
                        chatReply = $"@{sender} {s.DisplayName} EDSM: {knownTxt} · {lockTxt}{discTxt}.";
                        dispatched = new TerminalCommand { Action = "FocusSystem", SystemAddress = s.SystemAddress, SystemName = s.Name, Source = $"twitch:{sender}" };
                    }
                }
                break;
            }

            case "!sys":
            case "!system":
            {
                if (string.IsNullOrWhiteSpace(arg))
                {
                    if (snap.CurrentSystemAddress.HasValue)
                    {
                        var det = _db.GetSystemDetail(snap.CurrentSystemAddress.Value, upper);
                        dispatched = new TerminalCommand
                        {
                            Action = "OpenSystemMap",
                            SystemAddress = snap.CurrentSystemAddress.Value,
                            SystemName = det?.System.Name,
                            ViewMode = "orrery",
                            Source = $"twitch:{sender}"
                        };
                        if (det is not null)
                            chatReply = $"@{sender} Opening System Map → {det.System.DisplayName}: {det.System.ScannedBodyCount}/{Math.Max(det.System.BodyCount, det.System.ScannedBodyCount)} bodies, {det.System.TerraformableCount} terraformables, Est. {det.System.TotalEstimatedValue:N0} cr.";
                    }
                    else
                    {
                        chatReply = $"@{sender} Current star system unavailable.";
                    }
                    break;
                }

                var addr = _db.FindSystemAddressByName(arg);
                if (addr.HasValue)
                {
                    var det = _db.GetSystemDetail(addr.Value, upper);
                    dispatched = new TerminalCommand { Action = "FocusSystem", SystemAddress = addr.Value, SystemName = det?.System.Name, Source = $"twitch:{sender}" };
                    if (det is not null)
                        chatReply = $"@{sender} {det.System.DisplayName}: {det.System.ScannedBodyCount}/{Math.Max(det.System.BodyCount, det.System.ScannedBodyCount)} bodies, {det.System.TerraformableCount} terraformables, Est. {det.System.TotalEstimatedValue:N0} cr.";
                }
                else
                {
                    if (cfg.AllowEdsmSystemLookup && _db.GetSettings().Edsm.PublicLookupsEnabled)
                    {
                        var sinceLast = (DateTime.UtcNow - _lastExternalEdsmLookupUtc).TotalSeconds;
                        if (sinceLast < 20)
                        {
                            chatReply = $"@{sender} External EDSM lookup cooling down ({Math.Ceiling(20 - sinceLast)}s) — try again in a moment.";
                        }
                        else
                        {
                            _lastExternalEdsmLookupUtc = DateTime.UtcNow;
                            dispatched = new TerminalCommand
                            {
                                Action = "ArchiveLookup",
                                SystemName = arg,
                                Parameter = "edsm",
                                Source = $"twitch:{sender}"
                            };
                            chatReply = $"@{sender} \"{arg}\" not in local log — querying Spansh/EDSM full-ephemeris telemetry to simulate system...";
                        }
                    }
                    else
                    {
                        chatReply = $"@{sender} System \"{arg}\" not found in C.E.P.H.E.U.S. archive.";
                    }
                }
                break;
            }

            case "!body":
            {
                if (string.IsNullOrWhiteSpace(arg))
                {
                    chatReply = $"@{sender} {GetCommandHelp("!body")}";
                    break;
                }

                // 1) If viewing a system inside Archive, inspect the requested body right inside Archive!
                var avBody = ActiveViewProvider?.Invoke();
                if (avBody is not null &&
                    string.Equals(avBody.Mode, "archive", StringComparison.OrdinalIgnoreCase) &&
                    avBody.Bodies.Count > 0)
                {
                    var matchArch = avBody.Bodies.FirstOrDefault(b =>
                        b.DisplaySuffix.Equals(arg, StringComparison.OrdinalIgnoreCase) ||
                        b.DisplayName.Equals(arg, StringComparison.OrdinalIgnoreCase) ||
                        b.Name.Equals(arg, StringComparison.OrdinalIgnoreCase) ||
                        b.Name.EndsWith($" {arg}", StringComparison.OrdinalIgnoreCase) ||
                        b.BodyId.ToString() == arg);
                    if (matchArch is not null)
                    {
                        dispatched = new TerminalCommand
                        {
                            Action = "InspectBody",
                            SystemAddress = avBody.SystemAddress ?? 0,
                            BodyId = matchArch.BodyId,
                            Parameter = "archive",
                            Source = $"twitch:{sender}"
                        };
                        chatReply = $"@{sender} [Archive] {matchArch.DisplayName}: {matchArch.SubType}, {matchArch.EstimatedCurrentValue:N0} cr{(string.IsNullOrWhiteSpace(matchArch.TerraformState) ? "" : " [Terraformable]")}.";
                    }
                    else
                    {
                        var label = avBody.SystemDisplayName ?? avBody.SystemName ?? "Archive system";
                        chatReply = $"@{sender} Body \"{arg}\" not found in {label}. Type !bodies to list valid names/suffixes.";
                    }
                    break;
                }

                // 2) Default: ship's current live system
                var curAddr = snap.CurrentSystemAddress;
                if (curAddr.HasValue)
                {
                    var det = _db.GetSystemDetail(curAddr.Value, upper);
                    var matchBody = det?.Bodies.FirstOrDefault(b =>
                        b.DisplaySuffix.Equals(arg, StringComparison.OrdinalIgnoreCase) ||
                        b.DisplayName.Equals(arg, StringComparison.OrdinalIgnoreCase) ||
                        b.Name.Equals(arg, StringComparison.OrdinalIgnoreCase) ||
                        b.Name.EndsWith($" {arg}", StringComparison.OrdinalIgnoreCase) ||
                        b.BodyId.ToString() == arg);
                    if (matchBody is not null)
                    {
                        dispatched = new TerminalCommand
                        {
                            Action = "InspectBody",
                            SystemAddress = curAddr.Value,
                            BodyId = matchBody.BodyId,
                            Source = $"twitch:{sender}"
                        };
                        chatReply = $"@{sender} {matchBody.DisplayName}: {matchBody.SubType}, {matchBody.EstimatedCurrentValue:N0} cr{(string.IsNullOrWhiteSpace(matchBody.TerraformState) ? "" : " [Terraformable]")}.";
                    }
                    else
                    {
                        chatReply = $"@{sender} Body \"{arg}\" not found in current system. Type !bodies to list valid suffixes.";
                    }
                }
                break;
            }

            default:
                handled = false;
                break;
        }

        if (!handled) return;

        _userCooldowns[sender] = now;

        // Cross-user 3s global UI guard so multiple viewers can't whip-saw the stream view simultaneously
        // (chat replies always still send; channel owner isn't blocked by other viewers!)
        var chanLogin = cfg.Channel.Trim().TrimStart('#');
        bool isBroadcaster = sender.Equals(chanLogin, StringComparison.OrdinalIgnoreCase);

        // Turn-Taking Control Gate (only for commands that change camera / view / perspective;
        // pure info commands with dispatched == null bypass this completely!)
        bool allowDispatch = dispatched is not null && !inHyperspaceLocked;
        bool controlStateChanged = false;

        if (allowDispatch && cfg.TurnQueueEnabled)
        {
            int idleSec = Math.Clamp(cfg.TurnIdleTimeoutSeconds, 5, 300);
            int maxSec = Math.Clamp(cfg.TurnMaxSeconds, 0, 600);
            int maxQ = Math.Clamp(cfg.MaxQueueSize, 1, 20);

            lock (_controlLock)
            {
                if (string.IsNullOrWhiteSpace(_activeController) || isBroadcaster)
                {
                    // Terminal is free (or broadcaster overrides immediately) — start/refresh active turn!
                    bool sameUser = _activeController is not null && _activeController.Equals(sender, StringComparison.OrdinalIgnoreCase);
                    _activeController = sender;
                    if (!sameUser)
                    {
                        _turnStartedUtc = now;
                        _maxTurnExpiresUtc = maxSec > 0 ? now.AddSeconds(maxSec) : null;
                    }
                    var nextIdle = now.AddSeconds(idleSec);
                    if (_maxTurnExpiresUtc.HasValue && nextIdle > _maxTurnExpiresUtc.Value)
                        nextIdle = _maxTurnExpiresUtc.Value;
                    _idleExpiresUtc = nextIdle;
                    _activeIdleTimeoutSec = idleSec;
                    _activeMaxTurnSec = maxSec;
                    controlStateChanged = true;
                }
                else if (_activeController.Equals(sender, StringComparison.OrdinalIgnoreCase))
                {
                    // Active controller — zero cooldown, reset idle timeout!
                    var nextIdle = now.AddSeconds(idleSec);
                    if (_maxTurnExpiresUtc.HasValue && nextIdle > _maxTurnExpiresUtc.Value)
                        nextIdle = _maxTurnExpiresUtc.Value;
                    _idleExpiresUtc = nextIdle;
                    _activeIdleTimeoutSec = idleSec;
                    _activeMaxTurnSec = maxSec;
                    controlStateChanged = true;
                }
                else
                {
                    // Another viewer holds control — enqueue this viewer's opening command instead of hijacking!
                    allowDispatch = false;
                    var idleLeft = _idleExpiresUtc.HasValue
                        ? Math.Max(1, (int)Math.Ceiling((_idleExpiresUtc.Value - now).TotalSeconds))
                        : idleSec;
                    int existingIdx = _controlQueue.FindIndex(q => q.Sender.Equals(sender, StringComparison.OrdinalIgnoreCase));
                    if (existingIdx >= 0)
                    {
                        _controlQueue[existingIdx] = new QueuedControlRequest(sender, message, now);
                        chatReply = $"@{sender} Updated your queued command — you're #{existingIdx + 1} in queue behind @{_activeController} ({idleLeft}s idle left).";
                    }
                    else if (_controlQueue.Count < maxQ)
                    {
                        _controlQueue.Add(new QueuedControlRequest(sender, message, now));
                        int pos = _controlQueue.Count;
                        controlStateChanged = true;
                        chatReply = $"@{sender} @{_activeController} currently has C.E.P.H.E.U.S. control ({idleLeft}s idle left). You're #{pos} in queue! (Type !leave to cancel)";
                    }
                    else
                    {
                        chatReply = $"@{sender} Control queue is full ({maxQ}/{maxQ}). Wait for @{_activeController}'s turn ({idleLeft}s idle left)!";
                    }
                }
            }
        }
        else if (allowDispatch && !cfg.TurnQueueEnabled && !isBroadcaster)
        {
            // Classic mode fallback (when Turn Queue is disabled): 3s cross-user UI guard
            bool blockedByGlobalUiGuard =
                _lastGlobalUiCommandUser is not null &&
                !_lastGlobalUiCommandUser.Equals(sender, StringComparison.OrdinalIgnoreCase) &&
                (now - _lastGlobalUiCommandUtc).TotalSeconds < 3.0;
            if (blockedByGlobalUiGuard) allowDispatch = false;
        }

        if (controlStateChanged)
        {
            OnControlStateChanged?.Invoke(GetControlStateSnapshot());
        }

        // Never yank the screen away from the witchspace jump animation while LockDuringHyperspace is active
        if (allowDispatch && dispatched is not null)
        {
            _lastGlobalUiCommandUtc = now;
            _lastGlobalUiCommandUser = sender;
            OnCommandDispatched?.Invoke(dispatched);
        }

        OnChatFeedback?.Invoke(new LiveEventEnvelope
        {
            Type = "TwitchCommand",
            Title = $"TWITCH COMMAND // @{sender.ToUpperInvariant()}",
            Subtitle = message,
            Severity = "info",
            AudioKey = "twitch_command"
        });

        if (canReply && !string.IsNullOrWhiteSpace(chatReply))
        {
            var chan = cfg.Channel.Trim().TrimStart('#').ToLowerInvariant();
            if (chatReply.Length > 470) chatReply = chatReply[..467] + "...";
            await _writeLock.WaitAsync();
            try
            {
                await writer.WriteLineAsync($"PRIVMSG #{chan} :{chatReply}");
                await writer.FlushAsync();
            }
            catch (Exception ex)
            {
                SetStatus(false, $"Twitch Reply Error: {ex.Message}", myGen);
            }
            finally
            {
                _writeLock.Release();
            }
        }
    }

    private async Task HandleProceduralMentionAsync(string sender, string message, TwitchSettings cfg, StreamWriter writer, bool canReply, long myGen)
    {
        var sysName = ExtractProceduralSystemName(message);
        if (string.IsNullOrWhiteSpace(sysName))
            return;

        if (cfg.LockDuringHyperspace && IsInHyperspaceProvider?.Invoke() == true)
            return;

        // Channel-wide 30s cooldown so lively chat never floods Archive/Spansh/EDSM
        var now = DateTime.UtcNow;
        var chanLogin = cfg.Channel.Trim().TrimStart('#').ToLowerInvariant();
        bool isBroadcaster = sender.Equals(chanLogin, StringComparison.OrdinalIgnoreCase);

        if (!isBroadcaster && (now - _lastProceduralSpotUtc).TotalSeconds < 30)
            return;

        // Respect Turn-Taking Control Queue: never hijack another viewer's active turn with a passive chat mention,
        // and grant/refresh an active turn when opening Archive so the HUD indicator & idle restore work seamlessly!
        if (cfg.TurnQueueEnabled)
        {
            int idleSec = Math.Clamp(cfg.TurnIdleTimeoutSeconds, 5, 300);
            int maxSec = Math.Clamp(cfg.TurnMaxSeconds, 0, 600);
            lock (_controlLock)
            {
                bool someoneElseActive =
                    !string.IsNullOrWhiteSpace(_activeController) &&
                    !_activeController.Equals(sender, StringComparison.OrdinalIgnoreCase);
                if (someoneElseActive && !isBroadcaster)
                    return;

                bool sameUser = _activeController is not null && _activeController.Equals(sender, StringComparison.OrdinalIgnoreCase);
                _activeController = sender;
                if (!sameUser)
                {
                    _turnStartedUtc = now;
                    _maxTurnExpiresUtc = maxSec > 0 ? now.AddSeconds(maxSec) : null;
                }
                var nextIdle = now.AddSeconds(idleSec);
                if (_maxTurnExpiresUtc.HasValue && nextIdle > _maxTurnExpiresUtc.Value)
                    nextIdle = _maxTurnExpiresUtc.Value;
                _idleExpiresUtc = nextIdle;
                _activeIdleTimeoutSec = idleSec;
                _activeMaxTurnSec = maxSec;
            }
            OnControlStateChanged?.Invoke(GetControlStateSnapshot());
        }

        var localAddr = _db.FindSystemAddressByName(sysName);
        if (!localAddr.HasValue && (!cfg.AllowEdsmSystemLookup || !_db.GetSettings().Edsm.PublicLookupsEnabled))
            return;

        _lastProceduralSpotUtc = now;
        _lastSpottedSystemByUser[sender] = (sysName, now);

        var upper = _db.GetSettings().UppercaseSuffixes;
        string displayLabel = sysName;
        TerminalCommand cmd;

        if (localAddr.HasValue)
        {
            var det = _db.GetSystemDetail(localAddr.Value, upper);
            displayLabel = det?.System.DisplayName ?? sysName;
            cmd = new TerminalCommand
            {
                Action = "ArchiveLookup",
                SystemAddress = localAddr.Value,
                SystemName = det?.System.Name ?? sysName,
                Parameter = "local",
                Source = $"twitch:{sender}"
            };
        }
        else
        {
            _lastExternalEdsmLookupUtc = now;
            cmd = new TerminalCommand
            {
                Action = "ArchiveLookup",
                SystemName = sysName,
                Parameter = "edsm",
                Source = $"twitch:{sender}"
            };
        }

        OnCommandDispatched?.Invoke(cmd);

        OnChatFeedback?.Invoke(new LiveEventEnvelope
        {
            Type = "TwitchCommand",
            Title = $"SYSTEM SPOTTED IN CHAT // @{sender.ToUpperInvariant()}",
            Subtitle = displayLabel,
            Severity = "info",
            AudioKey = "twitch_command"
        });

        if (canReply)
        {
            var chan = cfg.Channel.Trim().TrimStart('#').ToLowerInvariant();
            var reply = $"@{sender} Spotted {displayLabel} — opening in Archive & Galactic Fix! Want to nominate it as a mission waypoint? Type !yes (or !suggest {displayLabel}).";
            if (reply.Length > 470) reply = reply[..467] + "...";
            await _writeLock.WaitAsync();
            try
            {
                await writer.WriteLineAsync($"PRIVMSG #{chan} :{reply}");
                await writer.FlushAsync();
            }
            catch (Exception ex)
            {
                SetStatus(false, $"Twitch Reply Error: {ex.Message}", myGen);
            }
            finally
            {
                _writeLock.Release();
            }
        }
    }

    public sealed class ParsedArchiveSearch
    {
        public ArchiveQueryRequest Request { get; set; } = new();
        public int PickIndex { get; set; } = 1;
        public bool PickRandom { get; set; }
        public string Label { get; set; } = string.Empty;
        public string CleanFilterHint { get; set; } = string.Empty;
    }

    public static ParsedArchiveSearch ParseArchiveSearchQuery(string rawArg)
    {
        var req = new ArchiveQueryRequest
        {
            Limit = 100,
            SortBy = "value",
            MatchAllBodyTypes = true
        };
        var parsed = new ParsedArchiveSearch { Request = req };
        var s = rawArg.Trim();
        var lower = s.ToLowerInvariant();
        var filterTokens = new List<string>();

        // Helper to consume multi-word phrases cleanly before tokenizing
        bool ConsumePhrase(string phrase)
        {
            var m = Regex.Match(lower, $@"(?<!\w){Regex.Escape(phrase)}(?!\w)");
            if (!m.Success) return false;
            lower = (lower[..m.Index] + " " + lower[(m.Index + m.Length)..]).Trim();
            return true;
        }

        // Multi-word star & body classes first
        if (ConsumePhrase("black holes") || ConsumePhrase("black hole")) { req.StarClasses.Add("blackhole"); filterTokens.Add("black hole"); }
        if (ConsumePhrase("neutron stars") || ConsumePhrase("neutron star")) { req.StarClasses.Add("neutron"); filterTokens.Add("neutron"); }
        if (ConsumePhrase("white dwarfs") || ConsumePhrase("white dwarf")) { req.StarClasses.Add("whitedwarf"); filterTokens.Add("white dwarf"); }
        if (ConsumePhrase("wolf-rayet") || ConsumePhrase("wolf rayet")) { req.StarClasses.Add("wolf_rayet"); filterTokens.Add("wolf rayet"); }
        if (ConsumePhrase("red giant") || ConsumePhrase("blue supergiant") || ConsumePhrase("supergiant") || ConsumePhrase("hypergiant") || ConsumePhrase("carbon star"))
        { req.StarClasses.Add("giant"); filterTokens.Add("giant"); }
        if (ConsumePhrase("earth-like") || ConsumePhrase("earth like") || ConsumePhrase("earthlike")) { req.BodyTypes.Add("earthlike"); filterTokens.Add("elw"); }
        if (ConsumePhrase("water worlds") || ConsumePhrase("water world")) { req.BodyTypes.Add("water"); filterTokens.Add("ww"); }
        if (ConsumePhrase("ammonia worlds") || ConsumePhrase("ammonia world")) { req.BodyTypes.Add("ammonia"); filterTokens.Add("ammonia"); }
        if (ConsumePhrase("metal rich") || ConsumePhrase("metal-rich")) { req.BodyTypes.Add("metal_rich"); filterTokens.Add("metal-rich"); }
        if (ConsumePhrase("high metal content") || ConsumePhrase("high metal")) { req.BodyTypes.Add("hmc"); filterTokens.Add("hmc"); }
        if (ConsumePhrase("gas giant life") || ConsumePhrase("life giant") || ConsumePhrase("water-based life") || ConsumePhrase("ammonia-based life"))
        { req.BodyTypes.Add("gas_giant_life"); filterTokens.Add("gas giant life"); }
        if (ConsumePhrase("gas giants") || ConsumePhrase("gas giant")) { req.BodyTypes.Add("gas_giant"); filterTokens.Add("gas giant"); }
        if (ConsumePhrase("ring hotspots") || ConsumePhrase("ring hotspot") || ConsumePhrase("hotspots") || ConsumePhrase("hotspot"))
        { req.BodyTypes.Add("ring_hotspot"); filterTokens.Add("hotspot"); }
        if (ConsumePhrase("first discovery") || ConsumePhrase("1st discovery")) { req.FirstDiscoveryOnly = true; filterTokens.Add("1st"); }
        if (ConsumePhrase("needs dss") || ConsumePhrase("unmapped")) { req.NeedsDssOnly = true; filterTokens.Add("unmapped"); }
        if (ConsumePhrase("notable phenomena") || ConsumePhrase("stellar phenomena")) { req.HasPhenomenaOnly = true; filterTokens.Add("phenomena"); }

        // Remaining single-word tokens
        var freeText = new List<string>();
        foreach (var rawTok in lower.Split([' ', ',', '+', '|'], StringSplitOptions.RemoveEmptyEntries))
        {
            var tok = rawTok.Trim();
            if (string.IsNullOrEmpty(tok)) continue;

            if (tok is "random" or "rand" or "rng")
            {
                parsed.PickRandom = true;
                continue;
            }
            if (tok is "recent" or "newest" or "latest")
            {
                req.SortBy = "recent";
                continue;
            }
            if (tok is "nearest" or "closest" or "near" or "close")
            {
                req.SortBy = "dist_ship";
                continue;
            }
            if (tok is "farthest" or "furthest")
            {
                req.SortBy = "dist_sol";
                continue;
            }
            if (tok is "biggest" or "crowded" or "bodies")
            {
                req.SortBy = "bodies";
                continue;
            }
            if (int.TryParse(tok.TrimStart('#'), out var idx) && idx >= 1 && idx <= 500)
            {
                parsed.PickIndex = idx;
                continue;
            }

            switch (tok)
            {
                case "bh" or "blackhole" or "blackholes": req.StarClasses.Add("blackhole"); filterTokens.Add("black hole"); break;
                case "neutron" or "neutrons" or "ns" or "pulsar": req.StarClasses.Add("neutron"); filterTokens.Add("neutron"); break;
                case "wd" or "whitedwarf" or "whitedwarfs": req.StarClasses.Add("whitedwarf"); filterTokens.Add("white dwarf"); break;
                case "wr" or "wolfrayet": req.StarClasses.Add("wolf_rayet"); filterTokens.Add("wolf rayet"); break;
                case "giant" or "giants" or "supergiants": req.StarClasses.Add("giant"); filterTokens.Add("giant"); break;
                case "proto" or "protostar" or "herbig" or "ttauri": req.StarClasses.Add("protostar"); filterTokens.Add("protostar"); break;
                case "o-type" or "oclass" or "ostar": req.StarClasses.Add("o"); filterTokens.Add("o-class"); break;
                case "b-type" or "bclass" or "bstar": req.StarClasses.Add("b"); filterTokens.Add("b-class"); break;
                case "a-type" or "aclass" or "astar": req.StarClasses.Add("a"); filterTokens.Add("a-class"); break;
                case "multi" or "multistar" or "binary" or "trinary": req.StarClasses.Add("multi_star"); filterTokens.Add("multi-star"); break;

                case "elw" or "elws" or "earth": req.BodyTypes.Add("earthlike"); filterTokens.Add("elw"); break;
                case "ww" or "wws" or "water": req.BodyTypes.Add("water"); filterTokens.Add("ww"); break;
                case "aw" or "aws" or "ammonia": req.BodyTypes.Add("ammonia"); filterTokens.Add("ammonia"); break;
                case "terra" or "terraformable" or "terraformables" or "hzc": req.BodyTypes.Add("terraformable"); filterTokens.Add("terra"); break;
                case "hmc" or "hmcs": req.BodyTypes.Add("hmc"); filterTokens.Add("hmc"); break;
                case "mr" or "metalrich": req.BodyTypes.Add("metal_rich"); filterTokens.Add("metal-rich"); break;
                case "gg" or "gasgiant" or "gasgiants": req.BodyTypes.Add("gas_giant"); filterTokens.Add("gas giant"); break;
                case "bio" or "bios" or "biology" or "biological" or "exobio" or "life": req.BodyTypes.Add("bio"); filterTokens.Add("bio"); break;
                case "geo" or "geos" or "geology" or "geological" or "geyser" or "geysers": req.BodyTypes.Add("geo"); filterTokens.Add("geo"); break;
                case "lava" or "magma" or "molten": req.BodyTypes.Add("lava"); filterTokens.Add("lava"); break;
                case "volc" or "volcanic" or "volcanism": req.BodyTypes.Add("volcanism"); filterTokens.Add("volcanism"); break;
                case "ring" or "rings" or "ringed": req.BodyTypes.Add("ringed"); filterTokens.Add("ringed"); break;
                case "landable" or "land": req.BodyTypes.Add("landable"); filterTokens.Add("landable"); break;
                case "atmo" or "atmospheric" or "atmosphere": req.BodyTypes.Add("atmospheric"); filterTokens.Add("atmo"); break;
                case "tritium": req.BodyTypes.Add("tritium"); filterTokens.Add("tritium"); break;
                case "nsp" or "phenomena" or "phenomenon" or "lagrange": req.HasPhenomenaOnly = true; filterTokens.Add("phenomena"); break;
                case "1st" or "first" or "undiscovered": req.FirstDiscoveryOnly = true; filterTokens.Add("1st"); break;
                case "dss" or "needsdss": req.NeedsDssOnly = true; filterTokens.Add("unmapped"); break;
                case "station" or "stations" or "carrier" or "carriers": req.HasStationsOnly = true; filterTokens.Add("stations"); break;
                default:
                    freeText.Add(tok);
                    break;
            }
        }

        // Deduplicate lists cleanly
        req.StarClasses = req.StarClasses.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        req.BodyTypes = req.BodyTypes.Distinct(StringComparer.OrdinalIgnoreCase).ToList();

        if (freeText.Count > 0)
        {
            req.Text = string.Join(" ", freeText);
            filterTokens.Add(req.Text);
        }

        parsed.CleanFilterHint = filterTokens.Count > 0 ? string.Join(" ", filterTokens.Distinct()) : s;
        parsed.Label = parsed.CleanFilterHint.ToUpperInvariant();
        return parsed;
    }

    public static GalacticRecordEntry? MatchGalacticRecord(IReadOnlyList<GalacticRecordEntry> records, string query)
    {
        var q = query.Trim().ToLowerInvariant().Replace(" ", "").Replace("-", "").Replace("_", "");
        if (string.IsNullOrEmpty(q)) return null;

        string? key = q switch
        {
            "furthest" or "farthest" or "sol" or "distance" or "dist" => "farthest_sol",
            "richest" or "value" or "valuable" or "system" or "richestsystem" => "richest_system",
            "body" or "richestbody" or "planet" => "richest_body",
            "highg" or "highestg" or "gravity" or "grav" or "g" or "landable" => "highest_g_landable",
            "hot" or "hottest" or "temp" => "hottest_planet",
            "cold" or "coldest" => "coldest_planet",
            "large" or "largest" or "big" or "biggest" or "radius" => "largest_planet",
            "small" or "smallest" or "tiny" or "potato" => "smallest_planet",
            "moons" or "moon" or "mostmoons" or "satellites" => "most_moons",
            "bodies" or "mostbodies" or "largestsystem" or "crowded" => "most_bodies",
            "stars" or "moststars" or "multistar" or "subsystems" or "mostsubsystems" => "most_stars",
            "eccentric" or "ecc" or "comet" => "most_eccentric",
            "inclined" or "inclination" or "inc" => "most_inclined",
            "old" or "oldest" or "age" => "oldest_star",
            "young" or "youngest" or "youngeststar" or "newborn" => "youngest_star",
            "heavy" or "heaviest" or "massive" or "mass" or "star" => "heaviest_star",
            "largeststar" or "biggeststar" or "bigstar" or "supergiant" or "giantstar" => "largest_star",
            "hotteststar" or "hotstar" => "hottest_star",
            "bright" or "brightest" or "brighteststar" or "luminous" or "luminosity" => "brightest_star",
            "fastest" or "fasteststar" or "spin" or "spinstar" or "pulsar" => "fastest_spinning_star",
            _ => null
        };

        if (key is not null)
            return records.FirstOrDefault(r => r.Key.Equals(key, StringComparison.OrdinalIgnoreCase));

        return records.FirstOrDefault(r =>
            r.Key.Contains(q, StringComparison.OrdinalIgnoreCase) ||
            r.Title.Replace(" ", "").Contains(q, StringComparison.OrdinalIgnoreCase));
    }

    private static ActiveViewBodySummary ToActiveBodySummary(BodyRecord b) => new()
    {
        BodyId = b.BodyId,
        Name = b.Name,
        DisplayName = b.DisplayName,
        DisplaySuffix = b.DisplaySuffix,
        Category = b.Category,
        SubType = b.SubType,
        TerraformState = b.TerraformState,
        EstimatedCurrentValue = b.EstimatedCurrentValue,
        EstimatedPotentialDssValue = b.EstimatedPotentialDssValue,
        IsHighValue = b.IsHighValue,
        IsMappedByCmdr = b.IsMappedByCmdr
    };

    private void SetStatus(bool connected, string msg, long? expectedGen = null)
    {
        if (expectedGen.HasValue && Interlocked.Read(ref _generation) != expectedGen.Value)
            return;
        IsConnected = connected;
        StatusMessage = msg;
        OnStatusChanged?.Invoke(connected, msg);
    }

    public void Dispose()
    {
        Stop();
        _http.Dispose();
    }
}
