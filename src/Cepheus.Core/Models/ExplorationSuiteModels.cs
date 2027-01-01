namespace Cepheus.Core.Models;

public sealed class UnsoldCartographicsSummary
{
    public DateTime? LastSaleOrDeathAt { get; set; }
    public int UnsoldSystemsCount { get; set; }
    public int UnsoldBodiesCount { get; set; }
    public int UnsoldTerraformablesCount { get; set; }
    public long UnsoldEstimatedValue { get; set; }
}

public sealed class GalacticRecordEntry
{
    public string Key { get; set; } = string.Empty;
    public string Title { get; set; } = string.Empty;
    public string ValueDisplay { get; set; } = string.Empty;
    public string Subtitle { get; set; } = string.Empty;
    public long SystemAddress { get; set; }
    public string SystemDisplayName { get; set; } = string.Empty;
    public int? BodyId { get; set; }
    public string? BodyDisplayName { get; set; }
}

public sealed class RawMaterialItem
{
    public string Name { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public int Count { get; set; }
}

public sealed class SynthesisRecipeReadiness
{
    public string Name { get; set; } = string.Empty;
    public string Tier { get; set; } = string.Empty; // Basic | Standard | Premium
    public int CraftableCount { get; set; }
    public List<string> LimitingMaterials { get; set; } = [];
}

public sealed class SurvivalMaterialsSummary
{
    public DateTime? UpdatedAt { get; set; }
    public List<RawMaterialItem> RawMaterials { get; set; } = [];
    public List<SynthesisRecipeReadiness> SynthesisRecipes { get; set; } = [];
    public List<string> LowCriticalMaterials { get; set; } = [];
}

public sealed class ScreenshotRecord
{
    public long Id { get; set; }
    public DateTime Timestamp { get; set; }
    public long? SystemAddress { get; set; }
    public string SystemName { get; set; } = string.Empty;
    public string SystemDisplayName { get; set; } = string.Empty;
    public string? BodyName { get; set; }
    public string FilePath { get; set; } = string.Empty;
    public int Width { get; set; }
    public int Height { get; set; }
    public bool FileExists { get; set; }
}

public sealed class ExpeditionRecord
{
    public long Id { get; set; }
    public int ExpeditionNumber { get; set; }
    public bool IsCareerSummary { get; set; }
    public string Name { get; set; } = string.Empty;
    public DateTime StartedAt { get; set; }
    public DateTime? EndedAt { get; set; }
    public string Notes { get; set; } = string.Empty;
    public int JumpCount { get; set; }
    public int SystemsCount { get; set; }
    public double TotalDistanceLy { get; set; }
    public int TerraformablesFound { get; set; }
    public long EstimatedValue { get; set; }
}

public sealed class MissionWaypointRecord
{
    public long Id { get; set; }
    public string SystemName { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public long? SystemAddress { get; set; }
    public double? X { get; set; }
    public double? Y { get; set; }
    public double? Z { get; set; }
    public string SuggestedBy { get; set; } = "CMDR";
    public string Notes { get; set; } = string.Empty;
    /// <summary>Pending | Accepted | Visited</summary>
    public string Status { get; set; } = "Pending";
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime? VisitedAtUtc { get; set; }
}

public sealed class CartoSnapshotRecord
{
    public long Id { get; set; }
    public DateTime Timestamp { get; set; }
    public long SystemAddress { get; set; }
    public string SystemName { get; set; } = string.Empty;
    public string SystemDisplayName { get; set; } = string.Empty;
    public int? BodyId { get; set; }
    public string BodyName { get; set; } = string.Empty;
    public string BodyDisplayName { get; set; } = string.Empty;
    public string Headline { get; set; } = string.Empty;
    public string WhyInteresting { get; set; } = string.Empty;
    public List<string> Tags { get; set; } = [];
    public bool IsAutoCaptured { get; set; }
    public string FilePath { get; set; } = string.Empty;
    public int Width { get; set; }
    public int Height { get; set; }
    public bool FileExists { get; set; }
}

public sealed class ExplorationAtlasPayload
{
    public UnsoldCartographicsSummary Unsold { get; set; } = new();
    public List<GalacticRecordEntry> Records { get; set; } = [];
    public SurvivalMaterialsSummary Survival { get; set; } = new();
    public List<ScreenshotRecord> Screenshots { get; set; } = [];
    public List<CartoSnapshotRecord> Snapshots { get; set; } = [];
    public List<ExpeditionRecord> Expeditions { get; set; } = [];
    public List<MissionWaypointRecord> MissionWaypoints { get; set; } = [];
}

public sealed class TrilaterationResult
{
    public bool Success { get; set; }
    public string SystemName { get; set; } = string.Empty;
    public bool CoordsLockedNow { get; set; }
    public bool LocallyTrilaterated { get; set; }
    public bool NeedsMoreAnchors { get; set; }
    public int AnchorsSubmitted { get; set; }
    public int AutoPulledAnchors { get; set; }
    public int LocalSolverIterations { get; set; }
    public double? LocalSolverDriftLy { get; set; }
    public int RetriesUsed { get; set; }
    public int ExceptionAnchorPulls { get; set; }
    public string Message { get; set; } = string.Empty;
}

public sealed class EdsmAnchorRecord
{
    public string Name { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public long? SystemAddress { get; set; }
    public double X { get; set; }
    public double Y { get; set; }
    public double Z { get; set; }
    public string SourceRegion { get; set; } = string.Empty;
    public bool IsCanonical { get; set; }
    public bool ConfirmedLocked { get; set; } = true;
    public DateTime FetchedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime? LastVerifiedAtUtc { get; set; }
}

public sealed class EdsmBulkUplinkProgress
{
    public bool IsRunning { get; set; }
    public string Phase { get; set; } = "Idle"; // Idle | Reading | Uploading | Verifying | Trilaterating | Completed | Cancelled | Error
    public string Message { get; set; } = string.Empty;
    public int TotalEvents { get; set; }
    public int UploadedEvents { get; set; }
    public int TotalBatches { get; set; }
    public int CompletedBatches { get; set; }
    public int SystemsVerified { get; set; }
    public int TotalSystemsToVerify { get; set; }
    public int UnlockedFound { get; set; }
    public int TrilateratedCount { get; set; }
    public int LockedCount { get; set; }
    public int RateLimitRemaining { get; set; }
}

public sealed class EddnBlip
{
    public string Id { get; set; } = string.Empty;
    public DateTime TimestampUtc { get; set; } = DateTime.UtcNow;
    public string SystemName { get; set; } = string.Empty;
    public double X { get; set; }
    public double Y { get; set; }
    public double Z { get; set; }
    public string EventType { get; set; } = string.Empty; // FSDJump | Scan | FSSDiscoveryScan | Exotic
    public string Detail { get; set; } = string.Empty;
    public string Kind { get; set; } = "jump"; // jump | highvalue | exotic | nearby
    public double? DistanceFromCmdrLy { get; set; }
}

public sealed class EddnStatusSnapshot
{
    public bool ListenerConnected { get; set; }
    public bool TransmitEnabled { get; set; }
    public bool UseTestSchema { get; set; }
    public string StatusMessage { get; set; } = "Standby";
    public long RxTotal { get; set; }
    public long RxProcessed { get; set; }
    public long RxDropped { get; set; }
    public double RxPerSecond { get; set; }
    public int RxPerMinute { get; set; }
    public long TxSent { get; set; }
    public int TxPerMinute { get; set; }
    public long TxErrors { get; set; }
    public int GapFillsCompleted { get; set; }
    public DateTime? LastRxAtUtc { get; set; }
    public DateTime? LastTxAtUtc { get; set; }
    public string? LastError { get; set; }
    public List<EddnBlip> RecentBlips { get; set; } = [];
}

public sealed class ArchiveIntegrityReport
{
    public bool Checked { get; set; }
    public bool DatabaseOk { get; set; } = true;
    public string PragmaStatus { get; set; } = "ok";
    public int TotalSystems { get; set; }
    public int CompleteSystems { get; set; }
    public int IncompleteSystems { get; set; }
    public int MissingCoordsSystems { get; set; }
    public int UncheckedEdsmSystems { get; set; }
    public int GapFillQueued { get; set; }
    public int GapFillCompleted { get; set; }
    public string Summary { get; set; } = string.Empty;
    public DateTime CheckedAtUtc { get; set; } = DateTime.UtcNow;
}
