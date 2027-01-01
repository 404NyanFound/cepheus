using System.Globalization;
using Cepheus.Core.Formatting;
using Cepheus.Core.Models;
using Microsoft.Data.Sqlite;

namespace Cepheus.Core.Data;

public sealed partial class CartographyDatabase
{
    private sealed record CartoResetRecord(DateTime TimestampUtc);
    private sealed record RawMaterialsBlob(DateTime UpdatedAt, List<RawMaterialItem> Raw);

    public static void RecordCartoSaleOrDeath(SqliteConnection conn, SqliteTransaction tx, DateTime timestampUtc)
    {
        var existing = ReadCartoReset(conn, tx);
        if (existing is null || timestampUtc.ToUniversalTime() > existing.Value)
        {
            SaveJsonBlob(conn, tx, "last_carto_reset_utc", new CartoResetRecord(timestampUtc.ToUniversalTime()));
        }
    }

    private static DateTime? ReadCartoReset(SqliteConnection conn, SqliteTransaction? tx = null)
    {
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = "SELECT ValueJson FROM AppSettings WHERE Key = 'last_carto_reset_utc';";
        var json = cmd.ExecuteScalar() as string;
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            return System.Text.Json.JsonSerializer.Deserialize<CartoResetRecord>(json, JsonOpts)?.TimestampUtc;
        }
        catch { return null; }
    }

    public static void SaveRawMaterialsInventory(SqliteConnection conn, SqliteTransaction tx, DateTime timestampUtc, List<RawMaterialItem> raw)
    {
        SaveJsonBlob(conn, tx, "raw_materials", new RawMaterialsBlob(timestampUtc.ToUniversalTime(), raw));
    }

    public static void InsertScreenshot(
        SqliteConnection conn,
        SqliteTransaction tx,
        DateTime timestampUtc,
        long? systemAddress,
        string systemName,
        string? bodyName,
        string rawFilePath,
        int width,
        int height)
    {
        if (string.IsNullOrWhiteSpace(rawFilePath)) return;
        var resolvedPath = ResolveEliteScreenshotPath(rawFilePath);

        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = """
            INSERT OR IGNORE INTO Screenshots (Timestamp, SystemAddress, SystemName, BodyName, FilePath, Width, Height)
            VALUES ($ts, $addr, $sys, $body, $path, $w, $h);
            """;
        cmd.Parameters.AddWithValue("$ts", timestampUtc.ToUniversalTime().ToString("O"));
        cmd.Parameters.AddWithValue("$addr", systemAddress.HasValue ? systemAddress.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$sys", systemName);
        cmd.Parameters.AddWithValue("$body", (object?)bodyName ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$path", resolvedPath);
        cmd.Parameters.AddWithValue("$w", width);
        cmd.Parameters.AddWithValue("$h", height);
        cmd.ExecuteNonQuery();
    }

    public static double? GetBodyGravityG(SqliteConnection conn, SqliteTransaction tx, long systemAddress, int bodyId)
    {
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = "SELECT SurfaceGravity, Landable FROM Bodies WHERE SystemAddress = $addr AND BodyId = $bid;";
        cmd.Parameters.AddWithValue("$addr", systemAddress);
        cmd.Parameters.AddWithValue("$bid", bodyId);
        using var r = cmd.ExecuteReader();
        if (r.Read() && !r.IsDBNull(0))
        {
            var g = r.GetDouble(0) / 9.80665;
            return g;
        }
        return null;
    }

    public UnsoldCartographicsSummary GetUnsoldCartographicsSummary()
    {
        using var conn = OpenConnection();
        var resetAt = ReadCartoReset(conn);
        var cutoff = resetAt?.ToString("O") ?? "1970-01-01T00:00:00.0000000Z";

        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT
                COUNT(DISTINCT s.SystemAddress),
                COALESCE(SUM((SELECT COUNT(*) FROM Bodies b WHERE b.SystemAddress = s.SystemAddress AND b.Category IN ('Star','Planet') AND b.Name != '')), 0),
                COALESCE(SUM((SELECT COUNT(*) FROM Bodies b WHERE b.SystemAddress = s.SystemAddress AND b.TerraformState IS NOT NULL AND b.TerraformState != '')), 0),
                COALESCE(SUM(s.TotalEstimatedValue), 0)
            FROM StarSystems s
            WHERE s.Visited = 1 AND s.LastVisitedAt > $cutoff;
            """;
        cmd.Parameters.AddWithValue("$cutoff", cutoff);

        using var r = cmd.ExecuteReader();
        r.Read();
        return new UnsoldCartographicsSummary
        {
            LastSaleOrDeathAt = resetAt,
            UnsoldSystemsCount = r.GetInt32(0),
            UnsoldBodiesCount = r.GetInt32(1),
            UnsoldTerraformablesCount = r.GetInt32(2),
            UnsoldEstimatedValue = r.GetInt64(3)
        };
    }

    public List<GalacticRecordEntry> GetGalacticRecords(bool uppercaseSuffixes = true)
    {
        var records = new List<GalacticRecordEntry>();
        using var conn = OpenConnection();

        void AddBodyRecord(string key, string title, string whereClause, string orderClause, Func<SqliteDataReader, (string val, string sub)> formatter)
        {
            using var cmd = conn.CreateCommand();
            cmd.CommandText = $"""
                SELECT b.SystemAddress, s.Name, b.BodyId, b.Name, b.SubType,
                       b.SurfaceTemperature, b.SurfaceGravity, b.Radius, b.Eccentricity,
                       b.OrbitalInclination, b.AgeMY, b.EstimatedCurrentValue, b.Mass,
                       b.AbsoluteMagnitude, b.RotationPeriod
                FROM Bodies b
                JOIN StarSystems s ON s.SystemAddress = b.SystemAddress
                WHERE {whereClause}
                ORDER BY {orderClause}
                LIMIT 1;
                """;
            using var r = cmd.ExecuteReader();
            if (!r.Read()) return;
            var sysAddr = r.GetInt64(0);
            var sysName = r.GetString(1);
            var bodyId = r.GetInt32(2);
            var bodyName = r.GetString(3);
            var (val, sub) = formatter(r);
            records.Add(new GalacticRecordEntry
            {
                Key = key,
                Title = title,
                ValueDisplay = val,
                Subtitle = sub,
                SystemAddress = sysAddr,
                SystemDisplayName = NameFormatter.FormatSystemName(sysName, uppercaseSuffixes),
                BodyId = bodyId,
                BodyDisplayName = NameFormatter.FormatFullBodyDisplayName(bodyName, sysName, uppercaseSuffixes)
            });
        }

        // Highest-value system
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "SELECT SystemAddress, Name, TotalEstimatedValue, BodyCount FROM StarSystems WHERE TotalEstimatedValue > 0 ORDER BY TotalEstimatedValue DESC LIMIT 1;";
            using var r = cmd.ExecuteReader();
            if (r.Read())
            {
                records.Add(new GalacticRecordEntry
                {
                    Key = "richest_system",
                    Title = "HIGHEST-VALUE SYSTEM",
                    ValueDisplay = $"{r.GetInt64(2):N0} cr",
                    Subtitle = $"{r.GetInt32(3)} orbital bodies",
                    SystemAddress = r.GetInt64(0),
                    SystemDisplayName = NameFormatter.FormatSystemName(r.GetString(1), uppercaseSuffixes)
                });
            }
        }

        // Farthest from Sol
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "SELECT SystemAddress, Name, X, Y, Z, (X*X + Y*Y + Z*Z) AS D2 FROM StarSystems WHERE Visited = 1 ORDER BY D2 DESC LIMIT 1;";
            using var r = cmd.ExecuteReader();
            if (r.Read())
            {
                var dist = Math.Sqrt(r.GetDouble(5));
                records.Add(new GalacticRecordEntry
                {
                    Key = "farthest_sol",
                    Title = "FARTHEST FROM SOL",
                    ValueDisplay = $"{dist:N1} Ly",
                    Subtitle = $"({r.GetDouble(2):F0}, {r.GetDouble(3):F0}, {r.GetDouble(4):F0})",
                    SystemAddress = r.GetInt64(0),
                    SystemDisplayName = NameFormatter.FormatSystemName(r.GetString(1), uppercaseSuffixes)
                });
            }
        }

        // Largest system (most bodies)
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT s.SystemAddress, s.Name, s.BodyCount,
                       (SELECT COUNT(*) FROM Bodies b WHERE b.SystemAddress = s.SystemAddress AND b.Category IN ('Star', 'Planet')) AS ScannedCount
                FROM StarSystems s
                WHERE s.Visited = 1 AND s.BodyCount > 0
                ORDER BY s.BodyCount DESC, ScannedCount DESC
                LIMIT 1;
                """;
            using var r = cmd.ExecuteReader();
            if (r.Read())
            {
                records.Add(new GalacticRecordEntry
                {
                    Key = "most_bodies",
                    Title = "LARGEST SYSTEM (MOST BODIES)",
                    ValueDisplay = $"{r.GetInt32(2)} bodies",
                    Subtitle = $"{r.GetInt32(3)} cataloged",
                    SystemAddress = r.GetInt64(0),
                    SystemDisplayName = NameFormatter.FormatSystemName(r.GetString(1), uppercaseSuffixes)
                });
            }
        }

        // Most stars / stellar sub-systems in a single system
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT s.SystemAddress, s.Name,
                       COUNT(*) AS StarCount,
                       (SELECT COUNT(*) FROM Bodies p WHERE p.SystemAddress = s.SystemAddress AND p.Category = 'Planet') AS PlanetCount
                FROM Bodies b
                JOIN StarSystems s ON s.SystemAddress = b.SystemAddress
                WHERE s.Visited = 1 AND b.Category = 'Star'
                GROUP BY s.SystemAddress
                HAVING StarCount > 0
                ORDER BY StarCount DESC, PlanetCount DESC
                LIMIT 1;
                """;
            using var r = cmd.ExecuteReader();
            if (r.Read())
            {
                var starCount = r.GetInt32(2);
                var planetCount = r.GetInt32(3);
                records.Add(new GalacticRecordEntry
                {
                    Key = "most_stars",
                    Title = "MOST STARS / SUB-SYSTEMS",
                    ValueDisplay = $"{starCount} {(starCount == 1 ? "star" : "stars")}",
                    Subtitle = $"{planetCount} {(planetCount == 1 ? "planet" : "planets")} cataloged",
                    SystemAddress = r.GetInt64(0),
                    SystemDisplayName = NameFormatter.FormatSystemName(r.GetString(1), uppercaseSuffixes)
                });
            }
        }

        // Most moons orbiting a single planet (counts direct moons + moon-pair barycenter moons)
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT p.SystemAddress, s.Name, p.BodyId, p.Name, p.SubType, COUNT(m.Id) AS MoonCount
                FROM Bodies p
                JOIN StarSystems s ON s.SystemAddress = p.SystemAddress
                JOIN Bodies m ON m.SystemAddress = p.SystemAddress
                             AND m.Category = 'Planet'
                             AND m.BodyId != p.BodyId
                             AND (
                                 m.ParentBodyId = p.BodyId
                                 OR m.ParentBodyId IN (
                                     SELECT bary.BodyId FROM Bodies bary
                                     WHERE bary.SystemAddress = p.SystemAddress
                                       AND bary.Category = 'Barycenter'
                                       AND bary.ParentBodyId = p.BodyId
                                 )
                             )
                WHERE p.Category = 'Planet'
                GROUP BY p.SystemAddress, p.BodyId
                HAVING MoonCount > 0
                ORDER BY MoonCount DESC, p.Radius DESC
                LIMIT 1;
                """;
            using var r = cmd.ExecuteReader();
            if (r.Read())
            {
                var sysAddr = r.GetInt64(0);
                var sysName = r.GetString(1);
                var bodyId = r.GetInt32(2);
                var bodyName = r.GetString(3);
                var sub = r.IsDBNull(4) ? "Planet" : r.GetString(4);
                var count = r.GetInt32(5);
                records.Add(new GalacticRecordEntry
                {
                    Key = "most_moons",
                    Title = "MOST MOONS (SINGLE WORLD)",
                    ValueDisplay = $"{count} moons",
                    Subtitle = sub,
                    SystemAddress = sysAddr,
                    SystemDisplayName = NameFormatter.FormatSystemName(sysName, uppercaseSuffixes),
                    BodyId = bodyId,
                    BodyDisplayName = NameFormatter.FormatFullBodyDisplayName(bodyName, sysName, uppercaseSuffixes)
                });
            }
        }

        AddBodyRecord("richest_body", "HIGHEST-VALUE BODY", "b.EstimatedCurrentValue > 0", "b.EstimatedCurrentValue DESC",
            r => ($"{r.GetInt64(11):N0} cr", r.IsDBNull(4) ? "" : r.GetString(4)));

        AddBodyRecord("highest_g_landable", "HIGHEST-G LANDABLE", "b.Category = 'Planet' AND b.Landable = 1 AND b.SurfaceGravity IS NOT NULL", "b.SurfaceGravity DESC",
            r => ($"{r.GetDouble(6) / 9.80665:F2} G", r.IsDBNull(4) ? "Landable" : r.GetString(4)));

        AddBodyRecord("hottest_planet", "HOTTEST PLANET", "b.Category = 'Planet' AND b.SurfaceTemperature IS NOT NULL", "b.SurfaceTemperature DESC",
            r => ($"{r.GetDouble(5):N0} K", r.IsDBNull(4) ? "" : r.GetString(4)));

        AddBodyRecord("coldest_planet", "COLDEST PLANET", "b.Category = 'Planet' AND b.SurfaceTemperature > 0", "b.SurfaceTemperature ASC",
            r => ($"{r.GetDouble(5):F1} K", r.IsDBNull(4) ? "" : r.GetString(4)));

        AddBodyRecord("largest_planet", "LARGEST PLANET RADIUS", "b.Category = 'Planet' AND b.Radius IS NOT NULL", "b.Radius DESC",
            r => ($"{r.GetDouble(7) / 1000:N0} km", r.IsDBNull(4) ? "" : r.GetString(4)));

        AddBodyRecord("smallest_planet", "SMALLEST LANDABLE WORLD", "b.Category = 'Planet' AND b.Landable = 1 AND b.Radius > 0", "b.Radius ASC",
            r => ($"{r.GetDouble(7) / 1000:N0} km", r.IsDBNull(4) ? "Landable" : r.GetString(4)));

        AddBodyRecord("most_eccentric", "MOST ECCENTRIC ORBIT", "b.Category = 'Planet' AND b.Eccentricity IS NOT NULL", "b.Eccentricity DESC",
            r => ($"e = {r.GetDouble(8):F4}", r.IsDBNull(4) ? "" : r.GetString(4)));

        AddBodyRecord("most_inclined", "MOST INCLINED ORBIT", "b.Category = 'Planet' AND b.OrbitalInclination IS NOT NULL", "ABS(b.OrbitalInclination) DESC",
            r => ($"{r.GetDouble(9):F1}°", r.IsDBNull(4) ? "" : r.GetString(4)));

        AddBodyRecord("oldest_star", "OLDEST STAR", "b.Category = 'Star' AND b.AgeMY IS NOT NULL", "b.AgeMY DESC",
            r => ($"{r.GetDouble(10):N0} MY", $"Class {(r.IsDBNull(4) ? "?" : r.GetString(4))}"));

        AddBodyRecord("youngest_star", "YOUNGEST STAR", "b.Category = 'Star' AND b.AgeMY > 0", "b.AgeMY ASC",
            r => ($"{r.GetDouble(10):N0} MY", $"Class {(r.IsDBNull(4) ? "?" : r.GetString(4))}"));

        AddBodyRecord("heaviest_star", "MOST MASSIVE STAR", "b.Category = 'Star' AND b.Mass IS NOT NULL", "b.Mass DESC",
            r => ($"{r.GetDouble(12):F2} M☉", $"Class {(r.IsDBNull(4) ? "?" : r.GetString(4))}"));

        AddBodyRecord("largest_star", "LARGEST STAR RADIUS", "b.Category = 'Star' AND b.Radius > 0", "b.Radius DESC",
            r =>
            {
                var rSol = r.GetDouble(7) / 696_340_000.0;
                var val = rSol >= 10 ? $"{rSol:N1} R☉" : $"{rSol:F2} R☉";
                return (val, $"Class {(r.IsDBNull(4) ? "?" : r.GetString(4))}");
            });

        AddBodyRecord("hottest_star", "HOTTEST STAR", "b.Category = 'Star' AND b.SurfaceTemperature > 0", "b.SurfaceTemperature DESC",
            r =>
            {
                var k = r.GetDouble(5);
                var val = k >= 1_000_000 ? $"{k / 1_000_000.0:F2}M K" : $"{k:N0} K";
                return (val, $"Class {(r.IsDBNull(4) ? "?" : r.GetString(4))}");
            });

        AddBodyRecord("brightest_star", "MOST LUMINOUS STAR", "b.Category = 'Star' AND b.AbsoluteMagnitude IS NOT NULL", "b.AbsoluteMagnitude ASC",
            r =>
            {
                var mag = r.GetDouble(13);
                var lumSol = Math.Pow(10.0, (4.83 - mag) / 2.5);
                var lumTxt = lumSol >= 1000 ? $"{lumSol:N0} L☉" : $"{lumSol:F1} L☉";
                return ($"{lumTxt} (Mv {mag:F2})", $"Class {(r.IsDBNull(4) ? "?" : r.GetString(4))}");
            });

        AddBodyRecord("fastest_spinning_star", "FASTEST-SPINNING STAR", "b.Category = 'Star' AND b.RotationPeriod IS NOT NULL AND ABS(b.RotationPeriod) > 0", "ABS(b.RotationPeriod) ASC",
            r =>
            {
                var sec = Math.Abs(r.GetDouble(14));
                var val = sec < 1.0 ? $"{sec * 1000.0:F1} ms"
                    : sec < 60.0 ? $"{sec:F2} s"
                    : sec < 3600.0 ? $"{sec / 60.0:F1} min"
                    : $"{sec / 3600.0:F1} hrs";
                return (val, $"Class {(r.IsDBNull(4) ? "?" : r.GetString(4))}");
            });

        return records;
    }

    public SurvivalMaterialsSummary GetSurvivalMaterialsSummary()
    {
        var blob = GetJsonBlob<RawMaterialsBlob>("raw_materials");
        var rawList = blob?.Raw ?? [];
        var counts = rawList.ToDictionary(m => m.Name.ToLowerInvariant(), m => m.Count);
        int Get(string k) => counts.TryGetValue(k, out var c) ? c : 0;

        static SynthesisRecipeReadiness Eval(string name, string tier, Dictionary<string, int> reqs, Func<string, int> get)
        {
            int craftable = int.MaxValue;
            var limiting = new List<string>();
            foreach (var (mat, need) in reqs)
            {
                var have = get(mat);
                var n = have / need;
                if (n < craftable) craftable = n;
                if (have < need * 3) limiting.Add($"{CultureInfo.InvariantCulture.TextInfo.ToTitleCase(mat)} ({have}/{need})");
            }
            return new SynthesisRecipeReadiness
            {
                Name = name,
                Tier = tier,
                CraftableCount = craftable == int.MaxValue ? 0 : craftable,
                LimitingMaterials = limiting
            };
        }

        var recipes = new List<SynthesisRecipeReadiness>
        {
            Eval("AFMU Refill", "Basic", new() { ["nickel"] = 2, ["zinc"] = 2, ["chromium"] = 2, ["vanadium"] = 3 }, Get),
            Eval("AFMU Refill", "Standard", new() { ["tin"] = 1, ["manganese"] = 2, ["vanadium"] = 6, ["molybdenum"] = 1, ["zinc"] = 4 }, Get),
            Eval("FSD Injection (+25%)", "Basic", new() { ["vanadium"] = 1, ["germanium"] = 1 }, Get),
            Eval("FSD Injection (+50%)", "Standard", new() { ["vanadium"] = 1, ["germanium"] = 1, ["cadmium"] = 2, ["niobium"] = 1 }, Get),
            Eval("FSD Injection (+100%)", "Premium", new() { ["arsenic"] = 1, ["niobium"] = 3, ["yttrium"] = 1, ["polonium"] = 1 }, Get),
            Eval("SRV Refuel", "Basic", new() { ["sulphur"] = 1, ["phosphorus"] = 1 }, Get),
            Eval("SRV Repair", "Basic", new() { ["iron"] = 2, ["nickel"] = 1 }, Get)
        };

        var critical = new[] { "polonium", "yttrium", "niobium", "arsenic", "cadmium", "germanium", "vanadium", "zinc", "chromium" };
        var lowCrit = critical.Where(c => Get(c) < 10).Select(c => CultureInfo.InvariantCulture.TextInfo.ToTitleCase(c)).ToList();

        return new SurvivalMaterialsSummary
        {
            UpdatedAt = blob?.UpdatedAt,
            RawMaterials = [.. rawList.OrderByDescending(m => m.Count)],
            SynthesisRecipes = recipes,
            LowCriticalMaterials = lowCrit
        };
    }

    public List<ScreenshotRecord> GetScreenshots(bool uppercaseSuffixes = true, long? systemAddress = null, int limit = 120)
    {
        var list = new List<ScreenshotRecord>();
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = systemAddress.HasValue
            ? "SELECT Id, Timestamp, SystemAddress, SystemName, BodyName, FilePath, Width, Height FROM Screenshots WHERE SystemAddress = $addr ORDER BY Timestamp DESC LIMIT $lim;"
            : "SELECT Id, Timestamp, SystemAddress, SystemName, BodyName, FilePath, Width, Height FROM Screenshots ORDER BY Timestamp DESC LIMIT $lim;";
        if (systemAddress.HasValue) cmd.Parameters.AddWithValue("$addr", systemAddress.Value);
        cmd.Parameters.AddWithValue("$lim", limit);

        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            var sysName = r.GetString(3);
            var fp = r.GetString(5);
            list.Add(new ScreenshotRecord
            {
                Id = r.GetInt64(0),
                Timestamp = ParseIso(r, 1) ?? DateTime.UtcNow,
                SystemAddress = r.IsDBNull(2) ? null : r.GetInt64(2),
                SystemName = sysName,
                SystemDisplayName = NameFormatter.FormatSystemName(sysName, uppercaseSuffixes),
                BodyName = r.IsDBNull(4) ? null : r.GetString(4),
                FilePath = fp,
                Width = r.GetInt32(6),
                Height = r.GetInt32(7),
                FileExists = File.Exists(fp)
            });
        }
        return list;
    }

    public string? GetScreenshotPathById(long id)
    {
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT FilePath FROM Screenshots WHERE Id = $id;";
        cmd.Parameters.AddWithValue("$id", id);
        return cmd.ExecuteScalar() as string;
    }

    public List<ExpeditionRecord> GetExpeditions()
    {
        var list = new List<ExpeditionRecord>();
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT Id, Name, StartedAt, EndedAt, Notes FROM Expeditions ORDER BY StartedAt DESC, Id DESC;";
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            var start = ParseIso(r, 2) ?? DateTime.UtcNow;
            var end = ParseIso(r, 3);
            var exp = new ExpeditionRecord
            {
                Id = r.GetInt64(0),
                Name = r.GetString(1),
                StartedAt = start,
                EndedAt = end,
                Notes = r.GetString(4)
            };

            using var sc = conn.CreateCommand();
            sc.CommandText = """
                SELECT COUNT(*), COUNT(DISTINCT j.SystemAddress), COALESCE(SUM(j.JumpDist), 0)
                FROM JumpHistory j
                WHERE j.Timestamp >= $s AND ($e IS NULL OR j.Timestamp <= $e);
                """;
            sc.Parameters.AddWithValue("$s", start.ToString("O"));
            sc.Parameters.AddWithValue("$e", end.HasValue ? end.Value.ToString("O") : DBNull.Value);
            using var sr = sc.ExecuteReader();
            if (sr.Read())
            {
                exp.JumpCount = sr.GetInt32(0);
                exp.SystemsCount = sr.GetInt32(1);
                exp.TotalDistanceLy = sr.GetDouble(2);
            }

            using var vc = conn.CreateCommand();
            vc.CommandText = """
                SELECT COALESCE(SUM(s.TotalEstimatedValue), 0),
                       COALESCE(SUM((SELECT COUNT(*) FROM Bodies b WHERE b.SystemAddress = s.SystemAddress AND b.TerraformState IS NOT NULL AND b.TerraformState != '')), 0)
                FROM StarSystems s
                WHERE s.SystemAddress IN (
                    SELECT DISTINCT SystemAddress FROM JumpHistory WHERE Timestamp >= $s AND ($e IS NULL OR Timestamp <= $e)
                );
                """;
            vc.Parameters.AddWithValue("$s", start.ToString("O"));
            vc.Parameters.AddWithValue("$e", end.HasValue ? end.Value.ToString("O") : DBNull.Value);
            using var vr = vc.ExecuteReader();
            if (vr.Read())
            {
                exp.EstimatedValue = vr.GetInt64(0);
                exp.TerraformablesFound = vr.GetInt32(1);
            }

            list.Add(exp);
        }

        // Assign chronological 1-based expedition numbers (earliest StartedAt = EXP-01)
        var chronological = list.OrderBy(e => e.StartedAt).ThenBy(e => e.Id).ToList();
        for (var i = 0; i < chronological.Count; i++)
        {
            chronological[i].ExpeditionNumber = i + 1;
        }

        // Always append the lifetime "Full Career Archive" summary whenever jump history exists
        using var all = conn.CreateCommand();
        all.CommandText = "SELECT MIN(Timestamp), MAX(Timestamp), COUNT(*), COUNT(DISTINCT SystemAddress), COALESCE(SUM(JumpDist), 0) FROM JumpHistory;";
        using var ar = all.ExecuteReader();
        if (ar.Read() && ar.GetInt32(2) > 0)
        {
            var st = GetStats();
            list.Add(new ExpeditionRecord
            {
                Id = 0,
                ExpeditionNumber = 0,
                IsCareerSummary = true,
                Name = "Cepheid Horizon — Full Career Archive",
                StartedAt = ParseIso(ar, 0) ?? DateTime.UtcNow,
                EndedAt = null,
                Notes = "Automatically computed across all imported commander jump logs.",
                JumpCount = ar.GetInt32(2),
                SystemsCount = ar.GetInt32(3),
                TotalDistanceLy = ar.GetDouble(4),
                TerraformablesFound = st.TotalTerraformables,
                EstimatedValue = st.TotalEstimatedValue
            });
        }

        return list;
    }

    public async Task<long> CreateExpeditionAsync(
        string name,
        DateTime startedAt,
        DateTime? endedAt,
        string notes,
        bool closeActiveExpeditions = true,
        CancellationToken ct = default)
    {
        var startUtc = startedAt.ToUniversalTime();
        DateTime? endUtc = endedAt.HasValue
            ? (endedAt.Value.ToUniversalTime() < startUtc ? startUtc : endedAt.Value.ToUniversalTime())
            : null;

        long id = 0;
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            if (closeActiveExpeditions && !endUtc.HasValue)
            {
                var closeAt = startUtc.AddSeconds(-1);
                using var openCmd = conn.CreateCommand();
                openCmd.Transaction = tx;
                openCmd.CommandText = "SELECT Id, StartedAt FROM Expeditions WHERE EndedAt IS NULL;";
                var toClose = new List<(long OpenId, DateTime CloseTimestamp)>();
                using (var r = openCmd.ExecuteReader())
                {
                    while (r.Read())
                    {
                        var openId = r.GetInt64(0);
                        var openStart = ParseIso(r, 1) ?? closeAt;
                        toClose.Add((openId, closeAt < openStart ? openStart : closeAt));
                    }
                }

                foreach (var (openId, closeTs) in toClose)
                {
                    using var upd = conn.CreateCommand();
                    upd.Transaction = tx;
                    upd.CommandText = "UPDATE Expeditions SET EndedAt = $end WHERE Id = $id;";
                    upd.Parameters.AddWithValue("$end", closeTs.ToString("O"));
                    upd.Parameters.AddWithValue("$id", openId);
                    upd.ExecuteNonQuery();
                }
            }

            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = """
                INSERT INTO Expeditions (Name, StartedAt, EndedAt, Notes)
                VALUES ($n, $s, $e, $notes);
                SELECT last_insert_rowid();
                """;
            cmd.Parameters.AddWithValue("$n", name);
            cmd.Parameters.AddWithValue("$s", startUtc.ToString("O"));
            cmd.Parameters.AddWithValue("$e", endUtc.HasValue ? endUtc.Value.ToString("O") : DBNull.Value);
            cmd.Parameters.AddWithValue("$notes", notes ?? string.Empty);
            id = (long)cmd.ExecuteScalar()!;
        }, ct);
        return id;
    }

    public async Task<bool> UpdateExpeditionAsync(
        long id,
        string name,
        DateTime startedAt,
        DateTime? endedAt,
        string notes,
        CancellationToken ct = default)
    {
        if (id <= 0 || string.IsNullOrWhiteSpace(name)) return false;
        var startUtc = startedAt.ToUniversalTime();
        DateTime? endUtc = endedAt.HasValue
            ? (endedAt.Value.ToUniversalTime() < startUtc ? startUtc : endedAt.Value.ToUniversalTime())
            : null;

        var updated = false;
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = """
                UPDATE Expeditions
                SET Name = $n, StartedAt = $s, EndedAt = $e, Notes = $notes
                WHERE Id = $id;
                """;
            cmd.Parameters.AddWithValue("$id", id);
            cmd.Parameters.AddWithValue("$n", name.Trim());
            cmd.Parameters.AddWithValue("$s", startUtc.ToString("O"));
            cmd.Parameters.AddWithValue("$e", endUtc.HasValue ? endUtc.Value.ToString("O") : DBNull.Value);
            cmd.Parameters.AddWithValue("$notes", (notes ?? string.Empty).Trim());
            updated = cmd.ExecuteNonQuery() > 0;
        }, ct);
        return updated;
    }

    public async Task DeleteExpeditionAsync(long id, CancellationToken ct = default)
    {
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "DELETE FROM Expeditions WHERE Id = $id;";
            cmd.Parameters.AddWithValue("$id", id);
            cmd.ExecuteNonQuery();
        }, ct);
    }

    public List<MissionWaypointRecord> GetMissionWaypoints(bool uppercaseSuffixes = true)
    {
        var list = new List<MissionWaypointRecord>();
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT Id, SystemName, SystemAddress, X, Y, Z, SuggestedBy, Notes, Status, CreatedAtUtc, VisitedAtUtc
            FROM MissionWaypoints
            ORDER BY
                CASE Status WHEN 'Accepted' THEN 0 WHEN 'Pending' THEN 1 ELSE 2 END ASC,
                CreatedAtUtc ASC;
            """;
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            var rawName = r.GetString(1);
            list.Add(new MissionWaypointRecord
            {
                Id = r.GetInt64(0),
                SystemName = rawName,
                DisplayName = NameFormatter.FormatSystemName(rawName, uppercaseSuffixes),
                SystemAddress = r.IsDBNull(2) ? null : r.GetInt64(2),
                X = r.IsDBNull(3) ? null : r.GetDouble(3),
                Y = r.IsDBNull(4) ? null : r.GetDouble(4),
                Z = r.IsDBNull(5) ? null : r.GetDouble(5),
                SuggestedBy = r.GetString(6),
                Notes = r.GetString(7),
                Status = r.GetString(8),
                CreatedAtUtc = ParseIso(r, 9) ?? DateTime.UtcNow,
                VisitedAtUtc = ParseIso(r, 10)
            });
        }
        return list;
    }

    public async Task<(bool Added, string Message, long Id)> AddMissionWaypointAsync(
        string systemName,
        string suggestedBy,
        string? notes,
        string status = "Pending",
        long? systemAddress = null,
        double? x = null,
        double? y = null,
        double? z = null,
        CancellationToken ct = default)
    {
        var cleanName = (systemName ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(cleanName))
            return (false, "System name is required.", 0);

        var cleanStatus = status is "Accepted" or "Visited" ? status : "Pending";
        var cleanUser = string.IsNullOrWhiteSpace(suggestedBy) ? "CMDR" : suggestedBy.Trim();
        var cleanNotes = (notes ?? string.Empty).Trim();
        if (cleanNotes.Length > 200) cleanNotes = cleanNotes[..200];

        bool added = false;
        string msg = "";
        long id = 0;

        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            // Prevent duplicate Pending/Accepted entries for the same system
            using (var dup = conn.CreateCommand())
            {
                dup.Transaction = tx;
                dup.CommandText = "SELECT Id, Status FROM MissionWaypoints WHERE SystemName = $name COLLATE NOCASE AND Status IN ('Pending', 'Accepted') LIMIT 1;";
                dup.Parameters.AddWithValue("$name", cleanName);
                using var dr = dup.ExecuteReader();
                if (dr.Read())
                {
                    id = dr.GetInt64(0);
                    var existingStatus = dr.GetString(1);
                    msg = $"\"{cleanName}\" is already in the mission queue ({existingStatus}).";
                    return;
                }
            }

            // Cap Pending viewer suggestions at 10 to prevent chat spam
            if (cleanStatus == "Pending")
            {
                using var cnt = conn.CreateCommand();
                cnt.Transaction = tx;
                cnt.CommandText = "SELECT COUNT(*) FROM MissionWaypoints WHERE Status = 'Pending';";
                var pendingCount = Convert.ToInt32(cnt.ExecuteScalar() ?? 0);
                if (pendingCount >= 10)
                {
                    msg = "Pending viewer waypoint queue is full (10/10) — wait for the CMDR to review existing nominations!";
                    return;
                }
            }

            // Enrich coordinates & canonical name from StarSystems if already known locally
            if (!systemAddress.HasValue || !x.HasValue)
            {
                using var lk = conn.CreateCommand();
                lk.Transaction = tx;
                lk.CommandText = "SELECT SystemAddress, Name, X, Y, Z FROM StarSystems WHERE Name = $name COLLATE NOCASE LIMIT 1;";
                lk.Parameters.AddWithValue("$name", cleanName);
                using var lr = lk.ExecuteReader();
                if (lr.Read())
                {
                    systemAddress ??= lr.GetInt64(0);
                    cleanName = lr.GetString(1);
                    x ??= lr.GetDouble(2);
                    y ??= lr.GetDouble(3);
                    z ??= lr.GetDouble(4);
                }
            }

            using var ins = conn.CreateCommand();
            ins.Transaction = tx;
            ins.CommandText = """
                INSERT INTO MissionWaypoints (SystemName, SystemAddress, X, Y, Z, SuggestedBy, Notes, Status, CreatedAtUtc)
                VALUES ($name, $addr, $x, $y, $z, $by, $notes, $status, $ts);
                SELECT last_insert_rowid();
                """;
            ins.Parameters.AddWithValue("$name", cleanName);
            ins.Parameters.AddWithValue("$addr", systemAddress.HasValue ? systemAddress.Value : DBNull.Value);
            ins.Parameters.AddWithValue("$x", x.HasValue ? x.Value : DBNull.Value);
            ins.Parameters.AddWithValue("$y", y.HasValue ? y.Value : DBNull.Value);
            ins.Parameters.AddWithValue("$z", z.HasValue ? z.Value : DBNull.Value);
            ins.Parameters.AddWithValue("$by", cleanUser);
            ins.Parameters.AddWithValue("$notes", cleanNotes);
            ins.Parameters.AddWithValue("$status", cleanStatus);
            ins.Parameters.AddWithValue("$ts", DateTime.UtcNow.ToString("O"));
            id = (long)ins.ExecuteScalar()!;
            added = true;
            msg = cleanStatus == "Accepted"
                ? $"Added \"{cleanName}\" to active mission waypoints."
                : $"Nominated \"{cleanName}\" to the CMDR's pending waypoint queue!";
        }, ct);

        return (added, msg, id);
    }

    public async Task UpdateMissionWaypointStatusAsync(long id, string status, CancellationToken ct = default)
    {
        var clean = status is "Accepted" or "Visited" or "Pending" ? status : "Pending";
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = """
                UPDATE MissionWaypoints
                SET Status = $st,
                    VisitedAtUtc = CASE WHEN $st = 'Visited' THEN COALESCE(VisitedAtUtc, $now) ELSE NULL END
                WHERE Id = $id;
                """;
            cmd.Parameters.AddWithValue("$st", clean);
            cmd.Parameters.AddWithValue("$now", DateTime.UtcNow.ToString("O"));
            cmd.Parameters.AddWithValue("$id", id);
            cmd.ExecuteNonQuery();
        }, ct);
    }

    public async Task DeleteMissionWaypointAsync(long id, CancellationToken ct = default)
    {
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "DELETE FROM MissionWaypoints WHERE Id = $id;";
            cmd.Parameters.AddWithValue("$id", id);
            cmd.ExecuteNonQuery();
        }, ct);
    }

    public async Task<bool> MarkMissionWaypointVisitedAsync(string? systemName, long? systemAddress, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(systemName) && !systemAddress.HasValue) return false;
        int affected = 0;
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = """
                UPDATE MissionWaypoints
                SET Status = 'Visited', VisitedAtUtc = $now
                WHERE Status IN ('Accepted', 'Pending')
                  AND (
                    ($addr IS NOT NULL AND SystemAddress = $addr)
                    OR ($name != '' AND SystemName = $name COLLATE NOCASE)
                  );
                """;
            cmd.Parameters.AddWithValue("$now", DateTime.UtcNow.ToString("O"));
            cmd.Parameters.AddWithValue("$addr", systemAddress.HasValue ? systemAddress.Value : DBNull.Value);
            cmd.Parameters.AddWithValue("$name", systemName?.Trim() ?? string.Empty);
            affected = cmd.ExecuteNonQuery();
        }, ct);
        return affected > 0;
    }

    public const int MaxCachedAnchors = 100;

    public List<(string Name, double X, double Y, double Z)> GetLockedAnchorSystems(int limit = MaxCachedAnchors)
    {
        var list = new List<(string, double, double, double)>();
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT Name, X, Y, Z FROM (
                SELECT Name, X, Y, Z, 0 AS Ord FROM EdsmAnchors WHERE ConfirmedLocked = 1
                UNION
                SELECT s.Name, s.X, s.Y, s.Z, 1 AS Ord
                FROM StarSystems s
                JOIN EdsmCache e ON e.SystemName = s.Name COLLATE NOCASE
                WHERE e.CoordsLocked = 1
            )
            ORDER BY Ord ASC
            LIMIT $lim;
            """;
        cmd.Parameters.AddWithValue("$lim", limit);
        using var r = cmd.ExecuteReader();
        while (r.Read())
            list.Add((r.GetString(0), r.GetDouble(1), r.GetDouble(2), r.GetDouble(3)));
        return list;
    }

    public List<EdsmAnchorRecord> GetEdsmAnchors(bool uppercaseSuffixes = true)
    {
        var list = new List<EdsmAnchorRecord>();
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT Name, SystemAddress, X, Y, Z, SourceRegion, IsCanonical, FetchedAtUtc, ConfirmedLocked, LastVerifiedAtUtc
            FROM EdsmAnchors
            WHERE ConfirmedLocked = 1
            ORDER BY IsCanonical DESC, FetchedAtUtc DESC;
            """;
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            var rawName = r.GetString(0);
            list.Add(new EdsmAnchorRecord
            {
                Name = rawName,
                DisplayName = NameFormatter.FormatSystemName(rawName, uppercaseSuffixes),
                SystemAddress = r.IsDBNull(1) ? null : r.GetInt64(1),
                X = r.GetDouble(2),
                Y = r.GetDouble(3),
                Z = r.GetDouble(4),
                SourceRegion = r.GetString(5),
                IsCanonical = r.GetInt32(6) == 1,
                FetchedAtUtc = ParseIso(r, 7) ?? DateTime.UtcNow,
                ConfirmedLocked = r.GetInt32(8) == 1,
                LastVerifiedAtUtc = ParseIso(r, 9)
            });
        }
        return list;
    }

    public async Task<int> UpsertEdsmAnchorsAsync(IEnumerable<EdsmAnchorRecord> anchors, CancellationToken ct = default)
    {
        int added = 0;
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            foreach (var a in anchors)
            {
                if (string.IsNullOrWhiteSpace(a.Name)) continue;
                using var cmd = conn.CreateCommand();
                cmd.Transaction = tx;
                cmd.CommandText = """
                    INSERT INTO EdsmAnchors (Name, SystemAddress, X, Y, Z, SourceRegion, IsCanonical, FetchedAtUtc, ConfirmedLocked, LastVerifiedAtUtc)
                    VALUES ($name, $addr, $x, $y, $z, $region, $canon, $now, $locked, $ver)
                    ON CONFLICT(Name) DO UPDATE SET
                        SystemAddress = COALESCE(excluded.SystemAddress, EdsmAnchors.SystemAddress),
                        X = excluded.X,
                        Y = excluded.Y,
                        Z = excluded.Z,
                        FetchedAtUtc = excluded.FetchedAtUtc,
                        ConfirmedLocked = excluded.ConfirmedLocked,
                        LastVerifiedAtUtc = COALESCE(excluded.LastVerifiedAtUtc, EdsmAnchors.LastVerifiedAtUtc);
                    """;
                cmd.Parameters.AddWithValue("$name", a.Name);
                cmd.Parameters.AddWithValue("$addr", a.SystemAddress.HasValue ? a.SystemAddress.Value : DBNull.Value);
                cmd.Parameters.AddWithValue("$x", a.X);
                cmd.Parameters.AddWithValue("$y", a.Y);
                cmd.Parameters.AddWithValue("$z", a.Z);
                cmd.Parameters.AddWithValue("$region", string.IsNullOrWhiteSpace(a.SourceRegion) ? "EDSM Verified" : a.SourceRegion);
                cmd.Parameters.AddWithValue("$canon", a.IsCanonical ? 1 : 0);
                cmd.Parameters.AddWithValue("$now", DateTime.UtcNow.ToString("O"));
                cmd.Parameters.AddWithValue("$locked", a.ConfirmedLocked ? 1 : 0);
                cmd.Parameters.AddWithValue("$ver", a.LastVerifiedAtUtc.HasValue ? a.LastVerifiedAtUtc.Value.ToUniversalTime().ToString("O") : DBNull.Value);
                added += cmd.ExecuteNonQuery();
            }

            // Strictly enforce the 100-anchor cap using spatially scattered farthest-point pruning
            PruneEdsmAnchorsToCapInternal(conn, tx, MaxCachedAnchors);
        }, ct);
        return added;
    }

    /// <summary>
    /// Enforces a hard cap on EdsmAnchors (default 100 total, preserving canonical anchors)
    /// by selecting the most widely scattered 3D galactic subset via randomized farthest-point sampling.
    /// </summary>
    private static void PruneEdsmAnchorsToCapInternal(SqliteConnection conn, SqliteTransaction? tx, int maxTotal)
    {
        var canonical = new List<(string Name, double X, double Y, double Z)>();
        var dynamic = new List<(string Name, double X, double Y, double Z)>();

        using (var read = conn.CreateCommand())
        {
            read.Transaction = tx;
            read.CommandText = "SELECT Name, X, Y, Z, IsCanonical FROM EdsmAnchors;";
            using var r = read.ExecuteReader();
            while (r.Read())
            {
                var item = (r.GetString(0), r.GetDouble(1), r.GetDouble(2), r.GetDouble(3));
                if (r.GetInt32(4) == 1) canonical.Add(item);
                else dynamic.Add(item);
            }
        }

        int maxDynamic = Math.Max(0, maxTotal - canonical.Count);
        if (dynamic.Count <= maxDynamic) return;

        // Randomized farthest-point sampling in 3D galactic space so retained anchors scatter across the Milky Way
        var kept = new List<(string Name, double X, double Y, double Z)>(maxTotal);
        kept.AddRange(canonical);
        var remaining = dynamic.OrderBy(_ => Random.Shared.Next()).ToList();

        // Seed with one random dynamic anchor if canonical list were ever empty
        if (kept.Count == 0 && remaining.Count > 0)
        {
            kept.Add(remaining[0]);
            remaining.RemoveAt(0);
        }

        while (kept.Count < maxTotal && remaining.Count > 0)
        {
            int bestIdx = 0;
            double bestScore = -1;
            for (int i = 0; i < remaining.Count; i++)
            {
                var (Name, X, Y, Z) = remaining[i];
                double minDistSq = double.MaxValue;
                for (int j = 0; j < kept.Count; j++)
                {
                    var k = kept[j];
                    double dx = X - k.X;
                    double dy = Y - k.Y;
                    double dz = Z - k.Z;
                    double d2 = dx * dx + dy * dy + dz * dz;
                    if (d2 < minDistSq) minDistSq = d2;
                }
                // Slight random jitter (±15%) keeps selection organic & purely random while maximizing spread
                double score = minDistSq * (0.85 + Random.Shared.NextDouble() * 0.30);
                if (score > bestScore)
                {
                    bestScore = score;
                    bestIdx = i;
                }
            }
            kept.Add(remaining[bestIdx]);
            remaining.RemoveAt(bestIdx);
        }

        // Delete excess dynamic anchors beyond the cap
        foreach (var (Name, X, Y, Z) in remaining)
        {
            using var del = conn.CreateCommand();
            del.Transaction = tx;
            del.CommandText = "DELETE FROM EdsmAnchors WHERE Name = $name COLLATE NOCASE AND IsCanonical = 0;";
            del.Parameters.AddWithValue("$name", Name);
            del.ExecuteNonQuery();
        }
    }

    public async Task UpdateAnchorVerificationStatusAsync(
        IEnumerable<(string Name, bool ConfirmedLocked, double? X, double? Y, double? Z)> updates,
        CancellationToken ct = default)
    {
        var list = updates.ToList();
        if (list.Count == 0) return;
        var now = DateTime.UtcNow.ToString("O");
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            foreach (var (Name, ConfirmedLocked, X, Y, Z) in list)
            {
                using var cmd = conn.CreateCommand();
                cmd.Transaction = tx;
                cmd.CommandText = """
                    UPDATE EdsmAnchors SET
                        ConfirmedLocked = $locked,
                        LastVerifiedAtUtc = $now,
                        X = COALESCE($x, X),
                        Y = COALESCE($y, Y),
                        Z = COALESCE($z, Z)
                    WHERE Name = $name COLLATE NOCASE AND IsCanonical = 0;
                    """;
                cmd.Parameters.AddWithValue("$name", Name);
                cmd.Parameters.AddWithValue("$locked", ConfirmedLocked ? 1 : 0);
                cmd.Parameters.AddWithValue("$now", now);
                cmd.Parameters.AddWithValue("$x", X.HasValue ? X.Value : DBNull.Value);
                cmd.Parameters.AddWithValue("$y", Y.HasValue ? Y.Value : DBNull.Value);
                cmd.Parameters.AddWithValue("$z", Z.HasValue ? Z.Value : DBNull.Value);
                cmd.ExecuteNonQuery();
            }
        }, ct);
    }

    public async Task ClearDynamicEdsmAnchorsAsync(CancellationToken ct = default)
    {
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "DELETE FROM EdsmAnchors WHERE IsCanonical = 0;";
            cmd.ExecuteNonQuery();
        }, ct);
    }

    public async Task SetEdsmTrilaterationStateAsync(
        string systemName,
        bool needsMoreAnchors,
        bool? coordsLocked = null,
        bool? locallyTrilaterated = null,
        long? systemAddress = null,
        bool markKnownOnEdsm = false,
        int? anchorCount = null,
        CancellationToken ct = default)
    {
        bool known = markKnownOnEdsm || coordsLocked == true || locallyTrilaterated == true;
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = """
                INSERT INTO EdsmCache (SystemName, SystemAddress, IsKnownOnEdsm, CoordsLocked, LocallyTrilaterated, TrilaterationAnchorCount, NeedsMoreAnchors, CheckedAtUtc)
                VALUES ($name, $addr, $known, $locked, COALESCE($local, 0), $anchors, $needs, $now)
                ON CONFLICT(SystemName) DO UPDATE SET
                    SystemAddress = COALESCE(excluded.SystemAddress, EdsmCache.SystemAddress),
                    IsKnownOnEdsm = CASE WHEN $known = 1 THEN 1 ELSE EdsmCache.IsKnownOnEdsm END,
                    NeedsMoreAnchors = $needs,
                    CoordsLocked = COALESCE($locked, EdsmCache.CoordsLocked),
                    LocallyTrilaterated = COALESCE($local, EdsmCache.LocallyTrilaterated),
                    TrilaterationAnchorCount = COALESCE($anchors, EdsmCache.TrilaterationAnchorCount),
                    CheckedAtUtc = $now;
                """;
            cmd.Parameters.AddWithValue("$name", systemName);
            cmd.Parameters.AddWithValue("$addr", systemAddress.HasValue ? systemAddress.Value : DBNull.Value);
            cmd.Parameters.AddWithValue("$known", known ? 1 : 0);
            cmd.Parameters.AddWithValue("$needs", needsMoreAnchors ? 1 : 0);
            cmd.Parameters.AddWithValue("$locked", coordsLocked.HasValue ? (coordsLocked.Value ? 1 : 0) : DBNull.Value);
            cmd.Parameters.AddWithValue("$local", locallyTrilaterated.HasValue ? (locallyTrilaterated.Value ? 1 : 0) : DBNull.Value);
            cmd.Parameters.AddWithValue("$anchors", anchorCount.HasValue && anchorCount.Value > 0 ? anchorCount.Value : DBNull.Value);
            cmd.Parameters.AddWithValue("$now", DateTime.UtcNow.ToString("O"));
            cmd.ExecuteNonQuery();
        }, ct);
    }

    public ArchiveIntegrityReport RunArchiveIntegrityCheck(bool uppercaseSuffixes = true)
    {
        string pragmaResult = "ok";
        using (var conn = OpenConnection())
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "PRAGMA quick_check;";
            pragmaResult = (cmd.ExecuteScalar() as string) ?? "ok";
        }

        var systems = GetGalaxySystems(uppercaseSuffixes);
        int complete = 0;
        int incomplete = 0;
        int missingCoords = 0;
        int uncheckedEdsm = 0;

        foreach (var s in systems)
        {
            bool isComplete = s.AllBodiesFound || (s.BodyCount > 0 && s.ScannedBodyCount >= s.BodyCount);
            if (isComplete) complete++;
            else incomplete++;

            if (Math.Abs(s.X) < 0.0001 && Math.Abs(s.Y) < 0.0001 && Math.Abs(s.Z) < 0.0001 &&
                !s.Name.Equals("Sol", StringComparison.OrdinalIgnoreCase))
            {
                missingCoords++;
            }

            if (s.EdsmKnown is null) uncheckedEdsm++;
        }

        bool dbOk = string.Equals(pragmaResult, "ok", StringComparison.OrdinalIgnoreCase);
        var summary = dbOk
            ? $"SQLite OK · {systems.Count} systems ({complete} complete, {incomplete} incomplete{(missingCoords > 0 ? $", {missingCoords} missing coords" : "")})"
            : $"SQLite check warning: {pragmaResult}";

        return new ArchiveIntegrityReport
        {
            Checked = true,
            DatabaseOk = dbOk,
            PragmaStatus = pragmaResult,
            TotalSystems = systems.Count,
            CompleteSystems = complete,
            IncompleteSystems = incomplete,
            MissingCoordsSystems = missingCoords,
            UncheckedEdsmSystems = uncheckedEdsm,
            Summary = summary,
            CheckedAtUtc = DateTime.UtcNow
        };
    }

    public HashSet<string> GetCachedLockedSystemNames()
    {
        var set = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT SystemName FROM EdsmCache WHERE CoordsLocked = 1;";
        using var r = cmd.ExecuteReader();
        while (r.Read())
            set.Add(r.GetString(0));
        return set;
    }

    public async Task<(string FilePath, long SizeBytes)> CreateOnlineBackupAsync(string backupDirectory, CancellationToken ct = default)
    {
        Directory.CreateDirectory(backupDirectory);
        var fileName = $"Cepheus-Backup-{DateTime.Now:yyyyMMdd-HHmmss}.db";
        var destPath = Path.Combine(backupDirectory, fileName);
        var len = await CreateOnlineBackupToFileAsync(destPath, ct);
        return (destPath, len);
    }

    public async Task<long> CreateOnlineBackupToFileAsync(string destPath, CancellationToken ct = default)
    {
        var dir = Path.GetDirectoryName(destPath);
        if (!string.IsNullOrWhiteSpace(dir))
            Directory.CreateDirectory(dir);

        if (File.Exists(destPath))
            File.Delete(destPath);

        await _writeLock.WaitAsync(ct);
        try
        {
            using var conn = OpenConnection();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "VACUUM INTO $dest;";
            cmd.Parameters.AddWithValue("$dest", destPath);
            cmd.ExecuteNonQuery();
        }
        finally
        {
            _writeLock.Release();
        }

        return new FileInfo(destPath).Length;
    }

    /// <summary>
    /// Updates stored CartoSnapshots.FilePath entries inside a migrated database copy
    /// so Atlas viewing, Discord re-posting, and deletion all point cleanly to the new Snapshots folder.
    /// </summary>
    public static int RewriteSnapshotPathsInFile(string targetDbPath, string newSnapshotsDir)
    {
        if (!File.Exists(targetDbPath)) return 0;
        using var conn = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={targetDbPath};Pooling=False");
        conn.Open();
        using var tx = conn.BeginTransaction();
        var updates = new List<(long Id, string NewPath)>();
        using (var sel = conn.CreateCommand())
        {
            sel.Transaction = tx;
            sel.CommandText = "SELECT Id, FilePath FROM CartoSnapshots WHERE FilePath IS NOT NULL AND FilePath != '';";
            using var r = sel.ExecuteReader();
            while (r.Read())
            {
                var id = r.GetInt64(0);
                var oldPath = r.GetString(1);
                var fileName = Path.GetFileName(oldPath);
                if (!string.IsNullOrWhiteSpace(fileName))
                    updates.Add((id, Path.Combine(newSnapshotsDir, fileName)));
            }
        }
        using (var upd = conn.CreateCommand())
        {
            upd.Transaction = tx;
            upd.CommandText = "UPDATE CartoSnapshots SET FilePath = $p WHERE Id = $id;";
            var pPath = upd.Parameters.Add("$p", Microsoft.Data.Sqlite.SqliteType.Text);
            var pId = upd.Parameters.Add("$id", Microsoft.Data.Sqlite.SqliteType.Integer);
            foreach (var (id, newPath) in updates)
            {
                pPath.Value = newPath;
                pId.Value = id;
                upd.ExecuteNonQuery();
            }
        }
        tx.Commit();
        return updates.Count;
    }

    public string ExportDiscoveriesCsv(bool uppercaseSuffixes = true)
    {
        var sb = new System.Text.StringBuilder();
        sb.AppendLine("SystemName,SystemAddress,X,Y,Z,DistanceFromSolLy,Visited,BodiesScanned,TotalBodies,Terraformables,FirstDiscovery,EdsmKnown,EdsmCoordsLocked,EdsmId,EstimatedValueCr,FirstVisitedUtc,LastVisitedUtc,Notes");
        static string Esc(string? s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            if (s.Contains(',') || s.Contains('"') || s.Contains('\n'))
                return "\"" + s.Replace("\"", "\"\"") + "\"";
            return s;
        }

        foreach (var s in GetGalaxySystems(uppercaseSuffixes))
        {
            sb.AppendLine(string.Join(",",
                Esc(s.DisplayName),
                s.SystemAddress,
                s.X.ToString("F5", System.Globalization.CultureInfo.InvariantCulture),
                s.Y.ToString("F5", System.Globalization.CultureInfo.InvariantCulture),
                s.Z.ToString("F5", System.Globalization.CultureInfo.InvariantCulture),
                s.DistanceFromSol.ToString("F2", System.Globalization.CultureInfo.InvariantCulture),
                s.Visited ? "Yes" : "No",
                s.ScannedBodyCount,
                s.BodyCount,
                s.TerraformableCount,
                s.HasFirstDiscovery ? "Yes" : "No",
                s.EdsmKnown == true ? "Yes" : s.EdsmKnown == false ? "No" : "Unchecked",
                s.EdsmCoordsLocked == true ? "Locked (Green)" : s.EdsmCoordsLocked == false ? "Unlocked (Orange)" : "",
                s.EdsmId?.ToString() ?? "",
                s.TotalEstimatedValue,
                s.FirstVisitedAt?.ToString("O") ?? "",
                s.LastVisitedAt?.ToString("O") ?? "",
                Esc(s.Notes)));
        }
        return sb.ToString();
    }

    public List<StarSystemSummary> GetIncompleteSystems(int limit = 20)
    {
        return [.. GetGalaxySystems(false)
            .Where(s => !s.AllBodiesFound && (s.BodyCount == 0 || s.ScannedBodyCount < s.BodyCount))
            .Take(limit)];
    }

    public List<CartoSnapshotRecord> GetCartoSnapshots(bool uppercaseSuffixes = true, int limit = 2000)
    {
        var list = new List<CartoSnapshotRecord>();
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT Id, Timestamp, SystemAddress, SystemName, BodyId, BodyName,
                   Headline, WhyInteresting, TagsJson, IsAutoCaptured, FilePath, Width, Height
            FROM CartoSnapshots
            ORDER BY Timestamp DESC, Id DESC
            LIMIT $lim;
            """;
        cmd.Parameters.AddWithValue("$lim", limit);
        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            var sysName = r.GetString(3);
            var bodyName = r.GetString(5);
            var fp = r.GetString(10);
            List<string> tags = [];
            try
            {
                tags = System.Text.Json.JsonSerializer.Deserialize<List<string>>(r.GetString(8), JsonOpts) ?? [];
            }
            catch { }

            list.Add(new CartoSnapshotRecord
            {
                Id = r.GetInt64(0),
                Timestamp = ParseIso(r, 1) ?? DateTime.UtcNow,
                SystemAddress = r.GetInt64(2),
                SystemName = sysName,
                SystemDisplayName = NameFormatter.FormatSystemName(sysName, uppercaseSuffixes),
                BodyId = r.IsDBNull(4) ? null : r.GetInt32(4),
                BodyName = bodyName,
                BodyDisplayName = string.IsNullOrWhiteSpace(bodyName)
                    ? NameFormatter.FormatSystemName(sysName, uppercaseSuffixes)
                    : NameFormatter.FormatFullBodyDisplayName(bodyName, sysName, uppercaseSuffixes),
                Headline = r.GetString(6),
                WhyInteresting = r.GetString(7),
                Tags = tags,
                IsAutoCaptured = r.GetInt32(9) == 1,
                FilePath = fp,
                Width = r.GetInt32(11),
                Height = r.GetInt32(12),
                FileExists = File.Exists(fp)
            });
        }
        return list;
    }

    public CartoSnapshotRecord? GetCartoSnapshotById(long id, bool uppercaseSuffixes = true)
    {
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT Id, Timestamp, SystemAddress, SystemName, BodyId, BodyName,
                   Headline, WhyInteresting, TagsJson, IsAutoCaptured, FilePath, Width, Height
            FROM CartoSnapshots
            WHERE Id = $id
            LIMIT 1;
            """;
        cmd.Parameters.AddWithValue("$id", id);
        using var r = cmd.ExecuteReader();
        if (!r.Read()) return null;

        var sysName = r.GetString(3);
        var bodyName = r.GetString(5);
        var fp = r.GetString(10);
        List<string> tags = [];
        try
        {
            tags = System.Text.Json.JsonSerializer.Deserialize<List<string>>(r.GetString(8), JsonOpts) ?? [];
        }
        catch { }

        return new CartoSnapshotRecord
        {
            Id = r.GetInt64(0),
            Timestamp = ParseIso(r, 1) ?? DateTime.UtcNow,
            SystemAddress = r.GetInt64(2),
            SystemName = sysName,
            SystemDisplayName = NameFormatter.FormatSystemName(sysName, uppercaseSuffixes),
            BodyId = r.IsDBNull(4) ? null : r.GetInt32(4),
            BodyName = bodyName,
            BodyDisplayName = string.IsNullOrWhiteSpace(bodyName)
                ? NameFormatter.FormatSystemName(sysName, uppercaseSuffixes)
                : NameFormatter.FormatFullBodyDisplayName(bodyName, sysName, uppercaseSuffixes),
            Headline = r.GetString(6),
            WhyInteresting = r.GetString(7),
            Tags = tags,
            IsAutoCaptured = r.GetInt32(9) == 1,
            FilePath = fp,
            Width = r.GetInt32(11),
            Height = r.GetInt32(12),
            FileExists = File.Exists(fp)
        };
    }

    public bool HasCartoSnapshotForBody(long systemAddress, int? bodyId, string? headline = null)
    {
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        var hasHl = !string.IsNullOrWhiteSpace(headline);
        if (bodyId.HasValue)
        {
            cmd.CommandText = hasHl
                ? "SELECT 1 FROM CartoSnapshots WHERE SystemAddress = $addr AND BodyId = $bid AND UPPER(Headline) = UPPER($hl) LIMIT 1;"
                : "SELECT 1 FROM CartoSnapshots WHERE SystemAddress = $addr AND BodyId = $bid LIMIT 1;";
            cmd.Parameters.AddWithValue("$bid", bodyId.Value);
        }
        else
        {
            cmd.CommandText = hasHl
                ? "SELECT 1 FROM CartoSnapshots WHERE SystemAddress = $addr AND BodyId IS NULL AND UPPER(Headline) = UPPER($hl) LIMIT 1;"
                : "SELECT 1 FROM CartoSnapshots WHERE SystemAddress = $addr AND BodyId IS NULL LIMIT 1;";
        }
        cmd.Parameters.AddWithValue("$addr", systemAddress);
        if (hasHl) cmd.Parameters.AddWithValue("$hl", headline!.Trim());
        return cmd.ExecuteScalar() is not null;
    }

    public async Task<long> InsertCartoSnapshotAsync(
        long systemAddress,
        string systemName,
        int? bodyId,
        string bodyName,
        string headline,
        string whyInteresting,
        List<string> tags,
        bool isAutoCaptured,
        string filePath,
        int width,
        int height,
        CancellationToken ct = default)
    {
        long id = 0;
        var tagsJson = System.Text.Json.JsonSerializer.Serialize(tags ?? [], JsonOpts);
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = """
                INSERT INTO CartoSnapshots (
                    Timestamp, SystemAddress, SystemName, BodyId, BodyName,
                    Headline, WhyInteresting, TagsJson, IsAutoCaptured, FilePath, Width, Height
                ) VALUES (
                    $ts, $addr, $sys, $bid, $bname,
                    $head, $why, $tags, $auto, $path, $w, $h
                );
                SELECT last_insert_rowid();
                """;
            cmd.Parameters.AddWithValue("$ts", DateTime.UtcNow.ToString("O"));
            cmd.Parameters.AddWithValue("$addr", systemAddress);
            cmd.Parameters.AddWithValue("$sys", systemName ?? string.Empty);
            cmd.Parameters.AddWithValue("$bid", bodyId.HasValue ? bodyId.Value : DBNull.Value);
            cmd.Parameters.AddWithValue("$bname", bodyName ?? string.Empty);
            cmd.Parameters.AddWithValue("$head", headline ?? string.Empty);
            cmd.Parameters.AddWithValue("$why", whyInteresting ?? string.Empty);
            cmd.Parameters.AddWithValue("$tags", tagsJson);
            cmd.Parameters.AddWithValue("$auto", isAutoCaptured ? 1 : 0);
            cmd.Parameters.AddWithValue("$path", filePath);
            cmd.Parameters.AddWithValue("$w", width);
            cmd.Parameters.AddWithValue("$h", height);
            id = (long)cmd.ExecuteScalar()!;
        }, ct);
        return id;
    }

    public async Task UpdateCartoSnapshotFileAsync(
        long id,
        string newFilePath,
        int width,
        int height,
        CancellationToken ct = default)
    {
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = """
                UPDATE CartoSnapshots
                SET FilePath = $path, Width = $w, Height = $h
                WHERE Id = $id;
                """;
            cmd.Parameters.AddWithValue("$path", newFilePath);
            cmd.Parameters.AddWithValue("$w", width);
            cmd.Parameters.AddWithValue("$h", height);
            cmd.Parameters.AddWithValue("$id", id);
            cmd.ExecuteNonQuery();
        }, ct);
    }

    public async Task DeleteCartoSnapshotAsync(long id, CancellationToken ct = default)
    {
        string? filePath = null;
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using (var sel = conn.CreateCommand())
            {
                sel.Transaction = tx;
                sel.CommandText = "SELECT FilePath FROM CartoSnapshots WHERE Id = $id;";
                sel.Parameters.AddWithValue("$id", id);
                filePath = sel.ExecuteScalar() as string;
            }
            using var del = conn.CreateCommand();
            del.Transaction = tx;
            del.CommandText = "DELETE FROM CartoSnapshots WHERE Id = $id;";
            del.Parameters.AddWithValue("$id", id);
            del.ExecuteNonQuery();
        }, ct);

        if (!string.IsNullOrWhiteSpace(filePath) && File.Exists(filePath))
        {
            try { File.Delete(filePath); } catch { }
        }
    }

    public ExplorationAtlasPayload GetExplorationAtlas(bool uppercaseSuffixes = true) => new()
    {
        Unsold = GetUnsoldCartographicsSummary(),
        Records = GetGalacticRecords(uppercaseSuffixes),
        Survival = GetSurvivalMaterialsSummary(),
        Screenshots = GetScreenshots(uppercaseSuffixes),
        Snapshots = GetCartoSnapshots(uppercaseSuffixes),
        Expeditions = GetExpeditions(),
        MissionWaypoints = GetMissionWaypoints(uppercaseSuffixes)
    };

    private static string ResolveEliteScreenshotPath(string raw)
    {
        // Elite logs paths like "\\ED_Pictures\\Screenshot_0001.bmp"
        if (raw.StartsWith("\\ED_Pictures\\", StringComparison.OrdinalIgnoreCase))
        {
            var pics = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures);
            var rel = raw["\\ED_Pictures\\".Length..];
            return Path.Combine(pics, "Frontier Developments", "Elite Dangerous", rel);
        }
        return raw;
    }
}
