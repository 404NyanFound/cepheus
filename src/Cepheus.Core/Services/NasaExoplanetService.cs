using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Cepheus.Core.Models;

namespace Cepheus.Core.Services;

/// <summary>
/// Keyless live client for the NASA Exoplanet Archive TAP API (pscomppars table).
/// Converts real confirmed exoplanet systems (TRAPPIST-1, WASP-12, KELT-9, HR 8799,
/// GJ 436, 55 Cnc, Kepler-16, etc.) directly into C.E.P.H.E.U.S. StarSystemDetail telemetry
/// for read-only 3D Orrery, 30-Phenomena Astro, and Genesis simulation.
/// </summary>
public sealed class NasaExoplanetService : IDisposable
{
    private const string TapEndpoint = "https://exoplanetarchive.ipac.caltech.edu/TAP/sync";
    private const double AuMeters = 149_597_870_700.0;
    private const double SolarRadiusMeters = 695_700_000.0;
    private const double SolarMassKg = 1.98847e30;
    private const double EarthRadiusMeters = 6_371_000.0;
    private const double EarthMassKg = 5.9722e24;
    private const double GravConst = 6.67430e-11;
    private const double SpeedOfLight = 299_792_458.0;
    private const double DaySeconds = 86_400.0;
    private const double ParsecToLy = 3.261563777;

    private readonly HttpClient _http;
    private readonly ConcurrentDictionary<string, (DateTime ExpiresUtc, ArchiveSystemLookupResponse Response)> _cache =
        new(StringComparer.OrdinalIgnoreCase);

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private static readonly Regex SafeQueryRegex = new(@"[^a-zA-Z0-9\s\-\+\.]", RegexOptions.Compiled);

    public NasaExoplanetService()
    {
        _http = new HttpClient { Timeout = TimeSpan.FromSeconds(18) };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd("CEPHEUS-Cartography-Terminal/2.3 (NASA-Exoplanet-Archive-Client)");
    }

    public async Task<ArchiveSystemLookupResponse> LookupSystemAsync(string query, CancellationToken ct = default)
    {
        var clean = SafeQueryRegex.Replace((query ?? string.Empty).Trim(), "").Trim();
        if (string.IsNullOrWhiteSpace(clean))
        {
            return new ArchiveSystemLookupResponse
            {
                Found = false,
                DataSource = "nasa",
                FailureKind = "not_found",
                Message = "Enter a real exoplanet host star or planet name (e.g. TRAPPIST-1, WASP-12, HR 8799, 55 Cnc)."
            };
        }

        if (_cache.TryGetValue(clean, out var cached) && cached.ExpiresUtc > DateTime.UtcNow)
        {
            return new ArchiveSystemLookupResponse
            {
                Found = cached.Response.Found,
                DataSource = "nasa",
                FailureKind = cached.Response.FailureKind,
                Message = cached.Response.Message,
                Detail = cached.Response.Detail,
                PhaseEstimated = true,
                FromCache = true
            };
        }

        try
        {
            var escaped = clean.ToLowerInvariant().Replace("'", "''");
            const string cols =
                "pl_name,hostname,pl_letter,sy_snum,sy_pnum,cb_flag,pl_orbper,pl_orbsmax,pl_orbeccen,pl_orbincl,pl_orblper,pl_bmasse,pl_rade,pl_dens,pl_eqt,pl_insol,pl_tranmid,st_spectype,st_teff,st_rad,st_mass,st_met,st_lum,st_age,st_rotp,sy_dist,glon,glat,discoverymethod,disc_year";

            // 1) Exact host star match first
            var rows = await QueryTapAsync($"SELECT {cols} FROM pscomppars WHERE LOWER(hostname)='{escaped}'", ct);

            // 2) Fallback: match host prefix or planet name, then pull all planets of the best matching host star!
            if (rows.Count == 0)
            {
                var hints = await QueryTapAsync(
                    $"SELECT TOP 25 hostname,pl_name,sy_pnum FROM pscomppars WHERE LOWER(hostname) LIKE '{escaped}%' OR LOWER(pl_name) LIKE '{escaped}%' OR LOWER(hostname) LIKE '%{escaped}%'",
                    ct);
                var bestHost = hints
                    .Where(h => !string.IsNullOrWhiteSpace(h.Hostname))
                    .OrderByDescending(h => string.Equals(h.Hostname, clean, StringComparison.OrdinalIgnoreCase))
                    .ThenByDescending(h => h.Hostname!.StartsWith(clean, StringComparison.OrdinalIgnoreCase))
                    .ThenByDescending(h => h.SyPnum ?? 0)
                    .Select(h => h.Hostname!)
                    .FirstOrDefault();

                if (!string.IsNullOrWhiteSpace(bestHost))
                {
                    var hostEsc = bestHost.ToLowerInvariant().Replace("'", "''");
                    rows = await QueryTapAsync($"SELECT {cols} FROM pscomppars WHERE LOWER(hostname)='{hostEsc}'", ct);
                }
            }

            if (rows.Count == 0)
            {
                var notFound = new ArchiveSystemLookupResponse
                {
                    Found = false,
                    DataSource = "nasa",
                    FailureKind = "not_found",
                    Message = $"No confirmed exoplanet system matching \"{clean}\" found in NASA Exoplanet Archive (pscomppars)."
                };
                _cache[clean] = (DateTime.UtcNow.AddMinutes(5), notFound);
                return notFound;
            }

            var detail = BuildSystemDetail(rows);
            var okResp = new ArchiveSystemLookupResponse
            {
                Found = true,
                DataSource = "nasa",
                Detail = detail,
                PhaseEstimated = true,
                FromCache = false,
                Message = $"Loaded {rows.Count} confirmed NASA exoplanet(s) orbiting {detail.System.DisplayName} (NASA Exoplanet Archive pscomppars)."
            };
            _cache[clean] = (DateTime.UtcNow.AddMinutes(15), okResp);
            if (!string.Equals(clean, detail.System.Name, StringComparison.OrdinalIgnoreCase))
                _cache[detail.System.Name] = (DateTime.UtcNow.AddMinutes(15), okResp);
            return okResp;
        }
        catch (Exception ex)
        {
            return new ArchiveSystemLookupResponse
            {
                Found = false,
                DataSource = "nasa",
                FailureKind = "comms_error",
                Message = $"NASA Exoplanet Archive TAP relay unreachable: {ex.Message}"
            };
        }
    }

    private async Task<List<NasaTapRow>> QueryTapAsync(string adql, CancellationToken ct)
    {
        var url = $"{TapEndpoint}?query={Uri.EscapeDataString(adql)}&format=json";
        using var resp = await _http.GetAsync(url, ct);
        resp.EnsureSuccessStatusCode();
        await using var stream = await resp.Content.ReadAsStreamAsync(ct);
        var parsed = await JsonSerializer.DeserializeAsync<List<NasaTapRow>>(stream, JsonOpts, ct);
        return parsed ?? [];
    }

    private static StarSystemDetail BuildSystemDetail(List<NasaTapRow> rows)
    {
        var first = rows[0];
        var hostName = string.IsNullOrWhiteSpace(first.Hostname) ? "NASA Target" : first.Hostname.Trim();
        var teff = first.StTeff ?? 5778.0;
        var stMass = first.StMass is > 0.02 ? first.StMass.Value : 1.0;
        var stRadSol = first.StRad is > 0.01 ? first.StRad.Value : Math.Pow(stMass, 0.8);
        var (starSubType, starSubclass, starLum) = ParseSpectralType(first.StSpectype, teff, stRadSol);
        double? absMag = first.StLum.HasValue ? 4.74 - 2.5 * first.StLum.Value : null;
        double ageMy = first.StAge is > 0 ? first.StAge.Value * 1000.0 : 4500.0;

        // Convert Galactic coordinates (glon, glat) + parallax distance (pc -> Ly) to Sol-centered 3D (X, Y, Z)
        double distLy = first.SyDist is > 0 ? first.SyDist.Value * ParsecToLy : 0;
        double glonRad = (first.Glon ?? 0) * Math.PI / 180.0;
        double glatRad = (first.Glat ?? 0) * Math.PI / 180.0;
        // E:D galactic frame: +Z toward Galactic Center (glon=0), +X right (glon=90), +Y Galactic North (glat=+90)
        double sysX = distLy * Math.Cos(glatRad) * Math.Sin(glonRad);
        double sysY = distLy * Math.Sin(glatRad);
        double sysZ = distLy * Math.Cos(glatRad) * Math.Cos(glonRad);

        // Deterministic negative synthetic SystemAddress so NASA simulations never collide with E:D 64-bit addresses
        long synthAddress = -Math.Abs((long)StringComparer.OrdinalIgnoreCase.GetHashCode(hostName) + 100_000L);

        var starBody = new BodyRecord
        {
            Id = 0,
            SystemAddress = synthAddress,
            BodyId = 0,
            Name = hostName,
            DisplayName = hostName,
            DisplaySuffix = string.Empty,
            Category = "Star",
            SubType = starSubType,
            StarSubclass = starSubclass,
            Luminosity = starLum,
            ScanType = "NASA_Archive",
            ParentBodyId = null,
            ParentType = null,
            ParentsJson = null,
            DistanceFromArrivalLS = 0,
            Mass = stMass,
            Radius = stRadSol * SolarRadiusMeters,
            SurfaceTemperature = teff,
            AgeMY = ageMy,
            AbsoluteMagnitude = absMag,
            RotationPeriod = (first.StRotp is > 0 ? first.StRotp.Value : 20.0) * DaySeconds,
            AxialTilt = 0,
            WasDiscovered = true
        };

        var ordered = rows
            .OrderBy(r => r.PlOrbsmax ?? (r.PlOrbper.HasValue ? Math.Pow(Math.Pow(r.PlOrbper.Value / 365.25, 2) * stMass, 1.0 / 3.0) : 999.0))
            .ToList();

        var bodies = new List<BodyRecord>(ordered.Count + 1) { starBody };
        int habitableCount = 0;

        for (int i = 0; i < ordered.Count; i++)
        {
            var r = ordered[i];
            double orbPerDays = r.PlOrbper is > 0 ? r.PlOrbper.Value : 365.25;
            double smaAu = r.PlOrbsmax is > 0
                ? r.PlOrbsmax.Value
                : Math.Pow(Math.Pow(orbPerDays / 365.25, 2) * stMass, 1.0 / 3.0);
            double smaM = smaAu * AuMeters;
            double orbSec = r.PlOrbper is > 0
                ? r.PlOrbper.Value * DaySeconds
                : 2.0 * Math.PI * Math.Sqrt(Math.Pow(smaM, 3) / (GravConst * stMass * SolarMassKg));

            double radE = r.PlRade is > 0.05
                ? r.PlRade.Value
                : (r.PlBmasse is > 0 ? EstimateRadiusEarthFromMass(r.PlBmasse.Value, r.PlEqt ?? 300.0) : 1.5);
            double massE = r.PlBmasse is > 0.005
                ? r.PlBmasse.Value
                : EstimateMassEarthFromRadius(radE);

            double radM = radE * EarthRadiusMeters;
            double grav = (GravConst * (massE * EarthMassKg)) / (radM * radM);
            double dens = r.PlDens is > 0 ? r.PlDens.Value : (massE / Math.Pow(radE, 3)) * 5.51;
            double teq = r.PlEqt is > 10
                ? r.PlEqt.Value
                : teff * Math.Sqrt((stRadSol * SolarRadiusMeters) / Math.Max(1.0, 2.0 * smaM));

            // Peale (1977) circular tidal-lock timescale check
            double tLockGyr = 0.06 * Math.Pow(smaAu / 0.1, 6) / Math.Max(0.05, stMass * stMass);
            bool tidallyLocked = tLockGyr < (ageMy / 1000.0);

            var (subType, atmoType, pressurePa, volcanism, terraformable) = ClassifyExoplanet(radE, massE, dens, teq);
            if (terraformable) habitableCount++;

            string letter = !string.IsNullOrWhiteSpace(r.PlLetter) ? r.PlLetter.Trim() : ((char)('b' + i)).ToString();
            string plName = !string.IsNullOrWhiteSpace(r.PlName) ? r.PlName.Trim() : $"{hostName} {letter}";

            // Compute orbital mean anomaly from observed transit midpoint (pl_tranmid in JD) if available
            double meanAnomDeg = ((i * 119.3) % 360.0);
            if (r.PlTranmid is > 2_400_000 && orbPerDays > 0)
            {
                double nowJd = 2440587.5 + DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 86400.0;
                double phase = ((nowJd - r.PlTranmid.Value) / orbPerDays) % 1.0;
                if (phase < 0) phase += 1.0;
                meanAnomDeg = phase * 360.0;
            }

            bodies.Add(new BodyRecord
            {
                Id = i + 1,
                SystemAddress = synthAddress,
                BodyId = i + 1,
                Name = plName,
                DisplayName = plName,
                DisplaySuffix = letter,
                Category = "Planet",
                SubType = subType,
                ScanType = "NASA_Archive",
                ParentBodyId = 0,
                ParentType = "Star",
                ParentsJson = "[{\"Star\":0}]",
                DistanceFromArrivalLS = smaM / SpeedOfLight,
                Mass = Math.Round(massE, 4),
                Radius = radM,
                SurfaceGravity = grav,
                SurfaceTemperature = Math.Round(teq, 1),
                SurfacePressure = pressurePa,
                Atmosphere = atmoType is not null ? $"Inferred {atmoType} envelope (NASA bulk ρ={dens:F2} g/cm³)" : "No atmosphere",
                AtmosphereType = atmoType,
                Volcanism = volcanism,
                TerraformState = terraformable ? "Terraformable" : null,
                Landable = !subType.Contains("giant", StringComparison.OrdinalIgnoreCase) && (pressurePa ?? 0) < 50_000,
                TidalLock = tidallyLocked,
                AgeMY = ageMy,
                SemiMajorAxis = smaM,
                Eccentricity = Math.Clamp(r.PlOrbeccen ?? 0.02, 0.0, 0.96),
                OrbitalInclination = r.PlOrbincl.HasValue ? Math.Min(35.0, Math.Abs(90.0 - r.PlOrbincl.Value)) : (i % 3) * 0.6,
                Periapsis = r.PlOrblper ?? ((i * 73.0) % 360.0),
                OrbitalPeriod = orbSec,
                AscendingNode = (i * 47.0) % 360.0,
                MeanAnomaly = meanAnomDeg,
                RotationPeriod = tidallyLocked ? orbSec : 18.0 * 3600.0,
                AxialTilt = tidallyLocked ? 0.02 : 0.28,
                WasDiscovered = true,
                EdsmFirstDiscoverer = r.DiscYear.HasValue
                    ? $"NASA ({r.DiscYear.Value} · {r.DiscoveryMethod ?? "Confirmed"})"
                    : "NASA Exoplanet Archive"
            });
        }

        string metNote = first.StMet.HasValue
            ? $" · [Fe/H] {(first.StMet.Value >= 0 ? "+" : "")}{first.StMet.Value.ToString("F2", CultureInfo.InvariantCulture)} dex"
            : string.Empty;
        string cbNote = ordered.Any(r => r.CbFlag == 1) ? " · Circumbinary System" : string.Empty;

        var summary = new StarSystemSummary
        {
            SystemAddress = synthAddress,
            Name = hostName,
            DisplayName = hostName,
            X = Math.Round(sysX, 3),
            Y = Math.Round(sysY, 3),
            Z = Math.Round(sysZ, 3),
            PrimaryStarClass = starSubType,
            BodyCount = bodies.Count,
            ScannedBodyCount = bodies.Count,
            IsHonked = true,
            AllBodiesFound = true,
            Visited = false,
            TerraformableCount = habitableCount,
            Notes = $"NASA Exoplanet Archive (pscomppars) · {ordered.Count} confirmed world(s) · {distLy:F1} Ly from Sol · {first.StSpectype ?? $"{starSubType}{starSubclass} {starLum}"}{metNote}{cbNote}"
        };

        return new StarSystemDetail
        {
            System = summary,
            Bodies = bodies
        };
    }

    private static (string SubType, int Subclass, string Lum) ParseSpectralType(string? spec, double teff, double radSol)
    {
        var s = (spec ?? string.Empty).Trim();
        var m = Regex.Match(s, @"^([OBAFGKMLTY])(\d)?", RegexOptions.IgnoreCase);
        string lum = "V";
        var lm = Regex.Match(s, @"\b(Ia|Ib|II|III|IV|V)\b");
        if (lm.Success) lum = lm.Groups[1].Value;
        else if (radSol > 2.8 && teff < 5600) lum = "III";

        if (m.Success)
        {
            var cls = m.Groups[1].Value.ToUpperInvariant();
            int sub = m.Groups[2].Success && int.TryParse(m.Groups[2].Value, out var n) ? n : 5;
            return (cls, sub, lum);
        }

        string fallback = teff >= 30000 ? "O"
            : teff >= 10000 ? "B"
            : teff >= 7500 ? "A"
            : teff >= 6000 ? "F"
            : teff >= 5200 ? "G"
            : teff >= 3700 ? "K"
            : teff >= 2400 ? "M"
            : "L";
        return (fallback, 5, lum);
    }

    private static double EstimateRadiusEarthFromMass(double massEarth, double teqK)
    {
        if (massEarth < 2.04) return 1.008 * Math.Pow(Math.Max(0.05, massEarth), 0.279);
        if (massEarth < 131.6)
        {
            var rVol = 0.808 * Math.Pow(massEarth, 0.589);
            if (massEarth < 8.0 && teqK > 650) return Math.Min(rVol, 1.04 * Math.Pow(massEarth, 0.279));
            return rVol;
        }
        double rJ = 1.02 * Math.Pow(massEarth / 317.8, -0.04);
        if (teqK > 1000) rJ *= 1.0 + 0.36 * Math.Min(1.5, Math.Pow((teqK - 1000) / 1000.0, 0.85));
        return rJ * 11.209;
    }

    private static double EstimateMassEarthFromRadius(double radEarth)
    {
        if (radEarth < 1.23) return Math.Pow(radEarth / 1.008, 1.0 / 0.279);
        if (radEarth < 11.0) return Math.Pow(radEarth / 0.808, 1.0 / 0.589);
        return 317.8;
    }

    private static (string SubType, string? AtmoType, double? PressurePa, string? Volcanism, bool Terraformable)
        ClassifyExoplanet(double rE, double mE, double dens, double teq)
    {
        if (rE >= 4.0 || mE >= 28.0)
        {
            string giantClass = teq >= 1400 ? "Sudarsky class V gas giant"
                : teq >= 900 ? "Sudarsky class IV gas giant"
                : teq >= 350 ? "Sudarsky class III gas giant"
                : teq >= 150 ? "Sudarsky class II gas giant"
                : "Sudarsky class I gas giant";
            return (giantClass, "Hydrogen", null, null, false);
        }

        // Sub-Neptune / Mini-Neptune volatile-rich worlds above Fulton Valley
        if (rE >= 1.9 && dens < 3.4)
        {
            if (teq is >= 210 and <= 440 && dens >= 1.7)
                return ("Water world", "Water", 4_500_000, null, false);
            return ("Sudarsky class III gas giant", "Hydrogen", null, null, false);
        }

        string? volc = teq >= 1150 ? "Major silicate vapour geysers volcanism"
            : teq >= 750 ? "Minor rocky magma volcanism"
            : null;
        bool inHz = teq is >= 195 and <= 315 && rE <= 1.85 && dens >= 3.0;
        if (inHz && dens <= 5.8)
            return ("Earthlike body", "Nitrogen", 101_325, null, true);
        if (inHz)
            return ("Water world", "Nitrogen", 160_000, null, true);
        if (teq < 160 && dens < 3.2)
            return ("Icy body", "Nitrogen", 45_000, null, false);
        if (dens >= 5.0)
            return ("High metal content body", teq > 1200 ? "SilicateVapour" : "CarbonDioxide", 120_000, volc, false);
        return ("Rocky body", teq > 1200 ? "SilicateVapour" : "CarbonDioxide", 60_000, volc, false);
    }

    public void Dispose() => _http.Dispose();

    private sealed class NasaTapRow
    {
        [JsonPropertyName("pl_name")] public string? PlName { get; set; }
        [JsonPropertyName("hostname")] public string? Hostname { get; set; }
        [JsonPropertyName("pl_letter")] public string? PlLetter { get; set; }
        [JsonPropertyName("sy_snum")] public int? SySnum { get; set; }
        [JsonPropertyName("sy_pnum")] public int? SyPnum { get; set; }
        [JsonPropertyName("cb_flag")] public int? CbFlag { get; set; }
        [JsonPropertyName("pl_orbper")] public double? PlOrbper { get; set; }
        [JsonPropertyName("pl_orbsmax")] public double? PlOrbsmax { get; set; }
        [JsonPropertyName("pl_orbeccen")] public double? PlOrbeccen { get; set; }
        [JsonPropertyName("pl_orbincl")] public double? PlOrbincl { get; set; }
        [JsonPropertyName("pl_orblper")] public double? PlOrblper { get; set; }
        [JsonPropertyName("pl_bmasse")] public double? PlBmasse { get; set; }
        [JsonPropertyName("pl_rade")] public double? PlRade { get; set; }
        [JsonPropertyName("pl_dens")] public double? PlDens { get; set; }
        [JsonPropertyName("pl_eqt")] public double? PlEqt { get; set; }
        [JsonPropertyName("pl_insol")] public double? PlInsol { get; set; }
        [JsonPropertyName("pl_tranmid")] public double? PlTranmid { get; set; }
        [JsonPropertyName("st_spectype")] public string? StSpectype { get; set; }
        [JsonPropertyName("st_teff")] public double? StTeff { get; set; }
        [JsonPropertyName("st_rad")] public double? StRad { get; set; }
        [JsonPropertyName("st_mass")] public double? StMass { get; set; }
        [JsonPropertyName("st_met")] public double? StMet { get; set; }
        [JsonPropertyName("st_lum")] public double? StLum { get; set; }
        [JsonPropertyName("st_age")] public double? StAge { get; set; }
        [JsonPropertyName("st_rotp")] public double? StRotp { get; set; }
        [JsonPropertyName("sy_dist")] public double? SyDist { get; set; }
        [JsonPropertyName("glon")] public double? Glon { get; set; }
        [JsonPropertyName("glat")] public double? Glat { get; set; }
        [JsonPropertyName("discoverymethod")] public string? DiscoveryMethod { get; set; }
        [JsonPropertyName("disc_year")] public int? DiscYear { get; set; }
    }
}
