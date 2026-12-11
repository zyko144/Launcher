namespace Launcher.Controller.Engine;

/// <summary>Mode de zone morte, avec les mêmes choix que Steam Input.</summary>
public enum DeadzoneMode
{
    /// <summary>Aucune zone morte.</summary>
    None,
    /// <summary>Zone morte par défaut de Steam (8192).</summary>
    Default,
    /// <summary>Valeurs choisies par l'utilisateur.</summary>
    Custom,
}

/// <summary>
/// Unités affichées par Steam : une course de stick va de 0 à 32767 (la valeur max d'un axe XInput).
/// L'interface montre ces nombres pour qu'un joueur venant de Steam retrouve ses réglages tels quels ;
/// le moteur travaille en fractions de 0 à 1.
/// </summary>
public static class SteamUnits
{
    public const int Max = 32767;

    /// <summary>Zone morte par défaut de Steam Input (source « Par défaut »).</summary>
    public const int DefaultDeadzone = 8192;

    /// <summary>
    /// Source « Personnalisée » : Steam affiche un curseur de 0 à 100 avec deux poignées,
    /// « aucune sortie » (début de la zone utile) et « sortie max ». Valeurs par défaut lues
    /// dans Steam sur le PC d'Ath : 0 et 88.
    /// </summary>
    public const int CustomDefaultNoOutput = 0;
    public const int CustomDefaultMaxOutput = 88;

    public static float ToFraction(int steamValue) => Math.Clamp(steamValue, 0, Max) / (float)Max;

    public static int FromFraction(float fraction) => (int)MathF.Round(Math.Clamp(fraction, 0f, 1f) * Max);
}
