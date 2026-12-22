using System.Globalization;
using Launcher.Controller.Engine;
using Launcher.Core.Vdf;

namespace Launcher.Controller.SteamImport;

/// <summary>Réglages d'un stick lus dans une config manette Steam.</summary>
public sealed record SteamStickImport(
    string Source,                                  // "left_joystick" ou "right_joystick"
    string Mode,                                    // ex. "joystick_move"
    IReadOnlyDictionary<string, string> RawSettings, // tout ce que Steam a écrit, tel quel
    StickSettings Settings,                          // ce que le moteur appliquera
    IReadOnlyList<string> UnmappedKeys);             // réglages lus mais pas encore traduits

/// <summary>Résultat de l'import d'un fichier de config Steam.</summary>
public sealed record SteamConfigImport(string FilePath, string? Title, SteamStickImport? LeftStick, SteamStickImport? RightStick)
{
    /// <summary>Tous les réglages des sticks ont été traduits : le profil reproduit fidèlement Steam.</summary>
    public bool IsComplete =>
        (LeftStick?.UnmappedKeys.Count ?? 0) == 0 && (RightStick?.UnmappedKeys.Count ?? 0) == 0;

    public ControllerProfile ToProfile(string name) => new()
    {
        Name = name,
        LeftStick = LeftStick?.Settings ?? StickSettings.Neutral,
        RightStick = RightStick?.Settings ?? StickSettings.Neutral,
    };
}

/// <summary>
/// Lit les configs manette que Steam enregistre en fichiers .vdf (format KeyValues) et les traduit
/// pour le moteur. Structure observée dans des fichiers réels : des blocs "group" (id, mode, settings)
/// et un "preset" dont "group_source_bindings" relie chaque groupe à une source ("left_joystick active").
///
/// Clés traduites : seulement celles dont le sens est vérifié. Les autres sont gardées dans
/// RawSettings et listées dans UnmappedKeys, pour être identifiées sur de vrais fichiers
/// plutôt que devinées.
/// </summary>
public static class SteamControllerImport
{
    /// <summary>Clés de réglages dont la signification est vérifiée.</summary>
    public static readonly IReadOnlySet<string> MappedKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        "deadzone_inner_radius", // 0 à 32767, vu dans des configs réelles (ex. "7199")
        "deadzone_shape",        // valeurs vérifiées : voir ShapeValues
        "deadzone_enable_type",  // valeurs vérifiées : voir EnableTypeValues
    };

    /// <summary>
    /// Valeurs de deadzone_shape confirmées sur la config Rocket League d'Ath (0 = Croix choisi dans Steam).
    /// Les autres valeurs restent signalées tant qu'elles ne sont pas confirmées.
    /// </summary>
    public static readonly IReadOnlyDictionary<string, DeadZoneShape> ShapeValues = new Dictionary<string, DeadZoneShape>
    {
        ["0"] = DeadZoneShape.Cross,
    };

    /// <summary>Valeurs de deadzone_enable_type confirmées à l'écran dans Steam (2 = « Personnalisée »).</summary>
    public static readonly IReadOnlyDictionary<string, DeadzoneMode> EnableTypeValues = new Dictionary<string, DeadzoneMode>
    {
        ["2"] = DeadzoneMode.Custom,
    };

    /// <summary>Clés connues mais sans effet sur les sticks (vibrations, etc.) : ignorées sans les signaler.</summary>
    private static readonly HashSet<string> IgnoredKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        "haptic_intensity", "haptic_intensity_override",
        "edge_binding_radius", // anneau de l'action « bord du stick », sans effet sur la zone morte
    };

    public static SteamConfigImport ImportFile(string path)
    {
        var text = File.ReadAllText(path);
        return Import(text, path);
    }

    public static SteamConfigImport Import(string vdfText, string sourceName = "")
    {
        var root = KeyValues.Parse(vdfText);
        var controller = root.Children.FirstOrDefault(c => c.IsBlock)
            ?? throw new FormatException("Fichier vide : aucune configuration trouvée.");

        var groups = controller.All("group")
            .Where(g => g.Get("id") is not null)
            .GroupBy(g => g.Get("id")!)
            .ToDictionary(g => g.Key, g => g.First());

        var preset = controller.All("preset").FirstOrDefault(p => p.Get("id") == "0")
            ?? controller.All("preset").FirstOrDefault();
        var bindings = preset?.Child("group_source_bindings");

        SteamStickImport? left = null, right = null;
        if (bindings is not null)
        {
            foreach (var binding in bindings.Children.Where(b => !b.IsBlock))
            {
                var parts = binding.Value!.Split(' ', StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length < 2 || !parts[1].Equals("active", StringComparison.OrdinalIgnoreCase)) continue;
                if (!groups.TryGetValue(binding.Key, out var group)) continue;

                // Dans les fichiers réels, le stick gauche s'appelle "joystick" (et "left_joystick" sur certaines manettes).
                bool isLeft = parts[0].Equals("joystick", StringComparison.OrdinalIgnoreCase)
                    || parts[0].Equals("left_joystick", StringComparison.OrdinalIgnoreCase);
                if (isLeft && left is null)
                    left = ReadStick("left_joystick", group);
                else if (parts[0].Equals("right_joystick", StringComparison.OrdinalIgnoreCase) && right is null)
                    right = ReadStick("right_joystick", group);
            }
        }

        return new SteamConfigImport(sourceName, controller.Get("title"), left, right);
    }

    private static SteamStickImport ReadStick(string source, KvNode group)
    {
        var raw = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var settings = group.Child("settings");
        if (settings is not null)
            foreach (var s in settings.Children.Where(c => !c.IsBlock))
                raw[s.Key] = s.Value!;

        string mode = group.Get("mode") ?? "";
        var unmapped = raw.Keys
            .Where(k => !MappedKeys.Contains(k) && !IgnoredKeys.Contains(k))
            .ToList();

        // Pas de "deadzone_inner_radius" écrit : Steam garde sa valeur par défaut.
        int inner = SteamUnits.DefaultDeadzone;
        if (raw.TryGetValue("deadzone_inner_radius", out var innerText)
            && int.TryParse(innerText, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed))
            inner = Math.Clamp(parsed, 0, 29000);

        var shape = DeadZoneShape.Circle;
        if (raw.TryGetValue("deadzone_shape", out var shapeText))
        {
            if (ShapeValues.TryGetValue(shapeText, out var known)) shape = known;
            else unmapped.Add("deadzone_shape");
        }

        var deadzoneMode = DeadzoneMode.Custom;
        raw.TryGetValue("deadzone_enable_type", out var enableText);
        if (enableText is not null)
        {
            if (EnableTypeValues.TryGetValue(enableText, out var knownMode)) deadzoneMode = knownMode;
            else unmapped.Add("deadzone_enable_type");
        }

        unmapped.Sort(StringComparer.OrdinalIgnoreCase);
        StickSettings stick;
        if (enableText is not null && deadzoneMode == DeadzoneMode.Custom && !raw.ContainsKey("deadzone_inner_radius"))
        {
            // Personnalisée sans valeur écrite : curseur Steam à ses valeurs par défaut (0 et 88).
            stick = StickSettings.FromSteamCustom(shape: shape);
        }
        else
        {
            stick = StickSettings.FromSteam(deadzoneMode, innerDeadzone: inner, shape: shape);
        }
        return new SteamStickImport(source, mode, raw, stick, unmapped);
    }
}
