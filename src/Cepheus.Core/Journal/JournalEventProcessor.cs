using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;

using Cepheus.Core.Data;
using Cepheus.Core.Formatting;
using Cepheus.Core.Models;
using Microsoft.Data.Sqlite;

namespace Cepheus.Core.Journal;

public sealed class ProcessedEventOutcome
{
    public List<LiveEventEnvelope> LiveEvents { get; } = [];
    public List<TerminalCommand> Commands { get; } = [];
    public bool ShouldTriggerEdsmUplinkFlush { get; set; }
    public bool ShouldRefreshNavRoute { get; set; }
    public (long SystemAddress, DateTime Timestamp, string EventName, string RawJson)? EdsmUplinkCandidate { get; set; }
    public (long SystemAddress, string SystemName, double X, double Y, double Z, string RawJson)? PreemptiveEdsmArrival { get; set; }
}

/// <summary>
/// Parses Elite Dangerous Odyssey journal JSON lines and applies non-destructive database updates.
/// </summary>
public sealed partial class JournalEventProcessor
{
    private static readonly HashSet<string> EdsmEligibleEvents =
    [
        with(StringComparer.OrdinalIgnoreCase),
        "FSDJump", "Location", "CarrierJump", "Scan", "FSSDiscoveryScan",
        "FSSAllBodiesFound", "SAAScanComplete", "FSSBodySignals", "SAASignalsFound",
        "FSSSignalDiscovered", "ScanBaryCentre", "Docked", "Undocked", "LoadGame"
    ];

    private long? _lastSystemAddress;
    private string? _lastShipName;
    private string? _lastShipType;
    private double _lastFuelLevel;
    private double _lastFuelCapacity = 64.0;
    private string? _pendingJumpTarget;
    private string? _pendingJumpStarClass;
    private int? _remainingJumpsInRoute;
    private List<NavRouteWaypoint> _activeNavRoute = [];

    public SessionStats SessionStats { get; } = new();
    public bool IsInHyperspace { get; private set; }
    public string? NextJumpSystemName => _pendingJumpTarget;
    public string? NextJumpStarClass => _pendingJumpStarClass;
    public int? RemainingJumpsInRoute => _remainingJumpsInRoute;

    /// <summary>
    /// Hydrates in-memory fuel, ship, location, and active NavRoute state after a terminal restart
    /// so the very first StartJump immediately reports exact RemainingJumpsInRoute and FuelLevel.
    /// </summary>
    public void SyncFromState(CommanderSnapshot snap, List<NavRouteWaypoint>? routeOverride = null)
    {
        if (snap.CurrentSystemAddress.HasValue) _lastSystemAddress = snap.CurrentSystemAddress;
        if (!string.IsNullOrWhiteSpace(snap.ShipName)) _lastShipName = snap.ShipName;
        if (!string.IsNullOrWhiteSpace(snap.ShipType)) _lastShipType = snap.ShipType;
        if (snap.FuelLevel > 0) _lastFuelLevel = snap.FuelLevel;
        if (snap.FuelCapacity > 0) _lastFuelCapacity = snap.FuelCapacity;

        var route = routeOverride ?? snap.ActiveNavRoute;
        if (route is not null)
        {
            _activeNavRoute = route;
            if (route.Count >= 2 && _lastSystemAddress.HasValue)
            {
                var idx = route.FindIndex(w => w.SystemAddress == _lastSystemAddress.Value);
                if (idx >= 0 && idx < route.Count - 1)
                {
                    _remainingJumpsInRoute = (route.Count - 1) - idx;
                    _pendingJumpTarget = route[idx + 1].StarSystem;
                    _pendingJumpStarClass = route[idx + 1].StarClass;
                }
                else if (idx == route.Count - 1)
                {
                    _remainingJumpsInRoute = 0;
                    _pendingJumpTarget = null;
                    _pendingJumpStarClass = null;
                }
            }
            else if (route.Count == 0)
            {
                _remainingJumpsInRoute = null;
            }
        }
    }

    private int? ResolveRemainingJumpsForTarget(long? targetAddr, string? targetSys)
    {
        if (_activeNavRoute.Count >= 2)
        {
            int idx = -1;
            if (targetAddr.HasValue && targetAddr.Value > 0)
                idx = _activeNavRoute.FindIndex(w => w.SystemAddress == targetAddr.Value);
            if (idx < 0 && !string.IsNullOrWhiteSpace(targetSys))
                idx = _activeNavRoute.FindIndex(w => w.StarSystem.Equals(targetSys, StringComparison.OrdinalIgnoreCase));

            // idx=1 on a 4-point route [Start(0), Hop1(1), Hop2(2), Dest(3)] => 3 jumps remaining (including this jump)
            if (idx > 0)
                return _activeNavRoute.Count - idx;
        }
        return _remainingJumpsInRoute;
    }

    public ProcessedEventOutcome ProcessLine(
        SqliteConnection conn,
        SqliteTransaction tx,
        string rawLine,
        bool isLive,
        AppSettings settings)
    {
        var outcome = new ProcessedEventOutcome();
        if (string.IsNullOrWhiteSpace(rawLine))
            return outcome;

        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(rawLine);
        }
        catch
        {
            return outcome;
        }

        using (doc)
        {
            var root = doc.RootElement;
            if (!root.TryGetProperty("event", out var evProp))
                return outcome;

            var eventName = evProp.GetString();
            if (string.IsNullOrEmpty(eventName))
                return outcome;

            var timestamp = GetDateTime(root, "timestamp") ?? DateTime.UtcNow;
            var upper = settings.UppercaseSuffixes;

            switch (eventName)
            {
                case "Fileheader":
                {
                    var gv = GetString(root, "gameversion");
                    var gb = GetString(root, "build");
                    if (!string.IsNullOrWhiteSpace(gv))
                    {
                        CartographyDatabase.SaveJsonBlob(conn, tx, "game_version", new Dictionary<string, string>
                        {
                            ["gameVersion"] = gv,
                            ["gameBuild"] = gb ?? string.Empty
                        });
                    }
                    break;
                }

                case "Commander":
                {
                    var name = GetString(root, "Name");
                    if (!string.IsNullOrWhiteSpace(name))
                        CartographyDatabase.UpsertCommanderState(conn, tx, commanderName: name);
                    break;
                }

                case "LoadGame":
                {
                    var gv = GetString(root, "gameversion");
                    var gb = GetString(root, "build");
                    if (!string.IsNullOrWhiteSpace(gv))
                    {
                        CartographyDatabase.SaveJsonBlob(conn, tx, "game_version", new Dictionary<string, string>
                        {
                            ["gameVersion"] = gv,
                            ["gameBuild"] = gb ?? string.Empty
                        });
                    }

                    var cmdr = GetString(root, "Commander");
                    var ship = GetString(root, "Ship_Localised") ?? GetString(root, "Ship");
                    var shipName = GetString(root, "ShipName");
                    var shipIdent = GetString(root, "ShipIdent");
                    var fuel = GetDouble(root, "FuelLevel");
                    var fuelCap = GetDouble(root, "FuelCapacity");
                    var credits = GetLong(root, "Credits");

                    if (!string.IsNullOrEmpty(shipName)) _lastShipName = shipName;
                    if (!string.IsNullOrEmpty(ship)) _lastShipType = ship;
                    if (fuel.HasValue) _lastFuelLevel = fuel.Value;
                    if (fuelCap.HasValue && fuelCap.Value > 0) _lastFuelCapacity = fuelCap.Value;

                    CartographyDatabase.UpsertCommanderState(
                        conn, tx,
                        commanderName: cmdr,
                        shipName: shipName,
                        shipIdent: shipIdent,
                        shipType: ship,
                        fuelLevel: fuel,
                        fuelCapacity: fuelCap,
                        credits: credits);

                    if (isLive)
                    {
                        outcome.ShouldRefreshNavRoute = true;
                        outcome.LiveEvents.Add(new LiveEventEnvelope
                        {
                            Type = "LoadGame",
                            Timestamp = timestamp,
                            Title = "ELITE DANGEROUS SESSION LINKED",
                            Subtitle = $"{cmdr ?? "CMDR"} · {shipName ?? ship ?? "Vessel"} online",
                            Severity = "success",
                            AudioKey = "standby"
                        });
                    }
                    break;
                }

                case "FuelScoop":
                {
                    var total = GetDouble(root, "Total");
                    if (total.HasValue)
                    {
                        _lastFuelLevel = total.Value;
                        CartographyDatabase.UpsertCommanderState(conn, tx, fuelLevel: total.Value);
                        if (isLive)
                        {
                            outcome.LiveEvents.Add(new LiveEventEnvelope
                            {
                                Type = "FuelUpdate",
                                Timestamp = timestamp,
                                Payload = new { fuelLevel = _lastFuelLevel, fuelCapacity = _lastFuelCapacity }
                            });
                        }
                    }
                    break;
                }

                case "RefuelAll":
                {
                    var amt = GetDouble(root, "Amount");
                    _lastFuelLevel = _lastFuelCapacity > 0
                        ? _lastFuelCapacity
                        : (amt.HasValue ? _lastFuelLevel + amt.Value : _lastFuelLevel);
                    CartographyDatabase.UpsertCommanderState(conn, tx, fuelLevel: _lastFuelLevel);
                    if (isLive)
                    {
                        outcome.LiveEvents.Add(new LiveEventEnvelope
                        {
                            Type = "FuelUpdate",
                            Timestamp = timestamp,
                            Payload = new { fuelLevel = _lastFuelLevel, fuelCapacity = _lastFuelCapacity }
                        });
                    }
                    break;
                }

                case "RefuelPartial":
                {
                    var amt = GetDouble(root, "Amount");
                    if (amt.HasValue && amt.Value > 0)
                    {
                        _lastFuelLevel = _lastFuelCapacity > 0
                            ? Math.Min(_lastFuelCapacity, _lastFuelLevel + amt.Value)
                            : _lastFuelLevel + amt.Value;
                        CartographyDatabase.UpsertCommanderState(conn, tx, fuelLevel: _lastFuelLevel);
                        if (isLive)
                        {
                            outcome.LiveEvents.Add(new LiveEventEnvelope
                            {
                                Type = "FuelUpdate",
                                Timestamp = timestamp,
                                Payload = new { fuelLevel = _lastFuelLevel, fuelCapacity = _lastFuelCapacity }
                            });
                        }
                    }
                    break;
                }

                case "ReservoirReplenished":
                {
                    var mainFuel = GetDouble(root, "FuelMain");
                    if (mainFuel.HasValue)
                    {
                        _lastFuelLevel = mainFuel.Value;
                        CartographyDatabase.UpsertCommanderState(conn, tx, fuelLevel: mainFuel.Value);
                        if (isLive)
                        {
                            outcome.LiveEvents.Add(new LiveEventEnvelope
                            {
                                Type = "FuelUpdate",
                                Timestamp = timestamp,
                                Payload = new { fuelLevel = _lastFuelLevel, fuelCapacity = _lastFuelCapacity }
                            });
                        }
                    }
                    break;
                }

                case "FSDTarget":
                {
                    _pendingJumpTarget = GetString(root, "Name");
                    _pendingJumpStarClass = GetString(root, "StarClass");
                    _remainingJumpsInRoute = GetInt(root, "RemainingJumpsInRoute");
                    if (isLive)
                    {
                        outcome.LiveEvents.Add(new LiveEventEnvelope
                        {
                            Type = "FSDTarget",
                            Timestamp = timestamp,
                            SystemAddress = GetLong(root, "SystemAddress"),
                            SystemName = _pendingJumpTarget,
                            DisplayName = NameFormatter.FormatSystemName(_pendingJumpTarget, upper),
                            Payload = new
                            {
                                starClass = _pendingJumpStarClass,
                                isScoopable = NameFormatter.IsScoopable(_pendingJumpStarClass),
                                remainingJumps = _remainingJumpsInRoute
                            }
                        });
                    }
                    break;
                }

                case "StartJump":
                {
                    var jumpType = GetString(root, "JumpType");
                    if (!string.Equals(jumpType, "Hyperspace", StringComparison.OrdinalIgnoreCase))
                        break;

                    var targetSys = GetString(root, "StarSystem");
                    var targetAddr = GetLong(root, "SystemAddress");
                    var starClass = GetString(root, "StarClass");
                    _pendingJumpTarget = targetSys;
                    _pendingJumpStarClass = starClass;
                    _remainingJumpsInRoute = ResolveRemainingJumpsForTarget(targetAddr, targetSys);
                    IsInHyperspace = true;

                    if (isLive)
                    {
                        outcome.ShouldTriggerEdsmUplinkFlush = true;
                        var disp = NameFormatter.FormatSystemName(targetSys, upper);

                        // Resolve destination coordinates from ActiveNavRoute (or StarSystems) for 3D Galaxy Jump Vector
                        double? targetX = null, targetY = null, targetZ = null;
                        var routeWp = _activeNavRoute.FirstOrDefault(w =>
                            (targetAddr.HasValue && targetAddr.Value > 0 && w.SystemAddress == targetAddr.Value) ||
                            (!string.IsNullOrWhiteSpace(targetSys) && w.StarSystem.Equals(targetSys, StringComparison.OrdinalIgnoreCase)));
                        if (routeWp is not null)
                        {
                            targetX = routeWp.X;
                            targetY = routeWp.Y;
                            targetZ = routeWp.Z;
                        }
                        else if (targetAddr.HasValue && targetAddr.Value > 0)
                        {
                            using var posCmd = conn.CreateCommand();
                            posCmd.Transaction = tx;
                            posCmd.CommandText = "SELECT X, Y, Z FROM StarSystems WHERE SystemAddress = $addr LIMIT 1;";
                            posCmd.Parameters.AddWithValue("$addr", targetAddr.Value);
                            using var pr = posCmd.ExecuteReader();
                            if (pr.Read())
                            {
                                targetX = pr.GetDouble(0);
                                targetY = pr.GetDouble(1);
                                targetZ = pr.GetDouble(2);
                            }
                        }

                        outcome.LiveEvents.Add(new LiveEventEnvelope
                        {
                            Type = "StartJump",
                            Timestamp = timestamp,
                            SystemAddress = targetAddr,
                            SystemName = targetSys,
                            DisplayName = disp,
                            Title = "HYPERSPACE TRANSIT INITIATED",
                            Subtitle = $"{disp} (Class {starClass})",
                            Severity = "highlight",
                            AudioKey = "jumping",
                            Payload = new
                            {
                                starClass,
                                isScoopable = NameFormatter.IsScoopable(starClass),
                                remainingJumps = _remainingJumpsInRoute,
                                fuelLevel = _lastFuelLevel,
                                fuelCapacity = _lastFuelCapacity,
                                targetX,
                                targetY,
                                targetZ
                            }
                        });

                        if (settings.AutoDirector.AutoZoomOnFsd)
                        {
                            outcome.Commands.Add(new TerminalCommand
                            {
                                Action = "ReturnToGalaxy",
                                SystemAddress = targetAddr,
                                SystemName = targetSys,
                                Source = "auto_director"
                            });
                        }
                    }
                    break;
                }

                case "Location":
                case "FSDJump":
                case "CarrierJump":
                {
                    var sysAddr = GetLong(root, "SystemAddress") ?? 0;
                    var sysName = GetString(root, "StarSystem") ?? string.Empty;
                    if (sysAddr == 0 || string.IsNullOrEmpty(sysName))
                        break;

                    var (x, y, z) = GetStarPos(root);
                    var allegiance = GetString(root, "SystemAllegiance");
                    var economy = GetString(root, "SystemEconomy_Localised") ?? GetString(root, "SystemEconomy");
                    var government = GetString(root, "SystemGovernment_Localised") ?? GetString(root, "SystemGovernment");
                    var security = GetString(root, "SystemSecurity_Localised") ?? GetString(root, "SystemSecurity");
                    var population = GetLong(root, "Population");
                    var jumpDist = GetDouble(root, "JumpDist") ?? 0;
                    var fuelUsed = GetDouble(root, "FuelUsed") ?? 0;
                    var fuelLevel = GetDouble(root, "FuelLevel");

                    if (fuelLevel.HasValue) _lastFuelLevel = fuelLevel.Value;
                    IsInHyperspace = false;

                    var fromAddr = _lastSystemAddress != sysAddr ? _lastSystemAddress : null;

                    CartographyDatabase.UpsertSystem(
                        conn, tx,
                        systemAddress: sysAddr,
                        name: sysName,
                        x: x, y: y, z: z,
                        allegiance: string.IsNullOrWhiteSpace(allegiance) ? null : allegiance,
                        economy: economy,
                        government: government,
                        security: security,
                        population: population,
                        markVisited: true,
                        visitTimestamp: timestamp);

                    var insertedJump = CartographyDatabase.InsertJumpHistory(
                        conn, tx, timestamp, eventName, sysAddr, fromAddr,
                        jumpDist, fuelUsed, fuelLevel ?? _lastFuelLevel, _lastShipName, _lastShipType);

                    CartographyDatabase.UpsertCommanderState(
                        conn, tx,
                        fuelLevel: fuelLevel,
                        currentSystemAddress: sysAddr);

                    _lastSystemAddress = sysAddr;
                    if (eventName == "Location" && (GetBool(root, "Docked") ?? false))
                    {
                        var stRec = BuildStationFromJson(root, sysAddr, timestamp);
                        if (stRec is not null)
                            CartographyDatabase.UpsertStation(conn, tx, stRec);
                    }

                    if (eventName == "FSDJump")
                    {
                        var rIdx = _activeNavRoute.FindIndex(w => w.SystemAddress == sysAddr || w.StarSystem.Equals(sysName, StringComparison.OrdinalIgnoreCase));
                        if (rIdx >= 0 && rIdx < _activeNavRoute.Count - 1)
                        {
                            _remainingJumpsInRoute = (_activeNavRoute.Count - 1) - rIdx;
                            _pendingJumpTarget = _activeNavRoute[rIdx + 1].StarSystem;
                            _pendingJumpStarClass = _activeNavRoute[rIdx + 1].StarClass;
                        }
                        else if (rIdx == _activeNavRoute.Count - 1 && _activeNavRoute.Count > 0)
                        {
                            _remainingJumpsInRoute = 0;
                            _pendingJumpTarget = null;
                            _pendingJumpStarClass = null;
                        }
                        else
                        {
                            _pendingJumpTarget = null;
                            _pendingJumpStarClass = null;
                        }
                    }

                    if (isLive)
                    {
                        if (insertedJump && eventName is "FSDJump" or "CarrierJump")
                            SessionStats.SystemsVisited++;

                        var disp = NameFormatter.FormatSystemName(sysName, upper);
                        outcome.LiveEvents.Add(new LiveEventEnvelope
                        {
                            Type = eventName,
                            Timestamp = timestamp,
                            SystemAddress = sysAddr,
                            SystemName = sysName,
                            DisplayName = disp,
                            Title = eventName == "Location" ? "POSITION SYNCHRONIZED" : "HYPERSPACE TRANSIT COMPLETE",
                            Subtitle = jumpDist > 0 ? $"Arrived in {disp} ({jumpDist:N2} Ly)" : $"Located in {disp}",
                            Severity = "highlight",
                            AudioKey = eventName == "Location" ? null : "dropping",
                            Payload = new { x, y, z, jumpDist, fuelUsed, fuelLevel = fuelLevel ?? _lastFuelLevel }
                        });

                        if (eventName is "FSDJump" or "CarrierJump" && x.HasValue && y.HasValue && z.HasValue)
                        {
                            outcome.PreemptiveEdsmArrival = (sysAddr, sysName, x.Value, y.Value, z.Value, rawLine);
                        }

                        if (eventName == "Location")
                        {
                            var locBodyId = GetInt(root, "BodyID");
                            var hasLat = GetDouble(root, "Latitude").HasValue;
                            var locBodyType = GetString(root, "BodyType");
                            if (locBodyId.HasValue && (hasLat || string.Equals(locBodyType, "Planet", StringComparison.OrdinalIgnoreCase)))
                            {
                                outcome.Commands.Add(new TerminalCommand
                                {
                                    Action = "OpenSystemMap",
                                    SystemAddress = sysAddr,
                                    SystemName = sysName,
                                    BodyId = locBodyId.Value,
                                    ViewMode = "orrery",
                                    Source = "auto_director"
                                });
                            }
                            else if (settings.AutoDirector.AutoZoomOnFsd)
                            {
                                outcome.Commands.Add(new TerminalCommand
                                {
                                    Action = "FocusSystem",
                                    SystemAddress = sysAddr,
                                    SystemName = sysName,
                                    Source = "auto_director"
                                });
                            }
                        }
                        else if (settings.AutoDirector.AutoZoomOnFsd)
                        {
                            outcome.Commands.Add(new TerminalCommand
                            {
                                Action = "FocusSystem",
                                SystemAddress = sysAddr,
                                SystemName = sysName,
                                Source = "auto_director"
                            });
                        }
                    }
                    break;
                }

                case "FSSDiscoveryScan":
                {
                    var sysAddr = GetLong(root, "SystemAddress") ?? _lastSystemAddress ?? 0;
                    var sysName = GetString(root, "SystemName") ?? string.Empty;
                    var bodyCount = GetInt(root, "BodyCount") ?? 0;
                    var nonBodyCount = GetInt(root, "NonBodyCount") ?? 0;
                    if (sysAddr == 0) break;

                    CartographyDatabase.UpsertSystem(
                        conn, tx, sysAddr, sysName,
                        bodyCount: bodyCount,
                        nonBodyCount: nonBodyCount,
                        isHonked: true);

                    if (isLive)
                    {
                        using var starCmd = conn.CreateCommand();
                        starCmd.Transaction = tx;
                        starCmd.CommandText = "SELECT COUNT(*) FROM Bodies WHERE SystemAddress = $addr AND Category = 'Star';";
                        starCmd.Parameters.AddWithValue("$addr", sysAddr);
                        int knownStars = Convert.ToInt32(starCmd.ExecuteScalar());
                        bool isStarOnly = bodyCount > 0 && bodyCount <= knownStars;

                        var disp = NameFormatter.FormatSystemName(sysName, upper);
                        outcome.LiveEvents.Add(new LiveEventEnvelope
                        {
                            Type = "FSSDiscoveryScan",
                            Timestamp = timestamp,
                            SystemAddress = sysAddr,
                            SystemName = sysName,
                            DisplayName = disp,
                            Title = "FSS DISCOVERY SCAN COMPLETE",
                            Subtitle = isStarOnly
                                ? $"{bodyCount} star(s) only · {nonBodyCount} non-bodies detected"
                                : $"{bodyCount} orbital bodies · {nonBodyCount} non-bodies detected",
                            Severity = "info",
                            AudioKey = "honk",
                            Payload = new { bodyCount, nonBodyCount, isStarOnly }
                        });

                        // Stay in Galactic View if the system only contains stars!
                        if (settings.AutoDirector.AutoOpenSystemMapOnHonk && !isStarOnly)
                        {
                            outcome.Commands.Add(new TerminalCommand
                            {
                                Action = "OpenSystemMap",
                                SystemAddress = sysAddr,
                                SystemName = sysName,
                                ViewMode = "orrery",
                                Source = "auto_director"
                            });
                        }
                    }
                    break;
                }

                case "FSSAllBodiesFound":
                {
                    var sysAddr = GetLong(root, "SystemAddress") ?? _lastSystemAddress ?? 0;
                    var sysName = GetString(root, "SystemName") ?? string.Empty;
                    var count = GetInt(root, "Count") ?? 0;
                    if (sysAddr == 0) break;

                    CartographyDatabase.UpsertSystem(
                        conn, tx, sysAddr, sysName,
                        bodyCount: count > 0 ? count : null,
                        allBodiesFound: true);

                    if (isLive)
                    {
                        using var checkCmd = conn.CreateCommand();
                        checkCmd.Transaction = tx;
                        checkCmd.CommandText = """
                            SELECT
                                COALESCE(SUM(CASE WHEN Category = 'Planet' THEN 1 ELSE 0 END), 0),
                                COALESCE(SUM(CASE WHEN Category = 'Planet' AND IsMappedByCmdr = 0 AND (
                                    (TerraformState IS NOT NULL AND TerraformState != '' AND LOWER(TerraformState) != 'not terraformable') OR
                                    SubType IN ('Earthlike body', 'Water world', 'Ammonia world')
                                ) THEN 1 ELSE 0 END), 0)
                            FROM Bodies WHERE SystemAddress = $addr;
                            """;
                        checkCmd.Parameters.AddWithValue("$addr", sysAddr);
                        int planetCount = 0;
                        int unmappedHighValue = 0;
                        using (var cr = checkCmd.ExecuteReader())
                        {
                            if (cr.Read())
                            {
                                planetCount = cr.GetInt32(0);
                                unmappedHighValue = cr.GetInt32(1);
                            }
                        }

                        var disp = NameFormatter.FormatSystemName(sysName, upper);
                        outcome.LiveEvents.Add(new LiveEventEnvelope
                        {
                            Type = "FSSAllBodiesFound",
                            Timestamp = timestamp,
                            SystemAddress = sysAddr,
                            SystemName = sysName,
                            DisplayName = disp,
                            Title = "ALL BODIES & SIGNALS IDENTIFIED",
                            Subtitle = unmappedHighValue > 0
                                ? $"{disp} — {count}/{count} (100%) · {unmappedHighValue} Priority DSS Target(s)"
                                : $"{disp} — {count} / {count} bodies cataloged (100%)",
                            Severity = "success",
                            AudioKey = "all_identified",
                            Payload = new { count, planetCount, unmappedHighValue, isStarOnly = planetCount == 0 }
                        });
                    }
                    break;
                }

                case "ScanBaryCentre":
                {
                    var sysAddr = GetLong(root, "SystemAddress") ?? _lastSystemAddress ?? 0;
                    var bodyId = GetInt(root, "BodyID");
                    if (sysAddr == 0 || !bodyId.HasValue) break;

                    var sysName = GetString(root, "StarSystem") ?? string.Empty;
                    if (!string.IsNullOrEmpty(sysName))
                        CartographyDatabase.UpsertSystem(conn, tx, sysAddr, sysName);

                    var bary = new BodyRecord
                    {
                        SystemAddress = sysAddr,
                        BodyId = bodyId.Value,
                        Name = string.Empty,
                        Category = "Barycenter",
                        SemiMajorAxis = GetDouble(root, "SemiMajorAxis"),
                        Eccentricity = GetDouble(root, "Eccentricity"),
                        OrbitalInclination = GetDouble(root, "OrbitalInclination"),
                        Periapsis = GetDouble(root, "Periapsis"),
                        OrbitalPeriod = GetDouble(root, "OrbitalPeriod"),
                        AscendingNode = GetDouble(root, "AscendingNode"),
                        MeanAnomaly = GetDouble(root, "MeanAnomaly")
                    };

                    CartographyDatabase.UpsertBody(conn, tx, bary, hasDiscoveryFlags: false, rawJson: rawLine);
                    break;
                }

                case "Scan":
                {
                    var sysAddr = GetLong(root, "SystemAddress") ?? _lastSystemAddress ?? 0;
                    var bodyId = GetInt(root, "BodyID");
                    if (sysAddr == 0 || !bodyId.HasValue) break;

                    var sysName = GetString(root, "StarSystem") ?? string.Empty;
                    if (!string.IsNullOrEmpty(sysName))
                        CartographyDatabase.UpsertSystem(conn, tx, sysAddr, sysName);

                    var starType = GetString(root, "StarType");
                    var planetClass = GetString(root, "PlanetClass");
                    var category = !string.IsNullOrEmpty(starType) ? "Star"
                                 : !string.IsNullOrEmpty(planetClass) ? "Planet"
                                 : "Belt";

                    var (parentBodyId, parentType, parentsJson, parentChain) = ParseParents(root);

                    // Ensure ancestor barycenter placeholders exist so multi-level trees always connect cleanly
                    for (int i = 0; i < parentChain.Count; i++)
                    {
                        var (pType, pId) = parentChain[i];
                        if (pType == "Null")
                        {
                            int? grandParentId = (i + 1 < parentChain.Count) ? parentChain[i + 1].Id : null;
                            string? grandParentType = (i + 1 < parentChain.Count) ? parentChain[i + 1].Type : null;
                            CartographyDatabase.UpsertBody(conn, tx, new BodyRecord
                            {
                                SystemAddress = sysAddr,
                                BodyId = pId,
                                Name = string.Empty,
                                Category = "Barycenter",
                                ParentBodyId = grandParentId,
                                ParentType = grandParentType
                            }, hasDiscoveryFlags: false);
                        }
                    }

                    var hasWasDiscovered = root.TryGetProperty("WasDiscovered", out var wdProp);
                    var wasDiscovered = hasWasDiscovered && wdProp.ValueKind == JsonValueKind.True;
                    var wasMapped = root.TryGetProperty("WasMapped", out var wmProp) && wmProp.ValueKind == JsonValueKind.True;
                    var wasFootfalled = root.TryGetProperty("WasFootfalled", out var wfProp) && wfProp.ValueKind == JsonValueKind.True;

                    var body = new BodyRecord
                    {
                        SystemAddress = sysAddr,
                        BodyId = bodyId.Value,
                        Name = GetString(root, "BodyName") ?? string.Empty,
                        Category = category,
                        SubType = starType ?? planetClass,
                        StarSubclass = GetInt(root, "Subclass"),
                        Luminosity = GetString(root, "Luminosity"),
                        ScanType = GetString(root, "ScanType"),
                        ParentBodyId = parentBodyId,
                        ParentType = parentType,
                        ParentsJson = parentsJson,
                        DistanceFromArrivalLS = GetDouble(root, "DistanceFromArrivalLS"),
                        Mass = category == "Star" ? GetDouble(root, "StellarMass") : GetDouble(root, "MassEM"),
                        Radius = GetDouble(root, "Radius"),
                        SurfaceGravity = GetDouble(root, "SurfaceGravity"),
                        SurfaceTemperature = GetDouble(root, "SurfaceTemperature"),
                        SurfacePressure = GetDouble(root, "SurfacePressure"),
                        Atmosphere = GetString(root, "Atmosphere"),
                        AtmosphereType = GetString(root, "AtmosphereType"),
                        AtmosphereCompositionJson = GetRawObjectOrArray(root, "AtmosphereComposition"),
                        CompositionJson = GetRawObjectOrArray(root, "Composition"),
                        Volcanism = GetString(root, "Volcanism"),
                        ReserveLevel = GetString(root, "ReserveLevel"),
                        TerraformState = GetString(root, "TerraformState"),
                        Landable = GetBool(root, "Landable"),
                        TidalLock = GetBool(root, "TidalLock"),
                        AgeMY = GetDouble(root, "Age_MY"),
                        AbsoluteMagnitude = GetDouble(root, "AbsoluteMagnitude"),
                        SemiMajorAxis = GetDouble(root, "SemiMajorAxis"),
                        Eccentricity = GetDouble(root, "Eccentricity"),
                        OrbitalInclination = GetDouble(root, "OrbitalInclination"),
                        Periapsis = GetDouble(root, "Periapsis"),
                        OrbitalPeriod = GetDouble(root, "OrbitalPeriod"),
                        AscendingNode = GetDouble(root, "AscendingNode"),
                        MeanAnomaly = GetDouble(root, "MeanAnomaly"),
                        RotationPeriod = GetDouble(root, "RotationPeriod"),
                        AxialTilt = GetDouble(root, "AxialTilt"),
                        WasDiscovered = wasDiscovered,
                        WasMapped = wasMapped,
                        WasFootfalled = wasFootfalled
                    };

                    if (root.TryGetProperty("Rings", out var ringsProp) && ringsProp.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var rEl in ringsProp.EnumerateArray())
                        {
                            body.Rings.Add(new BodyRingRecord
                            {
                                Name = GetString(rEl, "Name") ?? string.Empty,
                                RingClass = CleanRingClass(GetString(rEl, "RingClass")),
                                MassMT = GetDouble(rEl, "MassMT") ?? 0,
                                InnerRad = GetDouble(rEl, "InnerRad") ?? 0,
                                OuterRad = GetDouble(rEl, "OuterRad") ?? 0
                            });
                        }
                    }

                    if (root.TryGetProperty("Materials", out var matsProp) && matsProp.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var mEl in matsProp.EnumerateArray())
                        {
                            body.Materials.Add(new BodyMaterialRecord
                            {
                                Name = GetString(mEl, "Name") ?? string.Empty,
                                Percent = GetDouble(mEl, "Percent") ?? 0
                            });
                        }
                    }

                    var (_, isNew, firstDiscByCmdr) = CartographyDatabase.UpsertBody(conn, tx, body, hasWasDiscovered, rawLine);
                    CartographyDatabase.RecalculateSystemTotals(conn, tx, sysAddr);

                    if (isLive && category != "Belt")
                    {
                        if (isNew)
                        {
                            SessionStats.BodiesScanned++;
                            if (!string.IsNullOrWhiteSpace(body.TerraformState))
                                SessionStats.TerraformablesFound++;
                        }

                        var isHighVal = NameFormatter.IsHighValueBody(category, body.SubType, body.TerraformState);
                        var isArrivalAutoScanStar = category == "Star" && string.Equals(body.ScanType, "AutoScan", StringComparison.OrdinalIgnoreCase);
                        var audioKey = isNew ? ResolveScanAudioKey(category, body.SubType, body.TerraformState, firstDiscByCmdr) : null;
                        var fullBodyDisp = NameFormatter.FormatFullBodyDisplayName(body.Name, sysName, upper);

                        // When a body was ALREADY scanned locally (e.g. Elite re-emitting a Detailed Scan
                        // right after SAAScanComplete), keep the silent data refresh but suppress the duplicate
                        // toast popup, audio alert, and camera hijack!
                        outcome.LiveEvents.Add(new LiveEventEnvelope
                        {
                            Type = "Scan",
                            Timestamp = timestamp,
                            SystemAddress = sysAddr,
                            SystemName = sysName,
                            DisplayName = NameFormatter.FormatSystemName(sysName, upper),
                            BodyId = body.BodyId,
                            BodyName = fullBodyDisp,
                            Title = !isNew
                                ? null
                                : isHighVal
                                    ? BuildHighValueTitle(category, body.SubType, body.TerraformState)
                                    : firstDiscByCmdr
                                        ? "BODY CATALOGED · ★ FIRST DISCOVERY"
                                        : "BODY CATALOGED",
                            Subtitle = !isNew
                                ? null
                                : $"{fullBodyDisp} · {body.SubType}{(firstDiscByCmdr ? " · ★ FIRST DISCOVERY" : "")}",
                            Severity = isHighVal ? "highlight" : firstDiscByCmdr ? "success" : "info",
                            AudioKey = audioKey,
                            Payload = new
                            {
                                category,
                                subType = body.SubType,
                                terraformable = !string.IsNullOrWhiteSpace(body.TerraformState),
                                isHighValue = isHighVal,
                                isArrivalAutoScanStar,
                                isDuplicateScan = !isNew,
                                firstDiscoveredByCmdr = firstDiscByCmdr
                            }
                        });

                        var focusMode = settings.AutoDirector.AutoFocusOnFssScan;
                        if (isNew && !isArrivalAutoScanStar && (focusMode == "all" || (focusMode == "high_value" && isHighVal)))
                        {
                            outcome.Commands.Add(new TerminalCommand
                            {
                                Action = "InspectBody",
                                SystemAddress = sysAddr,
                                SystemName = sysName,
                                BodyId = body.BodyId,
                                Parameter = isHighVal ? "high_value" : "normal",
                                Source = "auto_director"
                            });
                        }
                    }
                    break;
                }

                case "SAAScanComplete":
                {
                    var sysAddr = GetLong(root, "SystemAddress") ?? _lastSystemAddress ?? 0;
                    var bodyId = GetInt(root, "BodyID");
                    if (sysAddr == 0 || !bodyId.HasValue) break;

                    var bodyName = GetString(root, "BodyName") ?? string.Empty;
                    var probes = GetInt(root, "ProbesUsed") ?? 0;
                    var effTarget = GetInt(root, "EfficiencyTarget") ?? 0;
                    var effAchieved = effTarget > 0 && probes <= effTarget;

                    // Planetary Ring DSS probe (e.g. "... A 5 A Ring"): attach directly to the parent planet's ring!
                    if (CartographyDatabase.IsRingBodyName(bodyName))
                    {
                        var (matched, parentBodyId, _, ringHotspots) = CartographyDatabase.RecordRingScanOrHotspots(
                            conn, tx, sysAddr, bodyId.Value, bodyName, markMapped: true, incomingHotspots: null);
                        if (isLive)
                        {
                            var hotSummary = ringHotspots.Count > 0
                                ? string.Join(" · ", ringHotspots.Take(4).Select(h => $"{h.Count}× {h.LocalizedName}"))
                                : "No Mineral Hotspots";
                            var hasValuable = ringHotspots.Any(h =>
                                h.SignalType.Contains("tritium", StringComparison.OrdinalIgnoreCase) ||
                                h.SignalType.Contains("platinum", StringComparison.OrdinalIgnoreCase) ||
                                h.SignalType.Contains("painite", StringComparison.OrdinalIgnoreCase) ||
                                h.SignalType.Contains("opal", StringComparison.OrdinalIgnoreCase) ||
                                h.SignalType.Contains("diamond", StringComparison.OrdinalIgnoreCase));
                            outcome.LiveEvents.Add(new LiveEventEnvelope
                            {
                                Type = "RingScanComplete",
                                Timestamp = timestamp,
                                SystemAddress = sysAddr,
                                BodyId = parentBodyId,
                                BodyName = NameFormatter.FormatSystemName(bodyName, upper),
                                Title = "RING SCAN COMPLETE",
                                Subtitle = $"{NameFormatter.FormatSystemName(bodyName, upper)} · {hotSummary}",
                                Severity = hasValuable ? "highlight" : "info",
                                AudioKey = "dss",
                                Payload = new { ringName = bodyName, parentBodyId, matched, hotspotCount = ringHotspots.Sum(h => h.Count) }
                            });
                        }
                        break;
                    }

                    CartographyDatabase.MarkBodyDssMapped(conn, tx, sysAddr, bodyId.Value, bodyName, probes, effTarget);

                    if (isLive)
                    {
                        SessionStats.DssCompleted++;
                        using var remCmd = conn.CreateCommand();
                        remCmd.Transaction = tx;
                        remCmd.CommandText = """
                            SELECT COALESCE(SUM(CASE WHEN Category = 'Planet' AND IsMappedByCmdr = 0 AND (
                                (TerraformState IS NOT NULL AND TerraformState != '' AND LOWER(TerraformState) != 'not terraformable') OR
                                SubType IN ('Earthlike body', 'Water world', 'Ammonia world')
                            ) THEN 1 ELSE 0 END), 0)
                            FROM Bodies WHERE SystemAddress = $addr;
                            """;
                        remCmd.Parameters.AddWithValue("$addr", sysAddr);
                        int unmappedHighValue = Convert.ToInt32(remCmd.ExecuteScalar());

                        outcome.LiveEvents.Add(new LiveEventEnvelope
                        {
                            Type = "SAAScanComplete",
                            Timestamp = timestamp,
                            SystemAddress = sysAddr,
                            BodyId = bodyId.Value,
                            BodyName = NameFormatter.FormatSystemName(bodyName, upper),
                            Title = effAchieved ? "DSS COMPLETE · EFFICIENCY BONUS +25%" : "SURFACE MAPPING COMPLETE",
                            Subtitle = unmappedHighValue > 0
                                ? $"{NameFormatter.FormatSystemName(bodyName, upper)} · {unmappedHighValue} DSS Target(s) Remaining"
                                : $"{NameFormatter.FormatSystemName(bodyName, upper)} · Probes {probes} / {effTarget}",
                            Severity = "success",
                            AudioKey = effAchieved ? "dss_efficiency" : "dss",
                            Payload = new { probes, effTarget, effAchieved, unmappedHighValue }
                        });
                    }
                    break;
                }

                case "FSSBodySignals":
                case "SAASignalsFound":
                {
                    var sysAddr = GetLong(root, "SystemAddress") ?? _lastSystemAddress ?? 0;
                    var bodyId = GetInt(root, "BodyID");
                    if (sysAddr == 0 || !bodyId.HasValue) break;

                    var bodyName = GetString(root, "BodyName") ?? string.Empty;
                    var source = eventName == "SAASignalsFound" ? "SAA" : "FSS";
                    var signals = new List<BodySignalRecord>();

                    if (root.TryGetProperty("Signals", out var sigArr) && sigArr.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var sEl in sigArr.EnumerateArray())
                        {
                            var rawType = GetString(sEl, "Type") ?? string.Empty;
                            var loc = GetString(sEl, "Type_Localised") ?? rawType;
                            var count = GetInt(sEl, "Count") ?? 0;
                            if (!string.IsNullOrEmpty(rawType))
                                signals.Add(new BodySignalRecord { Source = source, SignalType = rawType, LocalizedName = loc, Count = count });
                        }
                    }

                    if (CartographyDatabase.IsRingBodyName(bodyName))
                    {
                        var (_, parentBodyId, _, ringHotspots) = CartographyDatabase.RecordRingScanOrHotspots(
                            conn, tx, sysAddr, bodyId.Value, bodyName, markMapped: eventName == "SAASignalsFound", incomingHotspots: signals);
                        if (isLive && eventName == "SAASignalsFound" && ringHotspots.Count > 0)
                        {
                            var hotSummary = string.Join(" · ", ringHotspots.Take(4).Select(h => $"{h.Count}× {h.LocalizedName}"));
                            var hasTritium = ringHotspots.Any(h =>
                                h.SignalType.Contains("tritium", StringComparison.OrdinalIgnoreCase) ||
                                h.LocalizedName.Contains("tritium", StringComparison.OrdinalIgnoreCase));
                            outcome.LiveEvents.Add(new LiveEventEnvelope
                            {
                                Type = "RingHotspotsFound",
                                Timestamp = timestamp,
                                SystemAddress = sysAddr,
                                BodyId = parentBodyId,
                                BodyName = NameFormatter.FormatSystemName(bodyName, upper),
                                Title = hasTritium ? "TRITIUM RING HOTSPOTS DETECTED" : "RING HOTSPOTS DETECTED",
                                Subtitle = $"{NameFormatter.FormatSystemName(bodyName, upper)} · {hotSummary}",
                                Severity = hasTritium ? "highlight" : "info",
                                Payload = new { ringName = bodyName, parentBodyId, hotspots = ringHotspots }
                            });
                        }
                        break;
                    }

                    if (signals.Count > 0)
                    {
                        CartographyDatabase.UpsertBody(conn, tx, new BodyRecord
                        {
                            SystemAddress = sysAddr,
                            BodyId = bodyId.Value,
                            Name = bodyName,
                            Category = "Planet",
                            Signals = signals
                        }, hasDiscoveryFlags: false);
                    }
                    break;
                }

                case "FSSSignalDiscovered":
                {
                    var sysAddr = GetLong(root, "SystemAddress") ?? _lastSystemAddress ?? 0;
                    if (sysAddr == 0) break;

                    var sigName = GetString(root, "SignalName") ?? string.Empty;
                    var locName = GetString(root, "SignalName_Localised") ?? sigName;
                    var sigType = GetString(root, "SignalType");
                    var isStation = GetBool(root, "IsStation") ?? false;
                    var threat = GetInt(root, "ThreatLevel");

                    var isNsp = sigName.Contains("Life_Cloud", StringComparison.OrdinalIgnoreCase)
                             || locName.Contains("Notable stellar phenomena", StringComparison.OrdinalIgnoreCase)
                             || locName.Contains("Lagrange", StringComparison.OrdinalIgnoreCase)
                             || string.Equals(sigType, "NotableStellarPhenomena", StringComparison.OrdinalIgnoreCase);

                    CartographyDatabase.UpsertSystemSignal(conn, tx, new SystemSignalRecord
                    {
                        SystemAddress = sysAddr,
                        SignalName = sigName,
                        LocalizedName = locName,
                        SignalType = sigType,
                        IsNotablePhenomenon = isNsp,
                        IsStation = isStation,
                        ThreatLevel = threat,
                        FirstSeenAt = timestamp
                    });

                    // Capture orbital stations, megaships & Fleet Carriers discovered in FSS signals
                    bool looksLikeCarrier = string.Equals(sigType, "FleetCarrier", StringComparison.OrdinalIgnoreCase)
                        || MyRegex.IsMatch(locName);
                    bool looksLikeStation = isStation || looksLikeCarrier || (sigType is not null && (
                        sigType.StartsWith("Station", StringComparison.OrdinalIgnoreCase) ||
                        sigType.Equals("Outpost", StringComparison.OrdinalIgnoreCase) ||
                        sigType.Equals("MegaShip", StringComparison.OrdinalIgnoreCase)));

                    if (looksLikeStation && !isNsp && !string.IsNullOrWhiteSpace(locName))
                    {
                        var stType = looksLikeCarrier ? "FleetCarrier" : (sigType ?? "Orbital");
                        var stCat = ClassifyStationCategory(stType, sigType, false);
                        CartographyDatabase.UpsertStation(conn, tx, new StationRecord
                        {
                            SystemAddress = sysAddr,
                            Name = locName,
                            StationType = stType,
                            Category = stCat,
                            FirstSeenAt = timestamp,
                            LastSeenAt = timestamp
                        });

                        if (isLive && looksLikeCarrier)
                        {
                            outcome.LiveEvents.Add(new LiveEventEnvelope
                            {
                                Type = "FleetCarrierDetected",
                                Timestamp = timestamp,
                                SystemAddress = sysAddr,
                                Title = "FLEET CARRIER SIGNAL DETECTED",
                                Subtitle = locName,
                                Severity = "info",
                                AudioKey = "station_detected"
                            });
                        }
                    }

                    if (isLive && isNsp)
                    {
                        outcome.LiveEvents.Add(new LiveEventEnvelope
                        {
                            Type = "NotablePhenomenon",
                            Timestamp = timestamp,
                            SystemAddress = sysAddr,
                            Title = "NOTABLE STELLAR PHENOMENA DETECTED",
                            Subtitle = locName,
                            Severity = "phenomenon",
                            AudioKey = "phenomenon"
                        });
                    }
                    break;
                }

                case "NavRoute":
                case "NavRouteClear":
                {
                    if (isLive) outcome.ShouldRefreshNavRoute = true;
                    break;
                }

                case "Loadout":
                {
                    var loadout = ParseLoadout(root, timestamp);
                    CartographyDatabase.SaveJsonBlob(conn, tx, "ship_loadout", loadout);
                    CartographyDatabase.UpsertCommanderState(
                        conn, tx,
                        shipName: loadout.ShipName,
                        shipIdent: loadout.ShipIdent,
                        fuelCapacity: loadout.FuelMainCapacity > 0 ? loadout.FuelMainCapacity : null);
                    break;
                }

                case "Statistics":
                {
                    var career = ParseCareerStatistics(root, timestamp);
                    CartographyDatabase.SaveJsonBlob(conn, tx, "career_stats", career);
                    break;
                }

                case "Materials":
                {
                    if (root.TryGetProperty("Raw", out var rawArr) && rawArr.ValueKind == JsonValueKind.Array)
                    {
                        var mats = new List<RawMaterialItem>();
                        foreach (var m in rawArr.EnumerateArray())
                        {
                            var name = GetString(m, "Name") ?? string.Empty;
                            var loc = GetString(m, "Name_Localised") ?? CultureInfo.InvariantCulture.TextInfo.ToTitleCase(name);
                            var cnt = GetInt(m, "Count") ?? 0;
                            if (!string.IsNullOrEmpty(name))
                                mats.Add(new RawMaterialItem { Name = name, DisplayName = loc, Count = cnt });
                        }
                        CartographyDatabase.SaveRawMaterialsInventory(conn, tx, timestamp, mats);
                    }
                    break;
                }

                case "SellExplorationData":
                case "MultiSellExplorationData":
                case "Died":
                {
                    CartographyDatabase.RecordCartoSaleOrDeath(conn, tx, timestamp);
                    if (isLive && eventName is "SellExplorationData" or "MultiSellExplorationData")
                    {
                        var total = GetLong(root, "TotalEarnings") ?? GetLong(root, "BaseValue") ?? 0;
                        outcome.LiveEvents.Add(new LiveEventEnvelope
                        {
                            Type = eventName,
                            Timestamp = timestamp,
                            Title = "CARTOGRAPHIC DATA SOLD",
                            Subtitle = total > 0 ? $"Universal Cartographics Payout: +{total:N0} cr" : "Exploration data sold — Unsold ledger cleared",
                            Severity = "success",
                            AudioKey = "carto_sold",
                            Payload = new { totalEarnings = total }
                        });
                    }
                    break;
                }

                case "Screenshot":
                {
                    var file = GetString(root, "Filename");
                    var sys = GetString(root, "System") ?? string.Empty;
                    var body = GetString(root, "Body");
                    var w = GetInt(root, "Width") ?? 0;
                    var h = GetInt(root, "Height") ?? 0;
                    if (!string.IsNullOrEmpty(file))
                        CartographyDatabase.InsertScreenshot(conn, tx, timestamp, _lastSystemAddress, sys, body, file, w, h);
                    if (isLive)
                    {
                        var place = !string.IsNullOrWhiteSpace(body)
                            ? NameFormatter.FormatSystemName(body, upper)
                            : NameFormatter.FormatSystemName(sys, upper);
                        outcome.LiveEvents.Add(new LiveEventEnvelope
                        {
                            Type = "Screenshot",
                            Timestamp = timestamp,
                            SystemAddress = _lastSystemAddress,
                            Title = "✦ PHOTO ARCHIVED TO ATLAS",
                            Subtitle = string.IsNullOrWhiteSpace(place) ? "Captured exploration screenshot" : place,
                            Severity = "info",
                            AudioKey = "screenshot"
                        });
                    }
                    break;
                }

                case "Docked":
                {
                    var sysAddr = GetLong(root, "SystemAddress") ?? _lastSystemAddress ?? 0;
                    var sysName = GetString(root, "StarSystem") ?? string.Empty;
                    if (sysAddr > 0 && !string.IsNullOrEmpty(sysName))
                        CartographyDatabase.UpsertSystem(conn, tx, sysAddr, sysName);

                    var st = sysAddr > 0 ? BuildStationFromJson(root, sysAddr, timestamp) : null;
                    if (st is not null)
                    {
                        CartographyDatabase.UpsertStation(conn, tx, st);
                        if (isLive)
                        {
                            var cartoNote = st.HasCartographics ? " · Universal Cartographics Online" : "";
                            outcome.LiveEvents.Add(new LiveEventEnvelope
                            {
                                Type = "Docked",
                                Timestamp = timestamp,
                                SystemAddress = sysAddr,
                                BodyId = st.BodyId,
                                Title = $"DOCKED // {st.Name.ToUpperInvariant()}",
                                Subtitle = $"{FormatStationTypeLabel(st.StationType)}{cartoNote}",
                                Severity = "success",
                                AudioKey = "docked",
                                Payload = new { stationName = st.Name, stationType = st.StationType, category = st.Category, hasCartographics = st.HasCartographics }
                            });
                        }
                    }
                    break;
                }

                case "Undocked":
                {
                    if (!isLive) break;
                    var stName = GetString(root, "StationName") ?? "Station";
                    outcome.LiveEvents.Add(new LiveEventEnvelope
                    {
                        Type = "Undocked",
                        Timestamp = timestamp,
                        SystemAddress = _lastSystemAddress,
                        Title = "UNDOCKED // DEPARTING PORT",
                        Subtitle = stName,
                        Severity = "info",
                        AudioKey = "undocked"
                    });
                    break;
                }

                case "ApproachSettlement":
                {
                    var sysAddr = GetLong(root, "SystemAddress") ?? _lastSystemAddress ?? 0;
                    var name = GetString(root, "Name_Localised") ?? GetString(root, "Name") ?? string.Empty;
                    if (sysAddr == 0 || string.IsNullOrWhiteSpace(name)) break;
                    var bodyId = GetInt(root, "BodyID");
                    var bodyName = GetString(root, "BodyName");
                    var lat = GetDouble(root, "Latitude");
                    var lon = GetDouble(root, "Longitude");
                    var mkt = GetLong(root, "MarketID");

                    CartographyDatabase.UpsertStation(conn, tx, new StationRecord
                    {
                        SystemAddress = sysAddr,
                        Name = name,
                        StationType = "SurfaceStation",
                        Category = "Planetary",
                        MarketId = mkt,
                        BodyId = bodyId,
                        BodyName = bodyName,
                        Latitude = lat,
                        Longitude = lon,
                        FirstSeenAt = timestamp,
                        LastSeenAt = timestamp
                    });

                    if (isLive)
                    {
                        var dispBody = !string.IsNullOrWhiteSpace(bodyName) ? $" on {NameFormatter.FormatSystemName(bodyName, upper)}" : "";
                        outcome.LiveEvents.Add(new LiveEventEnvelope
                        {
                            Type = "ApproachSettlement",
                            Timestamp = timestamp,
                            SystemAddress = sysAddr,
                            BodyId = bodyId,
                            BodyName = NameFormatter.FormatSystemName(bodyName, upper),
                            Title = "PLANETARY SETTLEMENT APPROACH",
                            Subtitle = $"{name}{dispBody}",
                            Severity = "highlight",
                            AudioKey = "approach"
                        });
                    }
                    break;
                }

                case "Touchdown":
                {
                    if (!isLive) break;
                    var sysAddr = GetLong(root, "SystemAddress") ?? _lastSystemAddress ?? 0;
                    var bodyId = GetInt(root, "BodyID");
                    var bodyName = GetString(root, "Body") ?? string.Empty;
                    var lat = GetDouble(root, "Latitude");
                    var lon = GetDouble(root, "Longitude");
                    var dispBody = NameFormatter.FormatSystemName(bodyName, upper);
                    var g = (sysAddr != 0 && bodyId.HasValue) ? CartographyDatabase.GetBodyGravityG(conn, tx, sysAddr, bodyId.Value) : null;
                    var coordStr = lat.HasValue && lon.HasValue ? $"{lat.Value:F2}°, {lon.Value:F2}°" : "Surface";
                    var gravStr = g.HasValue ? $" · {g.Value:F2} G" : "";

                    outcome.LiveEvents.Add(new LiveEventEnvelope
                    {
                        Type = "Touchdown",
                        Timestamp = timestamp,
                        SystemAddress = sysAddr > 0 ? sysAddr : null,
                        BodyId = bodyId,
                        BodyName = dispBody,
                        Title = "SURFACE TOUCHDOWN CONFIRMED",
                        Subtitle = $"{dispBody} ({coordStr}{gravStr})",
                        Severity = "success",
                        AudioKey = "touchdown",
                        Payload = new { lat, lon, gravityG = g }
                    });

                    if (sysAddr != 0 && bodyId.HasValue)
                    {
                        outcome.Commands.Add(new TerminalCommand
                        {
                            Action = "OpenSystemMap",
                            SystemAddress = sysAddr,
                            BodyId = bodyId.Value,
                            ViewMode = "orrery",
                            Source = "auto_director"
                        });
                    }
                    break;
                }

                case "Liftoff":
                {
                    if (!isLive) break;
                    var sysAddr = GetLong(root, "SystemAddress") ?? _lastSystemAddress ?? 0;
                    var bodyId = GetInt(root, "BodyID");
                    var bodyName = GetString(root, "Body") ?? string.Empty;
                    var dispBody = NameFormatter.FormatSystemName(bodyName, upper);
                    outcome.LiveEvents.Add(new LiveEventEnvelope
                    {
                        Type = "Liftoff",
                        Timestamp = timestamp,
                        SystemAddress = sysAddr > 0 ? sysAddr : null,
                        BodyId = bodyId,
                        BodyName = dispBody,
                        Title = "SURFACE LIFTOFF",
                        Subtitle = $"Departing {dispBody}",
                        Severity = "info",
                        AudioKey = "liftoff"
                    });
                    break;
                }

                case "LaunchSRV":
                case "DockSRV":
                case "Disembark":
                case "Embark":
                {
                    if (!isLive) break;
                    var title = eventName switch
                    {
                        "LaunchSRV" => "SRV DEPLOYED",
                        "DockSRV" => "SRV RECOVERED",
                        "Disembark" => "ON FOOT // SURFACE EVA",
                        _ => "BOARDED VESSEL"
                    };
                    var bodyName = GetString(root, "Body") ?? string.Empty;
                    outcome.LiveEvents.Add(new LiveEventEnvelope
                    {
                        Type = eventName,
                        Timestamp = timestamp,
                        SystemAddress = GetLong(root, "SystemAddress") ?? _lastSystemAddress,
                        BodyName = NameFormatter.FormatSystemName(bodyName, upper),
                        Title = title,
                        Subtitle = string.IsNullOrWhiteSpace(bodyName) ? _lastShipName ?? "Telemetry updated" : NameFormatter.FormatSystemName(bodyName, upper),
                        Severity = "info",
                        AudioKey = "srv_eva"
                    });
                    break;
                }

                case "JetConeBoost":
                {
                    if (!isLive) break;
                    var boost = GetDouble(root, "BoostValue") ?? 4.0;
                    var pctBoost = Math.Round((boost - 1.0) * 100);
                    outcome.LiveEvents.Add(new LiveEventEnvelope
                    {
                        Type = "JetConeBoost",
                        Timestamp = timestamp,
                        SystemAddress = _lastSystemAddress,
                        Title = "⚡ FSD JET-CONE SUPERCHARGED",
                        Subtitle = $"+{pctBoost:N0}% Jump Range Multiplier ({boost:F2}×) · Frame Shift Drive Overcharged",
                        Severity = "phenomenon",
                        AudioKey = "jetcone_boost",
                        Payload = new { boostValue = boost }
                    });
                    break;
                }

                case "HeatWarning":
                {
                    if (!isLive) break;
                    outcome.LiveEvents.Add(new LiveEventEnvelope
                    {
                        Type = "HeatWarning",
                        Timestamp = timestamp,
                        SystemAddress = _lastSystemAddress,
                        Title = "⚠ THERMAL WARNING // OVERHEATING",
                        Subtitle = "Vessel thermal signature critical — clear star corona or deploy heat sink",
                        Severity = "warning",
                        AudioKey = "heat_warning"
                    });
                    break;
                }

                case "HullDamage":
                {
                    if (!isLive) break;
                    var health = GetDouble(root, "Health");
                    var pct = health.HasValue ? Math.Round(health.Value * 100) : 0;
                    outcome.LiveEvents.Add(new LiveEventEnvelope
                    {
                        Type = "HullDamage",
                        Timestamp = timestamp,
                        SystemAddress = _lastSystemAddress,
                        Title = $"⚠ HULL INTEGRITY ALERT ({pct:N0}%)",
                        Subtitle = "Hull damage detected — check AFMU & Repair Limpet readiness",
                        Severity = "warning",
                        AudioKey = "hull_damage",
                        Payload = new { health }
                    });
                    break;
                }

                case "ApproachBody":
                {
                    if (!isLive) break;
                    var sysAddr = GetLong(root, "SystemAddress") ?? _lastSystemAddress ?? 0;
                    var bodyId = GetInt(root, "BodyID");
                    var bodyName = GetString(root, "Body") ?? string.Empty;
                    if (sysAddr != 0 && bodyId.HasValue)
                    {
                        var dispBody = NameFormatter.FormatSystemName(bodyName, upper);
                        outcome.LiveEvents.Add(new LiveEventEnvelope
                        {
                            Type = "ApproachBody",
                            Timestamp = timestamp,
                            SystemAddress = sysAddr,
                            BodyId = bodyId.Value,
                            BodyName = dispBody
                        });

                        var g = CartographyDatabase.GetBodyGravityG(conn, tx, sysAddr, bodyId.Value);
                        if (g.HasValue && g.Value >= 1.5)
                        {
                            outcome.LiveEvents.Add(new LiveEventEnvelope
                            {
                                Type = "HighGWarning",
                                Timestamp = timestamp,
                                SystemAddress = sysAddr,
                                BodyId = bodyId.Value,
                                BodyName = dispBody,
                                Title = $"⚠ HIGH-GRAVITY APPROACH ({g.Value:F2} G)",
                                Subtitle = $"{dispBody} — Exercise extreme caution during Type-10 descent!",
                                Severity = "warning",
                                AudioKey = "high_g"
                            });
                        }
                    }
                    break;
                }

                case "Shutdown":
                {
                    IsInHyperspace = false;
                    if (isLive) outcome.ShouldTriggerEdsmUplinkFlush = true;
                    break;
                }
            }

            if (isLive && EdsmEligibleEvents.Contains(eventName))
            {
                var addr = GetLong(root, "SystemAddress") ?? _lastSystemAddress ?? 0;
                if (addr != 0)
                    outcome.EdsmUplinkCandidate = (addr, timestamp, eventName, rawLine);
            }
        }

        return outcome;
    }

    private static string? ResolveScanAudioKey(string category, string? subType, string? terraformState, bool firstDisc)
    {
        if (category == "Star")
        {
            return NameFormatter.ClassifyStarCategory(subType) switch
            {
                "BlackHole" => "blackhole",
                "NeutronStar" => "neutron",
                "WhiteDwarf" => "whitedwarf",
                _ => firstDisc ? "first_discovery" : null
            };
        }

        var worldCat = NameFormatter.ClassifyWorldCategory(subType);
        if (worldCat == "EarthlikeWorld") return "earthlike";
        if (worldCat == "WaterWorld") return !string.IsNullOrWhiteSpace(terraformState) ? "terraformable" : "water";
        if (worldCat == "AmmoniaWorld") return "ammonia";
        if (!string.IsNullOrWhiteSpace(terraformState)) return "terraformable";
        return firstDisc ? "first_discovery" : null;
    }

    private static string BuildHighValueTitle(string category, string? subType, string? terraformState)
    {
        if (!string.IsNullOrWhiteSpace(terraformState))
            return "TERRAFORMABLE CANDIDATE DETECTED";
        if (category == "Star")
        {
            return NameFormatter.ClassifyStarCategory(subType) switch
            {
                "BlackHole" => "BLACK HOLE DETECTED",
                "NeutronStar" => "NEUTRON STAR DETECTED",
                "WhiteDwarf" => "WHITE DWARF DETECTED",
                _ => "HIGH-VALUE STAR DETECTED"
            };
        }
        return $"{subType?.ToUpperInvariant()} DETECTED";
    }

    private static (int? ParentBodyId, string? ParentType, string? ParentsJson, List<(string Type, int Id)> Chain) ParseParents(JsonElement root)
    {
        var chain = new List<(string Type, int Id)>();
        if (!root.TryGetProperty("Parents", out var parentsProp) || parentsProp.ValueKind != JsonValueKind.Array)
            return (null, null, null, chain);

        foreach (var item in parentsProp.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object) continue;
            foreach (var prop in item.EnumerateObject())
            {
                if (prop.Value.TryGetInt32(out var id))
                {
                    chain.Add((prop.Name, id));
                    break;
                }
            }
        }

        var first = chain.Count > 0 ? chain[0] : ((string?)null, (int?)null);
        return (first.Item2, first.Item1, parentsProp.GetRawText(), chain);
    }

    private static string CleanRingClass(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
        return raw.Replace("eRingClass_", "", StringComparison.OrdinalIgnoreCase);
    }

    private static (double? X, double? Y, double? Z) GetStarPos(JsonElement root)
    {
        if (!root.TryGetProperty("StarPos", out var arr) || arr.ValueKind != JsonValueKind.Array || arr.GetArrayLength() < 3)
            return (null, null, null);
        return (arr[0].GetDouble(), arr[1].GetDouble(), arr[2].GetDouble());
    }

    private static string? GetString(JsonElement el, string prop)
        => el.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static int? GetInt(JsonElement el, string prop)
        => el.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var i) ? i : null;

    private static long? GetLong(JsonElement el, string prop)
        => el.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var l) ? l : null;

    private static double? GetDouble(JsonElement el, string prop)
        => el.TryGetProperty(prop, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetDouble(out var d) ? d : null;

    private static bool? GetBool(JsonElement el, string prop)
        => el.TryGetProperty(prop, out var v) && v.ValueKind is JsonValueKind.True or JsonValueKind.False ? v.GetBoolean() : null;

    private static DateTime? GetDateTime(JsonElement el, string prop)
    {
        var s = GetString(el, prop);
        if (string.IsNullOrEmpty(s)) return null;
        return DateTime.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var dt) ? dt : null;
    }

    private static string? GetRawObjectOrArray(JsonElement el, string prop)
        => el.TryGetProperty(prop, out var v) && v.ValueKind is JsonValueKind.Object or JsonValueKind.Array ? v.GetRawText() : null;

    private static ShipLoadoutSnapshot ParseLoadout(JsonElement root, DateTime timestamp)
    {
        double mainFuel = 0, reserveFuel = 0;
        if (root.TryGetProperty("FuelCapacity", out var fc) && fc.ValueKind == JsonValueKind.Object)
        {
            mainFuel = GetDouble(fc, "Main") ?? 0;
            reserveFuel = GetDouble(fc, "Reserve") ?? 0;
        }

        var snap = new ShipLoadoutSnapshot
        {
            UpdatedAt = timestamp,
            Ship = GetString(root, "Ship") ?? string.Empty,
            ShipName = GetString(root, "ShipName") ?? string.Empty,
            ShipIdent = GetString(root, "ShipIdent") ?? string.Empty,
            HullValue = GetLong(root, "HullValue") ?? 0,
            ModulesValue = GetLong(root, "ModulesValue") ?? 0,
            HullHealth = GetDouble(root, "HullHealth") ?? 1.0,
            UnladenMass = GetDouble(root, "UnladenMass") ?? 0,
            CargoCapacity = GetInt(root, "CargoCapacity") ?? 0,
            MaxJumpRange = GetDouble(root, "MaxJumpRange") ?? 0,
            FuelMainCapacity = mainFuel,
            FuelReserveCapacity = reserveFuel,
            Rebuy = GetLong(root, "Rebuy") ?? 0
        };

        if (root.TryGetProperty("Modules", out var mods) && mods.ValueKind == JsonValueKind.Array)
        {
            foreach (var m in mods.EnumerateArray())
            {
                var slot = GetString(m, "Slot") ?? string.Empty;
                if (slot.StartsWith("PaintJob", StringComparison.OrdinalIgnoreCase) ||
                    slot.StartsWith("Decal", StringComparison.OrdinalIgnoreCase) ||
                    slot.StartsWith("ShipName", StringComparison.OrdinalIgnoreCase) ||
                    slot.StartsWith("ShipID", StringComparison.OrdinalIgnoreCase) ||
                    slot.StartsWith("ShipKit", StringComparison.OrdinalIgnoreCase) ||
                    slot.StartsWith("WeaponColour", StringComparison.OrdinalIgnoreCase) ||
                    slot.StartsWith("EngineColour", StringComparison.OrdinalIgnoreCase) ||
                    slot.StartsWith("VesselVoice", StringComparison.OrdinalIgnoreCase) ||
                    slot.StartsWith("Bobble", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                var item = GetString(m, "Item") ?? string.Empty;
                var rec = new ShipModuleRecord
                {
                    Slot = slot,
                    Category = ClassifySlotCategory(slot),
                    Item = item,
                    DisplayName = FormatModuleName(item),
                    On = GetBool(m, "On") ?? true,
                    Priority = (GetInt(m, "Priority") ?? 0) + 1,
                    Health = GetDouble(m, "Health") ?? 1.0,
                    Value = GetLong(m, "Value") ?? 0,
                    AmmoInClip = GetInt(m, "AmmoInClip"),
                    AmmoInHopper = GetInt(m, "AmmoInHopper")
                };

                if (m.TryGetProperty("Engineering", out var eng) && eng.ValueKind == JsonValueKind.Object)
                {
                    rec.Engineer = GetString(eng, "Engineer");
                    rec.Blueprint = FormatBlueprintName(GetString(eng, "BlueprintName"));
                    rec.EngineeringLevel = GetInt(eng, "Level");
                    rec.EngineeringQuality = GetDouble(eng, "Quality");
                    rec.ExperimentalEffect = GetString(eng, "ExperimentalEffect_Localised") ?? GetString(eng, "ExperimentalEffect");
                }

                snap.Modules.Add(rec);
            }
        }

        return snap;
    }

    private static string ClassifySlotCategory(string slot)
    {
        if (slot.Contains("TinyHardpoint", StringComparison.OrdinalIgnoreCase)) return "Utility";
        if (slot.Contains("Hardpoint", StringComparison.OrdinalIgnoreCase)) return "Hardpoint";
        if (slot is "Armour" or "PowerPlant" or "MainEngines" or "FrameShiftDrive" or "LifeSupport" or "PowerDistributor" or "Radar" or "FuelTank")
            return "Core";
        return "Optional";
    }

    private static string FormatModuleName(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
        var clean = raw
            .Replace("int_", "", StringComparison.OrdinalIgnoreCase)
            .Replace("hpt_", "", StringComparison.OrdinalIgnoreCase)
            .Replace("_size", " S", StringComparison.OrdinalIgnoreCase)
            .Replace("_class", " C", StringComparison.OrdinalIgnoreCase)
            .Replace("_", " ");
        return System.Globalization.CultureInfo.InvariantCulture.TextInfo.ToTitleCase(clean);
    }

    private static string? FormatBlueprintName(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        return raw.Replace("_", " ");
    }

    private static CommanderCareerStats ParseCareerStatistics(JsonElement root, DateTime timestamp)
    {
        var st = new CommanderCareerStats { UpdatedAt = timestamp };
        if (root.TryGetProperty("Exploration", out var exp) && exp.ValueKind == JsonValueKind.Object)
        {
            st.SystemsVisited = GetLong(exp, "Systems_Visited") ?? 0;
            st.ExplorationProfits = GetLong(exp, "Exploration_Profits") ?? 0;
            st.PlanetsScannedL2 = GetLong(exp, "Planets_Scanned_To_Level_2") ?? 0;
            st.PlanetsScannedL3 = GetLong(exp, "Planets_Scanned_To_Level_3") ?? 0;
            st.EfficientScans = GetLong(exp, "Efficient_Scans") ?? 0;
            st.HighestPayout = GetLong(exp, "Highest_Payout") ?? 0;
            st.TotalHyperspaceDistance = GetDouble(exp, "Total_Hyperspace_Distance") ?? 0;
            st.TotalHyperspaceJumps = GetLong(exp, "Total_Hyperspace_Jumps") ?? 0;
            st.GreatestDistanceFromStart = GetDouble(exp, "Greatest_Distance_From_Start") ?? 0;
            st.TimePlayedSeconds = GetLong(exp, "Time_Played") ?? 0;
            st.FirstFootfalls = GetLong(exp, "First_Footfalls") ?? 0;
        }
        if (root.TryGetProperty("Bank_Account", out var bank) && bank.ValueKind == JsonValueKind.Object)
        {
            st.CurrentWealth = GetLong(bank, "Current_Wealth") ?? 0;
            st.SpentOnShips = GetLong(bank, "Spent_On_Ships") ?? 0;
            st.SpentOnOutfitting = GetLong(bank, "Spent_On_Outfitting") ?? 0;
            st.SpentOnRepairs = GetLong(bank, "Spent_On_Repairs") ?? 0;
            st.SpentOnFuel = GetLong(bank, "Spent_On_Fuel") ?? 0;
            st.SpentOnInsurance = GetLong(bank, "Spent_On_Insurance") ?? 0;
            st.InsuranceClaims = GetLong(bank, "Insurance_Claims") ?? 0;
            st.OwnedShipCount = GetLong(bank, "Owned_Ship_Count") ?? 0;
        }
        if (root.TryGetProperty("Combat", out var cbt) && cbt.ValueKind == JsonValueKind.Object)
        {
            st.BountiesClaimed = GetLong(cbt, "Bounties_Claimed") ?? 0;
            st.BountyHuntingProfit = GetLong(cbt, "Bounty_Hunting_Profit") ?? 0;
            st.CombatBonds = GetLong(cbt, "Combat_Bonds") ?? 0;
            st.CombatBondProfits = GetLong(cbt, "Combat_Bond_Profits") ?? 0;
        }
        return st;
    }

    private static StationRecord? BuildStationFromJson(JsonElement root, long sysAddr, DateTime timestamp)
    {
        var name = GetString(root, "StationName");
        if (string.IsNullOrWhiteSpace(name)) return null;

        var stType = GetString(root, "StationType") ?? "Orbital";
        var lat = GetDouble(root, "Latitude");
        var lon = GetDouble(root, "Longitude");
        var bodyId = GetInt(root, "BodyID");
        var bodyName = GetString(root, "Body");
        var distLs = GetDouble(root, "DistFromStarLS");
        var mkt = GetLong(root, "MarketID");
        var eco = GetString(root, "StationEconomy_Localised") ?? GetString(root, "StationEconomy");
        var gov = GetString(root, "StationGovernment_Localised") ?? GetString(root, "StationGovernment");
        var alg = GetString(root, "StationAllegiance");
        string? faction = null;
        if (root.TryGetProperty("StationFaction", out var facEl))
        {
            faction = facEl.ValueKind == JsonValueKind.Object ? GetString(facEl, "Name") : facEl.GetString();
        }

        var services = new List<string>();
        bool hasCarto = false, hasVista = false, hasRepair = false, hasRefuel = false;
        if (root.TryGetProperty("StationServices", out var svcArr) && svcArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var sEl in svcArr.EnumerateArray())
            {
                var sv = sEl.GetString();
                if (string.IsNullOrWhiteSpace(sv)) continue;
                services.Add(sv);
                if (sv.Equals("exploration", StringComparison.OrdinalIgnoreCase)) hasCarto = true;
                else if (sv.Equals("exobiology", StringComparison.OrdinalIgnoreCase)) hasVista = true;
                else if (sv.Equals("repair", StringComparison.OrdinalIgnoreCase)) hasRepair = true;
                else if (sv.Equals("refuel", StringComparison.OrdinalIgnoreCase)) hasRefuel = true;
            }
        }

        var cat = ClassifyStationCategory(stType, null, lat.HasValue && lon.HasValue);
        return new StationRecord
        {
            SystemAddress = sysAddr,
            Name = name,
            StationType = stType,
            Category = cat,
            MarketId = mkt,
            BodyId = bodyId,
            BodyName = bodyName,
            DistanceFromArrivalLS = distLs,
            Latitude = lat,
            Longitude = lon,
            Faction = faction,
            Economy = eco,
            Government = gov,
            Allegiance = alg,
            Services = services,
            HasCartographics = hasCarto,
            HasVistaGenomics = hasVista,
            HasRepair = hasRepair,
            HasRefuel = hasRefuel,
            FirstSeenAt = timestamp,
            LastSeenAt = timestamp
        };
    }

    private static string ClassifyStationCategory(string? stationType, string? signalType, bool hasSurfaceCoords)
    {
        var t = (stationType ?? signalType ?? string.Empty).ToLowerInvariant();
        if (t.Contains("carrier") || t.Contains("fleetcarrier"))
            return "Carrier";
        if (hasSurfaceCoords || t.Contains("crater") || t.Contains("surface") || t.Contains("settlement") || t.Contains("onfoot"))
            return "Planetary";
        return "Orbital";
    }

    private static string FormatStationTypeLabel(string? stationType) => (stationType ?? "Orbital") switch
    {
        "Coriolis" => "Coriolis Starport",
        "Orbis" => "Orbis Starport",
        "Ocellus" => "Ocellus Starport",
        "Outpost" => "Orbital Outpost",
        "AsteroidBase" => "Asteroid Starport",
        "MegaShip" or "Megaship" => "Megaship",
        "FleetCarrier" => "Drake-Class Fleet Carrier",
        "CraterOutpost" => "Planetary Outpost",
        "CraterPort" => "Planetary Starport",
        "OnFootSettlement" => "Surface Settlement",
        "SurfaceStation" => "Planetary Port",
        _ => string.IsNullOrWhiteSpace(stationType) ? "Orbital Station" : stationType
    };

    [GeneratedRegex(@"\b[A-Z0-9]{3}-[A-Z0-9]{3}$")]
    private static partial Regex MyRegex { get; }
}
