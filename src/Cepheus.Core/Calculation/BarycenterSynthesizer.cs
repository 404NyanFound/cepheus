using System.Text.Json;
using Cepheus.Core.Models;

namespace Cepheus.Core.Calculation;

/// <summary>
/// Shared barycenter synthesizer for both EDSM and EDDN/local partial telemetry.
/// Reconstructs missing or orbitless non-root "Null" barycenter nodes referenced by body parent chains
/// using children's DistanceFromArrivalLS and Kepler's 3rd Law so co-orbiting binary/trinary pairs
/// orbit at their true system distance instead of collapsing into the primary star.
/// </summary>
public static class BarycenterSynthesizer
{
    private const double LightSecondMeters = 299_792_458.0;
    private const double GmSolar = 1.3271244e20;   // G * M_sun (m^3/s^2)
    private const double GmEarth = 3.986004418e14; // G * M_earth (m^3/s^2)

    /// <summary>
    /// Ensures every "Null" barycenter referenced in any body's ParentsJson exists in <paramref name="bodies"/>
    /// and that any non-root placeholder barycenter lacking SemiMajorAxis receives a synthesized orbit.
    /// Returns the list of newly created or orbit-enriched barycenter records (for optional DB persistence).
    /// </summary>
    public static List<BodyRecord> SynthesizeMissingBarycenters(
        string systemName,
        long systemAddress,
        List<BodyRecord> bodies,
        string scanType = "Synthesized")
    {
        var touched = new List<BodyRecord>();
        if (bodies.Count == 0) return touched;

        var bodyById = new Dictionary<int, BodyRecord>();
        foreach (var b in bodies)
            bodyById[b.BodyId] = b;

        // nullId -> (parentBodyId, parentType, remainingParentsJson, directChildren, allDescendantDistsLs)
        var nullRefs = new Dictionary<int, (
            int? ParentId,
            string? ParentType,
            string? ParentsJson,
            List<BodyRecord> DirectChildren,
            List<double> DescendantDistLs)>();

        foreach (var body in bodies)
        {
            if (string.IsNullOrWhiteSpace(body.ParentsJson)) continue;
            try
            {
                using var doc = JsonDocument.Parse(body.ParentsJson);
                if (doc.RootElement.ValueKind != JsonValueKind.Array) continue;

                var chain = new List<(string Type, int Id)>();
                foreach (var entry in doc.RootElement.EnumerateArray())
                {
                    if (entry.ValueKind != JsonValueKind.Object) continue;
                    foreach (var prop in entry.EnumerateObject())
                    {
                        if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetInt32(out var pid))
                            chain.Add((prop.Name, pid));
                        break;
                    }
                }

                for (int i = 0; i < chain.Count; i++)
                {
                    var (pType, pId) = chain[i];
                    if (!pType.Equals("Null", StringComparison.OrdinalIgnoreCase))
                        continue;

                    // Skip barycenters that already have real orbital data (e.g. from ScanBaryCentre)
                    if (bodyById.TryGetValue(pId, out var existing))
                    {
                        bool isRootBary = (i + 1 >= chain.Count);
                        if (isRootBary || (existing.SemiMajorAxis.HasValue && existing.SemiMajorAxis.Value > 0))
                            continue;
                    }

                    if (!nullRefs.TryGetValue(pId, out var info))
                    {
                        int? gpId = i + 1 < chain.Count ? chain[i + 1].Id : null;
                        string? gpType = i + 1 < chain.Count ? chain[i + 1].Type : null;
                        string? remJson = i + 1 < chain.Count
                            ? JsonSerializer.Serialize(chain.Skip(i + 1).Select(c => new Dictionary<string, int> { [c.Type] = c.Id }))
                            : null;
                        info = (gpId, gpType, remJson, [], []);
                        nullRefs[pId] = info;
                    }

                    if (i == 0) info.DirectChildren.Add(body);
                    if (body.DistanceFromArrivalLS.HasValue && body.DistanceFromArrivalLS.Value > 0)
                        info.DescendantDistLs.Add(body.DistanceFromArrivalLS.Value);
                }
            }
            catch { }
        }

        if (nullRefs.Count == 0) return touched;

        // Synthesize shallowest barycenters first (roots before nested children)
        foreach (var kv in nullRefs.OrderBy(k => k.Key))
        {
            int nullId = kv.Key;
            var (parentId, parentType, parentsJson, directChildren, descDists) = kv.Value;

            double? distFromArrivalLs = null;
            double? semiMajorMeters = null;
            double? orbitalPeriodSec = null;

            if (parentId.HasValue)
            {
                var childDists = directChildren
                    .Where(c => c.DistanceFromArrivalLS.HasValue && c.DistanceFromArrivalLS.Value > 0)
                    .Select(c => c.DistanceFromArrivalLS!.Value)
                    .ToList();
                var sampleDists = childDists.Count > 0 ? childDists : descDists;
                double avgDistLs = sampleDists.Count > 0 ? sampleDists.Average() : 0;
                distFromArrivalLs = avgDistLs > 0 ? avgDistLs : null;

                if (string.Equals(parentType, "Planet", StringComparison.OrdinalIgnoreCase) &&
                    bodyById.TryGetValue(parentId.Value, out var parentPlanet))
                {
                    // Binary moon pair orbiting a parent planet
                    double maxChildSma = directChildren.Select(c => c.SemiMajorAxis ?? 0).DefaultIfEmpty(0).Max();
                    double pRad = parentPlanet.Radius ?? 6_371_000.0;
                    semiMajorMeters = Math.Max(pRad * 14.0, maxChildSma * 6.0);
                    double planetMassEm = Math.Max(0.05, parentPlanet.Mass ?? 1.0);
                    orbitalPeriodSec = 2.0 * Math.PI * Math.Sqrt(Math.Pow(semiMajorMeters.Value, 3) / (GmEarth * planetMassEm));
                }
                else
                {
                    // Planetary pair (e.g. Pluto/Charon) or companion star pair orbiting a Star or parent Null barycenter
                    double parentDistLs = bodyById.TryGetValue(parentId.Value, out var pBody)
                        ? (pBody.DistanceFromArrivalLS ?? 0)
                        : 0;
                    double orbitLs = avgDistLs > 0
                        ? (Math.Abs(avgDistLs - parentDistLs) > 1.0 ? Math.Abs(avgDistLs - parentDistLs) : avgDistLs)
                        : 0;

                    if (orbitLs > 0)
                    {
                        semiMajorMeters = orbitLs * LightSecondMeters;
                        double centralMassSolar =
                            bodyById.TryGetValue(parentId.Value, out var starBody) &&
                            starBody.Category == "Star" &&
                            starBody.Mass.HasValue && starBody.Mass.Value > 0
                                ? starBody.Mass.Value
                                : Math.Max(0.2, bodies.Where(b => b.Category == "Star" && b.Mass.HasValue).Sum(b => b.Mass!.Value));
                        if (centralMassSolar <= 0) centralMassSolar = 1.0;
                        orbitalPeriodSec = 2.0 * Math.PI * Math.Sqrt(Math.Pow(semiMajorMeters.Value, 3) / (GmSolar * centralMassSolar));
                    }
                }
            }
            else
            {
                // Root system barycenter (e.g., Null #0 of a binary/trinary star system) sits at origin
                distFromArrivalLs = 0;
            }

            if (bodyById.TryGetValue(nullId, out var existingPlaceholder))
            {
                // Upgrade an orbitless placeholder barycenter in-place without clobbering existing identity
                if (semiMajorMeters.HasValue)
                {
                    existingPlaceholder.ParentBodyId ??= parentId;
                    existingPlaceholder.ParentType ??= parentType;
                    existingPlaceholder.ParentsJson ??= parentsJson;
                    existingPlaceholder.DistanceFromArrivalLS ??= distFromArrivalLs;
                    existingPlaceholder.SemiMajorAxis = semiMajorMeters;
                    existingPlaceholder.Eccentricity ??= 0.0;
                    existingPlaceholder.OrbitalInclination ??= 0.0;
                    existingPlaceholder.OrbitalPeriod ??= orbitalPeriodSec;
                    if (string.IsNullOrWhiteSpace(existingPlaceholder.ScanType))
                        existingPlaceholder.ScanType = scanType;
                    touched.Add(existingPlaceholder);
                }
                continue;
            }

            var synth = new BodyRecord
            {
                Id = nullId,
                SystemAddress = systemAddress,
                BodyId = nullId,
                Name = $"{systemName} Barycenter #{nullId}",
                DisplayName = $"Barycenter #{nullId}",
                DisplaySuffix = $"B#{nullId}",
                Category = "Barycenter",
                SubType = "Barycenter",
                ScanType = scanType,
                ParentBodyId = parentId,
                ParentType = parentType,
                ParentsJson = parentsJson,
                DistanceFromArrivalLS = distFromArrivalLs,
                SemiMajorAxis = semiMajorMeters,
                Eccentricity = semiMajorMeters.HasValue ? 0.0 : null,
                OrbitalInclination = semiMajorMeters.HasValue ? 0.0 : null,
                OrbitalPeriod = orbitalPeriodSec,
                WasDiscovered = true
            };

            bodies.Add(synth);
            bodyById[nullId] = synth;
            touched.Add(synth);
        }

        return touched;
    }
}
