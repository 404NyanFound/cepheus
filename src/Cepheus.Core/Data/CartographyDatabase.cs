using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;

using Cepheus.Core.Calculation;
using Cepheus.Core.Formatting;
using Cepheus.Core.Models;
using Microsoft.Data.Sqlite;

namespace Cepheus.Core.Data;

public sealed partial class CartographyDatabase : IDisposable
{
    private readonly string _connectionString;
    private readonly SemaphoreSlim _writeLock = new(1, 1);
    private static readonly JsonSerializerOptions JsonOpts = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = false
    };

    public string DatabasePath { get; }

    public CartographyDatabase(string databasePath)
    {
        DatabasePath = databasePath;
        var dir = Path.GetDirectoryName(databasePath);
        if (!string.IsNullOrWhiteSpace(dir))
            Directory.CreateDirectory(dir);

        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = databasePath,
            Mode = SqliteOpenMode.ReadWriteCreate,
            Cache = SqliteCacheMode.Shared,
            DefaultTimeout = 30
        }.ToString();

        InitializeSchema();
    }

    public SqliteConnection OpenConnection()
    {
        var conn = new SqliteConnection(_connectionString);
        conn.Open();
        using var pragma = conn.CreateCommand();
        pragma.CommandText = "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=15000;";
        pragma.ExecuteNonQuery();
        return conn;
    }

    private void InitializeSchema()
    {
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS StarSystems (
                SystemAddress INTEGER PRIMARY KEY,
                Name TEXT NOT NULL,
                X REAL NOT NULL DEFAULT 0,
                Y REAL NOT NULL DEFAULT 0,
                Z REAL NOT NULL DEFAULT 0,
                PrimaryStarClass TEXT,
                Allegiance TEXT,
                Economy TEXT,
                Government TEXT,
                Security TEXT,
                Population INTEGER NOT NULL DEFAULT 0,
                BodyCount INTEGER NOT NULL DEFAULT 0,
                NonBodyCount INTEGER NOT NULL DEFAULT 0,
                IsHonked INTEGER NOT NULL DEFAULT 0,
                AllBodiesFound INTEGER NOT NULL DEFAULT 0,
                Visited INTEGER NOT NULL DEFAULT 0,
                VisitCount INTEGER NOT NULL DEFAULT 0,
                FirstVisitedAt TEXT,
                LastVisitedAt TEXT,
                TotalEstimatedValue INTEGER NOT NULL DEFAULT 0,
                MaxPotentialValue INTEGER NOT NULL DEFAULT 0,
                Notes TEXT
            );
            CREATE INDEX IF NOT EXISTS IX_StarSystems_Name ON StarSystems(Name COLLATE NOCASE);
            CREATE INDEX IF NOT EXISTS IX_StarSystems_LastVisited ON StarSystems(LastVisitedAt DESC);

            CREATE TABLE IF NOT EXISTS Bodies (
                Id INTEGER PRIMARY KEY AUTOINCREMENT,
                SystemAddress INTEGER NOT NULL,
                BodyId INTEGER NOT NULL,
                Name TEXT NOT NULL DEFAULT '',
                Category TEXT NOT NULL DEFAULT 'Planet',
                SubType TEXT,
                StarSubclass INTEGER,
                Luminosity TEXT,
                ScanType TEXT,
                ParentBodyId INTEGER,
                ParentType TEXT,
                ParentsJson TEXT,
                DistanceFromArrivalLS REAL,
                Mass REAL,
                Radius REAL,
                SurfaceGravity REAL,
                SurfaceTemperature REAL,
                SurfacePressure REAL,
                Atmosphere TEXT,
                AtmosphereType TEXT,
                AtmosphereCompositionJson TEXT,
                CompositionJson TEXT,
                Volcanism TEXT,
                ReserveLevel TEXT,
                TerraformState TEXT,
                Landable INTEGER,
                TidalLock INTEGER,
                AgeMY REAL,
                AbsoluteMagnitude REAL,
                SemiMajorAxis REAL,
                Eccentricity REAL,
                OrbitalInclination REAL,
                Periapsis REAL,
                OrbitalPeriod REAL,
                AscendingNode REAL,
                MeanAnomaly REAL,
                RotationPeriod REAL,
                AxialTilt REAL,
                WasDiscovered INTEGER NOT NULL DEFAULT 0,
                WasMapped INTEGER NOT NULL DEFAULT 0,
                WasFootfalled INTEGER NOT NULL DEFAULT 0,
                FirstDiscoveredByCmdr INTEGER NOT NULL DEFAULT 0,
                FirstMappedByCmdr INTEGER NOT NULL DEFAULT 0,
                EdsmFirstDiscoverer TEXT,
                IsMappedByCmdr INTEGER NOT NULL DEFAULT 0,
                DssProbesUsed INTEGER,
                DssEfficiencyTarget INTEGER,
                DssEfficiencyAchieved INTEGER NOT NULL DEFAULT 0,
                EstimatedFssValue INTEGER NOT NULL DEFAULT 0,
                EstimatedCurrentValue INTEGER NOT NULL DEFAULT 0,
                EstimatedPotentialDssValue INTEGER NOT NULL DEFAULT 0,
                EstimatedHonkValue INTEGER NOT NULL DEFAULT 0,
                RawJson TEXT,
                UNIQUE(SystemAddress, BodyId)
            );
            CREATE INDEX IF NOT EXISTS IX_Bodies_System ON Bodies(SystemAddress);

            CREATE TABLE IF NOT EXISTS BodyRings (
                Id INTEGER PRIMARY KEY AUTOINCREMENT,
                BodyRowId INTEGER NOT NULL,
                Name TEXT NOT NULL,
                RingClass TEXT NOT NULL DEFAULT '',
                MassMT REAL NOT NULL DEFAULT 0,
                InnerRad REAL NOT NULL DEFAULT 0,
                OuterRad REAL NOT NULL DEFAULT 0,
                IsMapped INTEGER NOT NULL DEFAULT 0,
                RingBodyId INTEGER,
                UNIQUE(BodyRowId, Name),
                FOREIGN KEY(BodyRowId) REFERENCES Bodies(Id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS RingHotspots (
                Id INTEGER PRIMARY KEY AUTOINCREMENT,
                RingRowId INTEGER NOT NULL,
                SignalType TEXT NOT NULL,
                LocalizedName TEXT NOT NULL DEFAULT '',
                Count INTEGER NOT NULL DEFAULT 0,
                UNIQUE(RingRowId, SignalType),
                FOREIGN KEY(RingRowId) REFERENCES BodyRings(Id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS IX_RingHotspots_Ring ON RingHotspots(RingRowId);

            CREATE TABLE IF NOT EXISTS BodyMaterials (
                Id INTEGER PRIMARY KEY AUTOINCREMENT,
                BodyRowId INTEGER NOT NULL,
                Name TEXT NOT NULL,
                Percent REAL NOT NULL DEFAULT 0,
                UNIQUE(BodyRowId, Name),
                FOREIGN KEY(BodyRowId) REFERENCES Bodies(Id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS BodySignals (
                Id INTEGER PRIMARY KEY AUTOINCREMENT,
                BodyRowId INTEGER NOT NULL,
                Source TEXT NOT NULL DEFAULT 'FSS',
                SignalType TEXT NOT NULL,
                LocalizedName TEXT NOT NULL DEFAULT '',
                Count INTEGER NOT NULL DEFAULT 0,
                UNIQUE(BodyRowId, Source, SignalType),
                FOREIGN KEY(BodyRowId) REFERENCES Bodies(Id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS SystemSignals (
                Id INTEGER PRIMARY KEY AUTOINCREMENT,
                SystemAddress INTEGER NOT NULL,
                SignalName TEXT NOT NULL,
                LocalizedName TEXT NOT NULL DEFAULT '',
                SignalType TEXT,
                IsNotablePhenomenon INTEGER NOT NULL DEFAULT 0,
                IsStation INTEGER NOT NULL DEFAULT 0,
                ThreatLevel INTEGER,
                FirstSeenAt TEXT NOT NULL,
                UNIQUE(SystemAddress, SignalName)
            );
            CREATE INDEX IF NOT EXISTS IX_SystemSignals_System ON SystemSignals(SystemAddress);

            CREATE TABLE IF NOT EXISTS Stations (
                Id INTEGER PRIMARY KEY AUTOINCREMENT,
                SystemAddress INTEGER NOT NULL,
                Name TEXT NOT NULL,
                StationType TEXT NOT NULL DEFAULT 'Orbital',
                Category TEXT NOT NULL DEFAULT 'Orbital',
                MarketId INTEGER,
                BodyId INTEGER,
                BodyName TEXT,
                DistanceFromArrivalLS REAL,
                Latitude REAL,
                Longitude REAL,
                Faction TEXT,
                Economy TEXT,
                Government TEXT,
                Allegiance TEXT,
                ServicesJson TEXT NOT NULL DEFAULT '[]',
                HasCartographics INTEGER NOT NULL DEFAULT 0,
                HasVistaGenomics INTEGER NOT NULL DEFAULT 0,
                HasRepair INTEGER NOT NULL DEFAULT 0,
                HasRefuel INTEGER NOT NULL DEFAULT 0,
                FirstSeenAt TEXT NOT NULL,
                LastSeenAt TEXT NOT NULL,
                UNIQUE(SystemAddress, Name)
            );
            CREATE INDEX IF NOT EXISTS IX_Stations_System ON Stations(SystemAddress);

            CREATE TABLE IF NOT EXISTS JumpHistory (
                Id INTEGER PRIMARY KEY AUTOINCREMENT,
                Timestamp TEXT NOT NULL,
                EventType TEXT NOT NULL,
                SystemAddress INTEGER NOT NULL,
                FromSystemAddress INTEGER,
                JumpDist REAL NOT NULL DEFAULT 0,
                FuelUsed REAL NOT NULL DEFAULT 0,
                FuelLevel REAL NOT NULL DEFAULT 0,
                ShipName TEXT,
                ShipType TEXT,
                UNIQUE(Timestamp, SystemAddress, EventType)
            );
            CREATE INDEX IF NOT EXISTS IX_JumpHistory_Time ON JumpHistory(Timestamp ASC);

            CREATE TABLE IF NOT EXISTS EdsmCache (
                SystemName TEXT PRIMARY KEY COLLATE NOCASE,
                SystemAddress INTEGER,
                EdsmId INTEGER,
                IsKnownOnEdsm INTEGER NOT NULL DEFAULT 0,
                CoordsLocked INTEGER,
                LocallyTrilaterated INTEGER NOT NULL DEFAULT 0,
                TrilaterationAnchorCount INTEGER,
                NeedsMoreAnchors INTEGER NOT NULL DEFAULT 0,
                EdsmBodyCount INTEGER,
                EdsmFirstDiscoverer TEXT,
                CheckedAtUtc TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS EdsmAnchors (
                Name TEXT PRIMARY KEY COLLATE NOCASE,
                SystemAddress INTEGER,
                X REAL NOT NULL,
                Y REAL NOT NULL,
                Z REAL NOT NULL,
                SourceRegion TEXT NOT NULL DEFAULT 'Galactic',
                IsCanonical INTEGER NOT NULL DEFAULT 0,
                FetchedAtUtc TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS Screenshots (
                Id INTEGER PRIMARY KEY AUTOINCREMENT,
                Timestamp TEXT NOT NULL,
                SystemAddress INTEGER,
                SystemName TEXT NOT NULL DEFAULT '',
                BodyName TEXT,
                FilePath TEXT NOT NULL,
                Width INTEGER NOT NULL DEFAULT 0,
                Height INTEGER NOT NULL DEFAULT 0,
                UNIQUE(Timestamp, FilePath)
            );

            CREATE TABLE IF NOT EXISTS MissionWaypoints (
                Id INTEGER PRIMARY KEY AUTOINCREMENT,
                SystemName TEXT NOT NULL COLLATE NOCASE,
                SystemAddress INTEGER,
                X REAL,
                Y REAL,
                Z REAL,
                SuggestedBy TEXT NOT NULL DEFAULT 'CMDR',
                Notes TEXT NOT NULL DEFAULT '',
                Status TEXT NOT NULL DEFAULT 'Pending',
                CreatedAtUtc TEXT NOT NULL,
                VisitedAtUtc TEXT
            );
            CREATE INDEX IF NOT EXISTS IX_MissionWaypoints_Status ON MissionWaypoints(Status, CreatedAtUtc DESC);

            CREATE TABLE IF NOT EXISTS CartoSnapshots (
                Id INTEGER PRIMARY KEY AUTOINCREMENT,
                Timestamp TEXT NOT NULL,
                SystemAddress INTEGER NOT NULL,
                SystemName TEXT NOT NULL DEFAULT '',
                BodyId INTEGER,
                BodyName TEXT NOT NULL DEFAULT '',
                Headline TEXT NOT NULL DEFAULT '',
                WhyInteresting TEXT NOT NULL DEFAULT '',
                TagsJson TEXT NOT NULL DEFAULT '[]',
                IsAutoCaptured INTEGER NOT NULL DEFAULT 0,
                FilePath TEXT NOT NULL,
                Width INTEGER NOT NULL DEFAULT 1280,
                Height INTEGER NOT NULL DEFAULT 720
            );
            CREATE INDEX IF NOT EXISTS IX_CartoSnapshots_SystemBody ON CartoSnapshots(SystemAddress, BodyId);
            CREATE INDEX IF NOT EXISTS IX_Screenshots_System ON Screenshots(SystemAddress);

            CREATE TABLE IF NOT EXISTS Expeditions (
                Id INTEGER PRIMARY KEY AUTOINCREMENT,
                Name TEXT NOT NULL,
                StartedAt TEXT NOT NULL,
                EndedAt TEXT,
                Notes TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS RemoteSystemCache (
                SystemAddress INTEGER PRIMARY KEY,
                Name TEXT NOT NULL COLLATE NOCASE,
                Source TEXT NOT NULL DEFAULT 'spansh',
                BodyCount INTEGER NOT NULL DEFAULT 0,
                IsComplete INTEGER NOT NULL DEFAULT 1,
                DetailJson TEXT NOT NULL,
                CachedAtUtc TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS IX_RemoteSystemCache_Name ON RemoteSystemCache(Name COLLATE NOCASE);

            CREATE TABLE IF NOT EXISTS SpanshStatusCache (
                SystemAddress INTEGER PRIMARY KEY,
                Status TEXT NOT NULL,
                ScannedBodies INTEGER NOT NULL DEFAULT 0,
                BodyCount INTEGER NOT NULL DEFAULT 0,
                CheckedAtUtc TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS SpanshSectorSystems (
                SystemAddress INTEGER PRIMARY KEY,
                Name TEXT NOT NULL COLLATE NOCASE,
                X REAL NOT NULL,
                Y REAL NOT NULL,
                Z REAL NOT NULL,
                PrimaryStarClass TEXT,
                BodyCount INTEGER NOT NULL DEFAULT 0,
                ScannedBodies INTEGER NOT NULL DEFAULT 0,
                IsComplete INTEGER NOT NULL DEFAULT 0,
                EstimatedValue INTEGER NOT NULL DEFAULT 0,
                UpdatedAtUtc TEXT,
                FetchedAtUtc TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS IX_SpanshSector_XYZ ON SpanshSectorSystems(X, Y, Z);

            CREATE TABLE IF NOT EXISTS EdsmUplinkQueue (
                Id INTEGER PRIMARY KEY AUTOINCREMENT,
                SystemAddress INTEGER NOT NULL,
                EventTimestamp TEXT NOT NULL,
                EventName TEXT NOT NULL,
                EventJson TEXT NOT NULL,
                Status TEXT NOT NULL DEFAULT 'Pending',
                Attempts INTEGER NOT NULL DEFAULT 0,
                LastError TEXT,
                SentAtUtc TEXT,
                UNIQUE(EventTimestamp, EventName, SystemAddress)
            );

            CREATE TABLE IF NOT EXISTS ImportedLogFiles (
                FileName TEXT PRIMARY KEY,
                LastByteOffset INTEGER NOT NULL DEFAULT 0,
                FileLength INTEGER NOT NULL DEFAULT 0,
                LastWriteTimeUtc TEXT NOT NULL,
                EventsProcessed INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS CommanderState (
                Id INTEGER PRIMARY KEY CHECK (Id = 1),
                CommanderName TEXT NOT NULL DEFAULT '404NyanFound',
                ShipName TEXT NOT NULL DEFAULT '',
                ShipIdent TEXT NOT NULL DEFAULT '',
                ShipType TEXT NOT NULL DEFAULT '',
                FuelLevel REAL NOT NULL DEFAULT 0,
                FuelCapacity REAL NOT NULL DEFAULT 64,
                Credits INTEGER NOT NULL DEFAULT 0,
                CurrentSystemAddress INTEGER,
                ActiveNavRouteJson TEXT
            );

            CREATE TABLE IF NOT EXISTS AppSettings (
                Key TEXT PRIMARY KEY,
                ValueJson TEXT NOT NULL
            );
            """;
        cmd.ExecuteNonQuery();

        // Safe additive column migrations for existing databases
        try
        {
            using var mig = conn.CreateCommand();
            mig.CommandText = "ALTER TABLE EdsmCache ADD COLUMN CoordsLocked INTEGER;";
            mig.ExecuteNonQuery();
        }
        catch { /* Column already exists */ }

        try
        {
            using var mig2 = conn.CreateCommand();
            mig2.CommandText = "ALTER TABLE EdsmCache ADD COLUMN NeedsMoreAnchors INTEGER NOT NULL DEFAULT 0;";
            mig2.ExecuteNonQuery();
        }
        catch { /* Column already exists */ }

        try
        {
            using var mig2b = conn.CreateCommand();
            mig2b.CommandText = "ALTER TABLE EdsmCache ADD COLUMN LocallyTrilaterated INTEGER NOT NULL DEFAULT 0;";
            mig2b.ExecuteNonQuery();
        }
        catch { /* Column already exists */ }

        try
        {
            using var mig3 = conn.CreateCommand();
            mig3.CommandText = "ALTER TABLE EdsmAnchors ADD COLUMN ConfirmedLocked INTEGER NOT NULL DEFAULT 1;";
            mig3.ExecuteNonQuery();
        }
        catch { /* Column already exists */ }

        try
        {
            using var mig4 = conn.CreateCommand();
            mig4.CommandText = "ALTER TABLE EdsmAnchors ADD COLUMN LastVerifiedAtUtc TEXT;";
            mig4.ExecuteNonQuery();
        }
        catch { /* Column already exists */ }

        try
        {
            using var mig5 = conn.CreateCommand();
            mig5.CommandText = "ALTER TABLE EdsmCache ADD COLUMN TrilaterationAnchorCount INTEGER;";
            mig5.ExecuteNonQuery();
        }
        catch { /* Column already exists */ }

        try
        {
            using var mig6 = conn.CreateCommand();
            mig6.CommandText = "ALTER TABLE BodyRings ADD COLUMN IsMapped INTEGER NOT NULL DEFAULT 0;";
            mig6.ExecuteNonQuery();
        }
        catch { /* Column already exists */ }

        try
        {
            using var mig7 = conn.CreateCommand();
            mig7.CommandText = "ALTER TABLE BodyRings ADD COLUMN RingBodyId INTEGER;";
            mig7.ExecuteNonQuery();
        }
        catch { /* Column already exists */ }

        // One-time repair migration: rescue any previous ghost "Planet" rows created by probing planetary rings
        // (e.g. "... A 5 A Ring"), move their IsMapped + hotspot signals onto the real parent planet's BodyRings row,
        // and clean up the ghost planet row.
        using (var checkRingMig = conn.CreateCommand())
        {
            checkRingMig.CommandText = "SELECT COUNT(*) FROM AppSettings WHERE Key = 'ring_scan_migrate_v1';";
            if (Convert.ToInt32(checkRingMig.ExecuteScalar()) == 0)
            {
                using var txMig = conn.BeginTransaction();
                var ghostRings = new List<(long GhostId, long SysAddr, int RingBodyId, string Name, bool IsMapped)>();
                using (var qGhost = conn.CreateCommand())
                {
                    qGhost.Transaction = txMig;
                    qGhost.CommandText = """
                        SELECT Id, SystemAddress, BodyId, Name, IsMappedByCmdr
                        FROM Bodies
                        WHERE Name LIKE '% Ring' AND SubType IS NULL AND Radius IS NULL AND Mass IS NULL;
                        """;
                    using var r = qGhost.ExecuteReader();
                    while (r.Read())
                    {
                        var gName = r.GetString(3);
                        if (IsRingBodyName(gName))
                            ghostRings.Add((r.GetInt64(0), r.GetInt64(1), r.GetInt32(2), gName, r.GetInt32(4) == 1));
                    }
                }

                var touchedSystems = new HashSet<long>();
                foreach (var (GhostId, SysAddr, RingBodyId, Name, IsMapped) in ghostRings)
                {
                    var ghostSigs = new List<BodySignalRecord>();
                    using (var qSig = conn.CreateCommand())
                    {
                        qSig.Transaction = txMig;
                        qSig.CommandText = "SELECT Source, SignalType, LocalizedName, Count FROM BodySignals WHERE BodyRowId = $gid;";
                        qSig.Parameters.AddWithValue("$gid", GhostId);
                        using var sr = qSig.ExecuteReader();
                        while (sr.Read())
                        {
                            ghostSigs.Add(new BodySignalRecord
                            {
                                Source = sr.GetString(0),
                                SignalType = sr.GetString(1),
                                LocalizedName = sr.GetString(2),
                                Count = sr.GetInt32(3)
                            });
                        }
                    }

                    RecordRingScanOrHotspots(conn, txMig, SysAddr, RingBodyId, Name, IsMapped || ghostSigs.Count > 0, ghostSigs);

                    using var delGhost = conn.CreateCommand();
                    delGhost.Transaction = txMig;
                    delGhost.CommandText = "DELETE FROM Bodies WHERE Id = $gid;";
                    delGhost.Parameters.AddWithValue("$gid", GhostId);
                    delGhost.ExecuteNonQuery();
                    touchedSystems.Add(SysAddr);
                }

                foreach (var addr in touchedSystems)
                    RecalculateSystemTotals(conn, txMig, addr);

                using (var markMig = conn.CreateCommand())
                {
                    markMig.Transaction = txMig;
                    markMig.CommandText = "INSERT OR REPLACE INTO AppSettings (Key, ValueJson) VALUES ('ring_scan_migrate_v1', 'true');";
                    markMig.ExecuteNonQuery();
                }
                txMig.Commit();
            }
        }

        // Seed canonical confirmed-locked galactic anchor stars if not yet present
        using var seed = conn.CreateCommand();
        seed.CommandText = """
            INSERT OR IGNORE INTO EdsmAnchors (Name, SystemAddress, X, Y, Z, SourceRegion, IsCanonical, FetchedAtUtc) VALUES
            ('Sol', 10477373803, 0.0, 0.0, 0.0, 'Canonical Core', 1, $now),
            ('Sagittarius A*', 1280702003, 25.21875, -20.90625, 25899.96875, 'Galactic Core', 1, $now),
            ('Colonia', 3238296097059, -9530.5, -910.28125, 19808.125, 'Colonia Sector', 1, $now),
            ('Beagle Point', 1250550666, -1111.5625, -134.21875, 65269.75, 'Galactic Rim', 1, $now),
            ('Achenar', 1291821922, 67.5, -119.46875, 24.84375, 'Imperial Core', 1, $now),
            ('Alioth', 1109989017963, -33.65625, 72.46875, -20.65625, 'Alliance Core', 1, $now);
            """;
        seed.Parameters.AddWithValue("$now", DateTime.UtcNow.ToString("O"));
        seed.ExecuteNonQuery();

        // One-time repair migration: clear any CoordsLocked flags previously inferred from submit-distances msgnum 102/104
        // so EDSM's authoritative /api-v1/systems coordsLocked boolean is re-verified cleanly!
        using var checkMig = conn.CreateCommand();
        checkMig.CommandText = "SELECT COUNT(*) FROM AppSettings WHERE Key = 'edsm_lock_fix_v1';";
        if (Convert.ToInt32(checkMig.ExecuteScalar()) == 0)
        {
            using var fix = conn.CreateCommand();
            fix.CommandText = """
                UPDATE EdsmCache SET CoordsLocked = NULL, NeedsMoreAnchors = 0;
                INSERT OR REPLACE INTO AppSettings (Key, ValueJson) VALUES ('edsm_lock_fix_v1', 'true');
                """;
            fix.ExecuteNonQuery();
        }

        // One-time repair migration v2: preserve locally-trilaterated status while re-checking true EDSM Green vs Orange status
        // (fixing earlier rows where calculatedOk 102/104 accidentally set CoordsLocked = 1) — zero re-trilateration spam!
        using var checkMig2 = conn.CreateCommand();
        checkMig2.CommandText = "SELECT COUNT(*) FROM AppSettings WHERE Key = 'edsm_lock_fix_v2';";
        if (Convert.ToInt32(checkMig2.ExecuteScalar()) == 0)
        {
            using var fix2 = conn.CreateCommand();
            fix2.CommandText = """
                UPDATE EdsmCache SET LocallyTrilaterated = 1, CoordsLocked = NULL WHERE CoordsLocked = 1;
                INSERT OR REPLACE INTO AppSettings (Key, ValueJson) VALUES ('edsm_lock_fix_v2', 'true');
                """;
            fix2.ExecuteNonQuery();
        }

        // Enforce hard 100-anchor cap on startup using spatially scattered farthest-point pruning
        PruneEdsmAnchorsToCapInternal(conn, null, MaxCachedAnchors);
    }

    public async Task ExecuteWriteTransactionAsync(Action<SqliteConnection, SqliteTransaction> work, CancellationToken ct = default)
    {
        await _writeLock.WaitAsync(ct);
        try
        {
            using var conn = OpenConnection();
            using var tx = conn.BeginTransaction();
            work(conn, tx);
            tx.Commit();
        }
        finally
        {
            _writeLock.Release();
        }
    }

    public async Task<Dictionary<long, string>> ResetCartographyDataAsync(CancellationToken ct = default)
    {
        var savedNotes = new Dictionary<long, string>();
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using (var noteCmd = conn.CreateCommand())
            {
                noteCmd.Transaction = tx;
                noteCmd.CommandText = "SELECT SystemAddress, Notes FROM StarSystems WHERE Notes IS NOT NULL AND TRIM(Notes) != '';";
                using var r = noteCmd.ExecuteReader();
                while (r.Read())
                {
                    savedNotes[r.GetInt64(0)] = r.GetString(1);
                }
            }

            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = """
                DELETE FROM RingHotspots;
                DELETE FROM BodyRings;
                DELETE FROM BodyMaterials;
                DELETE FROM BodySignals;
                DELETE FROM Bodies;
                DELETE FROM SystemSignals;
                DELETE FROM Stations;
                DELETE FROM JumpHistory;
                DELETE FROM StarSystems;
                DELETE FROM ImportedLogFiles;
                DELETE FROM CommanderState;
                """;
            cmd.ExecuteNonQuery();
        }, ct);
        return savedNotes;
    }

    public async Task RestoreSystemNotesAsync(Dictionary<long, string> notesByAddress, CancellationToken ct = default)
    {
        if (notesByAddress.Count == 0) return;
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            foreach (var kv in notesByAddress)
            {
                using var cmd = conn.CreateCommand();
                cmd.Transaction = tx;
                cmd.CommandText = "UPDATE StarSystems SET Notes = $notes WHERE SystemAddress = $addr;";
                cmd.Parameters.AddWithValue("$notes", kv.Value);
                cmd.Parameters.AddWithValue("$addr", kv.Key);
                cmd.ExecuteNonQuery();
            }
        }, ct);
    }

    // =========================================================================
    // NON-DESTRUCTIVE UPSERT HELPERS (called inside a transaction)
    // =========================================================================

    public static void UpsertSystem(
        SqliteConnection conn,
        SqliteTransaction tx,
        long systemAddress,
        string name,
        double? x = null,
        double? y = null,
        double? z = null,
        string? primaryStarClass = null,
        string? allegiance = null,
        string? economy = null,
        string? government = null,
        string? security = null,
        long? population = null,
        int? bodyCount = null,
        int? nonBodyCount = null,
        bool? isHonked = null,
        bool? allBodiesFound = null,
        bool markVisited = false,
        DateTime? visitTimestamp = null)
    {
        if (systemAddress == 0) return;

        using var check = conn.CreateCommand();
        check.Transaction = tx;
        check.CommandText = "SELECT SystemAddress, FirstVisitedAt, LastVisitedAt, VisitCount FROM StarSystems WHERE SystemAddress = $addr;";
        check.Parameters.AddWithValue("$addr", systemAddress);

        bool exists = false;
        string? existingFirst = null;
        string? existingLast = null;
        int existingVisits = 0;

        using (var reader = check.ExecuteReader())
        {
            if (reader.Read())
            {
                exists = true;
                existingFirst = reader.IsDBNull(1) ? null : reader.GetString(1);
                existingLast = reader.IsDBNull(2) ? null : reader.GetString(2);
                existingVisits = reader.GetInt32(3);
            }
        }

        var visitIso = visitTimestamp?.ToUniversalTime().ToString("O");

        if (!exists)
        {
            using var ins = conn.CreateCommand();
            ins.Transaction = tx;
            ins.CommandText = """
                INSERT INTO StarSystems (
                    SystemAddress, Name, X, Y, Z, PrimaryStarClass, Allegiance, Economy, Government, Security,
                    Population, BodyCount, NonBodyCount, IsHonked, AllBodiesFound, Visited, VisitCount, FirstVisitedAt, LastVisitedAt
                ) VALUES (
                    $addr, $name, $x, $y, $z, $star, $all, $eco, $gov, $sec,
                    $pop, $bc, $nbc, $honk, $allFound, $vis, $vCount, $firstVis, $lastVis
                );
                """;
            ins.Parameters.AddWithValue("$addr", systemAddress);
            ins.Parameters.AddWithValue("$name", name);
            ins.Parameters.AddWithValue("$x", x ?? 0.0);
            ins.Parameters.AddWithValue("$y", y ?? 0.0);
            ins.Parameters.AddWithValue("$z", z ?? 0.0);
            ins.Parameters.AddWithValue("$star", (object?)primaryStarClass ?? DBNull.Value);
            ins.Parameters.AddWithValue("$all", (object?)allegiance ?? DBNull.Value);
            ins.Parameters.AddWithValue("$eco", (object?)economy ?? DBNull.Value);
            ins.Parameters.AddWithValue("$gov", (object?)government ?? DBNull.Value);
            ins.Parameters.AddWithValue("$sec", (object?)security ?? DBNull.Value);
            ins.Parameters.AddWithValue("$pop", population ?? 0L);
            ins.Parameters.AddWithValue("$bc", bodyCount ?? 0);
            ins.Parameters.AddWithValue("$nbc", nonBodyCount ?? 0);
            ins.Parameters.AddWithValue("$honk", isHonked == true ? 1 : 0);
            ins.Parameters.AddWithValue("$allFound", allBodiesFound == true ? 1 : 0);
            ins.Parameters.AddWithValue("$vis", markVisited ? 1 : 0);
            ins.Parameters.AddWithValue("$vCount", markVisited ? 1 : 0);
            ins.Parameters.AddWithValue("$firstVis", (object?)(markVisited ? visitIso : null) ?? DBNull.Value);
            ins.Parameters.AddWithValue("$lastVis", (object?)(markVisited ? visitIso : null) ?? DBNull.Value);
            ins.ExecuteNonQuery();
            return;
        }

        // Non-destructive merge update
        var newFirst = existingFirst;
        var newLast = existingLast;
        if (markVisited && visitIso is not null)
        {
            if (newFirst is null || string.CompareOrdinal(visitIso, newFirst) < 0) newFirst = visitIso;
            if (newLast is null || string.CompareOrdinal(visitIso, newLast) > 0) newLast = visitIso;
        }

        using var upd = conn.CreateCommand();
        upd.Transaction = tx;
        upd.CommandText = """
            UPDATE StarSystems SET
                Name = CASE WHEN $name != '' THEN $name ELSE Name END,
                X = COALESCE($x, X),
                Y = COALESCE($y, Y),
                Z = COALESCE($z, Z),
                PrimaryStarClass = COALESCE($star, PrimaryStarClass),
                Allegiance = COALESCE($all, Allegiance),
                Economy = COALESCE($eco, Economy),
                Government = COALESCE($gov, Government),
                Security = COALESCE($sec, Security),
                Population = COALESCE($pop, Population),
                BodyCount = CASE WHEN $bc IS NOT NULL AND $bc > BodyCount THEN $bc ELSE BodyCount END,
                NonBodyCount = CASE WHEN $nbc IS NOT NULL AND $nbc > NonBodyCount THEN $nbc ELSE NonBodyCount END,
                IsHonked = CASE WHEN $honk = 1 THEN 1 ELSE IsHonked END,
                AllBodiesFound = CASE WHEN $allFound = 1 THEN 1 ELSE AllBodiesFound END,
                Visited = CASE WHEN $vis = 1 THEN 1 ELSE Visited END,
                FirstVisitedAt = COALESCE($firstVis, FirstVisitedAt),
                LastVisitedAt = COALESCE($lastVis, LastVisitedAt)
            WHERE SystemAddress = $addr;
            """;
        upd.Parameters.AddWithValue("$addr", systemAddress);
        upd.Parameters.AddWithValue("$name", name);
        upd.Parameters.AddWithValue("$x", x.HasValue ? x.Value : DBNull.Value);
        upd.Parameters.AddWithValue("$y", y.HasValue ? y.Value : DBNull.Value);
        upd.Parameters.AddWithValue("$z", z.HasValue ? z.Value : DBNull.Value);
        upd.Parameters.AddWithValue("$star", (object?)primaryStarClass ?? DBNull.Value);
        upd.Parameters.AddWithValue("$all", (object?)allegiance ?? DBNull.Value);
        upd.Parameters.AddWithValue("$eco", (object?)economy ?? DBNull.Value);
        upd.Parameters.AddWithValue("$gov", (object?)government ?? DBNull.Value);
        upd.Parameters.AddWithValue("$sec", (object?)security ?? DBNull.Value);
        upd.Parameters.AddWithValue("$pop", population.HasValue ? population.Value : DBNull.Value);
        upd.Parameters.AddWithValue("$bc", bodyCount.HasValue ? bodyCount.Value : DBNull.Value);
        upd.Parameters.AddWithValue("$nbc", nonBodyCount.HasValue ? nonBodyCount.Value : DBNull.Value);
        upd.Parameters.AddWithValue("$honk", isHonked == true ? 1 : 0);
        upd.Parameters.AddWithValue("$allFound", allBodiesFound == true ? 1 : 0);
        upd.Parameters.AddWithValue("$vis", markVisited ? 1 : 0);
        upd.Parameters.AddWithValue("$firstVis", (object?)newFirst ?? DBNull.Value);
        upd.Parameters.AddWithValue("$lastVis", (object?)newLast ?? DBNull.Value);
        upd.ExecuteNonQuery();
    }

    public static bool InsertJumpHistory(
        SqliteConnection conn,
        SqliteTransaction tx,
        DateTime timestamp,
        string eventType,
        long systemAddress,
        long? fromSystemAddress,
        double jumpDist,
        double fuelUsed,
        double fuelLevel,
        string? shipName,
        string? shipType)
    {
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = """
            INSERT OR IGNORE INTO JumpHistory (
                Timestamp, EventType, SystemAddress, FromSystemAddress, JumpDist, FuelUsed, FuelLevel, ShipName, ShipType
            ) VALUES (
                $ts, $ev, $addr, $from, $dist, $fuelUsed, $fuelLevel, $shipName, $shipType
            );
            """;
        cmd.Parameters.AddWithValue("$ts", timestamp.ToUniversalTime().ToString("O"));
        cmd.Parameters.AddWithValue("$ev", eventType);
        cmd.Parameters.AddWithValue("$addr", systemAddress);
        cmd.Parameters.AddWithValue("$from", fromSystemAddress.HasValue ? fromSystemAddress.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$dist", jumpDist);
        cmd.Parameters.AddWithValue("$fuelUsed", fuelUsed);
        cmd.Parameters.AddWithValue("$fuelLevel", fuelLevel);
        cmd.Parameters.AddWithValue("$shipName", (object?)shipName ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$shipType", (object?)shipType ?? DBNull.Value);
        var inserted = cmd.ExecuteNonQuery() > 0;

        if (inserted)
        {
            using var updVisits = conn.CreateCommand();
            updVisits.Transaction = tx;
            updVisits.CommandText = """
                UPDATE StarSystems
                SET VisitCount = (SELECT COUNT(*) FROM JumpHistory WHERE SystemAddress = $addr),
                    Visited = 1
                WHERE SystemAddress = $addr;
                """;
            updVisits.Parameters.AddWithValue("$addr", systemAddress);
            updVisits.ExecuteNonQuery();
        }

        return inserted;
    }

    /// <summary>
    /// Non-destructive merge upsert for a body (Scan, ScanBaryCentre, or placeholder from Signals/DSS).
    /// Preserves FirstDiscoveredByCmdr / FirstMappedByCmdr / IsMappedByCmdr on revisits,
    /// while respecting in-game WasDiscovered==true on the initial scan and EDSM other-commander records.
    /// </summary>
    public static (long BodyRowId, bool IsNewBody, bool FirstDiscoveredByCmdr) UpsertBody(
        SqliteConnection conn,
        SqliteTransaction tx,
        BodyRecord incoming,
        bool hasDiscoveryFlags,
        string? rawJson = null)
    {
        using var sel = conn.CreateCommand();
        sel.Transaction = tx;
        sel.CommandText = """
            SELECT Id, Category, SubType, Mass, TerraformState, WasDiscovered, WasMapped, WasFootfalled,
                   FirstDiscoveredByCmdr, FirstMappedByCmdr, EdsmFirstDiscoverer, IsMappedByCmdr,
                   DssProbesUsed, DssEfficiencyTarget, DssEfficiencyAchieved, Name, ScanType
            FROM Bodies
            WHERE SystemAddress = $addr AND BodyId = $bid;
            """;
        sel.Parameters.AddWithValue("$addr", incoming.SystemAddress);
        sel.Parameters.AddWithValue("$bid", incoming.BodyId);

        long? existingId = null;
        string existingCat = "Planet";
        string? existingSubType = null;
        double? existingMass = null;
        string? existingTerra = null;
        bool existingWasDisc = false;
        bool existingWasMapped = false;
        bool existingWasFootfalled = false;
        bool existingFirstDiscByCmdr = false;
        bool existingFirstMappedByCmdr = false;
        string? existingEdsmDisc = null;
        bool existingIsMappedByCmdr = false;
        int? existingProbes = null;
        int? existingEffTarget = null;
        bool existingEffAchieved = false;
        string existingName = string.Empty;
        string? existingScanType = null;

        using (var r = sel.ExecuteReader())
        {
            if (r.Read())
            {
                existingId = r.GetInt64(0);
                existingCat = r.GetString(1);
                existingSubType = r.IsDBNull(2) ? null : r.GetString(2);
                existingMass = r.IsDBNull(3) ? null : r.GetDouble(3);
                existingTerra = r.IsDBNull(4) ? null : r.GetString(4);
                existingWasDisc = r.GetInt32(5) == 1;
                existingWasMapped = r.GetInt32(6) == 1;
                existingWasFootfalled = r.GetInt32(7) == 1;
                existingFirstDiscByCmdr = r.GetInt32(8) == 1;
                existingFirstMappedByCmdr = r.GetInt32(9) == 1;
                existingEdsmDisc = r.IsDBNull(10) ? null : r.GetString(10);
                existingIsMappedByCmdr = r.GetInt32(11) == 1;
                existingProbes = r.IsDBNull(12) ? null : r.GetInt32(12);
                existingEffTarget = r.IsDBNull(13) ? null : r.GetInt32(13);
                existingEffAchieved = r.GetInt32(14) == 1;
                existingName = r.IsDBNull(15) ? string.Empty : r.GetString(15);
                existingScanType = r.IsDBNull(16) ? null : r.GetString(16);
            }
        }

        // Resolve discovery flags non-destructively
        bool finalWasDisc;
        bool finalWasMapped;
        bool finalWasFootfalled;
        bool finalFirstDiscByCmdr;
        bool finalFirstMappedByCmdr;

        if (existingId is null)
        {
            finalWasDisc = incoming.WasDiscovered;
            finalWasMapped = incoming.WasMapped;
            finalWasFootfalled = incoming.WasFootfalled;
            // First scan: only FirstDiscoveredByCmdr if log explicitly reported WasDiscovered == false
            finalFirstDiscByCmdr = hasDiscoveryFlags && !incoming.WasDiscovered && incoming.Category is not ("Barycenter" or "Belt");
            finalFirstMappedByCmdr = incoming.IsMappedByCmdr && !incoming.WasMapped;
        }
        else
        {
            // Keep prior discovery truth:
            // If we already recorded FirstDiscoveredByCmdr=true (and no other EDSM discoverer overrode it), KEEP IT!
            // If existing row was an unscanned placeholder (e.g., created by FSSBodySignals or Barycenter with existingSubType == null)
            // OR if this Scan explicitly carries WasDiscovered=false and no prior scan/EDSM discoverer claimed it, mark First Discovery!
            var wasUnscannedPlaceholder = existingSubType is null;
            var wasSmartBuiltFill = existingScanType is "EDSM_GapFill" or "EDDN_Live" or "EDSM_Remote" or "Spansh_Sync" or "Spansh_GapFill" or "Spansh_Remote" or "Synthesized" or "EDSM_Synthesized" or "EDDN_Synthesized" or "Spansh_Synthesized";
            if ((wasUnscannedPlaceholder || wasSmartBuiltFill) && hasDiscoveryFlags)
            {
                finalWasDisc = incoming.WasDiscovered;
                finalWasMapped = incoming.WasMapped;
                finalFirstDiscByCmdr = !incoming.WasDiscovered && string.IsNullOrEmpty(existingEdsmDisc) && incoming.Category is not ("Barycenter" or "Belt");
            }
            else
            {
                finalWasDisc = existingWasDisc || incoming.WasDiscovered;
                finalWasMapped = existingWasMapped || incoming.WasMapped;
                finalFirstDiscByCmdr = (existingFirstDiscByCmdr || (hasDiscoveryFlags && !incoming.WasDiscovered && !existingWasDisc && incoming.Category is not ("Barycenter" or "Belt")))
                                       && string.IsNullOrEmpty(existingEdsmDisc);
            }
            finalWasFootfalled = existingWasFootfalled || incoming.WasFootfalled;
            finalFirstMappedByCmdr = existingFirstMappedByCmdr || (incoming.IsMappedByCmdr && !finalWasMapped);
        }

        var finalCat = !string.IsNullOrEmpty(incoming.Category) && (existingId is null || existingCat == "Barycenter" || incoming.Category != "Barycenter")
            ? incoming.Category
            : existingCat;
        var finalSubType = !string.IsNullOrEmpty(incoming.SubType) ? incoming.SubType : existingSubType;
        var finalMass = incoming.Mass ?? existingMass;
        var finalTerra = !string.IsNullOrEmpty(incoming.TerraformState) ? incoming.TerraformState : existingTerra;
        var finalIsMapped = existingIsMappedByCmdr || incoming.IsMappedByCmdr;
        var finalProbes = incoming.DssProbesUsed ?? existingProbes;
        var finalEffTarget = incoming.DssEfficiencyTarget ?? existingEffTarget;
        var finalEffAchieved = existingEffAchieved || incoming.DssEfficiencyAchieved;

        var vals = BodyValueCalculator.Calculate(
            finalCat,
            finalSubType,
            finalMass,
            finalTerra,
            finalFirstDiscByCmdr,
            finalWasMapped && !finalFirstMappedByCmdr,
            finalIsMapped,
            finalEffAchieved);

        long rowId;
        if (existingId is null)
        {
            using var ins = conn.CreateCommand();
            ins.Transaction = tx;
            ins.CommandText = """
                INSERT INTO Bodies (
                    SystemAddress, BodyId, Name, Category, SubType, StarSubclass, Luminosity, ScanType,
                    ParentBodyId, ParentType, ParentsJson, DistanceFromArrivalLS, Mass, Radius,
                    SurfaceGravity, SurfaceTemperature, SurfacePressure, Atmosphere, AtmosphereType,
                    AtmosphereCompositionJson, CompositionJson, Volcanism, ReserveLevel, TerraformState,
                    Landable, TidalLock, AgeMY, AbsoluteMagnitude,
                    SemiMajorAxis, Eccentricity, OrbitalInclination, Periapsis, OrbitalPeriod,
                    AscendingNode, MeanAnomaly, RotationPeriod, AxialTilt,
                    WasDiscovered, WasMapped, WasFootfalled, FirstDiscoveredByCmdr, FirstMappedByCmdr,
                    IsMappedByCmdr, DssProbesUsed, DssEfficiencyTarget, DssEfficiencyAchieved,
                    EstimatedFssValue, EstimatedCurrentValue, EstimatedPotentialDssValue, EstimatedHonkValue, RawJson
                ) VALUES (
                    $addr, $bid, $name, $cat, $sub, $subCls, $lum, $scanType,
                    $pId, $pType, $pJson, $dist, $mass, $rad,
                    $grav, $temp, $pres, $atmo, $atmoType,
                    $atmoComp, $comp, $volc, $res, $terra,
                    $land, $tidal, $age, $absMag,
                    $sma, $ecc, $inc, $peri, $period,
                    $asc, $mean, $rot, $tilt,
                    $wasDisc, $wasMap, $wasFoot, $firstDisc, $firstMap,
                    $isMap, $probes, $effTarget, $effAch,
                    $fssVal, $curVal, $potVal, $honkVal, $raw
                );
                SELECT last_insert_rowid();
                """;
            BindBodyParams(ins, incoming, finalCat, finalSubType, finalMass, finalTerra,
                finalWasDisc, finalWasMapped, finalWasFootfalled, finalFirstDiscByCmdr, finalFirstMappedByCmdr,
                finalIsMapped, finalProbes, finalEffTarget, finalEffAchieved, vals, rawJson);
            rowId = (long)ins.ExecuteScalar()!;
        }
        else
        {
            rowId = existingId.Value;
            using var upd = conn.CreateCommand();
            upd.Transaction = tx;
            upd.CommandText = """
                UPDATE Bodies SET
                    Name = CASE WHEN $name != '' THEN $name ELSE Name END,
                    Category = $cat,
                    SubType = COALESCE($sub, SubType),
                    StarSubclass = COALESCE($subCls, StarSubclass),
                    Luminosity = COALESCE($lum, Luminosity),
                    ScanType = COALESCE($scanType, ScanType),
                    ParentBodyId = COALESCE($pId, ParentBodyId),
                    ParentType = COALESCE($pType, ParentType),
                    ParentsJson = COALESCE($pJson, ParentsJson),
                    DistanceFromArrivalLS = COALESCE($dist, DistanceFromArrivalLS),
                    Mass = COALESCE($mass, Mass),
                    Radius = COALESCE($rad, Radius),
                    SurfaceGravity = COALESCE($grav, SurfaceGravity),
                    SurfaceTemperature = COALESCE($temp, SurfaceTemperature),
                    SurfacePressure = COALESCE($pres, SurfacePressure),
                    Atmosphere = CASE WHEN $atmo IS NOT NULL AND $atmo != '' THEN $atmo ELSE Atmosphere END,
                    AtmosphereType = CASE WHEN $atmoType IS NOT NULL AND $atmoType != '' THEN $atmoType ELSE AtmosphereType END,
                    AtmosphereCompositionJson = COALESCE($atmoComp, AtmosphereCompositionJson),
                    CompositionJson = COALESCE($comp, CompositionJson),
                    Volcanism = CASE WHEN $volc IS NOT NULL AND $volc != '' THEN $volc ELSE Volcanism END,
                    ReserveLevel = COALESCE($res, ReserveLevel),
                    TerraformState = CASE WHEN $terra IS NOT NULL AND $terra != '' THEN $terra ELSE TerraformState END,
                    Landable = COALESCE($land, Landable),
                    TidalLock = COALESCE($tidal, TidalLock),
                    AgeMY = COALESCE($age, AgeMY),
                    AbsoluteMagnitude = COALESCE($absMag, AbsoluteMagnitude),
                    SemiMajorAxis = COALESCE($sma, SemiMajorAxis),
                    Eccentricity = COALESCE($ecc, Eccentricity),
                    OrbitalInclination = COALESCE($inc, OrbitalInclination),
                    Periapsis = COALESCE($peri, Periapsis),
                    OrbitalPeriod = COALESCE($period, OrbitalPeriod),
                    AscendingNode = COALESCE($asc, AscendingNode),
                    MeanAnomaly = COALESCE($mean, MeanAnomaly),
                    RotationPeriod = COALESCE($rot, RotationPeriod),
                    AxialTilt = COALESCE($tilt, AxialTilt),
                    WasDiscovered = $wasDisc,
                    WasMapped = $wasMap,
                    WasFootfalled = $wasFoot,
                    FirstDiscoveredByCmdr = $firstDisc,
                    FirstMappedByCmdr = $firstMap,
                    IsMappedByCmdr = $isMap,
                    DssProbesUsed = $probes,
                    DssEfficiencyTarget = $effTarget,
                    DssEfficiencyAchieved = $effAch,
                    EstimatedFssValue = $fssVal,
                    EstimatedCurrentValue = $curVal,
                    EstimatedPotentialDssValue = $potVal,
                    EstimatedHonkValue = $honkVal,
                    RawJson = COALESCE($raw, RawJson)
                WHERE Id = $id;
                """;
            upd.Parameters.AddWithValue("$id", rowId);
            BindBodyParams(upd, incoming, finalCat, finalSubType, finalMass, finalTerra,
                finalWasDisc, finalWasMapped, finalWasFootfalled, finalFirstDiscByCmdr, finalFirstMappedByCmdr,
                finalIsMapped, finalProbes, finalEffTarget, finalEffAchieved, vals, rawJson);
            upd.ExecuteNonQuery();
        }

        // Upsert child collections (Rings, Materials, Signals)
        foreach (var ring in incoming.Rings)
        {
            using var rc = conn.CreateCommand();
            rc.Transaction = tx;
            rc.CommandText = """
                INSERT INTO BodyRings (BodyRowId, Name, RingClass, MassMT, InnerRad, OuterRad)
                VALUES ($bid, $name, $cls, $mass, $in, $out)
                ON CONFLICT(BodyRowId, Name) DO UPDATE SET
                    RingClass = CASE WHEN excluded.RingClass != '' THEN excluded.RingClass ELSE BodyRings.RingClass END,
                    MassMT = CASE WHEN excluded.MassMT > 0 THEN excluded.MassMT ELSE BodyRings.MassMT END,
                    InnerRad = CASE WHEN excluded.InnerRad > 0 THEN excluded.InnerRad ELSE BodyRings.InnerRad END,
                    OuterRad = CASE WHEN excluded.OuterRad > 0 THEN excluded.OuterRad ELSE BodyRings.OuterRad END;
                """;
            rc.Parameters.AddWithValue("$bid", rowId);
            rc.Parameters.AddWithValue("$name", ring.Name);
            rc.Parameters.AddWithValue("$cls", ring.RingClass);
            rc.Parameters.AddWithValue("$mass", ring.MassMT);
            rc.Parameters.AddWithValue("$in", ring.InnerRad);
            rc.Parameters.AddWithValue("$out", ring.OuterRad);
            rc.ExecuteNonQuery();
        }

        foreach (var mat in incoming.Materials)
        {
            using var mc = conn.CreateCommand();
            mc.Transaction = tx;
            mc.CommandText = """
                INSERT INTO BodyMaterials (BodyRowId, Name, Percent)
                VALUES ($bid, $name, $pct)
                ON CONFLICT(BodyRowId, Name) DO UPDATE SET Percent = excluded.Percent;
                """;
            mc.Parameters.AddWithValue("$bid", rowId);
            mc.Parameters.AddWithValue("$name", mat.Name);
            mc.Parameters.AddWithValue("$pct", mat.Percent);
            mc.ExecuteNonQuery();
        }

        foreach (var sig in incoming.Signals)
        {
            UpsertBodySignal(conn, tx, rowId, sig);
        }

        // Update PrimaryStarClass on parent system if this is arrival star (Distance == 0 or lowest star)
        if (finalCat == "Star" && !string.IsNullOrEmpty(finalSubType) && (incoming.DistanceFromArrivalLS is <= 0.01 or null))
        {
            using var upStar = conn.CreateCommand();
            upStar.Transaction = tx;
            upStar.CommandText = "UPDATE StarSystems SET PrimaryStarClass = $sc WHERE SystemAddress = $addr;";
            upStar.Parameters.AddWithValue("$sc", finalSubType);
            upStar.Parameters.AddWithValue("$addr", incoming.SystemAddress);
            upStar.ExecuteNonQuery();
        }

        bool isNewLocalScan =
            existingId is null ||
            string.IsNullOrWhiteSpace(existingScanType) ||
            existingScanType.StartsWith("EDSM", StringComparison.OrdinalIgnoreCase) ||
            existingScanType.StartsWith("EDDN", StringComparison.OrdinalIgnoreCase) ||
            existingScanType.StartsWith("Spansh", StringComparison.OrdinalIgnoreCase);

        return (rowId, isNewLocalScan, finalFirstDiscByCmdr);
    }

    public static void UpsertBodySignal(SqliteConnection conn, SqliteTransaction tx, long bodyRowId, BodySignalRecord sig)
    {
        using var sc = conn.CreateCommand();
        sc.Transaction = tx;
        sc.CommandText = """
            INSERT INTO BodySignals (BodyRowId, Source, SignalType, LocalizedName, Count)
            VALUES ($bid, $src, $type, $loc, $cnt)
            ON CONFLICT(BodyRowId, Source, SignalType) DO UPDATE SET
                LocalizedName = CASE WHEN excluded.LocalizedName != '' THEN excluded.LocalizedName ELSE BodySignals.LocalizedName END,
                Count = CASE WHEN excluded.Count > BodySignals.Count THEN excluded.Count ELSE BodySignals.Count END;
            """;
        sc.Parameters.AddWithValue("$bid", bodyRowId);
        sc.Parameters.AddWithValue("$src", sig.Source);
        sc.Parameters.AddWithValue("$type", sig.SignalType);
        sc.Parameters.AddWithValue("$loc", sig.LocalizedName);
        sc.Parameters.AddWithValue("$cnt", sig.Count);
        sc.ExecuteNonQuery();
    }

    public static void UpsertSystemSignal(SqliteConnection conn, SqliteTransaction tx, SystemSignalRecord sig)
    {
        using var sc = conn.CreateCommand();
        sc.Transaction = tx;
        sc.CommandText = """
            INSERT INTO SystemSignals (SystemAddress, SignalName, LocalizedName, SignalType, IsNotablePhenomenon, IsStation, ThreatLevel, FirstSeenAt)
            VALUES ($addr, $name, $loc, $type, $nsp, $st, $threat, $seen)
            ON CONFLICT(SystemAddress, SignalName) DO UPDATE SET
                LocalizedName = CASE WHEN excluded.LocalizedName != '' THEN excluded.LocalizedName ELSE SystemSignals.LocalizedName END,
                IsNotablePhenomenon = CASE WHEN excluded.IsNotablePhenomenon = 1 THEN 1 ELSE SystemSignals.IsNotablePhenomenon END;
            """;
        sc.Parameters.AddWithValue("$addr", sig.SystemAddress);
        sc.Parameters.AddWithValue("$name", sig.SignalName);
        sc.Parameters.AddWithValue("$loc", sig.LocalizedName);
        sc.Parameters.AddWithValue("$type", (object?)sig.SignalType ?? DBNull.Value);
        sc.Parameters.AddWithValue("$nsp", sig.IsNotablePhenomenon ? 1 : 0);
        sc.Parameters.AddWithValue("$st", sig.IsStation ? 1 : 0);
        sc.Parameters.AddWithValue("$threat", sig.ThreatLevel.HasValue ? sig.ThreatLevel.Value : DBNull.Value);
        sc.Parameters.AddWithValue("$seen", sig.FirstSeenAt.ToUniversalTime().ToString("O"));
        sc.ExecuteNonQuery();
    }

    public static void RecalculateSystemTotals(SqliteConnection conn, SqliteTransaction tx, long systemAddress)
    {
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = """
            UPDATE StarSystems SET
                TotalEstimatedValue = COALESCE((SELECT SUM(EstimatedCurrentValue) FROM Bodies WHERE SystemAddress = $addr), 0),
                MaxPotentialValue = COALESCE((SELECT SUM(EstimatedPotentialDssValue) FROM Bodies WHERE SystemAddress = $addr), 0)
            WHERE SystemAddress = $addr;
            """;
        cmd.Parameters.AddWithValue("$addr", systemAddress);
        cmd.ExecuteNonQuery();
    }

    public static void MarkAllBodiesFoundIfComplete(SqliteConnection conn, SqliteTransaction tx, long systemAddress, int? knownBodyCount = null)
    {
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = """
            UPDATE StarSystems
            SET BodyCount = CASE WHEN $bc IS NOT NULL AND $bc > BodyCount THEN $bc ELSE BodyCount END,
                AllBodiesFound = CASE
                    WHEN COALESCE(CASE WHEN $bc IS NOT NULL AND $bc > BodyCount THEN $bc ELSE BodyCount END, 0) > 0
                     AND (SELECT COUNT(*) FROM Bodies WHERE SystemAddress = $addr AND Category IN ('Star','Planet') AND Name != '')
                         >= COALESCE(CASE WHEN $bc IS NOT NULL AND $bc > BodyCount THEN $bc ELSE BodyCount END, 0)
                    THEN 1
                    ELSE AllBodiesFound
                END
            WHERE SystemAddress = $addr;
            """;
        cmd.Parameters.AddWithValue("$addr", systemAddress);
        cmd.Parameters.AddWithValue("$bc", knownBodyCount.HasValue ? knownBodyCount.Value : DBNull.Value);
        cmd.ExecuteNonQuery();
    }

    public static void MarkBodyDssMapped(
        SqliteConnection conn,
        SqliteTransaction tx,
        long systemAddress,
        int bodyId,
        string? bodyName,
        int probesUsed,
        int efficiencyTarget)
    {
        var effAchieved = efficiencyTarget > 0 && probesUsed <= efficiencyTarget;
        var placeholder = new BodyRecord
        {
            SystemAddress = systemAddress,
            BodyId = bodyId,
            Name = bodyName ?? string.Empty,
            Category = "Planet",
            IsMappedByCmdr = true,
            DssProbesUsed = probesUsed,
            DssEfficiencyTarget = efficiencyTarget,
            DssEfficiencyAchieved = effAchieved
        };
        UpsertBody(conn, tx, placeholder, hasDiscoveryFlags: false);
        RecalculateSystemTotals(conn, tx, systemAddress);
    }

    public static bool IsRingBodyName(string? bodyName)
    {
        if (string.IsNullOrWhiteSpace(bodyName)) return false;
        var trimmed = bodyName.Trim();
        return MyRegex.IsMatch(trimmed);
    }

    public static string StripRingSuffix(string ringBodyName)
    {
        return MyRegex1.Replace(ringBodyName.Trim(), string.Empty).Trim();
    }

    /// <summary>
    /// Attaches a planetary ring DSS scan (SAAScanComplete) and/or mineral hotspot signals (SAASignalsFound)
    /// directly onto the real parent body's BodyRings row rather than creating a ghost Planet row.
    /// </summary>
    public static (bool Matched, int? ParentBodyId, string? ParentBodyName, List<RingHotspotRecord> Hotspots) RecordRingScanOrHotspots(
        SqliteConnection conn,
        SqliteTransaction tx,
        long systemAddress,
        int ringBodyId,
        string ringBodyName,
        bool markMapped,
        List<BodySignalRecord>? incomingHotspots)
    {
        long? ringRowId = null;
        int? parentBodyId = null;
        string? parentBodyName = null;

        // 1) Look up an existing BodyRings entry by exact ring Name or previously saved RingBodyId
        using (var findCmd = conn.CreateCommand())
        {
            findCmd.Transaction = tx;
            findCmd.CommandText = """
                SELECT r.Id, b.BodyId, b.Name
                FROM BodyRings r
                INNER JOIN Bodies b ON b.Id = r.BodyRowId
                WHERE b.SystemAddress = $addr
                  AND (LOWER(r.Name) = LOWER($rname) OR r.RingBodyId = $rbid)
                LIMIT 1;
                """;
            findCmd.Parameters.AddWithValue("$addr", systemAddress);
            findCmd.Parameters.AddWithValue("$rname", ringBodyName.Trim());
            findCmd.Parameters.AddWithValue("$rbid", ringBodyId);
            using var rr = findCmd.ExecuteReader();
            if (rr.Read())
            {
                ringRowId = rr.GetInt64(0);
                parentBodyId = rr.GetInt32(1);
                parentBodyName = rr.GetString(2);
            }
        }

        // 2) Fallback: if ring row wasn't created yet, locate parent body by stripping " [A-Z] Ring"
        if (!ringRowId.HasValue)
        {
            var expectedParentName = StripRingSuffix(ringBodyName);
            if (!string.IsNullOrWhiteSpace(expectedParentName))
            {
                long? parentRowId = null;
                using (var pCmd = conn.CreateCommand())
                {
                    pCmd.Transaction = tx;
                    pCmd.CommandText = """
                        SELECT Id, BodyId, Name
                        FROM Bodies
                        WHERE SystemAddress = $addr AND LOWER(Name) = LOWER($pname)
                        LIMIT 1;
                        """;
                    pCmd.Parameters.AddWithValue("$addr", systemAddress);
                    pCmd.Parameters.AddWithValue("$pname", expectedParentName);
                    using var pr = pCmd.ExecuteReader();
                    if (pr.Read())
                    {
                        parentRowId = pr.GetInt64(0);
                        parentBodyId = pr.GetInt32(1);
                        parentBodyName = pr.GetString(2);
                    }
                }

                if (parentRowId.HasValue)
                {
                    using var insRing = conn.CreateCommand();
                    insRing.Transaction = tx;
                    insRing.CommandText = """
                        INSERT INTO BodyRings (BodyRowId, Name, RingClass, MassMT, InnerRad, OuterRad, IsMapped, RingBodyId)
                        VALUES ($bid, $rname, '', 0, 0, 0, $mapped, $rbid)
                        ON CONFLICT(BodyRowId, Name) DO UPDATE SET
                            IsMapped = CASE WHEN excluded.IsMapped = 1 THEN 1 ELSE BodyRings.IsMapped END,
                            RingBodyId = COALESCE(excluded.RingBodyId, BodyRings.RingBodyId);
                        SELECT Id FROM BodyRings WHERE BodyRowId = $bid AND Name = $rname LIMIT 1;
                        """;
                    insRing.Parameters.AddWithValue("$bid", parentRowId.Value);
                    insRing.Parameters.AddWithValue("$rname", ringBodyName.Trim());
                    insRing.Parameters.AddWithValue("$mapped", markMapped ? 1 : 0);
                    insRing.Parameters.AddWithValue("$rbid", ringBodyId);
                    var scalar = insRing.ExecuteScalar();
                    if (scalar is not null && scalar != DBNull.Value)
                        ringRowId = Convert.ToInt64(scalar);
                }
            }
        }

        if (!ringRowId.HasValue)
            return (false, null, null, []);

        using (var upRing = conn.CreateCommand())
        {
            upRing.Transaction = tx;
            upRing.CommandText = """
                UPDATE BodyRings
                SET IsMapped = CASE WHEN $mapped = 1 THEN 1 ELSE IsMapped END,
                    RingBodyId = COALESCE($rbid, RingBodyId)
                WHERE Id = $rid;
                """;
            upRing.Parameters.AddWithValue("$mapped", markMapped ? 1 : 0);
            upRing.Parameters.AddWithValue("$rbid", ringBodyId);
            upRing.Parameters.AddWithValue("$rid", ringRowId.Value);
            upRing.ExecuteNonQuery();
        }

        if (incomingHotspots is { Count: > 0 })
        {
            foreach (var h in incomingHotspots)
            {
                if (string.IsNullOrWhiteSpace(h.SignalType) || h.Count <= 0) continue;
                var locName = string.IsNullOrWhiteSpace(h.LocalizedName) ? h.SignalType : h.LocalizedName;
                using var hc = conn.CreateCommand();
                hc.Transaction = tx;
                hc.CommandText = """
                    INSERT INTO RingHotspots (RingRowId, SignalType, LocalizedName, Count)
                    VALUES ($rid, $type, $loc, $cnt)
                    ON CONFLICT(RingRowId, SignalType) DO UPDATE SET
                        LocalizedName = CASE WHEN excluded.LocalizedName != '' THEN excluded.LocalizedName ELSE RingHotspots.LocalizedName END,
                        Count = CASE WHEN excluded.Count > RingHotspots.Count THEN excluded.Count ELSE RingHotspots.Count END;
                    """;
                hc.Parameters.AddWithValue("$rid", ringRowId.Value);
                hc.Parameters.AddWithValue("$type", h.SignalType);
                hc.Parameters.AddWithValue("$loc", locName);
                hc.Parameters.AddWithValue("$cnt", h.Count);
                hc.ExecuteNonQuery();
            }
        }

        var allHotspots = new List<RingHotspotRecord>();
        using (var qh = conn.CreateCommand())
        {
            qh.Transaction = tx;
            qh.CommandText = "SELECT SignalType, LocalizedName, Count FROM RingHotspots WHERE RingRowId = $rid ORDER BY Count DESC, LocalizedName ASC;";
            qh.Parameters.AddWithValue("$rid", ringRowId.Value);
            using var hr = qh.ExecuteReader();
            while (hr.Read())
            {
                allHotspots.Add(new RingHotspotRecord
                {
                    SignalType = hr.GetString(0),
                    LocalizedName = hr.GetString(1),
                    Count = hr.GetInt32(2)
                });
            }
        }

        return (true, parentBodyId, parentBodyName, allHotspots);
    }


    // =========================================================================
    // IMPORTED LOG TRACKING & COMMANDER STATE
    // =========================================================================

    public (long LastByteOffset, int EventsProcessed)? GetImportedLogState(string fileName)
    {
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT LastByteOffset, EventsProcessed FROM ImportedLogFiles WHERE FileName = $fn;";
        cmd.Parameters.AddWithValue("$fn", fileName);
        using var r = cmd.ExecuteReader();
        if (r.Read())
            return (r.GetInt64(0), r.GetInt32(1));
        return null;
    }

    public static void SaveImportedLogState(SqliteConnection conn, SqliteTransaction tx, string fileName, long lastByteOffset, long fileLength, DateTime lastWriteUtc, int eventsProcessed)
    {
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = """
            INSERT INTO ImportedLogFiles (FileName, LastByteOffset, FileLength, LastWriteTimeUtc, EventsProcessed)
            VALUES ($fn, $off, $len, $lw, $ev)
            ON CONFLICT(FileName) DO UPDATE SET
                LastByteOffset = excluded.LastByteOffset,
                FileLength = excluded.FileLength,
                LastWriteTimeUtc = excluded.LastWriteTimeUtc,
                EventsProcessed = excluded.EventsProcessed;
            """;
        cmd.Parameters.AddWithValue("$fn", fileName);
        cmd.Parameters.AddWithValue("$off", lastByteOffset);
        cmd.Parameters.AddWithValue("$len", fileLength);
        cmd.Parameters.AddWithValue("$lw", lastWriteUtc.ToUniversalTime().ToString("O"));
        cmd.Parameters.AddWithValue("$ev", eventsProcessed);
        cmd.ExecuteNonQuery();
    }

    public static void UpsertCommanderState(
        SqliteConnection conn,
        SqliteTransaction tx,
        string? commanderName = null,
        string? shipName = null,
        string? shipIdent = null,
        string? shipType = null,
        double? fuelLevel = null,
        double? fuelCapacity = null,
        long? credits = null,
        long? currentSystemAddress = null,
        string? activeNavRouteJson = null)
    {
        using var ins = conn.CreateCommand();
        ins.Transaction = tx;
        ins.CommandText = "INSERT OR IGNORE INTO CommanderState (Id) VALUES (1);";
        ins.ExecuteNonQuery();

        using var upd = conn.CreateCommand();
        upd.Transaction = tx;
        upd.CommandText = """
            UPDATE CommanderState SET
                CommanderName = COALESCE($cmdr, CommanderName),
                ShipName = COALESCE($sName, ShipName),
                ShipIdent = COALESCE($sIdent, ShipIdent),
                ShipType = COALESCE($sType, ShipType),
                FuelLevel = COALESCE($fuel, FuelLevel),
                FuelCapacity = COALESCE($fCap, FuelCapacity),
                Credits = COALESCE($cr, Credits),
                CurrentSystemAddress = COALESCE($addr, CurrentSystemAddress),
                ActiveNavRouteJson = COALESCE($nav, ActiveNavRouteJson)
            WHERE Id = 1;
            """;
        upd.Parameters.AddWithValue("$cmdr", (object?)commanderName ?? DBNull.Value);
        upd.Parameters.AddWithValue("$sName", (object?)shipName ?? DBNull.Value);
        upd.Parameters.AddWithValue("$sIdent", (object?)shipIdent ?? DBNull.Value);
        upd.Parameters.AddWithValue("$sType", (object?)shipType ?? DBNull.Value);
        upd.Parameters.AddWithValue("$fuel", fuelLevel.HasValue ? fuelLevel.Value : DBNull.Value);
        upd.Parameters.AddWithValue("$fCap", fuelCapacity.HasValue ? fuelCapacity.Value : DBNull.Value);
        upd.Parameters.AddWithValue("$cr", credits.HasValue ? credits.Value : DBNull.Value);
        upd.Parameters.AddWithValue("$addr", currentSystemAddress.HasValue ? currentSystemAddress.Value : DBNull.Value);
        upd.Parameters.AddWithValue("$nav", (object?)activeNavRouteJson ?? DBNull.Value);
        upd.ExecuteNonQuery();
    }

    // =========================================================================
    // SETTINGS PERSISTENCE
    // =========================================================================

    public AppSettings GetSettings()
    {
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT ValueJson FROM AppSettings WHERE Key = 'main';";
        var json = cmd.ExecuteScalar() as string;
        if (string.IsNullOrWhiteSpace(json))
            return new AppSettings();

        try
        {
            var loaded = JsonSerializer.Deserialize<AppSettings>(json, JsonOpts) ?? new AppSettings();
            var defaults = new AudioSettings().EventModes;
            loaded.Audio.EventModes ??= [with(StringComparer.OrdinalIgnoreCase)];
            foreach (var kv in defaults)
            {
                if (!loaded.Audio.EventModes.ContainsKey(kv.Key))
                    loaded.Audio.EventModes[kv.Key] = kv.Value;
            }
            return loaded;
        }
        catch
        {
            return new AppSettings();
        }
    }

    public async Task SaveSettingsAsync(AppSettings settings, CancellationToken ct = default)
    {
        var json = JsonSerializer.Serialize(settings, JsonOpts);
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = """
                INSERT INTO AppSettings (Key, ValueJson) VALUES ('main', $json)
                ON CONFLICT(Key) DO UPDATE SET ValueJson = excluded.ValueJson;
                """;
            cmd.Parameters.AddWithValue("$json", json);
            cmd.ExecuteNonQuery();
        }, ct);
    }

    public async Task SaveSystemNotesAsync(long systemAddress, string notes, CancellationToken ct = default)
    {
        await ExecuteWriteTransactionAsync((conn, tx) =>
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "UPDATE StarSystems SET Notes = $notes WHERE SystemAddress = $addr;";
            cmd.Parameters.AddWithValue("$notes", notes);
            cmd.Parameters.AddWithValue("$addr", systemAddress);
            cmd.ExecuteNonQuery();
        }, ct);
    }

    public static void SaveJsonBlob(SqliteConnection conn, SqliteTransaction tx, string key, object value)
    {
        var json = JsonSerializer.Serialize(value, JsonOpts);
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = """
            INSERT INTO AppSettings (Key, ValueJson) VALUES ($key, $json)
            ON CONFLICT(Key) DO UPDATE SET ValueJson = excluded.ValueJson;
            """;
        cmd.Parameters.AddWithValue("$key", key);
        cmd.Parameters.AddWithValue("$json", json);
        cmd.ExecuteNonQuery();
    }

    public T? GetJsonBlob<T>(string key) where T : class
    {
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT ValueJson FROM AppSettings WHERE Key = $key;";
        cmd.Parameters.AddWithValue("$key", key);
        var json = cmd.ExecuteScalar() as string;
        if (string.IsNullOrWhiteSpace(json)) return null;
        try { return JsonSerializer.Deserialize<T>(json, JsonOpts); }
        catch { return null; }
    }

    // =========================================================================
    // READ QUERIES FOR REST API & 3D TERMINAL
    // =========================================================================

    public List<StarSystemSummary> GetGalaxySystems(bool uppercaseSuffixes = true)
    {
        var results = new List<StarSystemSummary>();
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT
                s.SystemAddress, s.Name, s.X, s.Y, s.Z, s.PrimaryStarClass,
                s.Allegiance, s.Economy, s.Government, s.Security, s.Population,
                s.BodyCount, s.NonBodyCount, s.IsHonked, s.AllBodiesFound,
                s.Visited, s.VisitCount, s.FirstVisitedAt, s.LastVisitedAt,
                s.TotalEstimatedValue, s.MaxPotentialValue, s.Notes,
                (SELECT COUNT(*) FROM Bodies b WHERE b.SystemAddress = s.SystemAddress AND b.Category IN ('Star','Planet') AND b.Name != '') AS ScannedBodies,
                (SELECT COUNT(*) FROM Bodies b WHERE b.SystemAddress = s.SystemAddress AND b.Category = 'Planet' AND b.TerraformState IS NOT NULL AND b.TerraformState != '' AND LOWER(b.TerraformState) != 'not terraformable') AS TerraCount,
                (SELECT COUNT(*) FROM Bodies b WHERE b.SystemAddress = s.SystemAddress AND b.Category = 'Planet' AND b.IsMappedByCmdr = 0 AND (
                    (b.TerraformState IS NOT NULL AND b.TerraformState != '' AND LOWER(b.TerraformState) != 'not terraformable') OR
                    b.SubType IN ('Earthlike body', 'Water world', 'Ammonia world')
                )) AS UnmappedHvCount,
                (SELECT COUNT(*) FROM Bodies b WHERE b.SystemAddress = s.SystemAddress AND (
                    (b.TerraformState IS NOT NULL AND b.TerraformState != '') OR
                    b.SubType IN ('Earthlike body', 'Water world', 'Ammonia world', 'H', 'N', 'SupermassiveBlackHole')
                )) AS HvCount,
                (SELECT COUNT(*) FROM Bodies b WHERE b.SystemAddress = s.SystemAddress AND b.FirstDiscoveredByCmdr = 1) AS FirstDiscCount,
                (SELECT COUNT(*) FROM SystemSignals sig WHERE sig.SystemAddress = s.SystemAddress AND sig.IsNotablePhenomenon = 1) AS NspCount,
                e.IsKnownOnEdsm, e.CoordsLocked, COALESCE(e.NeedsMoreAnchors, 0), e.EdsmBodyCount, e.EdsmFirstDiscoverer, e.EdsmId, COALESCE(e.LocallyTrilaterated, 0),
                (SELECT COUNT(*) FROM Stations st WHERE st.SystemAddress = s.SystemAddress) AS StationCount,
                (SELECT COUNT(*) FROM Stations st WHERE st.SystemAddress = s.SystemAddress AND st.Category = 'Carrier') AS CarrierCount,
                (SELECT COUNT(*) FROM Stations st WHERE st.SystemAddress = s.SystemAddress AND st.HasCartographics = 1) AS CartoCount,
                e.TrilaterationAnchorCount,
                (SELECT COUNT(*) FROM Bodies b WHERE b.SystemAddress = s.SystemAddress AND b.Category = 'Planet' AND (
                    (b.TerraformState IS NOT NULL AND b.TerraformState != '' AND LOWER(b.TerraformState) != 'not terraformable') OR
                    b.SubType IN ('Earthlike body', 'Water world', 'Ammonia world')
                )) AS PriorityDssTotal,
                sp.Status, sp.ScannedBodies, sp.BodyCount
            FROM StarSystems s
            LEFT JOIN EdsmCache e ON e.SystemName = s.Name COLLATE NOCASE
            LEFT JOIN SpanshStatusCache sp ON sp.SystemAddress = s.SystemAddress
            ORDER BY s.LastVisitedAt DESC, s.Name ASC;
            """;

        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            var rawName = r.GetString(1);
            var nspCount = r.GetInt32(27);
            var unmappedHv = r.GetInt32(24);
            var priorityDssTotal = r.GetInt32(39);
            results.Add(new StarSystemSummary
            {
                SystemAddress = r.GetInt64(0),
                Name = rawName,
                DisplayName = NameFormatter.FormatSystemName(rawName, uppercaseSuffixes),
                X = r.GetDouble(2),
                Y = r.GetDouble(3),
                Z = r.GetDouble(4),
                PrimaryStarClass = r.IsDBNull(5) ? null : r.GetString(5),
                Allegiance = r.IsDBNull(6) ? null : r.GetString(6),
                Economy = r.IsDBNull(7) ? null : r.GetString(7),
                Government = r.IsDBNull(8) ? null : r.GetString(8),
                Security = r.IsDBNull(9) ? null : r.GetString(9),
                Population = r.GetInt64(10),
                BodyCount = r.GetInt32(11),
                NonBodyCount = r.GetInt32(12),
                IsHonked = r.GetInt32(13) == 1,
                AllBodiesFound = r.GetInt32(14) == 1,
                Visited = r.GetInt32(15) == 1,
                VisitCount = r.GetInt32(16),
                FirstVisitedAt = ParseIso(r, 17),
                LastVisitedAt = ParseIso(r, 18),
                TotalEstimatedValue = r.GetInt64(19),
                MaxPotentialValue = r.GetInt64(20),
                Notes = r.IsDBNull(21) ? null : r.GetString(21),
                ScannedBodyCount = r.GetInt32(22),
                TerraformableCount = r.GetInt32(23),
                PriorityDssTotalCount = priorityDssTotal,
                PriorityDssMappedCount = Math.Max(0, priorityDssTotal - unmappedHv),
                UnmappedHighValueCount = unmappedHv,
                HasHighValueWorld = r.GetInt32(25) > 0,
                HasFirstDiscovery = r.GetInt32(26) > 0,
                NotablePhenomenaCount = nspCount,
                HasNotablePhenomena = nspCount > 0,
                EdsmKnown = r.IsDBNull(28) ? null : r.GetInt32(28) == 1,
                EdsmCoordsLocked = r.IsDBNull(29) ? null : r.GetInt32(29) == 1,
                EdsmNeedsMoreAnchors = !r.IsDBNull(30) && r.GetInt32(30) == 1,
                EdsmBodyCount = r.IsDBNull(31) ? null : r.GetInt32(31),
                EdsmFirstDiscoverer = r.IsDBNull(32) ? null : r.GetString(32),
                EdsmId = r.IsDBNull(33) ? null : r.GetInt64(33),
                EdsmLocallyTrilaterated = !r.IsDBNull(34) && r.GetInt32(34) == 1,
                StationCount = r.GetInt32(35),
                CarrierCount = r.GetInt32(36),
                HasCartographics = r.GetInt32(37) > 0,
                EdsmTrilaterationAnchors = r.IsDBNull(38) ? null : r.GetInt32(38),
                SpanshStatus = r.IsDBNull(40) ? null : r.GetString(40),
                SpanshScannedBodies = r.IsDBNull(41) ? null : r.GetInt32(41),
                SpanshBodyCount = r.IsDBNull(42) ? null : r.GetInt32(42)
            });
        }

        return results;
    }

    public (string Name, double X, double Y, double Z, double DistanceFromSol, bool AllBodiesFound, int BodyCount, int ScannedBodyCount)? GetSystemQuickInfo(long systemAddress)
    {
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT
                s.Name, s.X, s.Y, s.Z, s.AllBodiesFound, s.BodyCount,
                (SELECT COUNT(*) FROM Bodies b WHERE b.SystemAddress = s.SystemAddress AND b.Category IN ('Star','Planet') AND b.Name != '')
            FROM StarSystems s
            WHERE s.SystemAddress = $addr
            LIMIT 1;
            """;
        cmd.Parameters.AddWithValue("$addr", systemAddress);
        using var r = cmd.ExecuteReader();
        if (!r.Read()) return null;
        var x = r.GetDouble(1);
        var y = r.GetDouble(2);
        var z = r.GetDouble(3);
        return (
            r.GetString(0),
            x,
            y,
            z,
            Math.Sqrt(x * x + y * y + z * z),
            r.GetInt32(4) == 1,
            r.GetInt32(5),
            r.GetInt32(6)
        );
    }

    public HashSet<long> GetIncompleteSystemAddresses()
    {
        var set = new HashSet<long>();
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT s.SystemAddress
            FROM StarSystems s
            WHERE s.AllBodiesFound = 0
              AND (
                  s.BodyCount = 0 OR
                  (SELECT COUNT(*) FROM Bodies b WHERE b.SystemAddress = s.SystemAddress AND b.Category IN ('Star','Planet') AND b.Name != '') < s.BodyCount
              );
            """;
        using var r = cmd.ExecuteReader();
        while (r.Read())
            set.Add(r.GetInt64(0));
        return set;
    }

    public StarSystemDetail? GetSystemDetail(long systemAddress, bool uppercaseSuffixes = true)
    {
        var summary = GetGalaxySystems(uppercaseSuffixes).FirstOrDefault(s => s.SystemAddress == systemAddress);
        if (summary is null) return null;

        using var conn = OpenConnection();
        var bodies = new List<BodyRecord>();
        var bodyMap = new Dictionary<long, BodyRecord>();

        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "SELECT * FROM Bodies WHERE SystemAddress = $addr ORDER BY BodyId ASC;";
            cmd.Parameters.AddWithValue("$addr", systemAddress);
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                var rawBodyName = r.GetString(r.GetOrdinal("Name"));
                var cat = r.GetString(r.GetOrdinal("Category"));
                var sub = GetNullableString(r, "SubType");
                var terra = GetNullableString(r, "TerraformState");

                var body = new BodyRecord
                {
                    Id = r.GetInt64(r.GetOrdinal("Id")),
                    SystemAddress = systemAddress,
                    BodyId = r.GetInt32(r.GetOrdinal("BodyId")),
                    Name = rawBodyName,
                    DisplayName = cat == "Barycenter" && string.IsNullOrEmpty(rawBodyName)
                        ? $"Barycenter #{r.GetInt32(r.GetOrdinal("BodyId"))}"
                        : NameFormatter.FormatFullBodyDisplayName(rawBodyName, summary.Name, uppercaseSuffixes),
                    DisplaySuffix = cat == "Barycenter" && string.IsNullOrEmpty(rawBodyName)
                        ? $"B#{r.GetInt32(r.GetOrdinal("BodyId"))}"
                        : NameFormatter.ExtractBodySuffix(rawBodyName, summary.Name, uppercaseSuffixes),
                    Category = cat,
                    SubType = sub,
                    StarSubclass = GetNullableInt(r, "StarSubclass"),
                    Luminosity = GetNullableString(r, "Luminosity"),
                    ScanType = GetNullableString(r, "ScanType"),
                    ParentBodyId = GetNullableInt(r, "ParentBodyId"),
                    ParentType = GetNullableString(r, "ParentType"),
                    ParentsJson = GetNullableString(r, "ParentsJson"),
                    DistanceFromArrivalLS = GetNullableDouble(r, "DistanceFromArrivalLS"),
                    Mass = GetNullableDouble(r, "Mass"),
                    Radius = GetNullableDouble(r, "Radius"),
                    SurfaceGravity = GetNullableDouble(r, "SurfaceGravity"),
                    SurfaceTemperature = GetNullableDouble(r, "SurfaceTemperature"),
                    SurfacePressure = GetNullableDouble(r, "SurfacePressure"),
                    Atmosphere = GetNullableString(r, "Atmosphere"),
                    AtmosphereType = GetNullableString(r, "AtmosphereType"),
                    AtmosphereCompositionJson = GetNullableString(r, "AtmosphereCompositionJson"),
                    CompositionJson = GetNullableString(r, "CompositionJson"),
                    Volcanism = GetNullableString(r, "Volcanism"),
                    ReserveLevel = GetNullableString(r, "ReserveLevel"),
                    TerraformState = terra,
                    Landable = GetNullableBool(r, "Landable"),
                    TidalLock = GetNullableBool(r, "TidalLock"),
                    AgeMY = GetNullableDouble(r, "AgeMY"),
                    AbsoluteMagnitude = GetNullableDouble(r, "AbsoluteMagnitude"),
                    SemiMajorAxis = GetNullableDouble(r, "SemiMajorAxis"),
                    Eccentricity = GetNullableDouble(r, "Eccentricity"),
                    OrbitalInclination = GetNullableDouble(r, "OrbitalInclination"),
                    Periapsis = GetNullableDouble(r, "Periapsis"),
                    OrbitalPeriod = GetNullableDouble(r, "OrbitalPeriod"),
                    AscendingNode = GetNullableDouble(r, "AscendingNode"),
                    MeanAnomaly = GetNullableDouble(r, "MeanAnomaly"),
                    RotationPeriod = GetNullableDouble(r, "RotationPeriod"),
                    AxialTilt = GetNullableDouble(r, "AxialTilt"),
                    ScannedAt = ExtractTimestampFromRawJson(GetNullableString(r, "RawJson")),
                    WasDiscovered = r.GetInt32(r.GetOrdinal("WasDiscovered")) == 1,
                    WasMapped = r.GetInt32(r.GetOrdinal("WasMapped")) == 1,
                    WasFootfalled = r.GetInt32(r.GetOrdinal("WasFootfalled")) == 1,
                    FirstDiscoveredByCmdr = r.GetInt32(r.GetOrdinal("FirstDiscoveredByCmdr")) == 1,
                    FirstMappedByCmdr = r.GetInt32(r.GetOrdinal("FirstMappedByCmdr")) == 1,
                    EdsmFirstDiscoverer = GetNullableString(r, "EdsmFirstDiscoverer"),
                    IsMappedByCmdr = r.GetInt32(r.GetOrdinal("IsMappedByCmdr")) == 1,
                    DssProbesUsed = GetNullableInt(r, "DssProbesUsed"),
                    DssEfficiencyTarget = GetNullableInt(r, "DssEfficiencyTarget"),
                    DssEfficiencyAchieved = r.GetInt32(r.GetOrdinal("DssEfficiencyAchieved")) == 1,
                    EstimatedFssValue = r.GetInt64(r.GetOrdinal("EstimatedFssValue")),
                    EstimatedCurrentValue = r.GetInt64(r.GetOrdinal("EstimatedCurrentValue")),
                    EstimatedPotentialDssValue = r.GetInt64(r.GetOrdinal("EstimatedPotentialDssValue")),
                    EstimatedHonkValue = r.GetInt64(r.GetOrdinal("EstimatedHonkValue")),
                    IsHighValue = NameFormatter.IsHighValueBody(cat, sub, terra)
                };
                bodies.Add(body);
                bodyMap[body.Id] = body;
            }
        }

        if (bodyMap.Count > 0)
        {
            var idList = string.Join(",", bodyMap.Keys);

            var ringMap = new Dictionary<long, BodyRingRecord>();
            using (var rc = conn.CreateCommand())
            {
                rc.CommandText = $"SELECT Id, BodyRowId, Name, RingClass, MassMT, InnerRad, OuterRad, IsMapped, RingBodyId FROM BodyRings WHERE BodyRowId IN ({idList});";
                using var r = rc.ExecuteReader();
                while (r.Read())
                {
                    var ringId = r.GetInt64(0);
                    if (bodyMap.TryGetValue(r.GetInt64(1), out var b))
                    {
                        var ringRec = new BodyRingRecord
                        {
                            Name = r.GetString(2),
                            RingClass = r.GetString(3),
                            MassMT = r.GetDouble(4),
                            InnerRad = r.GetDouble(5),
                            OuterRad = r.GetDouble(6),
                            IsMapped = !r.IsDBNull(7) && r.GetInt32(7) == 1,
                            RingBodyId = r.IsDBNull(8) ? null : r.GetInt32(8)
                        };
                        b.Rings.Add(ringRec);
                        ringMap[ringId] = ringRec;
                    }
                }
            }

            if (ringMap.Count > 0)
            {
                var ringIds = string.Join(",", ringMap.Keys);
                using var hrc = conn.CreateCommand();
                hrc.CommandText = $"SELECT RingRowId, SignalType, LocalizedName, Count FROM RingHotspots WHERE RingRowId IN ({ringIds}) ORDER BY Count DESC, LocalizedName ASC;";
                using var hr = hrc.ExecuteReader();
                while (hr.Read())
                {
                    if (ringMap.TryGetValue(hr.GetInt64(0), out var rg))
                    {
                        rg.Hotspots.Add(new RingHotspotRecord
                        {
                            SignalType = hr.GetString(1),
                            LocalizedName = hr.GetString(2),
                            Count = hr.GetInt32(3)
                        });
                    }
                }
            }

            using (var mc = conn.CreateCommand())
            {
                mc.CommandText = $"SELECT BodyRowId, Name, Percent FROM BodyMaterials WHERE BodyRowId IN ({idList}) ORDER BY Percent DESC;";
                using var r = mc.ExecuteReader();
                while (r.Read())
                {
                    if (bodyMap.TryGetValue(r.GetInt64(0), out var b))
                        b.Materials.Add(new BodyMaterialRecord { Name = r.GetString(1), Percent = r.GetDouble(2) });
                }
            }

            using (var sc = conn.CreateCommand())
            {
                sc.CommandText = $"SELECT BodyRowId, Source, SignalType, LocalizedName, Count FROM BodySignals WHERE BodyRowId IN ({idList});";
                using var r = sc.ExecuteReader();
                while (r.Read())
                {
                    if (bodyMap.TryGetValue(r.GetInt64(0), out var b))
                        b.Signals.Add(new BodySignalRecord
                        {
                            Source = r.GetString(1),
                            SignalType = r.GetString(2),
                            LocalizedName = r.GetString(3),
                            Count = r.GetInt32(4)
                        });
                }
            }
        }

        var sysSignals = new List<SystemSignalRecord>();
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "SELECT SignalName, LocalizedName, SignalType, IsNotablePhenomenon, IsStation, ThreatLevel, FirstSeenAt FROM SystemSignals WHERE SystemAddress = $addr ORDER BY IsNotablePhenomenon DESC, FirstSeenAt DESC;";
            cmd.Parameters.AddWithValue("$addr", systemAddress);
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                sysSignals.Add(new SystemSignalRecord
                {
                    SystemAddress = systemAddress,
                    SignalName = r.GetString(0),
                    LocalizedName = r.GetString(1),
                    SignalType = r.IsDBNull(2) ? null : r.GetString(2),
                    IsNotablePhenomenon = r.GetInt32(3) == 1,
                    IsStation = r.GetInt32(4) == 1,
                    ThreatLevel = r.IsDBNull(5) ? null : r.GetInt32(5),
                    FirstSeenAt = ParseIso(r, 6) ?? DateTime.UtcNow
                });
            }
        }

        var stations = new List<StationRecord>();
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT Id, Name, StationType, Category, MarketId, BodyId, BodyName, DistanceFromArrivalLS,
                       Latitude, Longitude, Faction, Economy, Government, Allegiance, ServicesJson,
                       HasCartographics, HasVistaGenomics, HasRepair, HasRefuel, FirstSeenAt, LastSeenAt
                FROM Stations
                WHERE SystemAddress = $addr
                ORDER BY
                    CASE Category WHEN 'Orbital' THEN 1 WHEN 'Carrier' THEN 2 ELSE 3 END,
                    COALESCE(DistanceFromArrivalLS, 9999999) ASC,
                    Name ASC;
                """;
            cmd.Parameters.AddWithValue("$addr", systemAddress);
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                var rawBody = r.IsDBNull(6) ? null : r.GetString(6);
                List<string> svcs = [];
                try
                {
                    var sJson = r.IsDBNull(14) ? "[]" : r.GetString(14);
                    svcs = JsonSerializer.Deserialize<List<string>>(sJson, JsonOpts) ?? [];
                }
                catch { }

                stations.Add(new StationRecord
                {
                    Id = r.GetInt64(0),
                    SystemAddress = systemAddress,
                    Name = r.GetString(1),
                    StationType = r.GetString(2),
                    Category = r.GetString(3),
                    MarketId = r.IsDBNull(4) ? null : r.GetInt64(4),
                    BodyId = r.IsDBNull(5) ? null : r.GetInt32(5),
                    BodyName = rawBody is null ? null : NameFormatter.FormatSystemName(rawBody, uppercaseSuffixes),
                    DistanceFromArrivalLS = r.IsDBNull(7) ? null : r.GetDouble(7),
                    Latitude = r.IsDBNull(8) ? null : r.GetDouble(8),
                    Longitude = r.IsDBNull(9) ? null : r.GetDouble(9),
                    Faction = r.IsDBNull(10) ? null : r.GetString(10),
                    Economy = r.IsDBNull(11) ? null : r.GetString(11),
                    Government = r.IsDBNull(12) ? null : r.GetString(12),
                    Allegiance = r.IsDBNull(13) ? null : r.GetString(13),
                    Services = svcs,
                    HasCartographics = r.GetInt32(15) == 1,
                    HasVistaGenomics = r.GetInt32(16) == 1,
                    HasRepair = r.GetInt32(17) == 1,
                    HasRefuel = r.GetInt32(18) == 1,
                    FirstSeenAt = ParseIso(r, 19) ?? DateTime.UtcNow,
                    LastSeenAt = ParseIso(r, 20) ?? DateTime.UtcNow
                });
            }
        }

        var visits = GetJumpHistory(uppercaseSuffixes, systemAddress: systemAddress);

        // Safety net: synthesize any missing or orbitless non-root "Null" barycenters for partial local/EDDN/EDSM systems
        BarycenterSynthesizer.SynthesizeMissingBarycenters(summary.Name, systemAddress, bodies, "Synthesized");

        return new StarSystemDetail
        {
            System = summary,
            Bodies = bodies,
            Signals = sysSignals,
            Stations = stations,
            Visits = visits
        };
    }

    public static void UpsertStation(SqliteConnection conn, SqliteTransaction tx, StationRecord s)
    {
        if (s.SystemAddress == 0 || string.IsNullOrWhiteSpace(s.Name)) return;
        var servicesJson = JsonSerializer.Serialize(s.Services ?? [], JsonOpts);
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = """
            INSERT INTO Stations (
                SystemAddress, Name, StationType, Category, MarketId, BodyId, BodyName,
                DistanceFromArrivalLS, Latitude, Longitude, Faction, Economy, Government, Allegiance,
                ServicesJson, HasCartographics, HasVistaGenomics, HasRepair, HasRefuel, FirstSeenAt, LastSeenAt
            ) VALUES (
                $addr, $name, $type, $cat, $mkt, $bid, $bname,
                $dist, $lat, $lon, $fac, $eco, $gov, $alg,
                $svcs, $carto, $vista, $rep, $ref, $ts, $ts
            )
            ON CONFLICT(SystemAddress, Name) DO UPDATE SET
                StationType = CASE WHEN excluded.StationType != 'Orbital' AND excluded.StationType != '' THEN excluded.StationType ELSE Stations.StationType END,
                Category = CASE WHEN excluded.Category != 'Orbital' OR Stations.Category = 'Orbital' THEN excluded.Category ELSE Stations.Category END,
                MarketId = COALESCE(excluded.MarketId, Stations.MarketId),
                BodyId = COALESCE(excluded.BodyId, Stations.BodyId),
                BodyName = COALESCE(excluded.BodyName, Stations.BodyName),
                DistanceFromArrivalLS = COALESCE(excluded.DistanceFromArrivalLS, Stations.DistanceFromArrivalLS),
                Latitude = COALESCE(excluded.Latitude, Stations.Latitude),
                Longitude = COALESCE(excluded.Longitude, Stations.Longitude),
                Faction = COALESCE(excluded.Faction, Stations.Faction),
                Economy = COALESCE(excluded.Economy, Stations.Economy),
                Government = COALESCE(excluded.Government, Stations.Government),
                Allegiance = COALESCE(excluded.Allegiance, Stations.Allegiance),
                ServicesJson = CASE WHEN excluded.ServicesJson != '[]' THEN excluded.ServicesJson ELSE Stations.ServicesJson END,
                HasCartographics = MAX(Stations.HasCartographics, excluded.HasCartographics),
                HasVistaGenomics = MAX(Stations.HasVistaGenomics, excluded.HasVistaGenomics),
                HasRepair = MAX(Stations.HasRepair, excluded.HasRepair),
                HasRefuel = MAX(Stations.HasRefuel, excluded.HasRefuel),
                LastSeenAt = MAX(Stations.LastSeenAt, excluded.LastSeenAt);
            """;
        cmd.Parameters.AddWithValue("$addr", s.SystemAddress);
        cmd.Parameters.AddWithValue("$name", s.Name.Trim());
        cmd.Parameters.AddWithValue("$type", string.IsNullOrWhiteSpace(s.StationType) ? "Orbital" : s.StationType);
        cmd.Parameters.AddWithValue("$cat", string.IsNullOrWhiteSpace(s.Category) ? "Orbital" : s.Category);
        cmd.Parameters.AddWithValue("$mkt", (object?)s.MarketId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$bid", (object?)s.BodyId ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$bname", (object?)s.BodyName ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$dist", (object?)s.DistanceFromArrivalLS ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$lat", (object?)s.Latitude ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$lon", (object?)s.Longitude ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$fac", (object?)s.Faction ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$eco", (object?)s.Economy ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$gov", (object?)s.Government ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$alg", (object?)s.Allegiance ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$svcs", servicesJson);
        cmd.Parameters.AddWithValue("$carto", s.HasCartographics ? 1 : 0);
        cmd.Parameters.AddWithValue("$vista", s.HasVistaGenomics ? 1 : 0);
        cmd.Parameters.AddWithValue("$rep", s.HasRepair ? 1 : 0);
        cmd.Parameters.AddWithValue("$ref", s.HasRefuel ? 1 : 0);
        cmd.Parameters.AddWithValue("$ts", s.LastSeenAt.ToString("O"));
        cmd.ExecuteNonQuery();
    }

    public List<JumpHistoryRecord> GetJumpHistory(bool uppercaseSuffixes = true, long? systemAddress = null, int limit = 25000)
    {
        var list = new List<JumpHistoryRecord>();
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = systemAddress.HasValue
            ? """
              SELECT j.Id, j.Timestamp, j.EventType, j.SystemAddress, s.Name, j.FromSystemAddress,
                     s.X, s.Y, s.Z, j.JumpDist, j.FuelUsed, j.FuelLevel, j.ShipName, j.ShipType
              FROM JumpHistory j
              JOIN StarSystems s ON s.SystemAddress = j.SystemAddress
              WHERE j.SystemAddress = $addr
              ORDER BY j.Timestamp DESC LIMIT $lim;
              """
            : """
              SELECT * FROM (
                  SELECT j.Id, j.Timestamp, j.EventType, j.SystemAddress, s.Name, j.FromSystemAddress,
                         s.X, s.Y, s.Z, j.JumpDist, j.FuelUsed, j.FuelLevel, j.ShipName, j.ShipType
                  FROM JumpHistory j
                  JOIN StarSystems s ON s.SystemAddress = j.SystemAddress
                  ORDER BY j.Timestamp DESC LIMIT $lim
              ) ORDER BY Timestamp ASC;
              """;
        if (systemAddress.HasValue) cmd.Parameters.AddWithValue("$addr", systemAddress.Value);
        cmd.Parameters.AddWithValue("$lim", limit);

        using var r = cmd.ExecuteReader();
        while (r.Read())
        {
            var rawName = r.GetString(4);
            list.Add(new JumpHistoryRecord
            {
                Id = r.GetInt64(0),
                Timestamp = ParseIso(r, 1) ?? DateTime.UtcNow,
                EventType = r.GetString(2),
                SystemAddress = r.GetInt64(3),
                SystemName = rawName,
                DisplayName = NameFormatter.FormatSystemName(rawName, uppercaseSuffixes),
                FromSystemAddress = r.IsDBNull(5) ? null : r.GetInt64(5),
                X = r.GetDouble(6),
                Y = r.GetDouble(7),
                Z = r.GetDouble(8),
                JumpDist = r.GetDouble(9),
                FuelUsed = r.GetDouble(10),
                FuelLevel = r.GetDouble(11),
                ShipName = r.IsDBNull(12) ? null : r.GetString(12),
                ShipType = r.IsDBNull(13) ? null : r.GetString(13)
            });
        }
        return list;
    }

    public CommanderSnapshot GetCommanderSnapshot(bool uppercaseSuffixes = true)
    {
        var snap = new CommanderSnapshot();
        using var conn = OpenConnection();

        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                SELECT c.CommanderName, c.ShipName, c.ShipIdent, c.ShipType, c.FuelLevel, c.FuelCapacity,
                       c.Credits, c.CurrentSystemAddress, c.ActiveNavRouteJson, s.Name
                FROM CommanderState c
                LEFT JOIN StarSystems s ON s.SystemAddress = c.CurrentSystemAddress
                WHERE c.Id = 1;
                """;
            using var r = cmd.ExecuteReader();
            if (r.Read())
            {
                snap.CommanderName = r.GetString(0);
                snap.ShipName = r.GetString(1);
                snap.ShipIdent = r.GetString(2);
                snap.ShipType = r.GetString(3);
                snap.FuelLevel = r.GetDouble(4);
                snap.FuelCapacity = r.GetDouble(5) > 0 ? r.GetDouble(5) : 64.0;
                snap.Credits = r.GetInt64(6);
                snap.CurrentSystemAddress = r.IsDBNull(7) ? null : r.GetInt64(7);
                var navJson = r.IsDBNull(8) ? null : r.GetString(8);
                snap.CurrentSystemName = r.IsDBNull(9) ? null : r.GetString(9);
                snap.CurrentSystemDisplayName = NameFormatter.FormatSystemName(snap.CurrentSystemName, uppercaseSuffixes);

                if (!string.IsNullOrWhiteSpace(navJson))
                {
                    try
                    {
                        var route = JsonSerializer.Deserialize<List<NavRouteWaypoint>>(navJson, JsonOpts) ?? [];
                        EnrichNavRoute(conn, route, uppercaseSuffixes);
                        snap.ActiveNavRoute = route;
                    }
                    catch { }
                }
            }
        }

        using (var qCmd = conn.CreateCommand())
        {
            qCmd.CommandText = "SELECT COUNT(*) FROM EdsmUplinkQueue WHERE Status IN ('Pending','Failed');";
            snap.PendingEdsmUplinks = Convert.ToInt32(qCmd.ExecuteScalar() ?? 0);
        }

        return snap;
    }

    private static void EnrichNavRoute(SqliteConnection conn, List<NavRouteWaypoint> route, bool uppercaseSuffixes)
    {
        foreach (var wp in route)
        {
            wp.DisplayName = NameFormatter.FormatSystemName(wp.StarSystem, uppercaseSuffixes);
            wp.IsScoopable = NameFormatter.IsScoopable(wp.StarClass);

            using var sc = conn.CreateCommand();
            sc.CommandText = "SELECT Visited FROM StarSystems WHERE SystemAddress = $addr OR Name = $name COLLATE NOCASE LIMIT 1;";
            sc.Parameters.AddWithValue("$addr", wp.SystemAddress);
            sc.Parameters.AddWithValue("$name", wp.StarSystem);
            var visObj = sc.ExecuteScalar();
            wp.Visited = visObj is not null && Convert.ToInt32(visObj) == 1;

            using var ec = conn.CreateCommand();
            ec.CommandText = "SELECT IsKnownOnEdsm, CoordsLocked, EdsmBodyCount FROM EdsmCache WHERE SystemName = $name COLLATE NOCASE;";
            ec.Parameters.AddWithValue("$name", wp.StarSystem);
            using var er = ec.ExecuteReader();
            if (er.Read())
            {
                wp.EdsmKnown = er.GetInt32(0) == 1;
                wp.EdsmCoordsLocked = er.IsDBNull(1) ? null : er.GetInt32(1) == 1;
                wp.EdsmBodyCount = er.IsDBNull(2) ? null : er.GetInt32(2);
            }
        }
    }

    public DatabaseStats GetStats()
    {
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT
                (SELECT COUNT(*) FROM StarSystems WHERE Visited = 1),
                (SELECT COUNT(*) FROM Bodies WHERE Category IN ('Star','Planet') AND Name != ''),
                (SELECT COUNT(*) FROM Bodies WHERE TerraformState IS NOT NULL AND TerraformState != ''),
                (SELECT COUNT(*) FROM Bodies WHERE IsMappedByCmdr = 1),
                (SELECT COUNT(*) FROM Bodies WHERE FirstDiscoveredByCmdr = 1),
                (SELECT COUNT(*) FROM Bodies WHERE Category = 'Barycenter'),
                (SELECT COUNT(DISTINCT SystemAddress) FROM SystemSignals WHERE IsNotablePhenomenon = 1),
                COALESCE((SELECT SUM(EstimatedCurrentValue) FROM Bodies), 0),
                (SELECT COUNT(*) FROM ImportedLogFiles),
                (SELECT COUNT(*) FROM EdsmUplinkQueue WHERE Status IN ('Pending','Failed'));
            """;
        using var r = cmd.ExecuteReader();
        r.Read();
        return new DatabaseStats
        {
            TotalSystems = r.GetInt32(0),
            TotalBodies = r.GetInt32(1),
            TotalTerraformables = r.GetInt32(2),
            TotalDssMapped = r.GetInt32(3),
            TotalFirstDiscoveries = r.GetInt32(4),
            TotalBarycenters = r.GetInt32(5),
            TotalPhenomenaSystems = r.GetInt32(6),
            TotalEstimatedValue = r.GetInt64(7),
            ImportedFilesCount = r.GetInt32(8),
            PendingEdsmUplinks = r.GetInt32(9)
        };
    }

    public long? FindSystemAddressByName(string query)
    {
        var q = query.Trim();
        if (string.IsNullOrWhiteSpace(q)) return null;
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT SystemAddress FROM (
                SELECT SystemAddress, 1 AS Priority, LastVisitedAt FROM StarSystems
                WHERE Name = $exact COLLATE NOCASE
                UNION ALL
                SELECT SystemAddress, 2 AS Priority, LastVisitedAt FROM StarSystems
                WHERE Name LIKE $suffixSpace COLLATE NOCASE OR Name LIKE $suffixDash COLLATE NOCASE
                UNION ALL
                SELECT SystemAddress, 3 AS Priority, LastVisitedAt FROM StarSystems
                WHERE Name LIKE $endsWith COLLATE NOCASE
                UNION ALL
                SELECT SystemAddress, 4 AS Priority, LastVisitedAt FROM StarSystems
                WHERE Name LIKE $contains COLLATE NOCASE
            )
            ORDER BY Priority ASC, LastVisitedAt DESC
            LIMIT 1;
            """;
        cmd.Parameters.AddWithValue("$exact", q);
        cmd.Parameters.AddWithValue("$suffixSpace", $"% {q}");
        cmd.Parameters.AddWithValue("$suffixDash", $"%-{q}");
        cmd.Parameters.AddWithValue("$endsWith", $"%{q}");
        cmd.Parameters.AddWithValue("$contains", $"%{q}%");
        var val = cmd.ExecuteScalar();
        return val is null ? null : Convert.ToInt64(val);
    }



    // =========================================================================
    // HELPERS
    // =========================================================================

    private static void BindBodyParams(
        SqliteCommand cmd, BodyRecord b, string cat, string? subType, double? mass, string? terra,
        bool wasDisc, bool wasMap, bool wasFoot, bool firstDisc, bool firstMap,
        bool isMap, int? probes, int? effTarget, bool effAch, BodyValueResult vals, string? rawJson)
    {
        cmd.Parameters.AddWithValue("$addr", b.SystemAddress);
        cmd.Parameters.AddWithValue("$bid", b.BodyId);
        cmd.Parameters.AddWithValue("$name", b.Name);
        cmd.Parameters.AddWithValue("$cat", cat);
        cmd.Parameters.AddWithValue("$sub", (object?)subType ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$subCls", b.StarSubclass.HasValue ? b.StarSubclass.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$lum", (object?)b.Luminosity ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$scanType", (object?)b.ScanType ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$pId", b.ParentBodyId.HasValue ? b.ParentBodyId.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$pType", (object?)b.ParentType ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$pJson", (object?)b.ParentsJson ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$dist", b.DistanceFromArrivalLS.HasValue ? b.DistanceFromArrivalLS.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$mass", mass.HasValue ? mass.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$rad", b.Radius.HasValue ? b.Radius.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$grav", b.SurfaceGravity.HasValue ? b.SurfaceGravity.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$temp", b.SurfaceTemperature.HasValue ? b.SurfaceTemperature.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$pres", b.SurfacePressure.HasValue ? b.SurfacePressure.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$atmo", (object?)b.Atmosphere ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$atmoType", (object?)b.AtmosphereType ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$atmoComp", (object?)b.AtmosphereCompositionJson ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$comp", (object?)b.CompositionJson ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$volc", (object?)b.Volcanism ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$res", (object?)b.ReserveLevel ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$terra", (object?)terra ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$land", b.Landable.HasValue ? (b.Landable.Value ? 1 : 0) : DBNull.Value);
        cmd.Parameters.AddWithValue("$tidal", b.TidalLock.HasValue ? (b.TidalLock.Value ? 1 : 0) : DBNull.Value);
        cmd.Parameters.AddWithValue("$age", b.AgeMY.HasValue ? b.AgeMY.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$absMag", b.AbsoluteMagnitude.HasValue ? b.AbsoluteMagnitude.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$sma", b.SemiMajorAxis.HasValue ? b.SemiMajorAxis.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$ecc", b.Eccentricity.HasValue ? b.Eccentricity.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$inc", b.OrbitalInclination.HasValue ? b.OrbitalInclination.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$peri", b.Periapsis.HasValue ? b.Periapsis.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$period", b.OrbitalPeriod.HasValue ? b.OrbitalPeriod.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$asc", b.AscendingNode.HasValue ? b.AscendingNode.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$mean", b.MeanAnomaly.HasValue ? b.MeanAnomaly.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$rot", b.RotationPeriod.HasValue ? b.RotationPeriod.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$tilt", b.AxialTilt.HasValue ? b.AxialTilt.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$wasDisc", wasDisc ? 1 : 0);
        cmd.Parameters.AddWithValue("$wasMap", wasMap ? 1 : 0);
        cmd.Parameters.AddWithValue("$wasFoot", wasFoot ? 1 : 0);
        cmd.Parameters.AddWithValue("$firstDisc", firstDisc ? 1 : 0);
        cmd.Parameters.AddWithValue("$firstMap", firstMap ? 1 : 0);
        cmd.Parameters.AddWithValue("$isMap", isMap ? 1 : 0);
        cmd.Parameters.AddWithValue("$probes", probes.HasValue ? probes.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$effTarget", effTarget.HasValue ? effTarget.Value : DBNull.Value);
        cmd.Parameters.AddWithValue("$effAch", effAch ? 1 : 0);
        cmd.Parameters.AddWithValue("$fssVal", vals.FssValue);
        cmd.Parameters.AddWithValue("$curVal", vals.CurrentValue);
        cmd.Parameters.AddWithValue("$potVal", vals.PotentialDssValue);
        cmd.Parameters.AddWithValue("$honkVal", vals.HonkValue);
        cmd.Parameters.AddWithValue("$raw", (object?)rawJson ?? DBNull.Value);
    }

    private static DateTime? ParseIso(SqliteDataReader r, int idx)
    {
        if (r.IsDBNull(idx)) return null;
        var s = r.GetString(idx);
        return DateTime.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var dt) ? dt : null;
    }

    private static DateTime? ExtractTimestampFromRawJson(string? rawJson)
    {
        if (string.IsNullOrWhiteSpace(rawJson)) return null;
        try
        {
            using var doc = JsonDocument.Parse(rawJson);
            if (doc.RootElement.TryGetProperty("timestamp", out var tsEl) && tsEl.ValueKind == JsonValueKind.String)
            {
                if (DateTime.TryParse(tsEl.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var dt))
                    return dt;
            }
        }
        catch { }
        return null;
    }

    private static string? GetNullableString(SqliteDataReader r, string col)
    {
        var idx = r.GetOrdinal(col);
        return r.IsDBNull(idx) ? null : r.GetString(idx);
    }

    private static int? GetNullableInt(SqliteDataReader r, string col)
    {
        var idx = r.GetOrdinal(col);
        return r.IsDBNull(idx) ? null : r.GetInt32(idx);
    }

    private static double? GetNullableDouble(SqliteDataReader r, string col)
    {
        var idx = r.GetOrdinal(col);
        return r.IsDBNull(idx) ? null : r.GetDouble(idx);
    }

    private static bool? GetNullableBool(SqliteDataReader r, string col)
    {
        var idx = r.GetOrdinal(col);
        return r.IsDBNull(idx) ? null : r.GetInt32(idx) == 1;
    }



    public void Dispose() => _writeLock.Dispose();

    [GeneratedRegex(@"\s+[A-Z]\s+Ring$", RegexOptions.IgnoreCase, "en-GB")]
    private static partial Regex MyRegex { get; }

    [GeneratedRegex(@"\s+[A-Z]\s+Ring$", RegexOptions.IgnoreCase, "en-GB")]
    private static partial Regex MyRegex1 { get; }
}
