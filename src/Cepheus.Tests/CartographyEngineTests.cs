using Cepheus.Core.Calculation;
using Cepheus.Core.Data;
using Cepheus.Core.Formatting;
using Cepheus.Core.Journal;
using Cepheus.Core.Models;
using Xunit;

namespace Cepheus.Tests;

public sealed class CartographyEngineTests : IDisposable
{
    private readonly string _tempDbPath = Path.Combine(Path.GetTempPath(), $"cepheus_test_{Guid.NewGuid():N}.db");

    public void Dispose()
    {
        foreach (var ext in new[] { "", "-wal", "-shm" })
        {
            var p = _tempDbPath + ext;
            if (File.Exists(p))
            {
                try { File.Delete(p); } catch { }
            }
        }
    }

    [Fact]
    public void NameFormatter_UppercasesProceduralSuffixesAndBodySuffixes()
    {
        Assert.Equal("Eodgorph NX-R D5-45", NameFormatter.FormatSystemName("Eodgorph NX-R d5-45", true));
        Assert.Equal("Preae Ain KT-Q E5-6", NameFormatter.FormatSystemName("Preae Ain KT-Q e5-6", true));
        Assert.Equal("Eodgorph ZE-A G4", NameFormatter.FormatSystemName("Eodgorph ZE-A g4", true));
        Assert.Equal("LHS 6408", NameFormatter.FormatSystemName("LHS 6408", true));
        Assert.Equal("5 A", NameFormatter.ExtractBodySuffix("Eodgorph NX-R d5-45 5 a", "Eodgorph NX-R d5-45", true));
        Assert.Equal("Earth", NameFormatter.ExtractBodySuffix("Earth", "Sol", true));
    }

    [Fact]
    public async Task NonDestructiveUpsert_PreservesFirstDiscoveryOnCmdrRevisit_AndRespectsEdsmOverride()
    {
        using var db = new CartographyDatabase(_tempDbPath);
        var processor = new JournalEventProcessor();
        var settings = new AppSettings();

        const string jump1 = """{ "timestamp":"2026-12-24T18:10:00Z", "event":"FSDJump", "StarSystem":"Eodgorph NX-R d5-45", "SystemAddress":1555575295411, "StarPos":[-5210.5,1040.47,10995.31], "JumpDist":35.15, "FuelUsed":10.1, "FuelLevel":52.0 }""";
        const string scan1 = """{ "timestamp":"2026-12-24T18:12:45Z", "event":"Scan", "ScanType":"Detailed", "BodyName":"Eodgorph NX-R d5-45 4", "BodyID":5, "Parents":[{"Star":0}], "StarSystem":"Eodgorph NX-R d5-45", "SystemAddress":1555575295411, "DistanceFromArrivalLS":1887.3, "TerraformState":"Terraformable", "PlanetClass":"High metal content body", "MassEM":0.627139, "WasDiscovered":false, "WasMapped":false }""";
        const string dss1 = """{ "timestamp":"2026-12-24T18:15:56Z", "event":"SAAScanComplete", "BodyName":"Eodgorph NX-R d5-45 4", "SystemAddress":1555575295411, "BodyID":5, "ProbesUsed":5, "EfficiencyTarget":6 }""";
        // Revisit after CMDR sold data -> WasDiscovered flips to true in-game!
        const string scanRevisit = """{ "timestamp":"2026-12-25T10:00:00Z", "event":"Scan", "ScanType":"Detailed", "BodyName":"Eodgorph NX-R d5-45 4", "BodyID":5, "Parents":[{"Star":0}], "StarSystem":"Eodgorph NX-R d5-45", "SystemAddress":1555575295411, "DistanceFromArrivalLS":1887.3, "TerraformState":"Terraformable", "PlanetClass":"High metal content body", "MassEM":0.627139, "WasDiscovered":true, "WasMapped":true }""";

        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            processor.ProcessLine(conn, tx, jump1, false, settings);
            processor.ProcessLine(conn, tx, scan1, false, settings);
            processor.ProcessLine(conn, tx, dss1, false, settings);
            processor.ProcessLine(conn, tx, scanRevisit, false, settings);
        });

        var detail = db.GetSystemDetail(1555575295411);
        Assert.NotNull(detail);
        var body = detail!.Bodies.Single(b => b.BodyId == 5);
        Assert.True(body.FirstDiscoveredByCmdr, "Own First Discovery must be preserved on revisit!");
        Assert.True(body.IsMappedByCmdr);
        Assert.True(body.DssEfficiencyAchieved);
        var originalValue = body.EstimatedCurrentValue;
        Assert.True(originalValue > 1_000_000);

        // Now simulate EDSM reporting ANOTHER commander discovered it first -> must override!
        await db.ApplyEdsmBodyDiscoveriesAsync(1555575295411, "404NyanFound", [(5, "CMDR OtherExplorer")]);

        var afterEdsm = db.GetSystemDetail(1555575295411)!;
        var updatedBody = afterEdsm.Bodies.Single(b => b.BodyId == 5);
        Assert.False(updatedBody.FirstDiscoveredByCmdr, "Another commander on EDSM must clear FirstDiscoveredByCmdr.");
        Assert.Equal("CMDR OtherExplorer", updatedBody.EdsmFirstDiscoverer);
        Assert.True(updatedBody.EstimatedCurrentValue < originalValue);
    }

    [Fact]
    public async Task InGameWasDiscoveredTrueOnInitialScan_IsAlwaysRespectedEvenWithoutEdsm()
    {
        using var db = new CartographyDatabase(_tempDbPath);
        var processor = new JournalEventProcessor();
        var settings = new AppSettings();

        const string scanKnown = """{ "timestamp":"2026-12-24T18:02:19Z", "event":"Scan", "ScanType":"AutoScan", "BodyName":"Eodgorph CR-G c13-5", "BodyID":0, "StarSystem":"Eodgorph CR-G c13-5", "SystemAddress":1449317505906, "DistanceFromArrivalLS":0.0, "StarType":"K", "StellarMass":0.52, "WasDiscovered":true, "WasMapped":false }""";

        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            processor.ProcessLine(conn, tx, scanKnown, false, settings);
        });

        var body = db.GetSystemDetail(1449317505906)!.Bodies.Single(b => b.BodyId == 0);
        Assert.False(body.FirstDiscoveredByCmdr);
        Assert.True(body.WasDiscovered);
    }

    [Fact]
    public async Task NestedBarycentersAndNotableStellarPhenomena_AreStoredCleanly()
    {
        using var db = new CartographyDatabase(_tempDbPath);
        var processor = new JournalEventProcessor();
        var settings = new AppSettings();

        const string bary = """{ "timestamp":"2026-10-04T22:15:26Z", "event":"ScanBaryCentre", "StarSystem":"LHS 6408", "SystemAddress":5068195636641, "BodyID":2, "SemiMajorAxis":41654390692.7, "OrbitalPeriod":58884764.3 }""";
        const string star = """{ "timestamp":"2026-10-04T22:15:27Z", "event":"Scan", "ScanType":"AutoScan", "BodyName":"LHS 6408 A", "BodyID":3, "Parents":[{"Null":2},{"Null":1},{"Null":0}], "StarSystem":"LHS 6408", "SystemAddress":5068195636641, "DistanceFromArrivalLS":0.0, "StarType":"M", "Subclass":3, "StellarMass":0.41, "WasDiscovered":true }""";
        const string nsp = """{ "timestamp":"2026-10-04T22:16:00Z", "event":"FSSSignalDiscovered", "SystemAddress":5068195636641, "SignalName":"$Fixed_Event_Life_Cloud;", "SignalName_Localised":"Notable stellar phenomena" }""";

        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            processor.ProcessLine(conn, tx, bary, false, settings);
            processor.ProcessLine(conn, tx, star, false, settings);
            processor.ProcessLine(conn, tx, nsp, false, settings);
        });

        var detail = db.GetSystemDetail(5068195636641)!;
        Assert.True(detail.System.HasNotablePhenomena);
        Assert.Contains(detail.Bodies, b => b.BodyId == 0 && b.Category == "Barycenter");
        Assert.Contains(detail.Bodies, b => b.BodyId == 1 && b.Category == "Barycenter");
        Assert.Contains(detail.Bodies, b => b.BodyId == 2 && b.Category == "Barycenter" && b.SemiMajorAxis > 0);
        Assert.Contains(detail.Bodies, b => b.BodyId == 3 && b.Category == "Star" && b.ParentBodyId == 2);
    }

    [Fact]
    public void BodyValueCalculator_ComputesAccurateTerraformableDssPayouts()
    {
        var unmapped = BodyValueCalculator.Calculate("Planet", "Water world", 1.0, "Terraformable", true, false, false, false);
        var mappedEff = BodyValueCalculator.Calculate("Planet", "Water world", 1.0, "Terraformable", true, false, true, true);
        Assert.True(unmapped.FssValue > 600_000);
        Assert.True(mappedEff.CurrentValue > unmapped.FssValue * 4);
        Assert.Equal(mappedEff.CurrentValue, unmapped.PotentialDssValue);
    }

    [Fact]
    public async Task SystemQuickInfoAndIncompleteQueries_WorkAgainstRealSchema()
    {
        using var db = new CartographyDatabase(_tempDbPath);
        var processor = new JournalEventProcessor();
        var settings = new AppSettings();

        const string jump = """{ "timestamp":"2026-10-04T22:15:00Z", "event":"FSDJump", "StarSystem":"Preae Ain CH-U c19-17", "SystemAddress":9988776655, "StarPos":[-5173.28, 1104.25, 11319.69] }""";
        const string honk = """{ "timestamp":"2026-10-04T22:15:10Z", "event":"FSSDiscoveryScan", "SystemName":"Preae Ain CH-U c19-17", "SystemAddress":9988776655, "BodyCount":5, "NonBodyCount":0 }""";
        const string star = """{ "timestamp":"2026-10-04T22:15:11Z", "event":"Scan", "ScanType":"AutoScan", "BodyName":"Preae Ain CH-U c19-17 A", "BodyID":0, "StarSystem":"Preae Ain CH-U c19-17", "SystemAddress":9988776655, "DistanceFromArrivalLS":0.0, "StarType":"K", "Subclass":5, "StellarMass":0.57, "WasDiscovered":false }""";

        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            processor.ProcessLine(conn, tx, jump, false, settings);
            processor.ProcessLine(conn, tx, honk, false, settings);
            processor.ProcessLine(conn, tx, star, false, settings);
        });

        var quick = db.GetSystemQuickInfo(9988776655);
        Assert.NotNull(quick);
        Assert.Equal("Preae Ain CH-U c19-17", quick!.Value.Name);
        Assert.Equal(5, quick.Value.BodyCount);
        Assert.Equal(1, quick.Value.ScannedBodyCount);
        Assert.True(quick.Value.DistanceFromSol > 12000);

        var incomplete = db.GetIncompleteSystemAddresses();
        Assert.Contains(9988776655, incomplete);

        // Verify LIVE FSSAllBodiesFound executes cleanly against real SQLite schema (regression test for 20/21 rollback)
        const string planet = """{ "timestamp":"2026-10-04T22:15:20Z", "event":"Scan", "ScanType":"Detailed", "BodyName":"Preae Ain CH-U c19-17 A 1", "BodyID":1, "StarSystem":"Preae Ain CH-U c19-17", "SystemAddress":9988776655, "DistanceFromArrivalLS":120.0, "PlanetClass":"High metal content body", "TerraformState":"Terraformable", "MassEM":0.4, "WasDiscovered":false, "WasMapped":false }""";
        const string allFound = """{ "timestamp":"2026-10-04T22:15:21Z", "event":"FSSAllBodiesFound", "SystemName":"Preae Ain CH-U c19-17", "SystemAddress":9988776655, "Count":2 }""";
        ProcessedEventOutcome? allFoundOutcome = null;
        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            processor.ProcessLine(conn, tx, planet, true, settings);
            allFoundOutcome = processor.ProcessLine(conn, tx, allFound, true, settings);
        });

        Assert.NotNull(allFoundOutcome);
        Assert.Contains(allFoundOutcome!.LiveEvents, e => e.Type == "FSSAllBodiesFound");
        var detail = db.GetSystemDetail(9988776655)!;
        Assert.True(detail.System.AllBodiesFound);
        Assert.Equal(2, detail.System.ScannedBodyCount);
        Assert.Equal(1, detail.System.TerraformableCount);
    }

    [Fact]
    public async Task FssBodySignalsBeforeScan_StillPreservesFirstDiscoveryFlagAndPopup()
    {
        using var db = new CartographyDatabase(_tempDbPath);
        var processor = new JournalEventProcessor();
        var settings = new AppSettings();

        const string fssSignals = """{ "timestamp":"2026-10-04T22:20:00Z", "event":"FSSBodySignals", "BodyName":"Preae Ain CH-U c19-17 A 4", "BodyID":10, "SystemAddress":9988776655, "Signals":[{ "Type":"$SAA_SignalType_Geological;", "Type_Localised":"Geological", "Count":3 }] }""";
        const string scan = """{ "timestamp":"2026-10-04T22:20:01Z", "event":"Scan", "ScanType":"Detailed", "BodyName":"Preae Ain CH-U c19-17 A 4", "BodyID":10, "StarSystem":"Preae Ain CH-U c19-17", "SystemAddress":9988776655, "DistanceFromArrivalLS":173.0, "PlanetClass":"High metal content body", "TerraformState":"Terraformable", "MassEM":0.31, "WasDiscovered":false, "WasMapped":false }""";

        ProcessedEventOutcome? scanOutcome = null;
        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            processor.ProcessLine(conn, tx, fssSignals, true, settings);
            scanOutcome = processor.ProcessLine(conn, tx, scan, true, settings);
        });

        var body = db.GetSystemDetail(9988776655)!.Bodies.Single(b => b.BodyId == 10);
        Assert.True(body.FirstDiscoveredByCmdr);
        Assert.False(body.WasDiscovered);
        var scanEv = scanOutcome!.LiveEvents.Single(e => e.Type == "Scan");
        Assert.Contains("FIRST DISCOVERY", scanEv.Subtitle);
    }

    [Fact]
    public async Task StartJumpAfterRestart_ComputesRemainingJumpsFromHydratedNavRoute()
    {
        using var db = new CartographyDatabase(_tempDbPath);
        var processor = new JournalEventProcessor();
        var settings = new AppSettings();

        var route = new List<NavRouteWaypoint>
        {
            new() { Index = 0, SystemAddress = 100, StarSystem = "Sys A", DisplayName = "Sys A", StarClass = "K" },
            new() { Index = 1, SystemAddress = 200, StarSystem = "Sys B", DisplayName = "Sys B", StarClass = "G" },
            new() { Index = 2, SystemAddress = 300, StarSystem = "Sys C", DisplayName = "Sys C", StarClass = "F" },
            new() { Index = 3, SystemAddress = 400, StarSystem = "Sys D", DisplayName = "Sys D", StarClass = "H" }
        };

        // Simulate restart: brand-new processor hydrated from saved CommanderState & NavRoute (no prior FSDTarget!)
        processor.SyncFromState(new CommanderSnapshot { CurrentSystemAddress = 100, FuelLevel = 54.5, FuelCapacity = 64.0, ActiveNavRoute = route }, route);
        Assert.Equal(3, processor.RemainingJumpsInRoute);

        const string startJump = """{ "timestamp":"2026-10-04T22:25:00Z", "event":"StartJump", "JumpType":"Hyperspace", "StarSystem":"Sys B", "SystemAddress":200, "StarClass":"G" }""";
        ProcessedEventOutcome? jumpOutcome = null;
        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            jumpOutcome = processor.ProcessLine(conn, tx, startJump, true, settings);
        });

        Assert.Equal(3, processor.RemainingJumpsInRoute);
        Assert.Contains(jumpOutcome!.LiveEvents, e => e.Type == "StartJump");

        const string arrived = """{ "timestamp":"2026-10-04T22:25:30Z", "event":"FSDJump", "StarSystem":"Sys B", "SystemAddress":200, "StarPos":[10,20,30] }""";
        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            processor.ProcessLine(conn, tx, arrived, true, settings);
        });

        Assert.Equal(2, processor.RemainingJumpsInRoute);
        Assert.Equal("Sys C", processor.NextJumpSystemName);
    }

    [Fact]
    public async Task FindSystemAddressByName_PrefersExactThenSuffixThenRecentPartial()
    {
        using var db = new CartographyDatabase(_tempDbPath);
        var processor = new JournalEventProcessor();
        var settings = new AppSettings();

        const string j1 = """{ "timestamp":"2026-10-04T20:00:00Z", "event":"FSDJump", "StarSystem":"Preae Ain CH-U c19-17", "SystemAddress":1001, "StarPos":[-5173,1104,11319] }""";
        const string j2 = """{ "timestamp":"2026-10-04T21:00:00Z", "event":"FSDJump", "StarSystem":"Blo Aerb AA-A e1", "SystemAddress":1002, "StarPos":[-5041,1285,11884] }""";
        const string j3 = """{ "timestamp":"2026-10-04T22:00:00Z", "event":"FSDJump", "StarSystem":"Blo Aerb FL-P b5-3", "SystemAddress":1003, "StarPos":[-5030,1270,11870] }""";

        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            processor.ProcessLine(conn, tx, j1, false, settings);
            processor.ProcessLine(conn, tx, j2, false, settings);
            processor.ProcessLine(conn, tx, j3, false, settings);
        });

        Assert.Equal(1002L, db.FindSystemAddressByName("e1"));
        Assert.Equal(1001L, db.FindSystemAddressByName("c19-17"));
        Assert.Equal(1003L, db.FindSystemAddressByName("Blo Aerb"));
    }

    [Fact]
    public async Task SurfaceAndExpeditionEvents_EmitLiveBannersAndOrreryLock()
    {
        using var db = new CartographyDatabase(_tempDbPath);
        var processor = new JournalEventProcessor();
        var settings = new AppSettings();

        const string jump = """{ "timestamp":"2026-10-04T22:00:00Z", "event":"FSDJump", "StarSystem":"Blo Aerb AA-A e1", "SystemAddress":5555, "StarPos":[-5041,1285,11884] }""";
        const string scan = """{ "timestamp":"2026-10-04T22:01:00Z", "event":"Scan", "BodyName":"Blo Aerb AA-A e1 2 a", "BodyID":6, "StarSystem":"Blo Aerb AA-A e1", "SystemAddress":5555, "PlanetClass":"Rocky body", "Landable":true }""";
        const string touchdown = """{ "timestamp":"2026-10-04T22:05:00Z", "event":"Touchdown", "PlayerControlled":true, "Body":"Blo Aerb AA-A e1 2 a", "BodyID":6, "Latitude":42.18, "Longitude":-118.42 }""";
        const string jetcone = """{ "timestamp":"2026-10-04T22:10:00Z", "event":"JetConeBoost", "BoostValue":4.0 }""";
        const string sell = """{ "timestamp":"2026-10-04T22:15:00Z", "event":"MultiSellExplorationData", "Discovered":[{"SystemName":"Blo Aerb AA-A e1"}], "BaseValue":10000000, "Bonus":4500000, "TotalEarnings":14500000 }""";

        ProcessedEventOutcome? tdOut = null;
        ProcessedEventOutcome? jcOut = null;
        ProcessedEventOutcome? sellOut = null;
        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            processor.ProcessLine(conn, tx, jump, false, settings);
            processor.ProcessLine(conn, tx, scan, false, settings);
            tdOut = processor.ProcessLine(conn, tx, touchdown, true, settings);
            jcOut = processor.ProcessLine(conn, tx, jetcone, true, settings);
            sellOut = processor.ProcessLine(conn, tx, sell, true, settings);
        });

        Assert.Contains(tdOut!.LiveEvents, e => e.Type == "Touchdown" && e.Title!.Contains("TOUCHDOWN"));
        Assert.Contains(tdOut.Commands, c => c.Action == "OpenSystemMap" && c.BodyId == 6);
        Assert.Contains(jcOut!.LiveEvents, e => e.Type == "JetConeBoost" && e.Title!.Contains("SUPERCHARGED") && e.Subtitle!.Contains("+300%"));
        Assert.Contains(sellOut!.LiveEvents, e => e.Type == "MultiSellExplorationData" && e.Title!.Contains("CARTOGRAPHIC DATA SOLD") && e.Subtitle!.Contains("14,500,000"));
    }

    [Fact]
    public async Task StationsCarriersAndPlanetaryPorts_PersistAndExposeInSystemDetail()
    {
        using var db = new CartographyDatabase(_tempDbPath);
        var processor = new JournalEventProcessor();
        var settings = new AppSettings();

        const string jump = """{ "timestamp":"2026-10-04T20:00:00Z", "event":"FSDJump", "StarSystem":"Sol", "SystemAddress":10477373803, "StarPos":[0,0,0] }""";
        const string docked = """{ "timestamp":"2026-10-04T20:05:00Z", "event":"Docked", "StationName":"Abraham Lincoln", "StationType":"Orbis", "StarSystem":"Sol", "SystemAddress":10477373803, "MarketID":128000001, "DistFromStarLS":502.4, "StationEconomy_Localised":"High Tech", "StationServices":["dock","exploration","repair","refuel"] }""";
        const string carrier = """{ "timestamp":"2026-10-04T20:06:00Z", "event":"FSSSignalDiscovered", "SystemAddress":10477373803, "SignalName":"DSSA Horizon X4K-92M", "SignalType":"FleetCarrier", "IsStation":true }""";
        const string port = """{ "timestamp":"2026-10-04T20:07:00Z", "event":"ApproachSettlement", "SystemAddress":10477373803, "Name":"Galileo Crater Base", "BodyID":4, "BodyName":"Sol 3 a", "Latitude":18.4, "Longitude":-42.7, "MarketID":128000009 }""";

        ProcessedEventOutcome? dockOut = null;
        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            processor.ProcessLine(conn, tx, jump, false, settings);
            dockOut = processor.ProcessLine(conn, tx, docked, true, settings);
            processor.ProcessLine(conn, tx, carrier, true, settings);
            processor.ProcessLine(conn, tx, port, true, settings);
        });

        Assert.Contains(dockOut!.LiveEvents, e => e.Type == "Docked" && e.Title!.Contains("ABRAHAM LINCOLN"));
        var det = db.GetSystemDetail(10477373803)!;
        Assert.Equal(3, det.Stations.Count);
        Assert.Equal(3, det.System.StationCount);
        Assert.Equal(1, det.System.CarrierCount);
        Assert.True(det.System.HasCartographics);
        Assert.Contains(det.Stations, s => s.Name == "Abraham Lincoln" && s.Category == "Orbital" && s.HasCartographics);
        Assert.Contains(det.Stations, s => s.Name == "DSSA Horizon X4K-92M" && s.Category == "Carrier");
        Assert.Contains(det.Stations, s => s.Name == "Galileo Crater Base" && s.Category == "Planetary" && s.BodyId == 4 && s.Latitude == 18.4);
    }

    [Fact]
    public async Task RebuildArchive_WhileLiveWatcherRunning_StaysStrictlyLocal_PreservesNotes_AndEmitsZeroNetworkOrGuiEvents()
    {
        var tempJournalDir = Path.Combine(Path.GetTempPath(), $"cepheus_journals_{Guid.NewGuid():N}");
        Directory.CreateDirectory(tempJournalDir);
        try
        {
            var j1 = Path.Combine(tempJournalDir, "Journal.2026-10-01T100000.01.log");
            var j2 = Path.Combine(tempJournalDir, "Journal.2026-10-02T100000.01.log");
            await File.WriteAllLinesAsync(j1,
            [
                """{ "timestamp":"2026-10-01T10:00:00Z", "event":"FSDJump", "StarSystem":"Sol", "SystemAddress":10477373803, "StarPos":[0,0,0] }""",
                """{ "timestamp":"2026-10-01T10:05:00Z", "event":"Docked", "StationName":"Abraham Lincoln", "StationType":"Orbis", "StarSystem":"Sol", "SystemAddress":10477373803, "StationServices":["dock","exploration"] }"""
            ]);
            await File.WriteAllLinesAsync(j2,
            [
                """{ "timestamp":"2026-10-02T10:00:00Z", "event":"FSDJump", "StarSystem":"Blo Aerb VU-G c10-12", "SystemAddress":99112233, "StarPos":[-5041,1285,11884] }""",
                """{ "timestamp":"2026-10-02T10:01:00Z", "event":"Scan", "BodyName":"Blo Aerb VU-G c10-12 1", "BodyID":1, "StarSystem":"Blo Aerb VU-G c10-12", "SystemAddress":99112233, "PlanetClass":"Earthlike body", "WasDiscovered":false }"""
            ]);

            using var db = new CartographyDatabase(_tempDbPath);
            var settings = db.GetSettings();
            settings.JournalPath = tempJournalDir;
            settings.Edsm.ApiKey = "test-key";
            settings.Edsm.UplinkMode = "realtime";
            await db.SaveSettingsAsync(settings);

            var sync = new JournalSyncService(db);
            await sync.ImportAllLogsAsync(forceRebuild: false);
            await db.SaveSystemNotesAsync(99112233, "Important ELW note");

            int liveEvents = 0, terminalCmds = 0, eddnLines = 0, edsmArrivals = 0, edsmFlushes = 0, navUpdates = 0;
            sync.OnLiveEvent += _ => Interlocked.Increment(ref liveEvents);
            sync.OnTerminalCommand += _ => Interlocked.Increment(ref terminalCmds);
            sync.OnLiveRawLineProcessed += (_, _) => Interlocked.Increment(ref eddnLines);
            sync.OnSystemArrivedLive += (_, _, _, _, _, _) => Interlocked.Increment(ref edsmArrivals);
            sync.OnEdsmRealtimeEventQueued += () => Interlocked.Increment(ref edsmFlushes);
            sync.OnNavRouteUpdated += _ => Interlocked.Increment(ref navUpdates);

            // Start live watcher concurrently (the exact scenario that previously raced during rebuild!)
            sync.StartLiveWatcher();
            await Task.Delay(120);
            await sync.ImportAllLogsAsync(forceRebuild: true);
            await Task.Delay(450);
            sync.StopLiveWatcher();

            Assert.Equal(0, liveEvents);
            Assert.Equal(0, terminalCmds);
            Assert.Equal(0, eddnLines);
            Assert.Equal(0, edsmArrivals);
            Assert.Equal(0, edsmFlushes);
            Assert.Equal(0, navUpdates);
            Assert.Equal(0, db.GetStats().PendingEdsmUplinks);

            var sol = db.GetSystemDetail(10477373803)!;
            Assert.Single(sol.Stations);
            Assert.Equal("Abraham Lincoln", sol.Stations[0].Name);

            var elwSys = db.GetSystemDetail(99112233)!;
            Assert.Equal("Important ELW note", elwSys.System.Notes);
        }
        finally
        {
            if (Directory.Exists(tempJournalDir))
                Directory.Delete(tempJournalDir, recursive: true);
        }
    }

    [Fact]
    public async Task QueryArchive_FiltersByBodyTypesStarClassesAndSurveyFlags()
    {
        var dbPath = Path.Combine(Path.GetTempPath(), $"cepheus_archive_query_{Guid.NewGuid():N}.db");
        using var db = new CartographyDatabase(dbPath);
        var proc = new JournalEventProcessor();
        var settings = new AppSettings();

        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-25T01:00:00Z","event":"FSDJump","StarSystem":"Cepheus Alpha a1-0","SystemAddress":55001,"StarPos":[100,0,500]}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-25T01:00:05Z","event":"Scan","BodyName":"Cepheus Alpha a1-0 A","BodyID":1,"SystemAddress":55001,"StarType":"H","StellarMass":5.2,"DistanceFromArrivalLS":0,"WasDiscovered":false,"WasMapped":false}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-25T01:00:10Z","event":"Scan","BodyName":"Cepheus Alpha a1-0 B","BodyID":2,"SystemAddress":55001,"StarType":"O","StellarMass":32.0,"DistanceFromArrivalLS":400,"WasDiscovered":false,"WasMapped":false}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-25T01:00:15Z","event":"Scan","BodyName":"Cepheus Alpha a1-0 1","BodyID":3,"SystemAddress":55001,"PlanetClass":"Earthlike body","MassEM":1.1,"Landable":false,"WasDiscovered":false,"WasMapped":false}""", false, settings);

            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-25T01:05:00Z","event":"FSDJump","StarSystem":"Cepheus Beta b2-1","SystemAddress":55002,"StarPos":[200,0,600]}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-25T01:05:05Z","event":"Scan","BodyName":"Cepheus Beta b2-1","BodyID":0,"SystemAddress":55002,"StarType":"G","StellarMass":1.0,"DistanceFromArrivalLS":0,"WasDiscovered":true,"WasMapped":true}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-25T01:05:10Z","event":"Scan","BodyName":"Cepheus Beta b2-1 2","BodyID":2,"SystemAddress":55002,"PlanetClass":"Water world","TerraformState":"Terraformable","MassEM":0.9,"Landable":false,"WasDiscovered":true,"WasMapped":false}""", false, settings);
        });

        var elwRes = db.QueryArchive(new ArchiveQueryRequest { BodyTypes = ["earthlike"] });
        Assert.Equal("local", elwRes.DataSource);
        Assert.Single(elwRes.Results);
        Assert.Equal(55001, elwRes.Results[0].System.SystemAddress);
        Assert.Single(elwRes.Results[0].MatchingBodies);

        var bhMultiRes = db.QueryArchive(new ArchiveQueryRequest { StarClasses = ["blackhole", "multi_star"] });
        Assert.Single(bhMultiRes.Results);
        Assert.Equal(55001, bhMultiRes.Results[0].System.SystemAddress);

        var waterTerraAll = db.QueryArchive(new ArchiveQueryRequest
        {
            BodyTypes = ["water", "terraformable"],
            MatchAllBodyTypes = true
        });
        Assert.Single(waterTerraAll.Results);
        Assert.Equal(55002, waterTerraAll.Results[0].System.SystemAddress);

        var firstDiscOnly = db.QueryArchive(new ArchiveQueryRequest { FirstDiscoveryOnly = true });
        Assert.Single(firstDiscOnly.Results);
        Assert.Equal(55001, firstDiscOnly.Results[0].System.SystemAddress);
    }

    [Fact]
    public void SynthesizeMissingEdsmBarycenters_ReconstructsPlutoCharonAndBinaryStarOrbits()
    {
        // Replicates EDSM's Sol Pluto/Charon response where Null #25 is referenced in parents but absent from bodies
        var bodies = new List<BodyRecord>
        {
            new() { SystemAddress = 10477373803, BodyId = 0, Name = "Sol", Category = "Star", SubType = "G", Mass = 1.0, DistanceFromArrivalLS = 0 },
            new()
            {
                SystemAddress = 10477373803, BodyId = 26, Name = "Pluto", Category = "Planet", SubType = "Icy body",
                ParentBodyId = 25, ParentType = "Null", ParentsJson = """[{"Null":25},{"Star":0}]""",
                DistanceFromArrivalLS = 19735.0, SemiMajorAxis = 2_035_000.0
            },
            new()
            {
                SystemAddress = 10477373803, BodyId = 27, Name = "Charon", Category = "Planet", SubType = "Icy body",
                ParentBodyId = 25, ParentType = "Null", ParentsJson = """[{"Null":25},{"Star":0}]""",
                DistanceFromArrivalLS = 19735.0, SemiMajorAxis = 17_536_000.0
            }
        };

        Cepheus.Core.Services.EdsmService.SynthesizeMissingEdsmBarycenters("Sol", 10477373803, bodies);

        var bary = Assert.Single(bodies, b => b.Category == "Barycenter" && b.BodyId == 25);
        Assert.Equal(0, bary.ParentBodyId);
        Assert.Equal("Star", bary.ParentType);
        Assert.NotNull(bary.SemiMajorAxis);
        // 19,735 ls ~= 39.55 AU
        var au = bary.SemiMajorAxis!.Value / 149_597_870_700.0;
        Assert.InRange(au, 39.0, 40.0);
        // Kepler's 3rd Law: ~248 years (~7.84e9 seconds)
        Assert.NotNull(bary.OrbitalPeriod);
        var years = bary.OrbitalPeriod!.Value / (86400.0 * 365.25);
        Assert.InRange(years, 240.0, 256.0);
    }

    [Fact]
    public void EdsmService_PureHeaderDriven429_LimitsUntilHeaderCountdownExpires()
    {
        var dbPath = Path.Combine(Path.GetTempPath(), $"cepheus_rate_{Guid.NewGuid():N}.db");
        using var db = new CartographyDatabase(dbPath);
        using var edsm = new Cepheus.Core.Services.EdsmService(db);

        // Fresh state: accepting requests with zero synthetic guesses
        var t0 = new DateTime(2026, 12, 25, 17, 30, 0, DateTimeKind.Utc);
        var initial = edsm.GetRateLimitSnapshot(t0);
        Assert.False(initial.IsLimited);
        Assert.Null(initial.ThrottleUntilUtc);

        // HTTP 429 with Retry-After: 45s -> limited for exact 45s
        edsm.Apply429Headers(t0, retryAfterSeconds: 45);
        var during = edsm.GetRateLimitSnapshot(t0.AddSeconds(20));
        Assert.True(during.IsLimited);
        Assert.Equal("Retry-After", during.HeaderSource);
        Assert.Equal(t0.AddSeconds(45), during.ThrottleUntilUtc);

        // Once the 45s Retry-After expires -> automatically back to ACCEPTING!
        var afterExpiry = edsm.GetRateLimitSnapshot(t0.AddSeconds(46));
        Assert.False(afterExpiry.IsLimited);
        Assert.Null(afterExpiry.ThrottleUntilUtc);

        // HTTP 429 with X-Rate-Limit-Reset only (no Retry-After) -> uses exact reset header
        var resetAt = t0.AddSeconds(120);
        edsm.Apply429Headers(t0.AddSeconds(50), rateLimitResetUtc: resetAt, serverLimit: 360);
        var duringReset = edsm.GetRateLimitSnapshot(t0.AddSeconds(60));
        Assert.True(duringReset.IsLimited);
        Assert.Equal("X-Rate-Limit-Reset", duringReset.HeaderSource);
        Assert.Equal(360, duringReset.Limit);
        Assert.Equal(resetAt, duringReset.ThrottleUntilUtc);
    }

    [Fact]
    public async Task EddnService_PassiveScanIngestion_PopulatesIncompleteSystem_SynthesizesBarycenter_AndPreservesCmdrScans()
    {
        var dbPath = Path.Combine(Path.GetTempPath(), $"cepheus_eddn_passive_{Guid.NewGuid():N}.db");
        using var db = new CartographyDatabase(dbPath);
        const long sysAddr = 9876543210L;

        // Seed an incomplete local system with the CMDR's own First Discovery star (BodyId 0) and BodyCount = 3
        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            CartographyDatabase.UpsertSystem(conn, tx, sysAddr, "Test Binary System", x: 10, y: 20, z: 30, bodyCount: 3, markVisited: true);
            CartographyDatabase.UpsertBody(conn, tx, new BodyRecord
            {
                SystemAddress = sysAddr,
                BodyId = 0,
                Name = "Test Binary System",
                Category = "Star",
                SubType = "G",
                Mass = 1.0,
                DistanceFromArrivalLS = 0.0,
                WasDiscovered = false
            }, hasDiscoveryFlags: true);
        });

        using var edsm = new Cepheus.Core.Services.EdsmService(db);
        using var eddn = new Cepheus.Core.Services.EddnService(db, edsm);

        // 1) Passive EDDN Scan for BodyId 0 (already scanned by CMDR) MUST NOT overwrite FirstDiscoveredByCmdr!
        var dupStarJson = """
            {"event":"Scan","StarSystem":"Test Binary System","SystemAddress":9876543210,"BodyID":0,"BodyName":"Test Binary System","StarType":"K","StellarMass":0.5,"DistanceFromArrivalLS":0.0}
            """;
        bool dupChanged = await eddn.IngestLiveEddnMessageAsync("Scan", sysAddr, "Test Binary System", dupStarJson);
        Assert.False(dupChanged);

        // 2) Passive EDDN Scan for a planet orbiting a missing "Null" barycenter #25 (with 0 EDSM calls!)
        var eddnPlanetJson = """
            {"event":"Scan","StarSystem":"Test Binary System","SystemAddress":9876543210,"BodyID":26,"BodyName":"Test Binary System 1","PlanetClass":"Icy body","MassEM":0.002,"Radius":1188000.0,"DistanceFromArrivalLS":19735.0,"SemiMajorAxis":2035000.0,"Eccentricity":0.0,"OrbitalInclination":0.0,"OrbitalPeriod":551856.0,"Parents":[{"Null":25},{"Star":0}]}
            """;
        bool planetChanged = await eddn.IngestLiveEddnMessageAsync("Scan", sysAddr, "Test Binary System", eddnPlanetJson);
        Assert.True(planetChanged);

        var detail = db.GetSystemDetail(sysAddr, uppercaseSuffixes: false);
        Assert.NotNull(detail);

        // CMDR's original star & First Discovery flag are untouched
        var star = Assert.Single(detail!.Bodies, b => b.BodyId == 0);
        Assert.Equal("G", star.SubType);
        Assert.True(star.FirstDiscoveredByCmdr);

        // EDDN planet was passively populated
        var planet = Assert.Single(detail.Bodies, b => b.BodyId == 26);
        Assert.Equal("EDDN_Live", planet.ScanType);
        Assert.False(planet.FirstDiscoveredByCmdr);

        // Missing "Null" barycenter #25 was automatically synthesized with Keplerian orbit at ~39.5 AU!
        var bary = Assert.Single(detail.Bodies, b => b.Category == "Barycenter" && b.BodyId == 25);
        Assert.Equal(0, bary.ParentBodyId);
        Assert.NotNull(bary.SemiMajorAxis);
        Assert.InRange(bary.SemiMajorAxis!.Value / 149_597_870_700.0, 39.0, 40.0);
        Assert.NotNull(bary.OrbitalPeriod);

        // Zero EDSM requests were spent!
        var rate = edsm.GetRateLimitSnapshot();
        Assert.Equal(0, rate.LocalRequestsLastHour);
    }

    [Fact]
    public void TrilaterationSolver_IterativeRandomAnchors_AchievesZeroDriftUniqueVoxelLockInDeepSpace()
    {
        // Deep-space Stellar Forge 1/32 Ly quantized target ~12,000 Ly from Sol
        const double tx = -5842.34375;
        const double ty = 987.15625;
        const double tz = 10243.8125;

        var anchors = new List<AnchorPoint>
        {
            new("Sol", 0, 0, 0),
            new("Sagittarius A*", 25.21875, -20.90625, 25899.96875),
            new("Colonia", -9530.5, -910.28125, 19808.125),
            new("Beagle Point", -1111.5625, -134.21875, 65269.75),
            new("Achenar", 67.5, -119.46875, 24.84375),
            new("Alioth", -33.65625, 72.46875, -20.65625),
            new("Eagle Sector", 1800.125, -40.5, 6800.75),
            new("Heart Nebula", -5300.25, -150.125, -5200.5),
            new("Odin's Hold", -5000.0, 1420.5, 32000.25),
            new("Norma Arm", 9500.5, -600.25, 14500.75),
            new("Pleiades", -81.75, -149.375, -343.125),
            new("High Galactic Plane", -5100.0, 2650.0, 11200.0)
        };

        var res = TrilaterationSolver.SolveIteratively(tx, ty, tz, anchors, initialHandful: 4, minRequiredAnchors: 5, maxAnchorsPerSolve: 12, rng: new Random(42));

        Assert.True(res.LocalLockConfirmed);
        Assert.Equal(0.0, res.SnappedGridDriftLy);
        Assert.Equal(1, res.MatchingVoxelCount);
        Assert.Equal(tx, res.SolvedX);
        Assert.Equal(ty, res.SolvedY);
        Assert.Equal(tz, res.SolvedZ);
        Assert.InRange(res.SelectedAnchors.Count, 5, 12);
        Assert.True(res.Iterations >= 1);
    }

    [Fact]
    public void TrilaterationSolver_RejectsCoplanarAmbiguousAnchors_UntilNonCoplanarAnchorLocks()
    {
        // Target off the Y=0 plane
        const double tx = 120.25;
        const double ty = 15.5;
        const double tz = -80.75;

        // Purely coplanar anchors on Y=0 -> mirror reflection at (tx, -ty, tz) has identical distances!
        var coplanarOnly = new List<AnchorPoint>
        {
            new("P1", 0, 0, 0),
            new("P2", 300, 0, 0),
            new("P3", 0, 0, 300),
            new("P4", 300, 0, -300),
            new("P5", -200, 0, 150)
        };

        var failed = TrilaterationSolver.SolveIteratively(tx, ty, tz, coplanarOnly, initialHandful: 4, minRequiredAnchors: 4, rng: new Random(7));
        Assert.False(failed.LocalLockConfirmed);

        // Add non-coplanar anchors to break mirror symmetry -> must now lock with 0.0 drift!
        coplanarOnly.Add(new("VerticalRef1", 50, 250, 50));
        coplanarOnly.Add(new("VerticalRef2", -120, -180, -210));
        var locked = TrilaterationSolver.SolveIteratively(tx, ty, tz, coplanarOnly, initialHandful: 4, minRequiredAnchors: 5, rng: new Random(7));
        Assert.True(locked.LocalLockConfirmed);
        Assert.Equal(0.0, locked.SnappedGridDriftLy);
        Assert.Equal(1, locked.MatchingVoxelCount);
    }

    [Fact]
    public async Task TwitchChatService_HelpRegistryAndOfflineAutoPostGuard_WorkCleanly()
    {
        // 1) Compact !help stays well under Twitch's 500-char IRC limit and documents --help
        var compact = Cepheus.Core.Services.TwitchChatService.BuildCompactHelpList("viewer42");
        Assert.True(compact.Length < 470, $"Compact help too long ({compact.Length} chars)");
        Assert.Contains("--help", compact);
        Assert.Contains("!archive", compact);
        Assert.Contains("!latest", compact);
        Assert.Contains("!replay", compact);

        // 2) Per-command --help lookup covers every tab & major command and fits comfortably in 1 Twitch message
        var cmds = new[]
        {
            "!help", "!cepheus", "!galaxy", "!system", "!sys", "!archive", "!search", "!ship", "!atlas",
            "!orrery", "!schematic", "!bodies", "!body", "!terra", "!latest", "!find", "!weird", "!replay", "!cam",
            "!scale", "!hz", "!warp", "!here", "!route", "!next", "!fuel", "!stats", "!records", "!unsold", "!edsm"
        };
        foreach (var c in cmds)
        {
            var doc = Cepheus.Core.Services.TwitchChatService.GetCommandHelp(c);
            Assert.False(string.IsNullOrWhiteSpace(doc), $"Missing --help entry for {c}");
            Assert.True(doc!.Length < 440, $"Help text for {c} too long ({doc.Length} chars)");
            // Also works without leading '!' (for "!help <cmd>")
            Assert.Equal(doc, Cepheus.Core.Services.TwitchChatService.GetCommandHelp(c.TrimStart('!')));
        }

        // 3) Live-stream check obeys StreamLiveChecker override (offline -> false, online -> true)
        var dbPath = Path.Combine(Path.GetTempPath(), $"cepheus_twitch_live_{Guid.NewGuid():N}.db");
        using var db = new CartographyDatabase(dbPath);
        using var twitch = new Cepheus.Core.Services.TwitchChatService(db);
        var cfg = new TwitchSettings { Enabled = true, Channel = "404nyanfound", AnnounceSystemArrival = true };

        twitch.StreamLiveChecker = (_, _) => Task.FromResult(false);
        Assert.False(await twitch.IsChannelLiveAsync(cfg));

        twitch.StreamLiveChecker = (_, _) => Task.FromResult(true);
        Assert.True(await twitch.IsChannelLiveAsync(cfg));

        // 4) !search archive filter parser handles single, compound, star, bio/geo, lava, index & random terms cleanly
        var pBh = Cepheus.Core.Services.TwitchChatService.ParseArchiveSearchQuery("black hole 2");
        Assert.Contains("blackhole", pBh.Request.StarClasses);
        Assert.Equal(2, pBh.PickIndex);
        Assert.False(pBh.PickRandom);

        var pCombo = Cepheus.Core.Services.TwitchChatService.ParseArchiveSearchQuery("bio terra random");
        Assert.Contains("bio", pCombo.Request.BodyTypes);
        Assert.Contains("terraformable", pCombo.Request.BodyTypes);
        Assert.True(pCombo.Request.MatchAllBodyTypes);
        Assert.True(pCombo.PickRandom);

        var pRing = Cepheus.Core.Services.TwitchChatService.ParseArchiveSearchQuery("ringed landable nearest");
        Assert.Contains("ringed", pRing.Request.BodyTypes);
        Assert.Contains("landable", pRing.Request.BodyTypes);
        Assert.Equal("dist_ship", pRing.Request.SortBy);
    }

    [Fact]
    public async Task GetLatestNotableDiscoveries_SkipsBoringWorlds_AndHighlightsFreaksOfNatureInRecencyOrder()
    {
        var dbPath = Path.Combine(Path.GetTempPath(), $"cepheus_latest_notable_{Guid.NewGuid():N}.db");
        using var db = new CartographyDatabase(dbPath);
        var proc = new JournalEventProcessor();
        var settings = new AppSettings();

        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            // 1) Oldest: System with an Earth-Like World
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-24T01:00:00Z","event":"FSDJump","StarSystem":"Cepheus Old a1-0","SystemAddress":70001,"StarPos":[100,0,100]}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-24T01:00:10Z","event":"Scan","BodyName":"Cepheus Old a1-0 3","BodyID":3,"SystemAddress":70001,"PlanetClass":"Earthlike body","MassEM":1.0,"Landable":false,"WasDiscovered":false}""", false, settings);

            // 2) Middle: Freak of Nature! High-G (3.5G) + Sideways 85deg tilt + Comet orbit landable world
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-25T01:00:00Z","event":"FSDJump","StarSystem":"Cepheus Freak b2-0","SystemAddress":70002,"StarPos":[200,0,200]}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-25T01:00:10Z","event":"Scan","BodyName":"Cepheus Freak b2-0 1","BodyID":1,"SystemAddress":70002,"PlanetClass":"High metal content body","MassEM":4.2,"Radius":4200000,"SurfaceGravity":34.32,"Eccentricity":0.62,"AxialTilt":1.48,"Landable":true,"WasDiscovered":false}""", false, settings);

            // 3) Most Recent: Boring icy body only -> MUST be skipped by !latest!
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-26T01:00:00Z","event":"FSDJump","StarSystem":"Cepheus Boring c3-0","SystemAddress":70003,"StarPos":[300,0,300]}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-26T01:00:10Z","event":"Scan","BodyName":"Cepheus Boring c3-0 1","BodyID":1,"SystemAddress":70003,"PlanetClass":"Icy body","MassEM":0.1,"Radius":1800000,"SurfaceGravity":3.2,"Landable":true,"WasDiscovered":true}""", false, settings);
        });

        var latest = db.GetLatestNotableDiscoveries(limit: 5, uppercaseSuffixes: true);
        Assert.Equal(2, latest.Count);

        // #1 must be the Freak of Nature (Boring system #70003 skipped!)
        Assert.Equal(70002, latest[0].SystemAddress);
        Assert.Equal(1, latest[0].BodyId);
        Assert.True(latest[0].IsFreakOfNature);
        Assert.Contains(latest[0].Tags, t => t.Contains("HIGH-G"));
        Assert.Contains(latest[0].Tags, t => t.Contains("COMET ORBIT"));
        Assert.Contains(latest[0].Tags, t => t.Contains("SIDEWAYS TILT"));

        // #2 must be the older ELW
        Assert.Equal(70001, latest[1].SystemAddress);
        Assert.Contains("EARTH-LIKE WORLD", latest[1].Tags);
    }

    [Fact]
    public async Task TwitchProceduralDetection_RecordMatching_AndMissionWaypointQueue_WorkCleanly()
    {
        // 1) Procedural Elite sector detector spots procedural codes cleanly and ignores ordinary English chat!
        Assert.Equal("Blo Aerb VU-G c10-12", Cepheus.Core.Services.TwitchChatService.ExtractProceduralSystemName("Hey check out Blo Aerb VU-G c10-12 later!"));
        Assert.Equal("Col 173 Sector FR-R b35-4", Cepheus.Core.Services.TwitchChatService.ExtractProceduralSystemName("Col 173 Sector FR-R b35-4 has cool rings"));
        Assert.Null(Cepheus.Core.Services.TwitchChatService.ExtractProceduralSystemName("Let's visit Sol or Atlas or Colonia sometime soon!"));

        // 2) Record category matching
        var fakeRecords = new List<GalacticRecordEntry>
        {
            new() { Key = "farthest_sol", Title = "FARTHEST FROM SOL", ValueDisplay = "13,298 Ly" },
            new() { Key = "highest_g_landable", Title = "HIGHEST-G LANDABLE", ValueDisplay = "3.42 G" },
            new() { Key = "hottest_planet", Title = "HOTTEST PLANET", ValueDisplay = "2,100 K" }
        };
        Assert.Equal("highest_g_landable", Cepheus.Core.Services.TwitchChatService.MatchGalacticRecord(fakeRecords, "highestg")?.Key);
        Assert.Equal("farthest_sol", Cepheus.Core.Services.TwitchChatService.MatchGalacticRecord(fakeRecords, "furthest")?.Key);
        Assert.Equal("hottest_planet", Cepheus.Core.Services.TwitchChatService.MatchGalacticRecord(fakeRecords, "hot")?.Key);

        // 3) Mission Waypoint Queue: add, deduplicate, accept, and auto-mark Visited on FSDJump!
        var dbPath = Path.Combine(Path.GetTempPath(), $"cepheus_mission_wp_{Guid.NewGuid():N}.db");
        using var db = new CartographyDatabase(dbPath);

        var (ok1, _, id1) = await db.AddMissionWaypointAsync("Blo Aerb VU-G c10-12", "viewer99", "Ringed water world!", status: "Pending");
        Assert.True(ok1);
        Assert.True(id1 > 0);

        // Duplicate nomination rejected cleanly
        var (okDup, _, _) = await db.AddMissionWaypointAsync("blo aerb vu-g c10-12", "viewer2", "dup", status: "Pending");
        Assert.False(okDup);

        // Accept -> status flips to Accepted
        await db.UpdateMissionWaypointStatusAsync(id1, "Accepted");
        var list = db.GetMissionWaypoints(uppercaseSuffixes: true);
        Assert.Single(list);
        Assert.Equal("Accepted", list[0].Status);

        // Visiting the system auto-marks it Visited!
        var marked = await db.MarkMissionWaypointVisitedAsync("Blo Aerb VU-G c10-12", null);
        Assert.True(marked);
        list = db.GetMissionWaypoints(uppercaseSuffixes: true);
        Assert.Equal("Visited", list[0].Status);
        Assert.NotNull(list[0].VisitedAtUtc);

        // 4) CartoSnapshots: insert, dedup check, retrieve in Atlas, and delete cleanly
        var tempPng = Path.Combine(Path.GetTempPath(), $"cepheus_plate_{Guid.NewGuid():N}.png");
        await File.WriteAllBytesAsync(tempPng, [137, 80, 78, 71]);
        Assert.False(db.HasCartoSnapshotForBody(70002, 1));
        var snapId = await db.InsertCartoSnapshotAsync(
            70002, "Cepheus Freak b2-0", 1, "Cepheus Freak b2-0 1",
            "HIGH-G 3.50G LANDABLE", "Extreme gravity outlier.",
            ["★ 1ST DISCOVERY", "HIGH-G 3.50G LANDABLE"], true, tempPng, 1280, 720);
        Assert.True(snapId > 0);
        Assert.True(db.HasCartoSnapshotForBody(70002, 1));

        var snaps = db.GetCartoSnapshots(uppercaseSuffixes: true);
        var saved = Assert.Single(snaps);
        Assert.Equal("Cepheus Freak B2-0 1", saved.BodyDisplayName);
        Assert.True(saved.FileExists);

        await db.DeleteCartoSnapshotAsync(snapId);
        Assert.False(db.HasCartoSnapshotForBody(70002, 1));
        Assert.False(File.Exists(tempPng));
    }

    [Fact]
    public async Task GalacticRecords_TracksMostMoonsSmallestLandableAndMostBodies()
    {
        var dbPath = Path.Combine(Path.GetTempPath(), $"cepheus_records_{Guid.NewGuid():N}.db");
        using var db = new CartographyDatabase(dbPath);
        var proc = new JournalEventProcessor();
        var settings = new AppSettings();

        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-26T10:00:00Z","event":"FSDJump","StarSystem":"Cepheus Moonhaven A1-0","SystemAddress":88001,"StarPos":[100,20,300]}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-26T10:00:05Z","event":"FSSDiscoveryScan","SystemAddress":88001,"BodyCount":12,"NonBodyCount":0}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-26T10:00:10Z","event":"Scan","SystemAddress":88001,"StarSystem":"Cepheus Moonhaven A1-0","BodyName":"Cepheus Moonhaven A1-0 1","BodyID":1,"PlanetClass":"Sudarsky class I gas giant","Radius":65000000,"Landable":false}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-26T10:00:12Z","event":"Scan","SystemAddress":88001,"StarSystem":"Cepheus Moonhaven A1-0","BodyName":"Cepheus Moonhaven A1-0 1 a","BodyID":2,"Parents":[{"Planet":1}],"PlanetClass":"Rocky body","Radius":210000,"Landable":true}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-26T10:00:14Z","event":"Scan","SystemAddress":88001,"StarSystem":"Cepheus Moonhaven A1-0","BodyName":"Cepheus Moonhaven A1-0 1 b","BodyID":3,"Parents":[{"Planet":1}],"PlanetClass":"Icy body","Radius":680000,"Landable":true}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-26T10:00:16Z","event":"Scan","SystemAddress":88001,"StarSystem":"Cepheus Moonhaven A1-0","BodyName":"Cepheus Moonhaven A1-0 1 c","BodyID":4,"Parents":[{"Planet":1}],"PlanetClass":"Icy body","Radius":540000,"Landable":true}""", false, settings);
        });

        var records = db.GetGalacticRecords(uppercaseSuffixes: true);
        var mostMoons = Assert.Single(records, r => r.Key == "most_moons");
        Assert.Equal(1, mostMoons.BodyId);
        Assert.Contains("3 moons", mostMoons.ValueDisplay);

        var smallest = Assert.Single(records, r => r.Key == "smallest_planet");
        Assert.Equal(2, smallest.BodyId);
        Assert.Contains("210 km", smallest.ValueDisplay);

        var mostBodies = Assert.Single(records, r => r.Key == "most_bodies");
        Assert.Equal(88001L, mostBodies.SystemAddress);
        Assert.Contains("12 bodies", mostBodies.ValueDisplay);
    }

    [Fact]
    public async Task GalacticRecords_TracksAllFiveNewStarRecords()
    {
        var dbPath = Path.Combine(Path.GetTempPath(), $"cepheus_star_records_{Guid.NewGuid():N}.db");
        using var db = new CartographyDatabase(dbPath);
        var proc = new JournalEventProcessor();
        var settings = new AppSettings();

        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-26T11:00:00Z","event":"FSDJump","StarSystem":"Cepheus Hypergiant X1-0","SystemAddress":88002,"StarPos":[400,10,900]}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-26T11:00:05Z","event":"Scan","SystemAddress":88002,"StarSystem":"Cepheus Hypergiant X1-0","BodyName":"Cepheus Hypergiant X1-0 A","BodyID":0,"StarType":"M_RedSuperGiant","StellarMass":18.4,"Radius":278536000000,"SurfaceTemperature":3250,"Age_MY":14,"AbsoluteMagnitude":-7.2,"RotationPeriod":9500000}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-26T11:00:08Z","event":"Scan","SystemAddress":88002,"StarSystem":"Cepheus Hypergiant X1-0","BodyName":"Cepheus Hypergiant X1-0 B","BodyID":1,"StarType":"N","StellarMass":1.44,"Radius":12400,"SurfaceTemperature":6840000,"Age_MY":4120,"AbsoluteMagnitude":18.5,"RotationPeriod":0.045}""", false, settings);
        });

        var records = db.GetGalacticRecords(uppercaseSuffixes: true);

        var largestStar = Assert.Single(records, r => r.Key == "largest_star");
        Assert.Equal(0, largestStar.BodyId);
        Assert.Contains("400.0 R☉", largestStar.ValueDisplay);

        var hottestStar = Assert.Single(records, r => r.Key == "hottest_star");
        Assert.Equal(1, hottestStar.BodyId);
        Assert.Contains("6.84M K", hottestStar.ValueDisplay);

        var youngestStar = Assert.Single(records, r => r.Key == "youngest_star");
        Assert.Equal(0, youngestStar.BodyId);
        Assert.Contains("14 MY", youngestStar.ValueDisplay);

        var brightestStar = Assert.Single(records, r => r.Key == "brightest_star");
        Assert.Equal(0, brightestStar.BodyId);
        Assert.Contains("L☉", brightestStar.ValueDisplay);

        var fastestStar = Assert.Single(records, r => r.Key == "fastest_spinning_star");
        Assert.Equal(1, fastestStar.BodyId);
        Assert.Contains("45.0 ms", fastestStar.ValueDisplay);

        var mostStars = Assert.Single(records, r => r.Key == "most_stars");
        Assert.Equal(88002, mostStars.SystemAddress);
        Assert.Contains("2 stars", mostStars.ValueDisplay);
    }

    [Fact]
    public async Task Expeditions_PreservesCareerSummary_AutoClosesActive_AndSupportsChronologicalNumberingAndUpdates()
    {
        using var db = new CartographyDatabase(_tempDbPath);
        var proc = new JournalEventProcessor();
        var settings = new AppSettings();

        await db.ExecuteWriteTransactionAsync((conn, tx) =>
        {
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-10-01T12:00:00Z","event":"FSDJump","StarSystem":"Exp Sys 1","SystemAddress":91001,"StarPos":[10,0,0],"JumpDist":42.5}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-10-10T12:00:00Z","event":"FSDJump","StarSystem":"Exp Sys 2","SystemAddress":91002,"StarPos":[60,0,0],"JumpDist":50.0}""", false, settings);
            proc.ProcessLine(conn, tx, """{"timestamp":"2026-12-30T12:00:00Z","event":"FSDJump","StarSystem":"Exp Sys 3","SystemAddress":91003,"StarPos":[120,0,0],"JumpDist":60.0}""", false, settings);
        });

        // 0 manual expeditions -> automatic career archive is still present
        var initial = db.GetExpeditions();
        var initialCareer = Assert.Single(initial);
        Assert.True(initialCareer.IsCareerSummary);
        Assert.Equal(3, initialCareer.JumpCount);

        // Start a brand-new active expedition today -> career archive MUST remain visible
        var activeId = await db.CreateExpeditionAsync(
            "Colonia Ridge Expedition",
            new DateTime(2026, 12, 30, 0, 0, 0, DateTimeKind.Utc),
            null,
            "Second major push");

        var afterFirst = db.GetExpeditions();
        Assert.Equal(2, afterFirst.Count);
        Assert.Contains(afterFirst, e => e.IsCareerSummary && e.JumpCount == 3);
        var activeExp = Assert.Single(afterFirst, e => e.Id == activeId);
        Assert.Equal(1, activeExp.ExpeditionNumber);
        Assert.Equal(1, activeExp.JumpCount);
        Assert.Null(activeExp.EndedAt);

        // Retroactively log an earlier completed expedition -> must NOT close the active one and must become EXP-01
        var pastId = await db.CreateExpeditionAsync(
            "Initial Deep-Space Survey",
            new DateTime(2026, 10, 1, 0, 0, 0, DateTimeKind.Utc),
            new DateTime(2026, 12, 29, 23, 59, 59, DateTimeKind.Utc),
            "First trip",
            closeActiveExpeditions: true);

        var afterPast = db.GetExpeditions();
        Assert.Equal(3, afterPast.Count);
        var exp1 = Assert.Single(afterPast, e => e.Id == pastId);
        var exp2 = Assert.Single(afterPast, e => e.Id == activeId);
        Assert.Equal(1, exp1.ExpeditionNumber);
        Assert.Equal(2, exp1.JumpCount);
        Assert.Equal(92.5, exp1.TotalDistanceLy, 1);
        Assert.Equal(2, exp2.ExpeditionNumber);
        Assert.Null(exp2.EndedAt);

        // Start a third active expedition -> must auto-close EXP-02
        var thirdId = await db.CreateExpeditionAsync(
            "Beagle Point Push",
            new DateTime(2026, 12, 31, 0, 0, 0, DateTimeKind.Utc),
            null,
            "Long haul",
            closeActiveExpeditions: true);

        var afterThird = db.GetExpeditions();
        var closedExp2 = Assert.Single(afterThird, e => e.Id == activeId);
        var newExp3 = Assert.Single(afterThird, e => e.Id == thirdId);
        Assert.NotNull(closedExp2.EndedAt);
        Assert.Equal(3, newExp3.ExpeditionNumber);
        Assert.Null(newExp3.EndedAt);

        // Update & reopen EXP-02 cleanly
        var updated = await db.UpdateExpeditionAsync(
            activeId,
            "Colonia Ridge Expedition (Revised)",
            new DateTime(2026, 12, 30, 0, 0, 0, DateTimeKind.Utc),
            null,
            "Updated objective");
        Assert.True(updated);
        var refreshed = Assert.Single(db.GetExpeditions(), e => e.Id == activeId);
        Assert.Equal("Colonia Ridge Expedition (Revised)", refreshed.Name);
        Assert.Equal("Updated objective", refreshed.Notes);
        Assert.Null(refreshed.EndedAt);
    }

    [Fact]
    public async Task AppSettings_PersistsCustomDirectorAutomationRules()
    {
        using var db = new CartographyDatabase(_tempDbPath);
        var settings = db.GetSettings();
        Assert.True(settings.AutoDirector.AutomationRulesEnabled);
        Assert.Null(settings.AutoDirector.AutomationRules);

        settings.AutoDirector.AutomationRulesEnabled = true;
        settings.AutoDirector.AutomationRules =
        [
            new DirectorAutomationRule
            {
                Id = "r1",
                Name = "DSS Active -> Dossier",
                Enabled = true,
                Trigger = "dss_entered",
                Condition = "always",
                Action = "open_orrery_dossier",
                Scope = "desktop",
                StopPropagation = true
            },
            new DirectorAutomationRule
            {
                Id = "r2",
                Name = "DSS Exited -> Survey",
                Enabled = true,
                Trigger = "dss_exited",
                Condition = "has_survey_targets",
                Action = "sidebar_survey",
                Scope = "desktop",
                StopPropagation = true
            }
        ];

        settings.AutoDirector.AutoSnapWaitForPlanetDss = true;
        settings.AutoDirector.AutoSnapPolicy = new AutoSnapPolicySettings
        {
            Enabled = true,
            TerraformableWaterWorlds = "first_discovery",
            DoubleTerraformablePairs = "always",
            TerraformableHmcWorlds = "off",
            NeutronStars = "unique",
            WhiteDwarfs = "unique",
            PhenomenaPlanetaryCommon = "first_discovery",
            SkipFarthestFromSolRecord = true
        };

        await db.SaveSettingsAsync(settings);

        var reloaded = db.GetSettings();
        Assert.True(reloaded.AutoDirector.AutoSnapWaitForPlanetDss);
        Assert.NotNull(reloaded.AutoDirector.AutoSnapPolicy);
        Assert.Equal("first_discovery", reloaded.AutoDirector.AutoSnapPolicy!.TerraformableWaterWorlds);
        Assert.Equal("always", reloaded.AutoDirector.AutoSnapPolicy.DoubleTerraformablePairs);
        Assert.Equal("unique", reloaded.AutoDirector.AutoSnapPolicy.NeutronStars);
        Assert.Equal("unique", reloaded.AutoDirector.AutoSnapPolicy.WhiteDwarfs);
        Assert.Equal("first_discovery", reloaded.AutoDirector.AutoSnapPolicy.PhenomenaPlanetaryCommon);
        Assert.True(reloaded.AutoDirector.AutomationRulesEnabled);
        Assert.NotNull(reloaded.AutoDirector.AutomationRules);
        Assert.Equal(2, reloaded.AutoDirector.AutomationRules!.Count);
        Assert.Equal("dss_entered", reloaded.AutoDirector.AutomationRules[0].Trigger);
        Assert.Equal("open_orrery_dossier", reloaded.AutoDirector.AutomationRules[0].Action);
        Assert.Equal("has_survey_targets", reloaded.AutoDirector.AutomationRules[1].Condition);
        Assert.Equal("sidebar_survey", reloaded.AutoDirector.AutomationRules[1].Action);
    }

    [Fact]
    public void NameFormatter_IsScoopable_StrictlyAllowsOnlyKgbfoamAndRejectsProtostarsAndExotics()
    {
        foreach (var scoop in new[] { "O", "B", "A", "F", "G", "K", "M", "o", "K_OrangeGiant", "M_RedGiant", "M_RedSuperGiant", "B_BlueWhiteSuperGiant", " A " })
            Assert.True(NameFormatter.IsScoopable(scoop), $"Expected {scoop} to be scoopable");

        foreach (var nonScoop in new[] { "TTS", "AeBe", "L", "T", "Y", "C", "CN", "CJ", "CH", "CS", "S", "MS", "W", "WN", "WC", "WO", "D", "DA", "DB", "DC", "N", "H", "SupermassiveBlackHole", "", " " })
            Assert.False(NameFormatter.IsScoopable(nonScoop), $"Expected {nonScoop} to be NON-scoopable");
    }
}
