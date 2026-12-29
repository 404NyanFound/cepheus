using System.Text.Json.Serialization;

namespace EdGps.Core.Models;

public sealed class AppSettings
{
    public string JournalPath { get; set; } = GetDefaultJournalPath();
    public string Theme { get; set; } = "crimson"; // crimson | amber | cyan
    public bool UppercaseSuffixes { get; set; } = true;
    public bool AutoOrbitDrift { get; set; } = true;
    public bool ShowBootSplash { get; set; } = true;
    public bool StreamMode { get; set; } = false;
    public int ServerPort { get; set; } = 47840;

    public AutoDirectorSettings AutoDirector { get; set; } = new();
    public AudioSettings Audio { get; set; } = new();
    public EdsmSettings Edsm { get; set; } = new();
    public EddnSettings Eddn { get; set; } = new();
    public DiscordSettings Discord { get; set; } = new();
    public TwitchSettings Twitch { get; set; } = new();
    public GraphicsSettings? Graphics { get; set; }

    public static string GetDefaultJournalPath()
    {
        var profile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        return Path.Combine(profile, "Saved Games", "Frontier Developments", "Elite Dangerous");
    }
}

public sealed class AutoDirectorSettings
{
    public bool AutoZoomOnFsd { get; set; } = true;
    public bool AutoOpenSystemMapOnHonk { get; set; } = false;
    public bool AutoSwitchOnFssMode { get; set; } = true;
    /// <summary>off | high_value | all</summary>
    public string AutoFocusOnFssScan { get; set; } = "high_value";
    public double HighValueDwellSeconds { get; set; } = 3.5;
    public bool ShowHyperspaceOverlay { get; set; } = true;
    /// <summary>galaxy_vector | tunnel</summary>
    public string HyperspaceVisualMode { get; set; } = "galaxy_vector";
    public bool ShowLiveToasts { get; set; } = true;
    public bool AutoZoomOnEddnProximity { get; set; } = true;
    public bool StreamPortholeEnabled { get; set; } = false;
    /// <summary>transparent | chroma_green</summary>
    public string StreamPortholeMode { get; set; } = "transparent";
    /// <summary>bottom-left | bottom-right | top-right | top-left</summary>
    public string StreamPortholePosition { get; set; } = "bottom-left";
    /// <summary>sm | md | lg</summary>
    public string StreamPortholeSize { get; set; } = "md";
    public bool ShowSuggestedDssRoute { get; set; } = true;
    /// <summary>Distance (ls) beyond which non-SCO targets must clear MinDssCreditsPerMinute to stay recommended.</summary>
    public int MaxNonScoHaulLs { get; set; } = 50000;
    /// <summary>Minimum estimated credits/minute required to recommend a long-haul non-SCO sub-system.</summary>
    public int MinDssCreditsPerMinute { get; set; } = 400000;
    /// <summary>off | loading_only | all_transitions</summary>
    public string LoadingStingerMode { get; set; } = "loading_only";
    public bool ShowPlateCaptureShutter { get; set; } = true;
    public bool ShowSnapshotShowcaseOnStream { get; set; } = true;
    public bool StreamSnapshotShowcaseFullscreen { get; set; } = true;
    /// <summary>Render first-principles synthetic astrophysical close-binary &amp; photoevaporation effects in the 3D Orrery.</summary>
    public bool ShowAstrophysicalInteractions { get; set; } = true;
}

public sealed class AudioSettings
{
    public bool Muted { get; set; } = false;
    public double MasterVolume { get; set; } = 0.85;
    public double VoiceVolume { get; set; } = 0.9;
    public double ChimeVolume { get; set; } = 0.65;

    /// <summary>Per-event mode: "off" | "chime" | "voice"</summary>
    public Dictionary<string, string> EventModes { get; set; } = new(StringComparer.OrdinalIgnoreCase)
    {
        ["standby"] = "voice",
        ["jumping"] = "voice",
        ["dropping"] = "voice",
        ["fuel_scooping"] = "chime",
        ["jetcone_boost"] = "voice",
        ["honk"] = "chime",
        ["terraformable"] = "voice",
        ["earthlike"] = "voice",
        ["water"] = "voice",
        ["ammonia"] = "voice",
        ["blackhole"] = "voice",
        ["neutron"] = "voice",
        ["whitedwarf"] = "voice",
        ["phenomenon"] = "voice",
        ["first_discovery"] = "chime",
        ["dss"] = "chime",
        ["dss_efficiency"] = "chime",
        ["all_identified"] = "chime",
        ["edsm_uplink"] = "chime",
        ["carto_sold"] = "voice",
        ["screenshot"] = "chime",
        ["approach"] = "chime",
        ["touchdown"] = "voice",
        ["liftoff"] = "chime",
        ["srv_eva"] = "chime",
        ["docked"] = "voice",
        ["undocked"] = "chime",
        ["station_detected"] = "chime",
        ["high_g"] = "voice",
        ["low_fuel_route"] = "voice",
        ["heat_warning"] = "voice",
        ["hull_damage"] = "voice",
        ["proximity"] = "voice",
        ["twitch_command"] = "off",
        ["click"] = "chime"
    };
}

public sealed class EdsmSettings
{
    public bool PublicLookupsEnabled { get; set; } = true;
    public string CommanderName { get; set; } = "404NyanFound";
    public string ApiKey { get; set; } = string.Empty;
    /// <summary>off | realtime | departure</summary>
    public string UplinkMode { get; set; } = "off";
    public bool AutoTrilaterateUnlocked { get; set; } = false;
    public bool AutoPullMoreAnchorsOnRetry { get; set; } = false;
    public bool SyncOnStartup { get; set; } = true;
    public bool PreemptiveArrivalUpload { get; set; } = true;
    public int AnchorPullCount { get; set; } = 8;
    public bool ShowAnchorsOnMap { get; set; } = true;
    public int MaxDisplayedAnchors { get; set; } = 8;
    public double AnchorDisplayRangeLy { get; set; } = 1500.0;
}

public sealed class EddnSettings
{
    public bool ListenEnabled { get; set; } = true;
    public bool TransmitEnabled { get; set; } = false;
    public bool UseTestSchema { get; set; } = false;
    public bool AnonymizeUploaderId { get; set; } = false;
    public bool ShowBlipsOnMap { get; set; } = true;
    public bool ShowTransmissionsTerminal { get; set; } = true;
    public bool AutoGapFillFromEdsm { get; set; } = true;
    public bool AutoSyncSpanshOnArrival { get; set; } = true;
    public bool ShowSpanshSectorRadar { get; set; } = true;
    public bool ShowDensityTunnels { get; set; } = true;
    public double SpanshSectorRadiusLy { get; set; } = 250.0;
    public double NearbyAlertRadiusLy { get; set; } = 500.0;
}

public sealed class DiscordSettings
{
    public bool RichPresenceEnabled { get; set; } = true;
    /// <summary>Discord Developer Portal Application ID (named "C.E.P.H.E.U.S.").</summary>
    public string ApplicationId { get; set; } = string.Empty;
    public bool HideSystemName { get; set; } = false;
    public bool ShowUnsoldValue { get; set; } = true;
    public bool WebhookEnabled { get; set; } = false;
    public string WebhookUrl { get; set; } = string.Empty;
    /// <summary>Auto-upload captured NASA Telemetry Plates (PNG) to the webhook.</summary>
    public bool WebhookAutoPostPlates { get; set; } = true;
    /// <summary>Send text-only discovery embeds (ELW, Black Hole, Stellar Phenomena).</summary>
    public bool WebhookSendTextDiscoveries { get; set; } = false;
    /// <summary>Send text-only embeds when breaking a personal galactic record.</summary>
    public bool WebhookSendTextRecords { get; set; } = false;
    /// <summary>direct_image (native PNG + optional caption, ideal for media-only channels) | embed (rich crimson embed card)</summary>
    public string WebhookImageFormat { get; set; } = "direct_image";
    /// <summary>Include text description/caption alongside uploaded images.</summary>
    public bool WebhookIncludeDescription { get; set; } = true;
}

public sealed class TwitchSettings
{
    public bool Enabled { get; set; } = false;
    public string Channel { get; set; } = string.Empty;
    public string BotUsername { get; set; } = string.Empty;
    public string OAuthToken { get; set; } = string.Empty;
    public string RefreshToken { get; set; } = string.Empty;
    public string ClientId { get; set; } = string.Empty;
    public int CommandCooldownSeconds { get; set; } = 10;
    public int AutoReturnSeconds { get; set; } = 15;
    /// <summary>When enabled, camera/view commands use FIFO turn-taking with zero combo cooldown and an idle timeout.</summary>
    public bool TurnQueueEnabled { get; set; } = true;
    /// <summary>Idle timeout (seconds) before an active controller yields control (enforced &gt;= 5s when TurnMaxSeconds == 0).</summary>
    public int TurnIdleTimeoutSeconds { get; set; } = 20;
    /// <summary>Hard max turn cap in seconds (0 = unlimited, bounded strictly by TurnIdleTimeoutSeconds).</summary>
    public int TurnMaxSeconds { get; set; } = 60;
    /// <summary>Maximum number of viewers allowed to wait in the FIFO control queue (1..20).</summary>
    public int MaxQueueSize { get; set; } = 5;
    public bool LockDuringHyperspace { get; set; } = true;
    public bool AnnounceSystemArrival { get; set; } = false;
    public bool AllowEdsmSystemLookup { get; set; } = true;
    public bool AutoDetectProceduralSystemsInChat { get; set; } = true;
    public bool StreamViewOnly { get; set; } = false;
}

public sealed class GraphicsSettings
{
    public int MaxRenderWorkers { get; set; } = 8;
    public int Bg4kWorkers { get; set; } = 4;
    public string HeroTextureRes { get; set; } = "4k";
    public bool BackgroundSystemStreaming { get; set; } = true;
    public int HeroVramCacheLimit { get; set; } = 64;
    public int Anisotropy { get; set; } = 8;
    public string GeometryDetail { get; set; } = "ultra";
    public string PlateResolution { get; set; } = "1080p";
    public bool Plate4kSupersampling { get; set; } = true;
    /// <summary>0 = Auto (165/120/60/30 smart ladder on Desktop; 60/30 Auto on Stream), or fixed cap 30 / 60 / 120 / 165.</summary>
    public int TargetFps { get; set; } = 0;
    /// <summary>When enabled, smoothly drops to 30 FPS after ~4s of idle cruising and wakes instantly on interaction or camera glide.</summary>
    public bool AutoIdleFps { get; set; } = true;
}
