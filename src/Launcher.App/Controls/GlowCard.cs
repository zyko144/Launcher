using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Shapes;
using System.Windows.Threading;

namespace Launcher.App.Controls;

/// <summary>
/// Carte au style moderne, traversée de temps en temps par un reflet bleu rapide.
/// L'animation ne tourne que pendant le passage du reflet (moins d'une seconde toutes les 7 à 13 s),
/// seulement si la carte est visible et si les animations Windows sont activées.
/// </summary>
public sealed class GlowCard : ContentControl
{
    private static readonly Random Rng = new();
    public static readonly DependencyProperty CornerRadiusProperty = DependencyProperty.Register(
        nameof(CornerRadius), typeof(CornerRadius), typeof(GlowCard), new PropertyMetadata(new CornerRadius(14)));

    public CornerRadius CornerRadius
    {
        get => (CornerRadius)GetValue(CornerRadiusProperty);
        set => SetValue(CornerRadiusProperty, value);
    }

    private readonly DispatcherTimer _timer = new();
    private FrameworkElement? _host;
    private Rectangle? _shine;
    private TranslateTransform? _move;

    public GlowCard()
    {
        Loaded += (_, _) =>
        {
            _timer.Interval = TimeSpan.FromSeconds(1 + Rng.NextDouble() * 5); // départs décalés d'une carte à l'autre
            _timer.Start();
        };
        Unloaded += (_, _) => _timer.Stop();
        _timer.Tick += (_, _) =>
        {
            _timer.Interval = TimeSpan.FromSeconds(7 + Rng.NextDouble() * 6);
            Sweep();
        };
    }

    public override void OnApplyTemplate()
    {
        base.OnApplyTemplate();
        _host = GetTemplateChild("PART_GlowHost") as FrameworkElement;
        _shine = GetTemplateChild("PART_Shine") as Rectangle;
        if (_shine is not null)
        {
            _move = new TranslateTransform(-400, 0);
            _shine.RenderTransform = new TransformGroup { Children = { new SkewTransform(-24, 0), _move } };
        }
        if (_host is not null) _host.SizeChanged += (_, _) => UpdateClip();
    }

    /// <summary>Le reflet reste à l'intérieur des coins arrondis.</summary>
    private void UpdateClip()
    {
        if (_host is null) return;
        var r = CornerRadius.TopLeft;
        _host.Clip = new RectangleGeometry(new Rect(0, 0, _host.ActualWidth, _host.ActualHeight), r, r);
        if (_shine is not null) _shine.Height = _host.ActualHeight + 80;
    }

    private void Sweep()
    {
        if (_move is null || _host is null || !IsVisible || !SystemParameters.ClientAreaAnimation) return;
        double width = _host.ActualWidth;
        if (width <= 0) return;
        var animation = new DoubleAnimation(-260, width + 120, TimeSpan.FromMilliseconds(650 + width * 0.35))
        {
            EasingFunction = new CubicEase { EasingMode = EasingMode.EaseInOut },
            FillBehavior = FillBehavior.Stop, // revient hors champ et ne garde aucune horloge active
        };
        _move.BeginAnimation(TranslateTransform.XProperty, animation);
    }
}
