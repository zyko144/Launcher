namespace Launcher.Controller.Engine;

/// <summary>
/// Courbes de réponse. Les exposants sont provisoires : ils seront recalés sur des sorties
/// réelles de Steam capturées (voir ParityTests), car Valve ne publie pas ses formules.
/// </summary>
public static class Curves
{
    public const float AggressiveExponent = 0.6f;
    public const float RelaxedExponent = 1.5f;
    public const float WideExponent = 2.0f;
    public const float ExtraWideExponent = 3.0f;

    public static float ExponentFor(ResponseCurve curve, float customExponent) => curve switch
    {
        ResponseCurve.Linear => 1f,
        ResponseCurve.Aggressive => AggressiveExponent,
        ResponseCurve.Relaxed => RelaxedExponent,
        ResponseCurve.Wide => WideExponent,
        ResponseCurve.ExtraWide => ExtraWideExponent,
        ResponseCurve.Custom => customExponent,
        _ => throw new ArgumentOutOfRangeException(nameof(curve), curve, null),
    };

    /// <summary>Évalue la courbe sur t ∈ [0, 1] ; f(0) = 0, f(1) = 1, croissante.</summary>
    public static float Apply(float t, float exponent)
    {
        if (t <= 0f) return 0f;
        if (t >= 1f) return 1f;
        return exponent == 1f ? t : MathF.Pow(t, exponent);
    }
}
