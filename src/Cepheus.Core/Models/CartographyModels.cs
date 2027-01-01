namespace Cepheus.Core.Models;

public sealed class StarSystemSummary
{
    public long SystemAddress { get; set; }
    public string Name { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public double X { get; set; }
    public double Y { get; set; }
    public double Z { get; set; }
    public double DistanceFromSol => Math.Sqrt(X * X + Y * Y + Z * Z);
    public string? PrimaryStarClass { get; set; }
    public string? Allegiance { get; set; }
    public string? Economy { get; set; }
    public string? Government { get; set; }
    public string? Security { get; set; }
    public long Population { get; set; }
    public int BodyCount { get; set; }
    public int NonBodyCount { get; set; }
    public int ScannedBodyCount { get; set; }
    public bool IsHonked { get; set; }
    public bool AllBodiesFound { get; set; }
    public bool Visited { get; set; }
    public int VisitCount { get; set; }
    public DateTime? FirstVisitedAt { get; set; }
    public DateTime? LastVisitedAt { get; set; }
    public long TotalEstimatedValue { get; set; }
    public long MaxPotentialValue { get; set; }
    public int TerraformableCount { get; set; }
    public int PriorityDssTotalCount { get; set; }
    public int PriorityDssMappedCount { get; set; }
    public int UnmappedHighValueCount { get; set; }
    public bool HasHighValueWorld { get; set; }
    public bool HasFirstDiscovery { get; set; }
    public bool HasNotablePhenomena { get; set; }
    public int NotablePhenomenaCount { get; set; }
    public int StationCount { get; set; }
    public int CarrierCount { get; set; }
    public bool HasCartographics { get; set; }
    public long? EdsmId { get; set; }
    public bool? EdsmKnown { get; set; }
    public bool? EdsmCoordsLocked { get; set; }
    public bool EdsmLocallyTrilaterated { get; set; }
    public int? EdsmTrilaterationAnchors { get; set; }
    public bool EdsmNeedsMoreAnchors { get; set; }
    public int? EdsmBodyCount { get; set; }
    public string? EdsmFirstDiscoverer { get; set; }
    /// <summary>complete | partial | uncharted | null (unchecked)</summary>
    public string? SpanshStatus { get; set; }
    public int? SpanshScannedBodies { get; set; }
    public int? SpanshBodyCount { get; set; }
    public string? Notes { get; set; }
}

public sealed class StarSystemDetail
{
    public StarSystemSummary System { get; set; } = new();
    public List<BodyRecord> Bodies { get; set; } = [];
    public List<SystemSignalRecord> Signals { get; set; } = [];
    public List<StationRecord> Stations { get; set; } = [];
    public List<JumpHistoryRecord> Visits { get; set; } = [];
}

public sealed class StationRecord
{
    public long Id { get; set; }
    public long SystemAddress { get; set; }
    public string Name { get; set; } = string.Empty;
    public string StationType { get; set; } = "Orbital";
    /// <summary>Orbital | Carrier | Planetary</summary>
    public string Category { get; set; } = "Orbital";
    public long? MarketId { get; set; }
    public int? BodyId { get; set; }
    public string? BodyName { get; set; }
    public double? DistanceFromArrivalLS { get; set; }
    public double? Latitude { get; set; }
    public double? Longitude { get; set; }
    public string? Faction { get; set; }
    public string? Economy { get; set; }
    public string? Government { get; set; }
    public string? Allegiance { get; set; }
    public List<string> Services { get; set; } = [];
    public bool HasCartographics { get; set; }
    public bool HasVistaGenomics { get; set; }
    public bool HasRepair { get; set; }
    public bool HasRefuel { get; set; }
    public DateTime FirstSeenAt { get; set; }
    public DateTime LastSeenAt { get; set; }
    public bool IsSimulated { get; set; }
}

public sealed class BodyRecord
{
    public long Id { get; set; }
    public long SystemAddress { get; set; }
    public int BodyId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public string DisplaySuffix { get; set; } = string.Empty;
    /// <summary>Star | Planet | Belt | Barycenter</summary>
    public string Category { get; set; } = "Planet";
    public string? SubType { get; set; }
    public int? StarSubclass { get; set; }
    public string? Luminosity { get; set; }
    public string? ScanType { get; set; }
    public int? ParentBodyId { get; set; }
    public string? ParentType { get; set; }
    public string? ParentsJson { get; set; }
    public double? DistanceFromArrivalLS { get; set; }
    public double? Mass { get; set; } // StellarMass for stars, MassEM for planets
    public double? Radius { get; set; } // meters
    public double? SurfaceGravity { get; set; } // m/s^2
    public double? SurfaceTemperature { get; set; } // K
    public double? SurfacePressure { get; set; } // Pa
    public string? Atmosphere { get; set; }
    public string? AtmosphereType { get; set; }
    public string? AtmosphereCompositionJson { get; set; }
    public string? CompositionJson { get; set; }
    public string? Volcanism { get; set; }
    public string? ReserveLevel { get; set; }
    public string? TerraformState { get; set; }
    public bool? Landable { get; set; }
    public bool? TidalLock { get; set; }
    public double? AgeMY { get; set; }
    public double? AbsoluteMagnitude { get; set; }
    // Keplerian Orbital Parameters
    public double? SemiMajorAxis { get; set; }
    public double? Eccentricity { get; set; }
    public double? OrbitalInclination { get; set; }
    public double? Periapsis { get; set; }
    public double? OrbitalPeriod { get; set; }
    public double? AscendingNode { get; set; }
    public double? MeanAnomaly { get; set; }
    public double? RotationPeriod { get; set; }
    public double? AxialTilt { get; set; }
    public DateTime? ScannedAt { get; set; }
    // Discovery & Mapping
    public bool WasDiscovered { get; set; }
    public bool WasMapped { get; set; }
    public bool WasFootfalled { get; set; }
    public bool FirstDiscoveredByCmdr { get; set; }
    public bool FirstMappedByCmdr { get; set; }
    public string? EdsmFirstDiscoverer { get; set; }
    public bool IsMappedByCmdr { get; set; }
    public int? DssProbesUsed { get; set; }
    public int? DssEfficiencyTarget { get; set; }
    public bool DssEfficiencyAchieved { get; set; }
    // Estimated Payouts
    public long EstimatedFssValue { get; set; }
    public long EstimatedCurrentValue { get; set; }
    public long EstimatedPotentialDssValue { get; set; }
    public long EstimatedHonkValue { get; set; }
    public bool IsHighValue { get; set; }
    public List<BodyRingRecord> Rings { get; set; } = [];
    public List<BodyMaterialRecord> Materials { get; set; } = [];
    public List<BodySignalRecord> Signals { get; set; } = [];
}

public sealed class BodyRingRecord
{
    public string Name { get; set; } = string.Empty;
    public string RingClass { get; set; } = string.Empty;
    public double MassMT { get; set; }
    public double InnerRad { get; set; }
    public double OuterRad { get; set; }
    public bool IsMapped { get; set; }
    public int? RingBodyId { get; set; }
    public List<RingHotspotRecord> Hotspots { get; set; } = [];
}

public sealed class RingHotspotRecord
{
    public string SignalType { get; set; } = string.Empty;
    public string LocalizedName { get; set; } = string.Empty;
    public int Count { get; set; }
}

public sealed class BodyMaterialRecord
{
    public string Name { get; set; } = string.Empty;
    public double Percent { get; set; }
}

public sealed class BodySignalRecord
{
    public string Source { get; set; } = "FSS";
    public string SignalType { get; set; } = string.Empty;
    public string LocalizedName { get; set; } = string.Empty;
    public int Count { get; set; }
}

public sealed class SystemSignalRecord
{
    public long SystemAddress { get; set; }
    public string SignalName { get; set; } = string.Empty;
    public string LocalizedName { get; set; } = string.Empty;
    public string? SignalType { get; set; }
    public bool IsNotablePhenomenon { get; set; }
    public bool IsStation { get; set; }
    public int? ThreatLevel { get; set; }
    public DateTime FirstSeenAt { get; set; }
}

public sealed class JumpHistoryRecord
{
    public long Id { get; set; }
    public DateTime Timestamp { get; set; }
    public string EventType { get; set; } = "FSDJump";
    public long SystemAddress { get; set; }
    public string SystemName { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public long? FromSystemAddress { get; set; }
    public double X { get; set; }
    public double Y { get; set; }
    public double Z { get; set; }
    public double JumpDist { get; set; }
    public double FuelUsed { get; set; }
    public double FuelLevel { get; set; }
    public string? ShipName { get; set; }
    public string? ShipType { get; set; }
}

public sealed class NavRouteWaypoint
{
    public int Index { get; set; }
    public long SystemAddress { get; set; }
    public string StarSystem { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public double X { get; set; }
    public double Y { get; set; }
    public double Z { get; set; }
    public string StarClass { get; set; } = string.Empty;
    public bool IsScoopable { get; set; }
    public bool Visited { get; set; }
    public long? EdsmId { get; set; }
    public bool? EdsmKnown { get; set; }
    public bool? EdsmCoordsLocked { get; set; }
    public int? EdsmBodyCount { get; set; }
}

public sealed class CommanderSnapshot
{
    public string CommanderName { get; set; } = "404NyanFound";
    public string ShipName { get; set; } = string.Empty;
    public string ShipIdent { get; set; } = string.Empty;
    public string ShipType { get; set; } = string.Empty;
    public double FuelLevel { get; set; }
    public double FuelCapacity { get; set; } = 64.0;
    public long Credits { get; set; }
    public long? CurrentSystemAddress { get; set; }
    public string? CurrentSystemName { get; set; }
    public string? CurrentSystemDisplayName { get; set; }
    public string? NextJumpSystemName { get; set; }
    public string? NextJumpStarClass { get; set; }
    public int? RemainingJumpsInRoute { get; set; }
    public bool IsInHyperspace { get; set; }
    public List<NavRouteWaypoint> ActiveNavRoute { get; set; } = [];
    public SessionStats Session { get; set; } = new();
    public int PendingEdsmUplinks { get; set; }
}

public sealed class SessionStats
{
    public int SystemsVisited { get; set; }
    public int BodiesScanned { get; set; }
    public int TerraformablesFound { get; set; }
    public int DssCompleted { get; set; }
    public long EstimatedCredits { get; set; }
}

public sealed class DatabaseStats
{
    public int TotalSystems { get; set; }
    public int TotalBodies { get; set; }
    public int TotalTerraformables { get; set; }
    public int TotalDssMapped { get; set; }
    public int TotalFirstDiscoveries { get; set; }
    public int TotalBarycenters { get; set; }
    public int TotalPhenomenaSystems { get; set; }
    public long TotalEstimatedValue { get; set; }
    public int ImportedFilesCount { get; set; }
    public int PendingEdsmUplinks { get; set; }
}

public sealed class ImportProgress
{
    public bool IsImporting { get; set; }
    public int TotalFiles { get; set; }
    public int ProcessedFiles { get; set; }
    public string CurrentFile { get; set; } = string.Empty;
    public int EventsProcessed { get; set; }
    public int SystemsImported { get; set; }
    public int BodiesImported { get; set; }
}

public sealed class LiveEventEnvelope
{
    public string Type { get; set; } = string.Empty;
    public DateTime Timestamp { get; set; } = DateTime.UtcNow;
    public long? SystemAddress { get; set; }
    public string? SystemName { get; set; }
    public string? DisplayName { get; set; }
    public int? BodyId { get; set; }
    public string? BodyName { get; set; }
    public string? Title { get; set; }
    public string? Subtitle { get; set; }
    public string? Severity { get; set; } // info | highlight | success | warning | phenomenon
    public string? AudioKey { get; set; }
    public object? Payload { get; set; }
}

public sealed class TerminalCommand
{
    /// <summary>FocusSystem | OpenSystemMap | InspectBody | SetViewMode | ReturnToGalaxy | CameraBookmark | OrreryControl | ArchiveLookup</summary>
    public string Action { get; set; } = string.Empty;
    public long? SystemAddress { get; set; }
    public string? SystemName { get; set; }
    public int? BodyId { get; set; }
    public string? ViewMode { get; set; }
    public string? Parameter { get; set; }
    public string Source { get; set; } = "system"; // system | auto_director | twitch | user
}

public sealed class ArchiveQueryRequest
{
    public string? Text { get; set; }
    public List<string> BodyTypes { get; set; } = [];
    public bool MatchAllBodyTypes { get; set; } = false;
    public List<string> StarClasses { get; set; } = [];
    public bool FirstDiscoveryOnly { get; set; } = false;
    public bool NeedsDssOnly { get; set; } = false;
    public bool FullyScannedOnly { get; set; } = false;
    public bool HasPhenomenaOnly { get; set; } = false;
    public bool HasStationsOnly { get; set; } = false;
    public long? MinEstimatedValue { get; set; }
    public double? MinDistSol { get; set; }
    public double? MaxDistSol { get; set; }
    public string SortBy { get; set; } = "value"; // value | recent | dist_ship | dist_sol | bodies | name
    public int Limit { get; set; } = 150;
}

public sealed class ArchiveBodyHit
{
    public int BodyId { get; set; }
    public string DisplayName { get; set; } = string.Empty;
    public string DisplaySuffix { get; set; } = string.Empty;
    public string Category { get; set; } = "Planet";
    public string? SubType { get; set; }
    public string? TerraformState { get; set; }
    public long EstimatedCurrentValue { get; set; }
    public bool IsMappedByCmdr { get; set; }
    public bool FirstDiscoveredByCmdr { get; set; }
    public double? DistanceFromArrivalLS { get; set; }
    public List<string> Tags { get; set; } = [];
}

public sealed class ArchiveSystemHit
{
    public StarSystemSummary System { get; set; } = new();
    public double? DistanceFromShip { get; set; }
    public List<ArchiveBodyHit> MatchingBodies { get; set; } = [];
    public List<string> StarClassesInSystem { get; set; } = [];
    public List<string> MatchReasons { get; set; } = [];
}

public sealed class ArchiveQueryResponse
{
    public string DataSource { get; set; } = "local";
    public int TotalMatchingSystems { get; set; }
    public int TotalMatchingBodies { get; set; }
    public List<ArchiveSystemHit> Results { get; set; } = [];
}

public sealed class ArchiveSystemLookupResponse
{
    public bool Found { get; set; }
    /// <summary>local | spansh | edsm</summary>
    public string DataSource { get; set; } = "local";
    /// <summary>not_found | comms_error | rate_limited | disabled | null</summary>
    public string? FailureKind { get; set; }
    public string? Message { get; set; }
    public StarSystemDetail? Detail { get; set; }
    public double? DistanceFromShip { get; set; }
    public bool PhaseEstimated { get; set; }
    public bool FromCache { get; set; }
}

public sealed class SpanshSectorStarRecord
{
    public long SystemAddress { get; set; }
    public string Name { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public double X { get; set; }
    public double Y { get; set; }
    public double Z { get; set; }
    public double DistanceFromShip { get; set; }
    public string? PrimaryStarClass { get; set; }
    public int BodyCount { get; set; }
    public int ScannedBodies { get; set; }
    public bool IsComplete { get; set; }
    public long EstimatedValue { get; set; }
    public bool HasLocalFullCache { get; set; }
}

public sealed class SpanshRadarSnapshot
{
    public double CenterX { get; set; }
    public double CenterY { get; set; }
    public double CenterZ { get; set; }
    public string? CenterSystemName { get; set; }
    public double RadiusLy { get; set; }
    public int? TotalInSphere { get; set; }
    public int MaxSystemsCap { get; set; } = 5000;
    public int TotalIndexedSystems { get; set; }
    public DateTime? LastSweepAtUtc { get; set; }
    public bool IsSweeping { get; set; }
    public List<SpanshSectorStarRecord> Systems { get; set; } = [];
}

public sealed class TwitchControlStateSnapshot
{
    public bool Active { get; set; }
    public string? ControllerName { get; set; }
    public DateTime? TurnStartedUtc { get; set; }
    public DateTime? IdleExpiresUtc { get; set; }
    public DateTime? MaxTurnExpiresUtc { get; set; }
    public int IdleTimeoutSeconds { get; set; }
    public int MaxTurnSeconds { get; set; }
    public List<string> Queue { get; set; } = [];
}

public sealed class EdsmRateLimitSnapshot
{
    /// <summary>True only when EDSM has returned HTTP 429 and the header retry countdown has not yet expired.</summary>
    public bool IsLimited { get; set; }
    /// <summary>Number of outgoing EDSM requests currently queued waiting for polite pacing or 429 cooldown expiry.</summary>
    public int QueuedRequests { get; set; }
    public bool HasServerHeader { get; set; }
    /// <summary>Retry-After | X-Rate-Limit-Reset | X-Rate-Limit | 429 Backoff | null</summary>
    public string? HeaderSource { get; set; }
    public int Remaining { get; set; }
    public int Limit { get; set; }
    public DateTime? ResetAtUtc { get; set; }
    public DateTime? ThrottleUntilUtc { get; set; }
    public DateTime? UpdatedAtUtc { get; set; }
    public int LocalRequestsLastMinute { get; set; }
    public int LocalRequestsLastHour { get; set; }
    public string? LastRequestReason { get; set; }
    public DateTime? LastRequestAtUtc { get; set; }
}
