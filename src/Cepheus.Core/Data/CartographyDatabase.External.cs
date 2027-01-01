using System.Globalization;
using System.Text.Json;
using Cepheus.Core.Calculation;
using Cepheus.Core.Formatting;
using Cepheus.Core.Models;
using Microsoft.Data.Sqlite;

namespace Cepheus.Core.Data;

public sealed partial class CartographyDatabase
{
    /// <summary>
    /// Applies EDSM first-discoverer info. If a different commander discovered the body first,
    /// clears FirstDiscoveredByCmdr and recalculates payout accurately.
    /// </summary>
    public async Task ApplyEdsmBodyDiscoveriesAsync(
        long systemAddress,
        string localCommanderName,
        IEnumerable<(int BodyId, string? DiscovererName)> edsmBodies,
        CancellationToken ct = default)
    {
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            bool changed = false;
            foreach (var (bodyId, discoverer) in edsmBodies)
            {
                if (string.IsNullOrWhiteSpace(discoverer)) continue;
                var isOtherCommander = !string.Equals(discoverer.Trim(), localCommanderName.Trim(), StringComparison.OrdinalIgnoreCase);

                using var sel = conn.CreateCommand();
                sel.Transaction = tx;
                sel.CommandText = """
                    SELECT Id, Category, SubType, Mass, TerraformState, WasMapped, FirstMappedByCmdr, IsMappedByCmdr, DssEfficiencyAchieved, FirstDiscoveredByCmdr
                    FROM Bodies WHERE SystemAddress = $addr AND BodyId = $bid;
                    """;
                sel.Parameters.AddWithValue("$addr", systemAddress);
                sel.Parameters.AddWithValue("$bid", bodyId);

                using var r = sel.ExecuteReader();
                if (!r.Read()) continue;

                var id = r.GetInt64(0);
                var cat = r.GetString(1);
                var sub = r.IsDBNull(2) ? null : r.GetString(2);
                var mass = r.IsDBNull(3) ? (double?)null : r.GetDouble(3);
                var terra = r.IsDBNull(4) ? null : r.GetString(4);
                var wasMapped = r.GetInt32(5) == 1;
                var firstMapped = r.GetInt32(6) == 1;
                var isMapped = r.GetInt32(7) == 1;
                var eff = r.GetInt32(8) == 1;
                var currentFirstDisc = r.GetInt32(9) == 1;
                r.Close();

                var newFirstDisc = !isOtherCommander && currentFirstDisc;
                var vals = BodyValueCalculator.Calculate(cat, sub, mass, terra, newFirstDisc, wasMapped && !firstMapped, isMapped, eff);

                using var upd = conn.CreateCommand();
                upd.Transaction = tx;
                upd.CommandText = """
                    UPDATE Bodies SET
                        EdsmFirstDiscoverer = $disc,
                        FirstDiscoveredByCmdr = $fd,
                        WasDiscovered = CASE WHEN $other = 1 THEN 1 ELSE WasDiscovered END,
                        EstimatedFssValue = $fss,
                        EstimatedCurrentValue = $cur,
                        EstimatedPotentialDssValue = $pot,
                        EstimatedHonkValue = $honk
                    WHERE Id = $id;
                    """;
                upd.Parameters.AddWithValue("$disc", discoverer);
                upd.Parameters.AddWithValue("$fd", newFirstDisc ? 1 : 0);
                upd.Parameters.AddWithValue("$other", isOtherCommander ? 1 : 0);
                upd.Parameters.AddWithValue("$fss", vals.FssValue);
                upd.Parameters.AddWithValue("$cur", vals.CurrentValue);
                upd.Parameters.AddWithValue("$pot", vals.PotentialDssValue);
                upd.Parameters.AddWithValue("$honk", vals.HonkValue);
                upd.Parameters.AddWithValue("$id", id);
                upd.ExecuteNonQuery();
                changed = true;
            }

            if (changed)
                RecalculateSystemTotals(conn, tx, systemAddress);
        }, ct);
    }

    public async Task UpsertEdsmCacheAsync(
        IEnumerable<(string SystemName, long? SystemAddress, long? EdsmId, bool IsKnown, bool? CoordsLocked, int? BodyCount, string? Discoverer)> items,
        CancellationToken ct = default)
    {
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            var now = DateTime.UtcNow.ToString("O");
            foreach (var (SystemName, SystemAddress, EdsmId, IsKnown, CoordsLocked, BodyCount, Discoverer) in items)
            {
                using var cmd = conn.CreateCommand();
                cmd.Transaction = tx;
                cmd.CommandText = """
                    INSERT INTO EdsmCache (SystemName, SystemAddress, EdsmId, IsKnownOnEdsm, CoordsLocked, EdsmBodyCount, EdsmFirstDiscoverer, CheckedAtUtc)
                    VALUES ($name, $addr, $edsmId, $known, $locked, $bc, $disc, $now)
                    ON CONFLICT(SystemName) DO UPDATE SET
                        SystemAddress = COALESCE(excluded.SystemAddress, EdsmCache.SystemAddress),
                        EdsmId = COALESCE(excluded.EdsmId, EdsmCache.EdsmId),
                        IsKnownOnEdsm = CASE WHEN EdsmCache.LocallyTrilaterated = 1 THEN 1 ELSE excluded.IsKnownOnEdsm END,
                        CoordsLocked = CASE WHEN excluded.IsKnownOnEdsm = 0 AND EdsmCache.LocallyTrilaterated = 0 THEN NULL ELSE COALESCE(excluded.CoordsLocked, EdsmCache.CoordsLocked) END,
                        LocallyTrilaterated = CASE WHEN excluded.CoordsLocked = 1 THEN 1 ELSE EdsmCache.LocallyTrilaterated END,
                        NeedsMoreAnchors = CASE WHEN excluded.IsKnownOnEdsm = 0 OR excluded.CoordsLocked = 1 THEN 0 ELSE EdsmCache.NeedsMoreAnchors END,
                        EdsmBodyCount = COALESCE(excluded.EdsmBodyCount, EdsmCache.EdsmBodyCount),
                        EdsmFirstDiscoverer = COALESCE(excluded.EdsmFirstDiscoverer, EdsmCache.EdsmFirstDiscoverer),
                        CheckedAtUtc = excluded.CheckedAtUtc;
                    """;
                cmd.Parameters.AddWithValue("$name", SystemName);
                cmd.Parameters.AddWithValue("$addr", SystemAddress.HasValue ? SystemAddress.Value : DBNull.Value);
                cmd.Parameters.AddWithValue("$edsmId", EdsmId.HasValue ? EdsmId.Value : DBNull.Value);
                cmd.Parameters.AddWithValue("$known", IsKnown ? 1 : 0);
                cmd.Parameters.AddWithValue("$locked", CoordsLocked.HasValue ? (CoordsLocked.Value ? 1 : 0) : DBNull.Value);
                cmd.Parameters.AddWithValue("$bc", BodyCount.HasValue ? BodyCount.Value : DBNull.Value);
                cmd.Parameters.AddWithValue("$disc", (object?)Discoverer ?? DBNull.Value);
                cmd.Parameters.AddWithValue("$now", now);
                cmd.ExecuteNonQuery();
            }
        }, ct);
    }

    public async Task EnqueueEdsmUplinkEventAsync(long systemAddress, DateTime timestamp, string eventName, string eventJson, CancellationToken ct = default)
    {
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = """
                INSERT OR IGNORE INTO EdsmUplinkQueue (SystemAddress, EventTimestamp, EventName, EventJson, Status)
                VALUES ($addr, $ts, $ev, $json, 'Pending');
                """;
            cmd.Parameters.AddWithValue("$addr", systemAddress);
            cmd.Parameters.AddWithValue("$ts", timestamp.ToUniversalTime().ToString("O"));
            cmd.Parameters.AddWithValue("$ev", eventName);
            cmd.Parameters.AddWithValue("$json", eventJson);
            cmd.ExecuteNonQuery();
        }, ct);
    }

    public List<(long Id, long SystemAddress, string EventName, string EventJson)> GetPendingEdsmUplinks(int limit = 100)
    {
        var list = new List<(long, long, string, string)>();
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT Id, SystemAddress, EventName, EventJson FROM EdsmUplinkQueue WHERE Status IN ('Pending', 'Failed') AND Attempts < 5 ORDER BY Id ASC LIMIT $lim;";
        cmd.Parameters.AddWithValue("$lim", limit);
        using var r = cmd.ExecuteReader();
        while (r.Read())
            list.Add((r.GetInt64(0), r.GetInt64(1), r.GetString(2), r.GetString(3)));
        return list;
    }

    public async Task MarkEdsmUplinksResultAsync(IEnumerable<long> ids, bool success, string? error = null, CancellationToken ct = default)
    {
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            var now = DateTime.UtcNow.ToString("O");
            foreach (var id in ids)
            {
                using var cmd = conn.CreateCommand();
                cmd.Transaction = tx;
                cmd.CommandText = success
                    ? "UPDATE EdsmUplinkQueue SET Status = 'Sent', SentAtUtc = $now, LastError = NULL WHERE Id = $id;"
                    : "UPDATE EdsmUplinkQueue SET Status = 'Failed', Attempts = Attempts + 1, LastError = $err WHERE Id = $id;";
                cmd.Parameters.AddWithValue("$id", id);
                cmd.Parameters.AddWithValue("$now", now);
                cmd.Parameters.AddWithValue("$err", (object?)error ?? DBNull.Value);
                cmd.ExecuteNonQuery();
            }
        }, ct);
    }


    // =========================================================================
    // COMPLETE REMOTE SYSTEM CACHE (Spansh / External Exact Ephemeris Cache)
    // Strictly isolated from StarSystems so unvisited systems NEVER pollute
    // CMDR Visited counts, Galaxy Trail, Unsold Carto, or Galactic Records!
    // =========================================================================

    public (StarSystemDetail Detail, string Source, DateTime CachedAtUtc)? GetCachedRemoteSystemByName(string name)
    {
        if (string.IsNullOrWhiteSpace(name)) return null;
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT DetailJson, Source, CachedAtUtc
            FROM RemoteSystemCache
            WHERE Name = $name COLLATE NOCASE AND IsComplete = 1
            LIMIT 1;
            """;
        cmd.Parameters.AddWithValue("$name", name.Trim());
        using var r = cmd.ExecuteReader();
        if (!r.Read()) return null;
        try
        {
            var json = r.GetString(0);
            var source = r.GetString(1);
            var cachedAt = DateTime.TryParse(r.GetString(2), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var dt)
                ? dt : DateTime.UtcNow;
            var det = JsonSerializer.Deserialize<StarSystemDetail>(json, JsonOpts);
            return det is not null ? (det, source, cachedAt) : null;
        }
        catch
        {
            return null;
        }
    }

    public (StarSystemDetail Detail, string Source, DateTime CachedAtUtc)? GetCachedRemoteSystemByAddress(long systemAddress)
    {
        if (systemAddress <= 0) return null;
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT DetailJson, Source, CachedAtUtc
            FROM RemoteSystemCache
            WHERE SystemAddress = $addr AND IsComplete = 1
            LIMIT 1;
            """;
        cmd.Parameters.AddWithValue("$addr", systemAddress);
        using var r = cmd.ExecuteReader();
        if (!r.Read()) return null;
        try
        {
            var json = r.GetString(0);
            var source = r.GetString(1);
            var cachedAt = DateTime.TryParse(r.GetString(2), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var dt)
                ? dt : DateTime.UtcNow;
            var det = JsonSerializer.Deserialize<StarSystemDetail>(json, JsonOpts);
            return det is not null ? (det, source, cachedAt) : null;
        }
        catch
        {
            return null;
        }
    }

    public async Task SaveCachedRemoteSystemAsync(StarSystemDetail detail, string source = "spansh", CancellationToken ct = default)
    {
        if (detail.System.SystemAddress <= 0 || string.IsNullOrWhiteSpace(detail.System.Name)) return;
        var json = JsonSerializer.Serialize(detail, JsonOpts);
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = """
                INSERT INTO RemoteSystemCache (SystemAddress, Name, Source, BodyCount, IsComplete, DetailJson, CachedAtUtc)
                VALUES ($addr, $name, $src, $bc, 1, $json, $ts)
                ON CONFLICT(SystemAddress) DO UPDATE SET
                    Name = excluded.Name,
                    Source = excluded.Source,
                    BodyCount = excluded.BodyCount,
                    IsComplete = 1,
                    DetailJson = excluded.DetailJson,
                    CachedAtUtc = excluded.CachedAtUtc;
                """;
            cmd.Parameters.AddWithValue("$addr", detail.System.SystemAddress);
            cmd.Parameters.AddWithValue("$name", detail.System.Name);
            cmd.Parameters.AddWithValue("$src", source);
            cmd.Parameters.AddWithValue("$bc", detail.System.BodyCount);
            cmd.Parameters.AddWithValue("$json", json);
            cmd.Parameters.AddWithValue("$ts", DateTime.UtcNow.ToString("O"));
            cmd.ExecuteNonQuery();
        }, ct);
    }

    public async Task SaveSpanshStatusAsync(
        long systemAddress,
        string status,
        int scannedBodies,
        int bodyCount,
        CancellationToken ct = default)
    {
        if (systemAddress <= 0 || string.IsNullOrWhiteSpace(status)) return;
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = """
                INSERT INTO SpanshStatusCache (SystemAddress, Status, ScannedBodies, BodyCount, CheckedAtUtc)
                VALUES ($addr, $st, $sc, $bc, $ts)
                ON CONFLICT(SystemAddress) DO UPDATE SET
                    Status = excluded.Status,
                    ScannedBodies = excluded.ScannedBodies,
                    BodyCount = excluded.BodyCount,
                    CheckedAtUtc = excluded.CheckedAtUtc;
                """;
            cmd.Parameters.AddWithValue("$addr", systemAddress);
            cmd.Parameters.AddWithValue("$st", status);
            cmd.Parameters.AddWithValue("$sc", scannedBodies);
            cmd.Parameters.AddWithValue("$bc", bodyCount);
            cmd.Parameters.AddWithValue("$ts", DateTime.UtcNow.ToString("O"));
            cmd.ExecuteNonQuery();
        }, ct);
    }

    public async Task UpsertSpanshSectorSystemsAsync(
        IEnumerable<SpanshSectorStarRecord> stars,
        CancellationToken ct = default)
    {
        var list = stars.Where(s => s.SystemAddress > 0 && !string.IsNullOrWhiteSpace(s.Name)).ToList();
        if (list.Count == 0) return;

        var nowIso = DateTime.UtcNow.ToString("O");
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = """
                INSERT INTO SpanshSectorSystems (
                    SystemAddress, Name, X, Y, Z, PrimaryStarClass,
                    BodyCount, ScannedBodies, IsComplete, EstimatedValue, FetchedAtUtc
                )
                VALUES ($addr, $name, $x, $y, $z, $star, $bc, $sc, $comp, $val, $ts)
                ON CONFLICT(SystemAddress) DO UPDATE SET
                    Name = excluded.Name,
                    X = excluded.X,
                    Y = excluded.Y,
                    Z = excluded.Z,
                    PrimaryStarClass = COALESCE(excluded.PrimaryStarClass, SpanshSectorSystems.PrimaryStarClass),
                    BodyCount = CASE WHEN excluded.BodyCount > SpanshSectorSystems.BodyCount THEN excluded.BodyCount ELSE SpanshSectorSystems.BodyCount END,
                    ScannedBodies = CASE WHEN excluded.ScannedBodies > SpanshSectorSystems.ScannedBodies THEN excluded.ScannedBodies ELSE SpanshSectorSystems.ScannedBodies END,
                    IsComplete = CASE WHEN excluded.IsComplete = 1 THEN 1 ELSE SpanshSectorSystems.IsComplete END,
                    EstimatedValue = CASE WHEN excluded.EstimatedValue > SpanshSectorSystems.EstimatedValue THEN excluded.EstimatedValue ELSE SpanshSectorSystems.EstimatedValue END,
                    FetchedAtUtc = excluded.FetchedAtUtc;
                """;
            var pAddr = cmd.Parameters.Add("$addr", SqliteType.Integer);
            var pName = cmd.Parameters.Add("$name", SqliteType.Text);
            var pX = cmd.Parameters.Add("$x", SqliteType.Real);
            var pY = cmd.Parameters.Add("$y", SqliteType.Real);
            var pZ = cmd.Parameters.Add("$z", SqliteType.Real);
            var pStar = cmd.Parameters.Add("$star", SqliteType.Text);
            var pBc = cmd.Parameters.Add("$bc", SqliteType.Integer);
            var pSc = cmd.Parameters.Add("$sc", SqliteType.Integer);
            var pComp = cmd.Parameters.Add("$comp", SqliteType.Integer);
            var pVal = cmd.Parameters.Add("$val", SqliteType.Integer);
            var pTs = cmd.Parameters.Add("$ts", SqliteType.Text);

            foreach (var s in list)
            {
                pAddr.Value = s.SystemAddress;
                pName.Value = s.Name;
                pX.Value = s.X;
                pY.Value = s.Y;
                pZ.Value = s.Z;
                pStar.Value = (object?)s.PrimaryStarClass ?? DBNull.Value;
                pBc.Value = s.BodyCount;
                pSc.Value = s.ScannedBodies;
                pComp.Value = s.IsComplete ? 1 : 0;
                pVal.Value = s.EstimatedValue;
                pTs.Value = nowIso;
                cmd.ExecuteNonQuery();
            }
        }, ct);
    }

    public (List<SpanshSectorStarRecord> Systems, int TotalIndexed) QuerySpanshSectorWindow(
        double cx,
        double cy,
        double cz,
        double radiusLy,
        int limit = 400,
        bool uppercaseSuffixes = true)
    {
        var rClamped = Math.Clamp(radiusLy, 25.0, 1000.0);
        var r2 = rClamped * rClamped;
        var results = new List<SpanshSectorStarRecord>();
        int totalIndexed = 0;

        using var conn = OpenConnection();
        using (var cntCmd = conn.CreateCommand())
        {
            cntCmd.CommandText = "SELECT COUNT(*) FROM SpanshSectorSystems;";
            totalIndexed = Convert.ToInt32(cntCmd.ExecuteScalar());
        }

        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT
                    sp.SystemAddress, sp.Name, sp.X, sp.Y, sp.Z, sp.PrimaryStarClass,
                    sp.BodyCount, sp.ScannedBodies, sp.IsComplete, sp.EstimatedValue,
                    CASE WHEN rc.SystemAddress IS NOT NULL THEN 1 ELSE 0 END AS HasFullCache
                FROM SpanshSectorSystems sp
                LEFT JOIN StarSystems loc ON loc.SystemAddress = sp.SystemAddress AND loc.Visited = 1
                LEFT JOIN RemoteSystemCache rc ON rc.SystemAddress = sp.SystemAddress
                WHERE loc.SystemAddress IS NULL
                  AND sp.X BETWEEN $xMin AND $xMax
                  AND sp.Y BETWEEN $yMin AND $yMax
                  AND sp.Z BETWEEN $zMin AND $zMax;
                """;
            cmd.Parameters.AddWithValue("$xMin", cx - rClamped);
            cmd.Parameters.AddWithValue("$xMax", cx + rClamped);
            cmd.Parameters.AddWithValue("$yMin", cy - rClamped);
            cmd.Parameters.AddWithValue("$yMax", cy + rClamped);
            cmd.Parameters.AddWithValue("$zMin", cz - rClamped);
            cmd.Parameters.AddWithValue("$zMax", cz + rClamped);

            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                var x = r.GetDouble(2);
                var y = r.GetDouble(3);
                var z = r.GetDouble(4);
                var dx = x - cx;
                var dy = y - cy;
                var dz = z - cz;
                var d2 = dx * dx + dy * dy + dz * dz;
                if (d2 > r2) continue;

                var rawName = r.GetString(1);
                results.Add(new SpanshSectorStarRecord
                {
                    SystemAddress = r.GetInt64(0),
                    Name = rawName,
                    DisplayName = NameFormatter.FormatSystemName(rawName, uppercaseSuffixes),
                    X = x,
                    Y = y,
                    Z = z,
                    DistanceFromShip = Math.Sqrt(d2),
                    PrimaryStarClass = r.IsDBNull(5) ? null : r.GetString(5),
                    BodyCount = r.GetInt32(6),
                    ScannedBodies = r.GetInt32(7),
                    IsComplete = r.GetInt32(8) == 1,
                    EstimatedValue = r.GetInt64(9),
                    HasLocalFullCache = r.GetInt32(10) == 1
                });
            }
        }

        results.Sort((a, b) => a.DistanceFromShip.CompareTo(b.DistanceFromShip));
        if (results.Count > limit)
            results.RemoveRange(limit, results.Count - limit);

        return (results, totalIndexed);
    }
}
