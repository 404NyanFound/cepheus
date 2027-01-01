using System.Text.Json.Serialization;

namespace Cepheus.Core.Models;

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
    /// <summary>Hold post-FSS Telemetry Plate auto-snaps until all recommended worlds on the DSS route are mapped (rings ignored).</summary>
    public bool AutoSnapWaitForPlanetDss { get; set; } = true;
    /// <summary>Per-category Auto-Snap filter policy (null uses Balanced Explorer defaults).</summary>
    public AutoSnapPolicySettings? AutoSnapPolicy { get; set; }
    /// <summary>Enable user-customizable IF/WHEN/THEN Director Automation Rules.</summary>
    public bool AutomationRulesEnabled { get; set; } = true;
    /// <summary>Ordered priority list of Director Automation Rules (null uses built-in defaults).</summary>
    public List<DirectorAutomationRule>? AutomationRules { get; set; }
}

public sealed class AutoSnapPolicySettings
{
    public bool Enabled { get; set; } = true;
    /// <summary>off | first_discovery | always</summary>
    public string EarthLikeWorlds { get; set; } = "always";
    public string TerraformableWaterWorlds { get; set; } = "always";
    public string NonTerraWaterWorlds { get; set; } = "off";
    public string AmmoniaWorlds { get; set; } = "always";
    public string TerraformableRockyWorlds { get; set; } = "always";
    public string TerraformableHmcWorlds { get; set; } = "off";
    public string DoubleTerraformablePairs { get; set; } = "always";
    public string RingResourceBlueprints { get; set; } = "always";
    public string BlackHoles { get; set; } = "always";
    /// <summary>off | unique | first_discovery | always (unique = MSP, Magnetar, Heavy >= 1.4 M_sun, >= 10M K, Young <= 50 MY, or Ringed)</summary>
    public string NeutronStars { get; set; } = "unique";
    /// <summary>off | unique | first_discovery | always (unique = DAV/DBV/DCV/DAZ/DBZ/DQ/DO/DAO, >= 1.15 M_sun, >= 30k K, <= 4.2k K, <= 1h spin, or Ringed)</summary>
    public string WhiteDwarfs { get; set; } = "unique";
    public string SupergiantsAndExotics { get; set; } = "always";
    public string StellarClustersAndBinaries { get; set; } = "always";
    public string PlanetaryFreaks { get; set; } = "always";
    public string PhenomenaCompactRelativistic { get; set; } = "always";
    public string PhenomenaStellarBinary { get; set; } = "always";
    public string PhenomenaPlanetaryExtreme { get; set; } = "always";
    public string PhenomenaPlanetaryCommon { get; set; } = "off";
    public string PersonalRecords { get; set; } = "always";
    public bool SkipFarthestFromSolRecord { get; set; } = true;
}

public sealed class DirectorAutomationRule
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public bool Enabled { get; set; } = true;
    /// <summary>dss_entered | dss_exited | dss_scan_complete | fss_entered | fss_exited | fss_all_bodies_found | body_target_locked | approach_or_touchdown | fsd_arrived</summary>
    public string Trigger { get; set; } = "dss_entered";
    /// <summary>always | has_survey_targets | no_survey_targets | has_astro_phenomena | has_genesis_candidates | target_is_high_value | not_star_only</summary>
    public string Condition { get; set; } = "always";
    /// <summary>open_orrery_dossier | open_orrery_survey | open_orrery_astro | open_orrery_genesis | sidebar_dossier | sidebar_survey | sidebar_astro | sidebar_genesis | return_to_galaxy | return_to_galaxy_7s | yield_to_others</summary>
    public string Action { get; set; } = "open_orrery_dossier";
    /// <summary>desktop | stream | both</summary>
    public string Scope { get; set; } = "desktop";
    /// <summary>If true, stops evaluating lower-priority rules on the same trigger once matched.</summary>
    public bool StopPropagation { get; set; } = true;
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
