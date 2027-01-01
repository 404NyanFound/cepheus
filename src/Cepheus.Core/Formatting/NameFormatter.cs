using System.Text.RegularExpressions;

namespace Cepheus.Core.Formatting;

public static partial class NameFormatter
{
    // Matches procedural mass-code suffixes at word boundaries like d5-45, e2-12, g4, b28-1, c19-17
    [GeneratedRegex(@"\b([a-z]\d+(?:-\d+)?)\b", RegexOptions.Compiled)]
    private static partial Regex ProceduralMassCodeRegex();

    private static readonly HashSet<string> ScoopableClasses =
    [
        with(StringComparer.OrdinalIgnoreCase),
        "O", "B", "A", "F", "G", "K", "M"
    ];

    public static string FormatSystemName(string? rawName, bool uppercaseSuffixes = true)
    {
        if (string.IsNullOrWhiteSpace(rawName))
            return string.Empty;

        if (!uppercaseSuffixes)
            return rawName;

        return ProceduralMassCodeRegex().Replace(rawName, m => m.Value.ToUpperInvariant());
    }

    public static string ExtractBodySuffix(string? bodyName, string? systemName, bool uppercaseSuffixes = true)
    {
        if (string.IsNullOrWhiteSpace(bodyName))
            return string.Empty;

        var trimmed = bodyName.Trim();
        if (!string.IsNullOrWhiteSpace(systemName) &&
            trimmed.StartsWith(systemName, StringComparison.OrdinalIgnoreCase))
        {
            var suffix = trimmed[systemName.Length..].Trim();
            if (string.IsNullOrEmpty(suffix))
                return string.Empty;

            return uppercaseSuffixes ? suffix.ToUpperInvariant() : suffix;
        }

        return trimmed;
    }

    public static string FormatFullBodyDisplayName(string? bodyName, string? systemName, bool uppercaseSuffixes = true)
    {
        if (string.IsNullOrWhiteSpace(bodyName))
            return string.Empty;

        if (!string.IsNullOrWhiteSpace(systemName) &&
            bodyName.StartsWith(systemName, StringComparison.OrdinalIgnoreCase))
        {
            var sysDisplay = FormatSystemName(systemName, uppercaseSuffixes);
            var suffix = bodyName[systemName.Length..].Trim();
            if (string.IsNullOrEmpty(suffix))
                return sysDisplay;

            return $"{sysDisplay} {(uppercaseSuffixes ? suffix.ToUpperInvariant() : suffix)}";
        }

        return bodyName;
    }

    /// <summary>
    /// Strictly evaluates Elite Dangerous KGBFOAM scoopable star classes (O, B, A, F, G, K, M and their
    /// giant/supergiant variants like K_OrangeGiant, M_RedGiant, M_RedSuperGiant).
    /// Explicitly rejects TTS, AeBe, L/T/Y brown dwarfs, C/S/MS carbon stars, Wolf-Rayet, White Dwarfs,
    /// Neutron Stars, and Black Holes.
    /// </summary>
    public static bool IsScoopable(string? starClass)
    {
        if (string.IsNullOrWhiteSpace(starClass))
            return false;
        var root = starClass.Trim().Split('_')[0].Trim();
        return ScoopableClasses.Contains(root);
    }

    public static string ClassifyStarCategory(string? starType)
    {
        if (string.IsNullOrWhiteSpace(starType))
            return "Star";

        if (starType is "H" or "SupermassiveBlackHole") return "BlackHole";
        if (starType == "N") return "NeutronStar";
        if (starType.StartsWith("D", StringComparison.OrdinalIgnoreCase)) return "WhiteDwarf";
        if (starType is "TTS" or "AeBe") return "ProtoStar";
        if (starType.StartsWith("W", StringComparison.OrdinalIgnoreCase)) return "WolfRayet";
        if (starType.Contains("SuperGiant", StringComparison.OrdinalIgnoreCase)) return "SuperGiant";
        if (starType.Contains("Giant", StringComparison.OrdinalIgnoreCase)) return "Giant";
        if (starType.StartsWith("C", StringComparison.OrdinalIgnoreCase) || starType is "MS" or "S") return "CarbonStar";
        return "Star";
    }

    public static string ClassifyWorldCategory(string? planetClass)
    {
        if (string.IsNullOrWhiteSpace(planetClass))
            return "Planet";

        return planetClass.ToLowerInvariant() switch
        {
            "earthlike body" => "EarthlikeWorld",
            "water world" => "WaterWorld",
            "ammonia world" => "AmmoniaWorld",
            "high metal content body" => "HighMetalContent",
            "metal rich body" => "MetalRich",
            "sudarsky class ii gas giant" => "GasGiantClass2",
            var s when s.Contains("gas giant") || s.Contains("water giant") => "GasGiant",
            _ => "Planet"
        };
    }

    public static bool IsHighValueBody(string category, string? subType, string? terraformState)
    {
        if (!string.IsNullOrWhiteSpace(terraformState))
            return true;

        if (category == "Star")
        {
            var starCat = ClassifyStarCategory(subType);
            return starCat is "BlackHole" or "NeutronStar" or "WhiteDwarf";
        }

        var worldCat = ClassifyWorldCategory(subType);
        return worldCat is "EarthlikeWorld" or "WaterWorld" or "AmmoniaWorld";
    }
}
