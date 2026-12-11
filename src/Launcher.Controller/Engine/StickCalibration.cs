using System.Numerics;

namespace Launcher.Controller.Engine;

/// <summary>
/// Calibration d'un stick : centre au repos et course réelle dans chaque direction,
/// en valeurs normalisées (-1 à 1). Corrige une manette usée ou décentrée.
/// </summary>
public sealed record StickCalibration
{
    public Vector2 Center { get; init; } = Vector2.Zero;
    public float MinX { get; init; } = -1f;
    public float MaxX { get; init; } = 1f;
    public float MinY { get; init; } = -1f;
    public float MaxY { get; init; } = 1f;

    public static StickCalibration Identity { get; } = new();

    public bool IsIdentity => this == Identity;

    public void Validate()
    {
        if (MaxX - Center.X < 0.2f || Center.X - MinX < 0.2f || MaxY - Center.Y < 0.2f || Center.Y - MinY < 0.2f)
            throw new ArgumentException("Calibration invalide : course trop faible dans au moins une direction.");
    }
}

/// <summary>
/// Enregistre une calibration en deux temps : stick au repos (centre), puis tours complets (bords).
/// </summary>
public sealed class StickCalibrator
{
    private Vector2 _restSum;
    private int _restCount;
    private float _minX, _maxX, _minY, _maxY;
    private int _sweepCount;

    public void AddRestSample(Vector2 raw)
    {
        _restSum += raw;
        _restCount++;
    }

    public void AddSweepSample(Vector2 raw)
    {
        if (_sweepCount == 0)
        {
            _minX = _maxX = raw.X;
            _minY = _maxY = raw.Y;
        }
        else
        {
            _minX = MathF.Min(_minX, raw.X);
            _maxX = MathF.Max(_maxX, raw.X);
            _minY = MathF.Min(_minY, raw.Y);
            _maxY = MathF.Max(_maxY, raw.Y);
        }
        _sweepCount++;
    }

    /// <summary>Calibration obtenue ; échoue si les deux étapes n'ont pas assez d'échantillons.</summary>
    public StickCalibration Build(int minRestSamples = 50, int minSweepSamples = 200)
    {
        if (_restCount < minRestSamples)
            throw new InvalidOperationException($"Pas assez d'échantillons au repos ({_restCount}/{minRestSamples}).");
        if (_sweepCount < minSweepSamples)
            throw new InvalidOperationException($"Pas assez d'échantillons de rotation ({_sweepCount}/{minSweepSamples}).");

        var calibration = new StickCalibration
        {
            Center = _restSum / _restCount,
            MinX = _minX,
            MaxX = _maxX,
            MinY = _minY,
            MaxY = _maxY,
        };
        calibration.Validate();
        return calibration;
    }
}
