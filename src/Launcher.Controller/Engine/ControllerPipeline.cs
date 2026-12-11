using System.Numerics;
using System.Runtime.CompilerServices;

namespace Launcher.Controller.Engine;

/// <summary>État d'une manette au format XInput (celui qu'une manette virtuelle Xbox reçoit).</summary>
public struct GamepadState
{
    public ushort Buttons;
    public byte LeftTrigger;
    public byte RightTrigger;
    public short ThumbLX;
    public short ThumbLY;
    public short ThumbRX;
    public short ThumbRY;
}

/// <summary>Profil complet appliqué à une manette.</summary>
public sealed record ControllerProfile
{
    public string Name { get; init; } = "Par défaut";
    public StickSettings LeftStick { get; init; } = StickSettings.Default;
    public StickSettings RightStick { get; init; } = StickSettings.Default;
    public TriggerSettings LeftTrigger { get; init; } = TriggerSettings.Neutral;
    public TriggerSettings RightTrigger { get; init; } = TriggerSettings.Neutral;

    public static ControllerProfile Neutral { get; } = new()
    {
        Name = "Neutre",
        LeftStick = StickSettings.Neutral,
        RightStick = StickSettings.Neutral,
    };

    public bool IsNeutral => LeftStick.IsNeutral && RightStick.IsNeutral && LeftTrigger.IsNeutral && RightTrigger.IsNeutral;
}

/// <summary>
/// Chaîne complète : état brut de la manette → état traité, prêt pour la sortie virtuelle.
/// Les boutons passent sans modification.
/// </summary>
public sealed class ControllerPipeline
{
    private readonly StickProcessor _left, _right;
    private readonly TriggerProcessor _lt, _rt;
    private readonly bool _leftGoesRight, _rightGoesLeft;

    public ControllerPipeline(ControllerProfile profile, StickCalibration? leftCalibration = null, StickCalibration? rightCalibration = null)
    {
        ArgumentNullException.ThrowIfNull(profile);
        Profile = profile;
        _left = new StickProcessor(profile.LeftStick, leftCalibration);
        _right = new StickProcessor(profile.RightStick, rightCalibration);
        _lt = new TriggerProcessor(profile.LeftTrigger);
        _rt = new TriggerProcessor(profile.RightTrigger);
        _leftGoesRight = profile.LeftStick.OutputTarget == StickOutputTarget.RightStick;
        _rightGoesLeft = profile.RightStick.OutputTarget == StickOutputTarget.LeftStick;
        IsPassthrough = _left.IsPassthrough && _right.IsPassthrough && _lt.IsPassthrough && _rt.IsPassthrough;
    }

    public ControllerProfile Profile { get; }

    /// <summary>Rien à transformer : l'appli peut laisser la manette physique en direct, sans manette virtuelle.</summary>
    public bool IsPassthrough { get; }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public void Process(in GamepadState input, out GamepadState output)
    {
        output = input;
        if (IsPassthrough) return;

        var l = _left.Process(new Vector2(Axis.ToUnit(input.ThumbLX), Axis.ToUnit(input.ThumbLY)));
        var r = _right.Process(new Vector2(Axis.ToUnit(input.ThumbRX), Axis.ToUnit(input.ThumbRY)));

        // « Sortie du joystick » : chaque stick peut sortir sur l'autre. Deux sticks sur la même sortie s'additionnent.
        Vector2 outL = Vector2.Zero, outR = Vector2.Zero;
        if (_leftGoesRight) outR += l; else outL += l;
        if (_rightGoesLeft) outL += r; else outR += r;

        output.ThumbLX = Axis.ToShort(outL.X);
        output.ThumbLY = Axis.ToShort(outL.Y);
        output.ThumbRX = Axis.ToShort(outR.X);
        output.ThumbRY = Axis.ToShort(outR.Y);
        output.LeftTrigger = Axis.ToByte(_lt.Process(input.LeftTrigger / 255f));
        output.RightTrigger = Axis.ToByte(_rt.Process(input.RightTrigger / 255f));
    }
}

/// <summary>Conversions entre valeurs XInput et valeurs normalisées.</summary>
public static class Axis
{
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static float ToUnit(short value) => value < 0 ? value / 32768f : value / 32767f;

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static short ToShort(float value)
    {
        value = Math.Clamp(value, -1f, 1f);
        return (short)MathF.Round(value < 0f ? value * 32768f : value * 32767f);
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public static byte ToByte(float value) => (byte)MathF.Round(Math.Clamp(value, 0f, 1f) * 255f);
}
