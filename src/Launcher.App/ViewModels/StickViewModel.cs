using Launcher.Controller.Engine;
using Launcher.Core.Mvvm;

namespace Launcher.App.ViewModels;

/// <summary>
/// Réglages d'un joystick, avec les mêmes noms et la même logique que Steam
/// (type de zone morte, curseur 0–100 « Aucune sortie / Sortie max », forme, courbe, sensibilité).
/// </summary>
public sealed class StickViewModel : ObservableObject
{
    /// <summary>Taille de l'aperçu à l'écran (carré, en pixels) et taille des points.</summary>
    public const double PreviewSize = 150, PreviewRadius = 66, Dot = 12;

    private StickSettings _settings = StickSettings.Default;
    private DeadzoneMode _mode = DeadzoneMode.Default;
    private bool _loading;
    private double _rawX, _rawY, _outX, _outY;

    public StickViewModel(string title) => Title = title;

    public string Title { get; }
    public event EventHandler? Changed;

    public IReadOnlyList<Option<DeadzoneMode>> ModeOptions { get; } =
    [
        new(DeadzoneMode.Default, "Par défaut"),
        new(DeadzoneMode.Custom, "Personnalisée"),
        new(DeadzoneMode.None, "Aucune"),
    ];

    public IReadOnlyList<Option<DeadZoneShape>> ShapeOptions { get; } =
    [
        new(DeadZoneShape.Cross, "Croix"),
        new(DeadZoneShape.Circle, "Cercle"),
        new(DeadZoneShape.Square, "Carré"),
    ];

    public IReadOnlyList<Option<ResponseCurve>> CurveOptions { get; } =
    [
        new(ResponseCurve.Linear, "Linéaire"),
        new(ResponseCurve.Aggressive, "Agressive"),
        new(ResponseCurve.Relaxed, "Relax"),
        new(ResponseCurve.Wide, "Large"),
        new(ResponseCurve.ExtraWide, "Très large"),
    ];

    public IReadOnlyList<Option<StickOutputTarget>> TargetOptions { get; } =
    [
        new(StickOutputTarget.Same, "Même joystick"),
        new(StickOutputTarget.LeftStick, "Joystick gauche"),
        new(StickOutputTarget.RightStick, "Joystick droit"),
    ];

    public IReadOnlyList<Option<OutputAxis>> AxisOptions { get; } =
    [
        new(OutputAxis.Both, "Les deux axes"),
        new(OutputAxis.HorizontalOnly, "Horizontal seulement"),
        new(OutputAxis.VerticalOnly, "Vertical seulement"),
    ];

    public StickSettings Settings => _settings;

    public void Load(StickSettings settings)
    {
        _loading = true;
        _settings = settings;
        _mode = DetectMode(settings);
        _loading = false;
        OnPropertyChanged(string.Empty);
    }

    public static DeadzoneMode DetectMode(StickSettings s)
    {
        if (s.OuterDeadzone == 0f && s.InnerDeadzone == 0f) return DeadzoneMode.None;
        if (s.OuterDeadzone == 0f && s.InnerDeadzoneSteam == SteamUnits.DefaultDeadzone) return DeadzoneMode.Default;
        return DeadzoneMode.Custom;
    }

    // --- Zone morte -------------------------------------------------------

    public Option<DeadzoneMode> Mode
    {
        get => ModeOptions.First(o => o.Value == _mode);
        set
        {
            if (value is null || value.Value == _mode) return;
            _mode = value.Value;
            Edit(_mode switch
            {
                DeadzoneMode.None => _settings with { InnerDeadzone = 0f, OuterDeadzone = 0f },
                DeadzoneMode.Default => _settings with { InnerDeadzone = SteamUnits.ToFraction(SteamUnits.DefaultDeadzone), OuterDeadzone = 0f },
                // Comme Steam : passer en « Personnalisée » part de 0 / 88.
                _ => _settings with
                {
                    InnerDeadzone = SteamUnits.CustomDefaultNoOutput / 100f,
                    OuterDeadzone = 1f - SteamUnits.CustomDefaultMaxOutput / 100f,
                },
            });
        }
    }

    public bool IsCustom => _mode == DeadzoneMode.Custom;

    /// <summary>Poignée « Aucune sortie » (0–100) : en dessous, le jeu ne reçoit rien.</summary>
    public int NoOutput
    {
        get => _settings.NoOutputPercent;
        set
        {
            value = Math.Clamp(value, 0, 89);
            int max = Math.Max(MaxOutput, value + 6); // le moteur garde au moins 5 % de course utile
            Edit(_settings with { InnerDeadzone = value / 100f, OuterDeadzone = 1f - max / 100f });
        }
    }

    /// <summary>Poignée « Sortie max » (0–100) : à partir de là, le jeu reçoit le maximum.</summary>
    public int MaxOutput
    {
        get => _settings.MaxOutputPercent;
        set
        {
            value = Math.Clamp(value, 10, 100);
            int no = Math.Min(NoOutput, value - 6);
            Edit(_settings with { InnerDeadzone = no / 100f, OuterDeadzone = 1f - value / 100f });
        }
    }

    /// <summary>Même valeur, sur l'échelle 0–32767 de Steam (affichée pour s'y retrouver).</summary>
    public string SteamValueText => $"{_settings.InnerDeadzoneSteam} / 32767";

    public Option<DeadZoneShape> Shape
    {
        get => ShapeOptions.First(o => o.Value == _settings.Shape);
        set { if (value is not null) Edit(_settings with { Shape = value.Value }); }
    }

    // --- Sensibilité ------------------------------------------------------

    public Option<ResponseCurve> Curve
    {
        get => CurveOptions.FirstOrDefault(o => o.Value == _settings.Curve) ?? CurveOptions[0];
        set { if (value is not null) Edit(_settings with { Curve = value.Value }); }
    }

    public int SensitivityX
    {
        get => (int)MathF.Round(_settings.SensitivityX * 100f);
        set => Edit(_settings with { SensitivityX = Math.Clamp(value, 10, 300) / 100f });
    }

    public int SensitivityY
    {
        get => (int)MathF.Round(_settings.SensitivityY * 100f);
        set => Edit(_settings with { SensitivityY = Math.Clamp(value, 10, 300) / 100f });
    }

    public bool InvertX
    {
        get => _settings.InvertX;
        set => Edit(_settings with { InvertX = value });
    }

    public bool InvertY
    {
        get => _settings.InvertY;
        set => Edit(_settings with { InvertY = value });
    }

    // --- Sortie -----------------------------------------------------------

    public Option<StickOutputTarget> Target
    {
        get => TargetOptions.First(o => o.Value == _settings.OutputTarget);
        set { if (value is not null) Edit(_settings with { OutputTarget = value.Value }); }
    }

    public Option<OutputAxis> Axis
    {
        get => AxisOptions.First(o => o.Value == _settings.OutputAxis);
        set { if (value is not null) Edit(_settings with { OutputAxis = value.Value }); }
    }

    public int Rotation
    {
        get => (int)MathF.Round(_settings.OutputRotationDegrees);
        set => Edit(_settings with { OutputRotationDegrees = Math.Clamp(value, -180, 180) });
    }

    private void Edit(StickSettings next)
    {
        if (_loading || next == _settings) return;
        try
        {
            next.Validate();
        }
        catch (ArgumentException)
        {
            OnPropertyChanged(string.Empty); // valeur refusée : l'écran revient à la précédente
            return;
        }
        _settings = next;
        OnPropertyChanged(string.Empty);
        Changed?.Invoke(this, EventArgs.Empty);
    }

    // --- Aperçu en direct --------------------------------------------------

    /// <summary>Position du point « manette » et du point « ce que reçoit le jeu », en pixels dans l'aperçu.</summary>
    public double RawLeft => ToPx(_rawX);
    public double RawTop => ToPx(-_rawY);
    public double OutLeft => ToPx(_outX);
    public double OutTop => ToPx(-_outY);
    public string OutputText => $"Sortie {Math.Round(Math.Min(1, Math.Sqrt(_outX * _outX + _outY * _outY)) * 100)} %";

    /// <summary>Taille de la zone morte dessinée dans l'aperçu.</summary>
    public double DeadzoneSize => _settings.InnerDeadzone * PreviewRadius * 2;
    public double DeadzoneOffset => PreviewSize / 2 - DeadzoneSize / 2;
    public double MaxRingSize => (1 - _settings.OuterDeadzone) * PreviewRadius * 2;
    public double MaxRingOffset => PreviewSize / 2 - MaxRingSize / 2;
    public bool ShowCircle => _settings.Shape == DeadZoneShape.Circle;
    public bool ShowSquare => _settings.Shape == DeadZoneShape.Square;
    public bool ShowCross => _settings.Shape == DeadZoneShape.Cross;

    public void UpdatePreview(double rawX, double rawY, double outX, double outY)
    {
        if (rawX == _rawX && rawY == _rawY && outX == _outX && outY == _outY) return;
        (_rawX, _rawY, _outX, _outY) = (rawX, rawY, outX, outY);
        OnPropertyChanged(nameof(RawLeft));
        OnPropertyChanged(nameof(RawTop));
        OnPropertyChanged(nameof(OutLeft));
        OnPropertyChanged(nameof(OutTop));
        OnPropertyChanged(nameof(OutputText));
    }

    private static double ToPx(double v) => PreviewSize / 2 + Math.Clamp(v, -1, 1) * PreviewRadius - Dot / 2;
}
