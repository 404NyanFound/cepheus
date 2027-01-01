using System.Globalization;
using System.Text.Json;
using Cepheus.Core.Calculation;
using Cepheus.Core.Formatting;
using Cepheus.Core.Models;
using Microsoft.Data.Sqlite;

namespace Cepheus.Core.Data;

public sealed partial class CartographyDatabase
{
    public ArchiveQueryResponse QueryArchive(ArchiveQueryRequest req, bool uppercaseSuffixes = true)
    {
        var allSystems = GetGalaxySystems(uppercaseSuffixes);
        var sysByAddr = allSystems.ToDictionary(s => s.SystemAddress);
        var snap = GetCommanderSnapshot(uppercaseSuffixes);
        StarSystemSummary? shipSys = snap.CurrentSystemAddress.HasValue && sysByAddr.TryGetValue(snap.CurrentSystemAddress.Value, out var curS)
            ? curS
            : null;

        // Batch-load ringed body set, scanned ring set, ring hotspots, bio/geo signals & lightweight body projection
        var ringedBodies = new HashSet<(long Addr, int BodyId)>();
        var scannedRingBodies = new HashSet<(long Addr, int BodyId)>();
        var ringHotspotsByBody = new Dictionary<(long Addr, int BodyId), List<(string SignalType, string LocalizedName, int Count)>>();
        var bioSignalsByBody = new Dictionary<(long Addr, int BodyId), int>();
        var geoSignalsByBody = new Dictionary<(long Addr, int BodyId), int>();
        var bodiesBySystem = new Dictionary<long, List<(
            int BodyId, string Name, string Category, string? SubType, string? Terra,
            bool Landable, string? Atmo, string? AtmoType, string? Volc,
            bool FirstDisc, bool IsMapped, long EstVal, double? DistLs, double? TempK)>>();

        using (var conn = OpenConnection())
        {
            using (var rCmd = conn.CreateCommand())
            {
                rCmd.CommandText = "SELECT b.SystemAddress, b.BodyId, MAX(COALESCE(r.IsMapped, 0)) FROM BodyRings r INNER JOIN Bodies b ON b.Id = r.BodyRowId GROUP BY b.SystemAddress, b.BodyId;";
                using var rr = rCmd.ExecuteReader();
                while (rr.Read())
                {
                    var key = (rr.GetInt64(0), rr.GetInt32(1));
                    ringedBodies.Add(key);
                    if (rr.GetInt32(2) == 1) scannedRingBodies.Add(key);
                }
            }

            using (var hCmd = conn.CreateCommand())
            {
                hCmd.CommandText = """
                    SELECT b.SystemAddress, b.BodyId, h.SignalType, h.LocalizedName, SUM(h.Count)
                    FROM RingHotspots h
                    INNER JOIN BodyRings r ON r.Id = h.RingRowId
                    INNER JOIN Bodies b ON b.Id = r.BodyRowId
                    GROUP BY b.SystemAddress, b.BodyId, h.SignalType, h.LocalizedName;
                    """;
                using var hr = hCmd.ExecuteReader();
                while (hr.Read())
                {
                    var key = (hr.GetInt64(0), hr.GetInt32(1));
                    if (!ringHotspotsByBody.TryGetValue(key, out var hlist))
                    {
                        hlist = [];
                        ringHotspotsByBody[key] = hlist;
                    }
                    hlist.Add((hr.GetString(2), hr.GetString(3), hr.GetInt32(4)));
                }
            }

            using (var sCmd = conn.CreateCommand())
            {
                sCmd.CommandText = """
                    SELECT b.SystemAddress, b.BodyId, LOWER(s.SignalType), LOWER(COALESCE(s.LocalizedName, '')), SUM(s.Count)
                    FROM BodySignals s
                    INNER JOIN Bodies b ON b.Id = s.BodyRowId
                    WHERE LOWER(s.SignalType) LIKE '%bio%' OR LOWER(s.SignalType) LIKE '%geo%'
                       OR LOWER(COALESCE(s.LocalizedName, '')) LIKE '%bio%' OR LOWER(COALESCE(s.LocalizedName, '')) LIKE '%geo%'
                    GROUP BY b.SystemAddress, b.BodyId, LOWER(s.SignalType), LOWER(COALESCE(s.LocalizedName, ''));
                    """;
                using var sr = sCmd.ExecuteReader();
                while (sr.Read())
                {
                    var key = (sr.GetInt64(0), sr.GetInt32(1));
                    var stype = sr.GetString(2);
                    var sloc = sr.GetString(3);
                    var cnt = sr.GetInt32(4);
                    if (stype.Contains("bio") || sloc.Contains("bio"))
                        bioSignalsByBody[key] = bioSignalsByBody.GetValueOrDefault(key) + cnt;
                    if (stype.Contains("geo") || sloc.Contains("geo"))
                        geoSignalsByBody[key] = geoSignalsByBody.GetValueOrDefault(key) + cnt;
                }
            }

            using var bCmd = conn.CreateCommand();
            bCmd.CommandText = """
                    SELECT SystemAddress, BodyId, Name, Category, SubType, TerraformState,
                           COALESCE(Landable, 0), Atmosphere, AtmosphereType, Volcanism,
                           FirstDiscoveredByCmdr, IsMappedByCmdr, EstimatedCurrentValue, DistanceFromArrivalLS,
                           SurfaceTemperature
                    FROM Bodies
                    ORDER BY SystemAddress ASC, BodyId ASC;
                    """;
            using var br = bCmd.ExecuteReader();
            while (br.Read())
            {
                var addr = br.GetInt64(0);
                if (!bodiesBySystem.TryGetValue(addr, out var list))
                {
                    list = [];
                    bodiesBySystem[addr] = list;
                }
                list.Add((
                    br.GetInt32(1),
                    br.GetString(2),
                    br.GetString(3),
                    br.IsDBNull(4) ? null : br.GetString(4),
                    br.IsDBNull(5) ? null : br.GetString(5),
                    br.GetInt32(6) == 1,
                    br.IsDBNull(7) ? null : br.GetString(7),
                    br.IsDBNull(8) ? null : br.GetString(8),
                    br.IsDBNull(9) ? null : br.GetString(9),
                    br.GetInt32(10) == 1,
                    br.GetInt32(11) == 1,
                    br.GetInt64(12),
                    br.IsDBNull(13) ? null : br.GetDouble(13),
                    br.IsDBNull(14) ? null : br.GetDouble(14)
                ));
            }
        }

        var textQuery = req.Text?.Trim() ?? string.Empty;
        var bodyFilters = (req.BodyTypes ?? []).Select(t => t.Trim().ToLowerInvariant()).Where(t => t.Length > 0).Distinct().ToList();
        var starFilters = (req.StarClasses ?? []).Select(t => t.Trim().ToLowerInvariant()).Where(t => t.Length > 0).Distinct().ToList();

        var hits = new List<ArchiveSystemHit>();
        int totalMatchingBodies = 0;

        foreach (var sys in allSystems)
        {
            if (req.FirstDiscoveryOnly && !sys.HasFirstDiscovery) continue;
            if (req.NeedsDssOnly && sys.UnmappedHighValueCount <= 0) continue;
            if (req.FullyScannedOnly && !(sys.AllBodiesFound || (sys.BodyCount > 0 && sys.ScannedBodyCount >= sys.BodyCount))) continue;
            if (req.HasPhenomenaOnly && !sys.HasNotablePhenomena) continue;
            if (req.HasStationsOnly && sys.StationCount <= 0 && sys.CarrierCount <= 0) continue;
            if (req.MinEstimatedValue.HasValue && sys.TotalEstimatedValue < req.MinEstimatedValue.Value) continue;
            if (req.MinDistSol.HasValue && sys.DistanceFromSol < req.MinDistSol.Value) continue;
            if (req.MaxDistSol.HasValue && sys.DistanceFromSol > req.MaxDistSol.Value) continue;

            bodiesBySystem.TryGetValue(sys.SystemAddress, out var bodies);
            bodies ??= [];

            // Text filter matches system name, display name, notes, body name, OR ring hotspot mineral name (e.g. "Tritium", "Platinum")
            if (!string.IsNullOrEmpty(textQuery))
            {
                bool sysMatch =
                    sys.Name.Contains(textQuery, StringComparison.OrdinalIgnoreCase) ||
                    sys.DisplayName.Contains(textQuery, StringComparison.OrdinalIgnoreCase) ||
                    (!string.IsNullOrWhiteSpace(sys.Notes) && sys.Notes.Contains(textQuery, StringComparison.OrdinalIgnoreCase));
                bool bodyNameMatch = !sysMatch && bodies.Any(b => b.Name.Contains(textQuery, StringComparison.OrdinalIgnoreCase));
                bool hotspotMatch = !sysMatch && !bodyNameMatch && bodies.Any(b =>
                    ringHotspotsByBody.TryGetValue((sys.SystemAddress, b.BodyId), out var hl) &&
                    hl.Any(h => h.LocalizedName.Contains(textQuery, StringComparison.OrdinalIgnoreCase) || h.SignalType.Contains(textQuery, StringComparison.OrdinalIgnoreCase)));
                if (!sysMatch && !bodyNameMatch && !hotspotMatch) continue;
            }

            // Collect star classes in system
            var starClasses = new List<string>();
            int starCount = 0;
            foreach (var (BodyId, Name, Category, SubType, Terra, Landable, Atmo, AtmoType, Volc, FirstDisc, IsMapped, EstVal, DistLs, TempK) in bodies)
            {
                if (Category.Equals("Star", StringComparison.OrdinalIgnoreCase))
                {
                    starCount++;
                    if (!string.IsNullOrWhiteSpace(SubType) && !starClasses.Contains(SubType, StringComparer.OrdinalIgnoreCase))
                        starClasses.Add(SubType);
                }
            }
            if (starClasses.Count == 0 && !string.IsNullOrWhiteSpace(sys.PrimaryStarClass))
            {
                starClasses.Add(sys.PrimaryStarClass);
                starCount = 1;
            }

            // Star class filters (OR across selected star classes, with multi_star & scoopable supported)
            var matchedStarReasons = new List<string>();
            if (starFilters.Count > 0)
            {
                bool anyStarMatch = false;
                foreach (var sf in starFilters)
                {
                    if (MatchesStarFilter(sf, starClasses, starCount))
                    {
                        anyStarMatch = true;
                        matchedStarReasons.Add(FormatStarFilterLabel(sf));
                    }
                }
                if (!anyStarMatch) continue;
            }

            // Body type filters
            var matchingBodyHits = new List<ArchiveBodyHit>();
            if (bodyFilters.Count > 0)
            {
                var matchedFilterTypes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var (BodyId, Name, Category, SubType, Terra, Landable, Atmo, AtmoType, Volc, FirstDisc, IsMapped, EstVal, DistLs, TempK) in bodies)
                {
                    if (Category is "Belt" or "Barycenter") continue;
                    bool isRinged = ringedBodies.Contains((sys.SystemAddress, BodyId));
                    bool hasScannedRing = scannedRingBodies.Contains((sys.SystemAddress, BodyId));
                    ringHotspotsByBody.TryGetValue((sys.SystemAddress, BodyId), out var bHotspots);
                    int bioCount = bioSignalsByBody.GetValueOrDefault((sys.SystemAddress, BodyId));
                    int geoCount = geoSignalsByBody.GetValueOrDefault((sys.SystemAddress, BodyId));
                    var tags = new List<string>();
                    foreach (var bf in bodyFilters)
                    {
                        if (MatchesBodyFilter(bf, Category, SubType, Terra, Landable, Atmo, AtmoType, Volc, isRinged, hasScannedRing, bHotspots, bioCount, geoCount, TempK))
                        {
                            matchedFilterTypes.Add(bf);
                            tags.Add(bf == "bio" ? $"{bioCount}× BIO" : bf == "geo" ? $"{geoCount}× GEO" : FormatBodyFilterTag(bf));
                        }
                    }
                    if (tags.Count > 0 && bHotspots is { Count: > 0 } && (bodyFilters.Contains("tritium") || bodyFilters.Contains("ring_hotspot") || bodyFilters.Contains("ring_scanned")))
                    {
                        foreach (var (SignalType, LocalizedName, Count) in bHotspots.OrderByDescending(x => x.Count).Take(2))
                        {
                            var lbl = $"{Count}× {LocalizedName.ToUpperInvariant()}";
                            if (!tags.Contains(lbl)) tags.Add(lbl);
                        }
                    }

                    if (tags.Count > 0)
                    {
                        matchingBodyHits.Add(new ArchiveBodyHit
                        {
                            BodyId = BodyId,
                            DisplayName = NameFormatter.FormatFullBodyDisplayName(Name, sys.Name, uppercaseSuffixes),
                            DisplaySuffix = NameFormatter.ExtractBodySuffix(Name, sys.Name, uppercaseSuffixes),
                            Category = Category,
                            SubType = SubType,
                            TerraformState = Terra,
                            EstimatedCurrentValue = EstVal,
                            IsMappedByCmdr = IsMapped,
                            FirstDiscoveredByCmdr = FirstDisc,
                            DistanceFromArrivalLS = DistLs,
                            Tags = tags
                        });
                    }
                }

                if (req.MatchAllBodyTypes)
                {
                    if (matchedFilterTypes.Count < bodyFilters.Count) continue;
                }
                else
                {
                    if (matchingBodyHits.Count == 0) continue;
                }
            }
            else
            {
                // Highlight notable/high-value bodies AND explicitly matched star classes when querying by star class or value alone
                foreach (var (BodyId, Name, Category, SubType, Terra, Landable, Atmo, AtmoType, Volc, FirstDisc, IsMapped, EstVal, DistLs, TempK) in bodies)
                {
                    if (Category is "Belt" or "Barycenter") continue;
                    bool matchedStarBody = Category == "Star" && starFilters.Count > 0 && !string.IsNullOrWhiteSpace(SubType) &&
                                           starFilters.Any(sf => sf != "multi_star" && MatchesStarFilter(sf, [SubType!], 1));
                    if (!matchedStarBody && !NameFormatter.IsHighValueBody(Category, SubType, Terra)) continue;
                    var tags = new List<string>();
                    var st = (SubType ?? string.Empty).ToLowerInvariant();
                    if (st.Contains("earthlike")) tags.Add("ELW");
                    else if (st.Contains("water world")) tags.Add("WW");
                    else if (st.Contains("ammonia")) tags.Add("AMMONIA");
                    if (!string.IsNullOrWhiteSpace(Terra)) tags.Add("TERRA");
                    if (Category == "Star")
                    {
                        var sc = NameFormatter.ClassifyStarCategory(SubType);
                        if (sc == "BlackHole") tags.Add("BLACK HOLE");
                        else if (sc == "NeutronStar") tags.Add("NEUTRON");
                        else if (sc == "WhiteDwarf") tags.Add("WHITE DWARF");
                        else if (sc == "WolfRayet") tags.Add("WOLF-RAYET");
                        else if (sc is "Giant" or "SuperGiant" or "CarbonStar") tags.Add("GIANT");
                        else if (matchedStarBody && !string.IsNullOrWhiteSpace(SubType)) tags.Add($"CLASS {SubType.ToUpperInvariant()}");
                    }
                    matchingBodyHits.Add(new ArchiveBodyHit
                    {
                        BodyId = BodyId,
                        DisplayName = NameFormatter.FormatFullBodyDisplayName(Name, sys.Name, uppercaseSuffixes),
                        DisplaySuffix = NameFormatter.ExtractBodySuffix(Name, sys.Name, uppercaseSuffixes),
                        Category = Category,
                        SubType = SubType,
                        TerraformState = Terra,
                        EstimatedCurrentValue = EstVal,
                        IsMappedByCmdr = IsMapped,
                        FirstDiscoveredByCmdr = FirstDisc,
                        DistanceFromArrivalLS = DistLs,
                        Tags = tags
                    });
                }
            }

            double? distFromShip = shipSys is not null
                ? Math.Sqrt(Math.Pow(sys.X - shipSys.X, 2) + Math.Pow(sys.Y - shipSys.Y, 2) + Math.Pow(sys.Z - shipSys.Z, 2))
                : null;

            var reasons = new List<string>(matchedStarReasons);
            foreach (var tag in matchingBodyHits.SelectMany(mb => mb.Tags).Distinct().Take(4))
            {
                if (!reasons.Contains(tag)) reasons.Add(tag);
            }
            if (req.FirstDiscoveryOnly && sys.HasFirstDiscovery) reasons.Add("1ST DISC");
            if (req.HasPhenomenaOnly && sys.HasNotablePhenomena) reasons.Add("PHENOMENA");
            if (req.HasStationsOnly && (sys.StationCount > 0 || sys.CarrierCount > 0)) reasons.Add("STATIONS");

            totalMatchingBodies += matchingBodyHits.Count;
            hits.Add(new ArchiveSystemHit
            {
                System = sys,
                DistanceFromShip = distFromShip,
                MatchingBodies = [.. matchingBodyHits.OrderByDescending(b => b.EstimatedCurrentValue).Take(12)],
                StarClassesInSystem = starClasses,
                MatchReasons = reasons
            });
        }

        IEnumerable<ArchiveSystemHit> ordered = (req.SortBy ?? "value").ToLowerInvariant() switch
        {
            "recent" => hits.OrderByDescending(h => h.System.LastVisitedAt ?? DateTime.MinValue),
            "dist_ship" => hits.OrderBy(h => h.DistanceFromShip ?? double.MaxValue),
            "dist_sol" => hits.OrderByDescending(h => h.System.DistanceFromSol),
            "bodies" => hits.OrderByDescending(h => Math.Max(h.System.BodyCount, h.System.ScannedBodyCount)),
            "name" => hits.OrderBy(h => h.System.DisplayName, StringComparer.OrdinalIgnoreCase),
            _ => hits.OrderByDescending(h => h.System.TotalEstimatedValue).ThenByDescending(h => h.MatchingBodies.Count)
        };

        int limit = Math.Clamp(req.Limit <= 0 ? 150 : req.Limit, 1, 500);
        return new ArchiveQueryResponse
        {
            DataSource = "local",
            TotalMatchingSystems = hits.Count,
            TotalMatchingBodies = totalMatchingBodies,
            Results = [.. ordered.Take(limit)]
        };
    }

    private static bool MatchesStarFilter(string filter, List<string> starClasses, int starCount)
    {
        if (filter == "multi_star") return starCount >= 2;
        if (filter == "scoopable") return starClasses.Any(NameFormatter.IsScoopable);

        foreach (var sc in starClasses)
        {
            var root = sc.Split('_')[0];
            var cat = NameFormatter.ClassifyStarCategory(sc);
            bool hit = filter switch
            {
                "o" => root.Equals("O", StringComparison.OrdinalIgnoreCase),
                "b" => root.Equals("B", StringComparison.OrdinalIgnoreCase),
                "a" => root.Equals("A", StringComparison.OrdinalIgnoreCase),
                "f" => root.Equals("F", StringComparison.OrdinalIgnoreCase),
                "g" => root.Equals("G", StringComparison.OrdinalIgnoreCase),
                "k" => root.Equals("K", StringComparison.OrdinalIgnoreCase),
                "m" => root.Equals("M", StringComparison.OrdinalIgnoreCase),
                "blackhole" => cat == "BlackHole",
                "neutron" => cat == "NeutronStar",
                "whitedwarf" => cat == "WhiteDwarf",
                "wolf_rayet" => cat == "WolfRayet",
                "giant" => cat is "Giant" or "SuperGiant" or "CarbonStar",
                "protostar" => cat == "ProtoStar",
                _ => root.Equals(filter, StringComparison.OrdinalIgnoreCase)
            };
            if (hit) return true;
        }
        return false;
    }

    private static bool MatchesBodyFilter(
        string filter, string category, string? subType, string? terra,
        bool landable, string? atmo, string? atmoType, string? volc, bool isRinged,
        bool hasScannedRing = false, List<(string SignalType, string LocalizedName, int Count)>? ringHotspots = null,
        int bioCount = 0, int geoCount = 0, double? tempK = null)
    {
        if (!category.Equals("Planet", StringComparison.OrdinalIgnoreCase))
            return false;

        var st = (subType ?? string.Empty).ToLowerInvariant();
        bool hasAtmo = (!string.IsNullOrWhiteSpace(atmo) && !atmo.Equals("None", StringComparison.OrdinalIgnoreCase)) ||
                       (!string.IsNullOrWhiteSpace(atmoType) && !atmoType.Equals("None", StringComparison.OrdinalIgnoreCase));
        bool hasVolc = !string.IsNullOrWhiteSpace(volc) && !volc.Equals("None", StringComparison.OrdinalIgnoreCase);

        return filter switch
        {
            "earthlike" => st.Contains("earthlike") || st.Contains("earth-like"),
            "water" => st.Contains("water world"),
            "ammonia" => st.Contains("ammonia"),
            "terraformable" => !string.IsNullOrWhiteSpace(terra),
            "hmc" => st.Contains("high metal content"),
            "metal_rich" => st.Contains("metal rich") || st.Contains("metal-rich"),
            "gas_giant_life" => st.Contains("gas giant") && st.Contains("life"),
            "gas_giant" => st.Contains("gas giant") || st.Contains("water giant"),
            "landable" => landable,
            "ringed" => isRinged,
            "ring_scanned" => hasScannedRing,
            "ring_hotspot" => ringHotspots is { Count: > 0 },
            "tritium" => ringHotspots is { Count: > 0 } && ringHotspots.Any(h =>
                h.SignalType.Contains("tritium", StringComparison.OrdinalIgnoreCase) ||
                h.LocalizedName.Contains("tritium", StringComparison.OrdinalIgnoreCase)),
            "atmospheric" => hasAtmo && landable,
            "volcanism" => hasVolc,
            "bio" => bioCount > 0,
            "geo" => geoCount > 0,
            "lava" => (tempK.HasValue && tempK.Value >= 950.0) || (hasVolc && volc!.Contains("magma", StringComparison.OrdinalIgnoreCase) && (tempK ?? 0) >= 600.0),
            _ => st.Contains(filter)
        };
    }

    private static string FormatStarFilterLabel(string f) => f switch
    {
        "blackhole" => "BLACK HOLE",
        "neutron" => "NEUTRON",
        "whitedwarf" => "WHITE DWARF",
        "wolf_rayet" => "WOLF-RAYET",
        "giant" => "GIANT",
        "protostar" => "PROTOSTAR",
        "scoopable" => "SCOOPABLE",
        "multi_star" => "MULTI-STAR",
        _ => $"CLASS {f.ToUpperInvariant()}"
    };

    private static string FormatBodyFilterTag(string f) => f switch
    {
        "earthlike" => "ELW",
        "water" => "WATER WORLD",
        "ammonia" => "AMMONIA",
        "terraformable" => "TERRAFORMABLE",
        "hmc" => "HMC",
        "metal_rich" => "METAL-RICH",
        "gas_giant_life" => "GG LIFE",
        "gas_giant" => "GAS GIANT",
        "landable" => "LANDABLE",
        "ringed" => "RINGED",
        "ring_scanned" => "SCANNED RING",
        "ring_hotspot" => "RING HOTSPOTS",
        "tritium" => "TRITIUM",
        "atmospheric" => "ATMO LANDABLE",
        "volcanism" => "VOLCANISM",
        "bio" => "BIOLOGICAL",
        "geo" => "GEOLOGICAL",
        "lava" => "LAVA WORLD",
        _ => f.ToUpperInvariant()
    };

    // =========================================================================
    // LATEST NOTABLE / "FREAK OF NATURE" DISCOVERIES (FOR !latest COMMAND)
    // =========================================================================

    public sealed class LatestNotableDiscovery
    {
        public long SystemAddress { get; set; }
        public string SystemName { get; set; } = string.Empty;
        public string SystemDisplayName { get; set; } = string.Empty;
        public double DistanceFromSol { get; set; }
        public DateTime? LastVisitedAt { get; set; }
        public int? BodyId { get; set; }
        public string BodyName { get; set; } = string.Empty;
        public string BodyDisplayName { get; set; } = string.Empty;
        public string? BodySubType { get; set; }
        public bool FirstDiscoveredByCmdr { get; set; }
        public long EstimatedValue { get; set; }
        public int RarityScore { get; set; }
        public bool IsFreakOfNature { get; set; }
        public List<string> Tags { get; set; } = [];
    }

    /// <summary>
    /// Scans the CMDR's visited systems from most recent backwards and returns genuinely remarkable
    /// finds or scientific "freaks of nature" (ELW, Ammonia, Water World, Exotic Stars, Notable
    /// Phenomena, Ringed Landables, High-G ≥2.5G, Tiny Potato Moons ≤350km, Hyper-Spinners,
    /// Sideways Rollers, Comet Orbits, Scorched/Crushing/Super-Mass Worlds).
    /// Excludes EDSM/EDDN remote fills so only the CMDR's own visits are highlighted.
    /// </summary>
    public List<LatestNotableDiscovery> GetLatestNotableDiscoveries(int limit = 10, bool uppercaseSuffixes = true)
    {
        var results = new List<LatestNotableDiscovery>();
        using var conn = OpenConnection();

        // 1) Recent visited systems (newest first)
        var recentSystems = new List<(long Addr, string Name, double DistSol, DateTime? LastVisited, bool HasNsp)>();
        using (var sc = conn.CreateCommand())
        {
            sc.CommandText = """
                SELECT s.SystemAddress, s.Name, s.X, s.Y, s.Z, s.LastVisitedAt,
                       EXISTS(SELECT 1 FROM SystemSignals sig WHERE sig.SystemAddress = s.SystemAddress AND sig.IsNotablePhenomenon = 1) AS HasNsp
                FROM StarSystems s
                WHERE s.Visited = 1
                ORDER BY COALESCE(s.LastVisitedAt, s.FirstVisitedAt, '') DESC
                LIMIT 350;
                """;
            using var r = sc.ExecuteReader();
            while (r.Read())
            {
                var x = r.GetDouble(2);
                var y = r.GetDouble(3);
                var z = r.GetDouble(4);
                recentSystems.Add((
                    r.GetInt64(0),
                    r.GetString(1),
                    Math.Sqrt(x * x + y * y + z * z),
                    ParseIso(r, 5),
                    r.GetInt32(6) == 1));
            }
        }

        if (recentSystems.Count == 0)
            return results;

        // 2) Preload CMDR-scanned bodies + true planetary ring flag across those recent systems
        var addrSet = string.Join(",", recentSystems.Select(s => s.Addr));
        var bodiesBySys = new Dictionary<long, List<(
            int BodyId, string Name, string Category, string? SubType, string? Terra,
            bool Landable, double? Mass, double? Radius, double? Gravity, double? Temp,
            double? Pressure, double? Ecc, double? RotPeriod, double? AxialTilt,
            bool FirstDisc, long CurVal, long PotVal, bool HasTrueRing)>>();

        using (var bc = conn.CreateCommand())
        {
            bc.CommandText = $"""
                SELECT b.SystemAddress, b.BodyId, b.Name, b.Category, b.SubType, b.TerraformState,
                       b.Landable, b.Mass, b.Radius, b.SurfaceGravity, b.SurfaceTemperature,
                       b.SurfacePressure, b.Eccentricity, b.RotationPeriod, b.AxialTilt,
                       b.FirstDiscoveredByCmdr, b.EstimatedCurrentValue, b.EstimatedPotentialDssValue,
                       EXISTS(SELECT 1 FROM BodyRings r WHERE r.BodyRowId = b.Id AND r.Name NOT LIKE '%Belt%') AS HasTrueRing
                FROM Bodies b
                WHERE b.SystemAddress IN ({addrSet})
                  AND b.Category IN ('Star', 'Planet')
                  AND COALESCE(b.ScanType, '') NOT IN ('EDSM_GapFill', 'EDDN_Live');
                """;
            using var r = bc.ExecuteReader();
            while (r.Read())
            {
                var sa = r.GetInt64(0);
                if (!bodiesBySys.TryGetValue(sa, out var list))
                {
                    list = [];
                    bodiesBySys[sa] = list;
                }
                list.Add((
                    r.GetInt32(1),
                    r.GetString(2),
                    r.GetString(3),
                    r.IsDBNull(4) ? null : r.GetString(4),
                    r.IsDBNull(5) ? null : r.GetString(5),
                    !r.IsDBNull(6) && r.GetInt32(6) == 1,
                    r.IsDBNull(7) ? null : r.GetDouble(7),
                    r.IsDBNull(8) ? null : r.GetDouble(8),
                    r.IsDBNull(9) ? null : r.GetDouble(9),
                    r.IsDBNull(10) ? null : r.GetDouble(10),
                    r.IsDBNull(11) ? null : r.GetDouble(11),
                    r.IsDBNull(12) ? null : r.GetDouble(12),
                    r.IsDBNull(13) ? null : r.GetDouble(13),
                    r.IsDBNull(14) ? null : r.GetDouble(14),
                    r.GetInt32(15) == 1,
                    r.GetInt64(16),
                    r.GetInt64(17),
                    r.GetInt32(18) == 1));
            }
        }

        // 3) Evaluate each visited system chronologically (newest -> oldest) and pick its single coolest standout
        foreach (var (Addr, Name, DistSol, LastVisited, HasNsp) in recentSystems)
        {
            LatestNotableDiscovery? bestInSys = null;
            var sysDisplay = NameFormatter.FormatSystemName(Name, uppercaseSuffixes);

            if (bodiesBySys.TryGetValue(Addr, out var bodies))
            {
                foreach (var b in bodies)
                {
                    var tags = new List<string>();
                    int score = 0;
                    bool freak = false;
                    var sub = b.SubType ?? string.Empty;
                    var subLower = sub.ToLowerInvariant();
                    bool isPlanet = b.Category == "Planet";
                    bool isGasGiant = subLower.Contains("gas giant") || subLower.Contains("water giant");
                    bool isTerra = !string.IsNullOrWhiteSpace(b.Terra);

                    if (b.Category == "Star")
                    {
                        if (sub is "H" or "SupermassiveBlackHole") { score += 115; freak = true; tags.Add("BLACK HOLE"); }
                        else if (sub == "N") { score += 90; freak = true; tags.Add("NEUTRON STAR"); }
                        else if (sub.StartsWith("W", StringComparison.OrdinalIgnoreCase)) { score += 100; freak = true; tags.Add("WOLF-RAYET STAR"); }
                        else if (sub.Equals("AeBe", StringComparison.OrdinalIgnoreCase)) { score += 90; freak = true; tags.Add("HERBIG AE/BE"); }
                        else if (sub.StartsWith("C", StringComparison.OrdinalIgnoreCase) || sub is "MS" or "S") { score += 85; freak = true; tags.Add("CARBON STAR"); }
                        else if (sub.Equals("O", StringComparison.OrdinalIgnoreCase)) { score += 80; freak = true; tags.Add("CLASS O SUPERGIANT"); }
                        else if (sub.StartsWith("D", StringComparison.OrdinalIgnoreCase)) { score += 65; freak = true; tags.Add("WHITE DWARF"); }
                    }
                    else if (isPlanet)
                    {
                        // Rare biosphere / jackpot planet classes
                        bool isRareClass = false;
                        if (subLower.Contains("earthlike"))
                        {
                            score += 110; isRareClass = true; tags.Add("EARTH-LIKE WORLD");
                        }
                        else if (subLower.Contains("ammonia world"))
                        {
                            score += 88; isRareClass = true; tags.Add("AMMONIA WORLD");
                        }
                        else if (subLower.Contains("water world"))
                        {
                            score += isTerra ? 90 : 72;
                            isRareClass = true;
                            tags.Add(isTerra ? "TERRAFORMABLE WATER WORLD" : "WATER WORLD");
                        }
                        else if (subLower.Contains("water giant"))
                        {
                            score += 82; isRareClass = true; freak = true; tags.Add("WATER GIANT");
                        }
                        else if (subLower.Contains("helium-rich") || subLower.Contains("helium gas"))
                        {
                            score += 80; isRareClass = true; freak = true; tags.Add("HELIUM-RICH GIANT");
                        }
                        else if (subLower.Contains("gas giant with") && subLower.Contains("life"))
                        {
                            score += 62; isRareClass = true; freak = true; tags.Add("LIFE-BEARING GIANT");
                        }
                        else if (subLower.Contains("class v gas"))
                        {
                            score += 60; isRareClass = true; freak = true; tags.Add("GLOWING CLASS V GIANT");
                        }

                        // Scientific "Freaks of Nature" outliers
                        if (b.HasTrueRing && isRareClass && !isGasGiant)
                        {
                            score += 55; freak = true; tags.Add("RINGED");
                        }
                        else if (b.HasTrueRing && b.Landable)
                        {
                            score += 68; freak = true; tags.Add("RINGED LANDABLE");
                        }

                        if (b.Landable && b.Gravity.HasValue)
                        {
                            var g = b.Gravity.Value / 9.80665;
                            if (g >= 2.5)
                            {
                                score += 75 + (int)Math.Min(40, (g - 2.5) * 10);
                                freak = true;
                                tags.Add($"HIGH-G {g:F2}G LANDABLE");
                            }
                        }

                        if (b.Landable && b.Radius.HasValue && b.Radius.Value > 0)
                        {
                            var km = b.Radius.Value / 1000.0;
                            if (km <= 350.0)
                            {
                                score += 70; freak = true; tags.Add($"TINY {km:F0}km POTATO MOON");
                            }
                        }

                        if (b.Ecc.HasValue && b.Ecc.Value >= 0.45)
                        {
                            score += 62; freak = true; tags.Add($"COMET ORBIT e={b.Ecc.Value:F2}");
                        }

                        if (b.RotPeriod.HasValue)
                        {
                            var absRot = Math.Abs(b.RotPeriod.Value);
                            if (absRot >= 10.0 && absRot <= 1800.0)
                            {
                                score += 66; freak = true; tags.Add($"{Math.Max(1, Math.Round(absRot / 60.0)):F0}m HYPER-SPIN");
                            }
                        }

                        if (b.AxialTilt.HasValue)
                        {
                            var deg = Math.Abs(b.AxialTilt.Value * (180.0 / Math.PI));
                            if (deg >= 70.0 && deg <= 110.0)
                            {
                                score += 52; freak = true; tags.Add($"{deg:F0}° SIDEWAYS TILT");
                            }
                        }

                        if (!isGasGiant && b.Temp.HasValue && b.Temp.Value >= 1500.0)
                        {
                            score += 58; freak = true; tags.Add($"SCORCHED {b.Temp.Value:N0}K");
                        }

                        if (!isGasGiant && b.Pressure.HasValue)
                        {
                            var pa = b.Pressure.Value;
                            if (pa >= 101_325_000.0)
                            {
                                var pTag = pa >= 1_000_000_000.0
                                    ? $"{pa / 1_000_000_000.0:F1} GPa PRESSURE"
                                    : $"{pa / 1_000_000.0:F1} MPa PRESSURE";
                                score += 56; freak = true; tags.Add(pTag);
                            }
                        }

                        if (!isGasGiant && b.Mass.HasValue && b.Mass.Value >= 10.0)
                        {
                            score += 60; freak = true; tags.Add($"{b.Mass.Value:F1} M⊕ SUPER-WORLD");
                        }
                    }

                    if (score <= 0) continue;

                    if (b.FirstDisc)
                    {
                        score += 12;
                        tags.Insert(0, "★ 1ST DISCOVERY");
                    }

                    if (bestInSys is null || score > bestInSys.RarityScore)
                    {
                        bestInSys = new LatestNotableDiscovery
                        {
                            SystemAddress = Addr,
                            SystemName = Name,
                            SystemDisplayName = sysDisplay,
                            DistanceFromSol = DistSol,
                            LastVisitedAt = LastVisited,
                            BodyId = b.BodyId,
                            BodyName = b.Name,
                            BodyDisplayName = NameFormatter.FormatFullBodyDisplayName(b.Name, Name, uppercaseSuffixes),
                            BodySubType = b.SubType,
                            FirstDiscoveredByCmdr = b.FirstDisc,
                            EstimatedValue = Math.Max(b.CurVal, b.PotVal),
                            RarityScore = score,
                            IsFreakOfNature = freak,
                            Tags = tags
                        };
                    }
                }
            }

            if (HasNsp)
            {
                if (bestInSys is not null)
                {
                    if (!bestInSys.Tags.Contains("✦ NOTABLE PHENOMENA"))
                        bestInSys.Tags.Add("✦ NOTABLE PHENOMENA");
                    bestInSys.IsFreakOfNature = true;
                }
                else
                {
                    bestInSys = new LatestNotableDiscovery
                    {
                        SystemAddress = Addr,
                        SystemName = Name,
                        SystemDisplayName = sysDisplay,
                        DistanceFromSol = DistSol,
                        LastVisitedAt = LastVisited,
                        BodyId = null,
                        BodyName = Name,
                        BodyDisplayName = sysDisplay,
                        BodySubType = "Notable Stellar Phenomena",
                        FirstDiscoveredByCmdr = false,
                        EstimatedValue = 0,
                        RarityScore = 92,
                        IsFreakOfNature = true,
                        Tags = ["✦ NOTABLE STELLAR PHENOMENA"]
                    };
                }
            }

            if (bestInSys is not null)
            {
                results.Add(bestInSys);
                if (results.Count >= Math.Max(1, limit))
                    break;
            }
        }

        return results;
    }
}
