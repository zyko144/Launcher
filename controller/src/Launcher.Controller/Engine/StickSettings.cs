namespace Launcher.Controller.Engine;

/// <summary>Forme de la zone morte, comme dans Steam Input.</summary>
public enum DeadZoneShape
{
    /// <summary>Zone morte et saturation radiales : la sortie reste dans un cercle.</summary>
    Circle,
    /// <summary>Zone morte carrée (norme du max) : les diagonales atteignent (1, 1).</summary>
    Square,
    /// <summary>Chaque axe traité séparément : petits écarts collés à l'axe, diagonales à (1, 1).</summary>
    Cross,
}

/// <summary>Axe de sortie, comme dans Steam : les deux axes, ou un seul.</summary>
public enum OutputAxis
{
    Both,
    HorizontalOnly,
    VerticalOnly,
}

/// <summary>Stick que le jeu reçoit (« Sortie du joystick » dans Steam).</summary>
public enum StickOutputTarget
{
    /// <summary>Le même stick que l'entrée (gauche → gauche, droit → droit).</summary>
    Same,
    LeftStick,
    RightStick,
}

/// <summary>Courbes de réponse proposées par Steam Input, plus une courbe personnalisée.</summary>
public enum ResponseCurve
{
    Linear,
    Aggressive,
    Relaxed,
    Wide,
    ExtraWide,
    Custom,
}

/// <summary>
/// Réglages d'un stick. Toutes les valeurs sont des fractions de la course (0 à 1).
/// </summary>
public sealed record StickSettings
{
    /// <summary>Rayon central ignoré.</summary>
    public float InnerDeadzone { get; init; }

    /// <summary>Largeur de l'anneau extérieur où la sortie est déjà au maximum.</summary>
    public float OuterDeadzone { get; init; }

    public DeadZoneShape Shape { get; init; } = DeadZoneShape.Circle;

    /// <summary>Sortie minimale dès que le stick quitte la zone morte (compense la zone morte du jeu).</summary>
    public float AntiDeadzone { get; init; }

    /// <summary>Part de la course active pendant laquelle la sortie monte de 0 à l'anti-zone morte, sans saut.</summary>
    public float AntiDeadzoneBuffer { get; init; }

    public ResponseCurve Curve { get; init; } = ResponseCurve.Linear;

    /// <summary>Exposant de la courbe personnalisée (1 = linéaire, &gt; 1 = plus doux au centre).</summary>
    public float CustomExponent { get; init; } = 1f;

    /// <summary>Multiplicateur de course : au-delà de 1, le maximum est atteint plus tôt.</summary>
    public float Sensitivity { get; init; } = 1f;

    /// <summary>Sensibilité horizontale de Steam (1 = 100 %), appliquée à la sortie de l'axe X.</summary>
    public float SensitivityX { get; init; } = 1f;

    /// <summary>Sensibilité verticale de Steam (1 = 100 %), appliquée à la sortie de l'axe Y.</summary>
    public float SensitivityY { get; init; } = 1f;

    /// <summary>
    /// true = même ordre que Steam (courbe évaluée après l'anti-zone morte, ce qui coupe le début de la courbe).
    /// false = ordre corrigé (courbe appliquée sur la seule plage restante).
    /// </summary>
    public bool SteamCurveOrder { get; init; } = true;

    public bool InvertX { get; init; }
    public bool InvertY { get; init; }

    /// <summary>Axe de sortie : limite ce que le jeu reçoit à un seul axe si besoin.</summary>
    public OutputAxis OutputAxis { get; init; } = OutputAxis.Both;

    /// <summary>Rotation de la sortie en degrés (-180 à 180). 90 = pousser vers le haut sort vers la droite.</summary>
    public float OutputRotationDegrees { get; init; }

    /// <summary>Stick que le jeu reçoit.</summary>
    public StickOutputTarget OutputTarget { get; init; } = StickOutputTarget.Same;

    /// <summary>Aucun traitement : le moteur laisse passer l'entrée telle quelle.</summary>
    public static StickSettings Neutral { get; } = new();

    /// <summary>Réglage par défaut de Steam : zone morte intérieure de 8192 sur 32767.</summary>
    public static StickSettings Default { get; } = new() { InnerDeadzone = SteamUnits.ToFraction(SteamUnits.DefaultDeadzone) };

    /// <summary>
    /// Crée des réglages à partir des valeurs telles que Steam les affiche :
    /// zones mortes de 0 à 32767, anti-zone morte de 0,000 à 1,000.
    /// </summary>
    public static StickSettings FromSteam(DeadzoneMode mode, int innerDeadzone = SteamUnits.DefaultDeadzone, int outerDeadzone = 0,
        DeadZoneShape shape = DeadZoneShape.Circle, float antiDeadzone = 0f, float antiDeadzoneBuffer = 0f,
        ResponseCurve curve = ResponseCurve.Linear, float sensitivity = 1f) => new()
    {
        InnerDeadzone = mode switch
        {
            DeadzoneMode.None => 0f,
            DeadzoneMode.Default => SteamUnits.ToFraction(SteamUnits.DefaultDeadzone),
            _ => SteamUnits.ToFraction(innerDeadzone),
        },
        OuterDeadzone = mode == DeadzoneMode.Custom ? SteamUnits.ToFraction(outerDeadzone) : 0f,
        Shape = shape,
        AntiDeadzone = antiDeadzone,
        AntiDeadzoneBuffer = antiDeadzoneBuffer,
        Curve = curve,
        Sensitivity = sensitivity,
    };

    /// <summary>
    /// Même logique que Steam en source « Personnalisée » : un curseur de 0 à 100 à deux poignées.
    /// noOutput = en dessous, le jeu ne reçoit rien ; maxOutput = à partir de là, sortie au maximum.
    /// </summary>
    public static StickSettings FromSteamCustom(int noOutput = SteamUnits.CustomDefaultNoOutput, int maxOutput = SteamUnits.CustomDefaultMaxOutput,
        DeadZoneShape shape = DeadZoneShape.Cross, ResponseCurve curve = ResponseCurve.Linear,
        float sensitivityX = 1f, float sensitivityY = 1f, float antiDeadzone = 0f, float antiDeadzoneBuffer = 0f)
    {
        noOutput = Math.Clamp(noOutput, 0, 95);
        maxOutput = Math.Clamp(maxOutput, noOutput + 5, 100);
        return new StickSettings
        {
            InnerDeadzone = noOutput / 100f,
            OuterDeadzone = 1f - maxOutput / 100f,
            Shape = shape,
            Curve = curve,
            SensitivityX = sensitivityX,
            SensitivityY = sensitivityY,
            AntiDeadzone = antiDeadzone,
            AntiDeadzoneBuffer = antiDeadzoneBuffer,
        };
    }

    /// <summary>Poignée « aucune sortie » du curseur Steam (0 à 100).</summary>
    public int NoOutputPercent => (int)MathF.Round(InnerDeadzone * 100f);

    /// <summary>Poignée « sortie max » du curseur Steam (0 à 100).</summary>
    public int MaxOutputPercent => (int)MathF.Round((1f - OuterDeadzone) * 100f);

    /// <summary>Zone morte intérieure en unités Steam (0 à 32767), pour l'affichage.</summary>
    public int InnerDeadzoneSteam => SteamUnits.FromFraction(InnerDeadzone);

    /// <summary>Zone morte extérieure en unités Steam (0 à 32767), pour l'affichage.</summary>
    public int OuterDeadzoneSteam => SteamUnits.FromFraction(OuterDeadzone);

    public bool IsNeutral =>
        InnerDeadzone == 0f && OuterDeadzone == 0f && AntiDeadzone == 0f && AntiDeadzoneBuffer == 0f
        && Sensitivity == 1f && SensitivityX == 1f && SensitivityY == 1f && !InvertX && !InvertY
        && OutputAxis == OutputAxis.Both && OutputRotationDegrees == 0f && OutputTarget == StickOutputTarget.Same
        && (Curve == ResponseCurve.Linear || (Curve == ResponseCurve.Custom && CustomExponent == 1f));

    /// <summary>Vérifie les bornes ; lève une exception explicite plutôt que de produire des valeurs absurdes.</summary>
    public void Validate()
    {
        Check(InnerDeadzone, 0f, 0.9f, nameof(InnerDeadzone));
        Check(OuterDeadzone, 0f, 0.9f, nameof(OuterDeadzone));
        if (InnerDeadzone + OuterDeadzone >= 0.95f)
            throw new ArgumentException("Zone morte intérieure + extérieure doivent laisser au moins 5 % de course active.");
        Check(AntiDeadzone, 0f, 0.9f, nameof(AntiDeadzone));
        Check(AntiDeadzoneBuffer, 0f, 0.9f, nameof(AntiDeadzoneBuffer));
        Check(CustomExponent, 0.2f, 5f, nameof(CustomExponent));
        Check(Sensitivity, 0.1f, 5f, nameof(Sensitivity));
        Check(SensitivityX, 0f, 5f, nameof(SensitivityX));
        Check(SensitivityY, 0f, 5f, nameof(SensitivityY));
        Check(OutputRotationDegrees, -180f, 180f, nameof(OutputRotationDegrees));
    }

    private static void Check(float value, float min, float max, string name)
    {
        if (float.IsNaN(value) || value < min || value > max)
            throw new ArgumentOutOfRangeException(name, value, $"{name} doit être entre {min} et {max}.");
    }
}
