namespace Cepheus.Core.Models;

public sealed class LiveShipStatus
{
    public DateTime Timestamp { get; set; }
    public uint Flags { get; set; }
    public uint Flags2 { get; set; }
    public int[] Pips { get; set; } = [4, 4, 4]; // half-pips (0-8) for SYS, ENG, WEP
    public int FireGroup { get; set; }
    public int GuiFocus { get; set; }
    public double? FuelMain { get; set; }
    public double? FuelReservoir { get; set; }
    public double? CargoTons { get; set; }
    public double? Latitude { get; set; }
    public double? Longitude { get; set; }
    public double? Altitude { get; set; }
    public double? Heading { get; set; }
    public string? BodyName { get; set; }
    public string? LegalState { get; set; }
    public long? DestinationSystem { get; set; }
    public int? DestinationBody { get; set; }
    public string? DestinationName { get; set; }
    public int? ShipOriginBodyId { get; set; }

    // Decoded bitflags from Frontier Status.json specification
    public bool Docked => (Flags & (1u << 0)) != 0;
    public bool Landed => (Flags & (1u << 1)) != 0;
    public bool LandingGearDown => (Flags & (1u << 2)) != 0;
    public bool ShieldsUp => (Flags & (1u << 3)) != 0;
    public bool Supercruise => (Flags & (1u << 4)) != 0;
    public bool FlightAssistOff => (Flags & (1u << 5)) != 0;
    public bool HardpointsDeployed => (Flags & (1u << 6)) != 0;
    public bool InWing => (Flags & (1u << 7)) != 0;
    public bool LightsOn => (Flags & (1u << 8)) != 0;
    public bool CargoScoopDeployed => (Flags & (1u << 9)) != 0;
    public bool SilentRunning => (Flags & (1u << 10)) != 0;
    public bool ScoopingFuel => (Flags & (1u << 11)) != 0;
    public bool SrvHandbrake => (Flags & (1u << 12)) != 0;
    public bool FsdMassLocked => (Flags & (1u << 16)) != 0;
    public bool FsdCharging => (Flags & (1u << 17)) != 0;
    public bool FsdCooldown => (Flags & (1u << 18)) != 0;
    public bool LowFuel => (Flags & (1u << 19)) != 0;
    public bool Overheating => (Flags & (1u << 20)) != 0;
    public bool HasLatLong => (Flags & (1u << 21)) != 0;
    public bool InDanger => (Flags & (1u << 22)) != 0;
    public bool InMainShip => (Flags & (1u << 24)) != 0;
    public bool InFighter => (Flags & (1u << 25)) != 0;
    public bool InSrv => (Flags & (1u << 26)) != 0;
    public bool HudAnalysisMode => (Flags & (1u << 27)) != 0;
    public bool NightVision => (Flags & (1u << 28)) != 0;
    public bool AltitudeFromAverageRadius => (Flags & (1u << 29)) != 0;
    public bool FsdJump => (Flags & (1u << 30)) != 0;
    public bool OnFoot => (Flags2 & (1u << 0)) != 0;
    public bool GlideMode => (Flags2 & (1u << 11)) != 0;
    public bool SurfaceEngaged => Landed || GlideMode || (HasLatLong && !Supercruise && !Docked);
    public bool Online => Flags != 0;
}

public sealed class ShipModuleRecord
{
    public string Slot { get; set; } = string.Empty;
    public string Category { get; set; } = "Optional"; // Hardpoint | Utility | Core | Optional
    public string Item { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public bool On { get; set; } = true;
    public int Priority { get; set; }
    public double Health { get; set; } = 1.0;
    public long Value { get; set; }
    public int? AmmoInClip { get; set; }
    public int? AmmoInHopper { get; set; }
    public string? Engineer { get; set; }
    public string? Blueprint { get; set; }
    public int? EngineeringLevel { get; set; }
    public double? EngineeringQuality { get; set; }
    public string? ExperimentalEffect { get; set; }
}

public sealed class ShipLoadoutSnapshot
{
    public DateTime UpdatedAt { get; set; }
    public string Ship { get; set; } = string.Empty;
    public string ShipName { get; set; } = string.Empty;
    public string ShipIdent { get; set; } = string.Empty;
    public long HullValue { get; set; }
    public long ModulesValue { get; set; }
    public double HullHealth { get; set; } = 1.0;
    public double UnladenMass { get; set; }
    public int CargoCapacity { get; set; }
    public double MaxJumpRange { get; set; }
    public double FuelMainCapacity { get; set; }
    public double FuelReserveCapacity { get; set; }
    public long Rebuy { get; set; }
    public List<ShipModuleRecord> Modules { get; set; } = [];
}

public sealed class CargoItemRecord
{
    public string Name { get; set; } = string.Empty;
    public string LocalizedName { get; set; } = string.Empty;
    public int Count { get; set; }
    public int Stolen { get; set; }
}

public sealed class CargoSnapshot
{
    public int Count { get; set; }
    public List<CargoItemRecord> Inventory { get; set; } = [];
}

public sealed class CommanderCareerStats
{
    public DateTime UpdatedAt { get; set; }
    // Exploration
    public long SystemsVisited { get; set; }
    public long ExplorationProfits { get; set; }
    public long PlanetsScannedL2 { get; set; }
    public long PlanetsScannedL3 { get; set; }
    public long EfficientScans { get; set; }
    public long HighestPayout { get; set; }
    public double TotalHyperspaceDistance { get; set; }
    public long TotalHyperspaceJumps { get; set; }
    public double GreatestDistanceFromStart { get; set; }
    public long TimePlayedSeconds { get; set; }
    public long FirstFootfalls { get; set; }
    // Bank Account
    public long CurrentWealth { get; set; }
    public long SpentOnShips { get; set; }
    public long SpentOnOutfitting { get; set; }
    public long SpentOnRepairs { get; set; }
    public long SpentOnFuel { get; set; }
    public long SpentOnInsurance { get; set; }
    public long InsuranceClaims { get; set; }
    public long OwnedShipCount { get; set; }
    // Combat
    public long BountiesClaimed { get; set; }
    public long BountyHuntingProfit { get; set; }
    public long CombatBonds { get; set; }
    public long CombatBondProfits { get; set; }
}

public sealed class ShipTelemetryBundle
{
    public LiveShipStatus LiveStatus { get; set; } = new();
    public ShipLoadoutSnapshot? Loadout { get; set; }
    public CargoSnapshot Cargo { get; set; } = new();
    public CommanderCareerStats? CareerStats { get; set; }
}
