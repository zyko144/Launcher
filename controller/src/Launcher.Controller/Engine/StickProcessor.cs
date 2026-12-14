using System.Numerics;
using System.Runtime.CompilerServices;

namespace Launcher.Controller.Engine;

/// <summary>
/// Transforme la position brute d'un stick selon ses réglages.
/// Tous les paramètres sont précalculés à la construction : Process n'alloue rien
/// et ne fait que quelques opérations flottantes, pour ne pas ajouter de latence.
/// </summary>
public sealed class StickProcessor
{
    private readonly DeadZoneShape _shape;
    private readonly float _inner;
    private readonly float _activeRangeInv;   // 1 / (saturation - inner)
    private readonly float _sensitivity;
    private readonly float _anti;
    private readonly float _buffer;
    private readonly float _exponent;
    private readonly bool _steamOrder;
    private readonly bool _shapingNeeded;
    private readonly float _signX, _signY;
    private readonly float _gainX, _gainY;
    private readonly bool _rotate;
    private readonly float _cos, _sin;

    private readonly bool _calibrated;
    private readonly Vector2 _center;
    private readonly float _posXInv, _negXInv, _posYInv, _negYInv;

    public StickProcessor(StickSettings settings, StickCalibration? calibration = null)
    {
        ArgumentNullException.ThrowIfNull(settings);
        settings.Validate();
        calibration ??= StickCalibration.Identity;
        calibration.Validate();

        Settings = settings;
        Calibration = calibration;
        IsPassthrough = settings.IsNeutral && calibration.IsIdentity;

        _shape = settings.Shape;
        _inner = settings.InnerDeadzone;
        float saturation = 1f - settings.OuterDeadzone;
        _activeRangeInv = 1f / (saturation - _inner);
        _sensitivity = settings.Sensitivity;
        _anti = settings.AntiDeadzone;
        _buffer = settings.AntiDeadzoneBuffer;
        _exponent = Curves.ExponentFor(settings.Curve, settings.CustomExponent);
        _steamOrder = settings.SteamCurveOrder;
        _shapingNeeded = _anti > 0f || _buffer > 0f;
        _signX = settings.InvertX ? -1f : 1f;
        _signY = settings.InvertY ? -1f : 1f;
        _gainX = _signX * settings.SensitivityX;
        _gainY = _signY * settings.SensitivityY;
        if (settings.OutputAxis == OutputAxis.HorizontalOnly) _gainY = 0f;
        if (settings.OutputAxis == OutputAxis.VerticalOnly) _gainX = 0f;
        _rotate = settings.OutputRotationDegrees != 0f;
        // Rotation dans le sens horaire : à 90°, pousser vers le haut (0, 1) sort vers la droite (1, 0).
        float rad = -settings.OutputRotationDegrees * MathF.PI / 180f;
        _cos = MathF.Cos(rad);
        _sin = MathF.Sin(rad);

        _calibrated = !calibration.IsIdentity;
        _center = calibration.Center;
        _posXInv = 1f / (calibration.MaxX - calibration.Center.X);
        _negXInv = 1f / (calibration.Center.X - calibration.MinX);
        _posYInv = 1f / (calibration.MaxY - calibration.Center.Y);
        _negYInv = 1f / (calibration.Center.Y - calibration.MinY);
    }

    public StickSettings Settings { get; }
    public StickCalibration Calibration { get; }

    /// <summary>Profil neutre sans calibration : l'entrée ressort strictement identique.</summary>
    public bool IsPassthrough { get; }

    /// <summary>Entrée et sortie normalisées : chaque axe entre -1 et 1.</summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    public Vector2 Process(Vector2 raw)
    {
        if (IsPassthrough)
            return raw;

        float x = raw.X, y = raw.Y;
        if (_calibrated)
        {
            x -= _center.X;
            y -= _center.Y;
            x *= x >= 0f ? _posXInv : _negXInv;
            y *= y >= 0f ? _posYInv : _negYInv;
        }
        x = Math.Clamp(x, -1f, 1f);
        y = Math.Clamp(y, -1f, 1f);

        float ox, oy;
        switch (_shape)
        {
            case DeadZoneShape.Circle:
            {
                float m = MathF.Sqrt(x * x + y * y);
                if (m <= _inner) return Vector2.Zero;
                float k = Remap(MathF.Min(m, 1f)) / m;
                ox = x * k;
                oy = y * k;
                // Une entrée hors du cercle unité (coins d'une manette carrée) reste sur le cercle.
                float om = MathF.Sqrt(ox * ox + oy * oy);
                if (om > 1f) { ox /= om; oy /= om; }
                break;
            }
            case DeadZoneShape.Square:
            {
                float m = MathF.Max(MathF.Abs(x), MathF.Abs(y));
                if (m <= _inner) return Vector2.Zero;
                float k = Remap(m) / m;
                ox = x * k;
                oy = y * k;
                break;
            }
            default: // Cross
            {
                float ax = MathF.Abs(x), ay = MathF.Abs(y);
                ox = ax <= _inner ? 0f : MathF.CopySign(Remap(ax), x);
                oy = ay <= _inner ? 0f : MathF.CopySign(Remap(ay), y);
                break;
            }
        }

        if (_rotate)
        {
            float rx = ox * _cos - oy * _sin;
            oy = ox * _sin + oy * _cos;
            ox = rx;
        }
        return new Vector2(Math.Clamp(ox * _gainX, -1f, 1f), Math.Clamp(oy * _gainY, -1f, 1f));
    }

    /// <summary>Magnitude d'entrée (au-delà de la zone morte) vers magnitude de sortie, de 0 à 1.</summary>
    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    private float Remap(float m)
    {
        float t = (m - _inner) * _activeRangeInv;
        t = MathF.Min(t * _sensitivity, 1f);
        if (t <= 0f) return 0f;

        if (!_shapingNeeded)
            return Curves.Apply(t, _exponent);

        return _steamOrder
            ? Curves.Apply(AntiDeadzone(t), _exponent)
            : AntiDeadzone(Curves.Apply(t, _exponent));
    }

    [MethodImpl(MethodImplOptions.AggressiveInlining)]
    private float AntiDeadzone(float t)
    {
        if (_buffer > 0f && t < _buffer)
            return _anti * (t / _buffer);
        float rest = _buffer > 0f ? (t - _buffer) / (1f - _buffer) : t;
        return _anti + (1f - _anti) * rest;
    }
}
