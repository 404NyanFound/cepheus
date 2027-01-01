using Cepheus.Core.Formatting;

namespace Cepheus.Core.Calculation;

public readonly record struct BodyValueResult(
    long FssValue,
    long CurrentValue,
    long PotentialDssValue,
    long HonkValue);

/// <summary>
/// Elite Dangerous Odyssey / 3.3+ Universal Cartographics payout calculator (MattG formula).
/// </summary>
public static class BodyValueCalculator
{
    private const double StarMassFactor = 66.25;
    private const double WorldMassFactor = 0.56591828;

    private const double StarBase = 1200;
    private const double NeutronStarBase = 22628;
    private const double BlackHoleBase = 22628;
    private const double WhiteDwarfBase = 14057;

    private const double MetalRichBase = 21790;
    private const double AmmoniaWorldBase = 96932;
    private const double GasGiantBase = 1656;
    private const double GasGiantClass2Base = 9654;
    private const double HighMetalContentBase = 9654;
    private const double WaterWorldBase = 64831;
    private const double EarthlikeWorldBase = 181126;
    private const double DefaultPlanetBase = 300;

    private const double TerraformBonusHmc = 100677;
    private const double TerraformBonusWater = 116295;
    private const double TerraformBonusOther = 93328;

    public static BodyValueResult Calculate(
        string category,
        string? subType,
        double? mass,
        string? terraformState,
        bool firstDiscoveredByCmdr,
        bool wasMappedPreviously,
        bool isMappedByCmdr,
        bool dssEfficiencyAchieved)
    {
        if (category is "Belt" or "Barycenter")
            return new BodyValueResult(0, 0, 0, 0);

        if (category == "Star")
        {
            var starCat = NameFormatter.ClassifyStarCategory(subType);
            var baseVal = starCat switch
            {
                "BlackHole" => BlackHoleBase,
                "NeutronStar" => NeutronStarBase,
                "WhiteDwarf" => WhiteDwarfBase,
                _ => StarBase
            };

            var m = Math.Max(0, mass ?? 0);
            var rawVal = baseVal + (m * baseVal / StarMassFactor);
            var firstMult = firstDiscoveredByCmdr ? 2.6 : 1.0;
            var val = (long)Math.Round(rawVal * firstMult);
            var honk = (long)Math.Round((baseVal / 3.0) * firstMult);
            return new BodyValueResult(val, val, val, honk);
        }

        // Planet / World
        var worldCat = NameFormatter.ClassifyWorldCategory(subType);
        var isTerraformable = !string.IsNullOrWhiteSpace(terraformState);

        var k = worldCat switch
        {
            "AmmoniaWorld" => AmmoniaWorldBase,
            "EarthlikeWorld" => EarthlikeWorldBase,
            "GasGiant" => GasGiantBase,
            "GasGiantClass2" => GasGiantClass2Base,
            "MetalRich" => MetalRichBase,
            "HighMetalContent" => HighMetalContentBase + (isTerraformable ? TerraformBonusHmc : 0),
            "WaterWorld" => WaterWorldBase + (isTerraformable ? TerraformBonusWater : 0),
            _ => DefaultPlanetBase + (isTerraformable ? TerraformBonusOther : 0)
        };

        var massEm = Math.Max(0.0001, mass ?? 0.0001);
        var q = k + (k * WorldMassFactor * Math.Pow(massEm, 0.2));
        var firstDiscMult = firstDiscoveredByCmdr ? 2.6 : 1.0;

        var fssVal = (long)Math.Round(Math.Max(500.0, q * firstDiscMult));
        var honkVal = (long)Math.Round((q / 3.0) * firstDiscMult);

        // Potential DSS value (assuming efficiency bonus +25%)
        var dssMultPotential = GetMappingMultiplier(firstDiscoveredByCmdr, firstMapped: !wasMappedPreviously) * 1.25;
        var potentialDss = (long)Math.Round(Math.Max(500.0, q * dssMultPotential * firstDiscMult));

        // Actual current value
        long currentVal;
        if (isMappedByCmdr)
        {
            var isFirstMapped = !wasMappedPreviously;
            var mapMult = GetMappingMultiplier(firstDiscoveredByCmdr, isFirstMapped) * (dssEfficiencyAchieved ? 1.25 : 1.0);
            currentVal = (long)Math.Round(Math.Max(500.0, q * mapMult * firstDiscMult));
        }
        else
        {
            currentVal = fssVal;
        }

        return new BodyValueResult(fssVal, currentVal, potentialDss, honkVal);
    }

    private static double GetMappingMultiplier(bool isFirstDiscovered, bool firstMapped)
    {
        if (isFirstDiscovered && firstMapped)
            return 3.699622554;
        if (firstMapped)
            return 8.0956;
        return 3.3333333333;
    }
}
