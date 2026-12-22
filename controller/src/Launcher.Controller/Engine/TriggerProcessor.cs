using System.Runtime.CompilerServices;

namespace Launcher.Controller.Engine;

public sealed record TriggerSettings
{
    public float InnerDeadzone { get; init; }
    public float OuterDeadzone { get; init; }
    public ResponseCurve Curve { get; init; } = ResponseCurve.Linear;
    public float CustomExponent { get; init; } = 1f;

    public static TriggerSettings Neutral { get; } = new();

    public bool IsNeutral => InnerDeadzone == 0f && OuterDeadzone == 0f
        && (Curve == ResponseCurve.Linear || (Curve == ResponseCurve.Custom && CustomExponent == 1f));

    public void Validate()
    {
        if (InnerDeadzone is < 0f or > 0.9f || OuterDeadzone is < 0f or > 0.9f || InnerDeadzone + OuterDeadzone >= 0.95f)
            throw new ArgumentException("Zones mortes de gâchette invalides.");
        if (CustomExponent is < 0.2f or > 5f)
            throw new ArgumentOutOfRangeException(nameof(CustomExponent));
    }
}

/// <summary>Gâchette : valeur de 0 à 1, zones mortes et courbe.</summary>
public sealed class TriggerProcessor
{
    private readonly float _inner, _rangeInv, _exponent;

    public TriggerProcessor(TriggerSettings settings)
    {
        ArgumentNullException.ThrowIfNull(settings);
        settings.Validate();
        IsPassthrough = settings.IsNeutral;
        _inner = settings.InnerDeadzone;
        _rangeInv = 1f / (1f - settings.OuterDeadzone - _inner);
        _exponent = Curves.ExponentFor(settings.Curve, settings.CustomExponent);
    }

    public bool IsPassthrough { get; }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public float Process(float value)
    {
        if (IsPassthrough) return value;
        float t = (value - _inner) * _rangeInv;
        return Curves.Apply(t, _exponent);
    }
}
