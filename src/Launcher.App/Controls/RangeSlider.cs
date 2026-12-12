using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;

namespace Launcher.App.Controls;

/// <summary>
/// Curseur à deux poignées (comme « Aucune sortie / Sortie max » dans Steam).
/// Les deux poignées gardent toujours au moins <see cref="MinimumGap"/> d'écart.
/// </summary>
public sealed class RangeSlider : Control
{
    public static readonly DependencyProperty MinimumProperty = DependencyProperty.Register(
        nameof(Minimum), typeof(double), typeof(RangeSlider), new PropertyMetadata(0.0, OnLayoutChanged));
    public static readonly DependencyProperty MaximumProperty = DependencyProperty.Register(
        nameof(Maximum), typeof(double), typeof(RangeSlider), new PropertyMetadata(100.0, OnLayoutChanged));
    public static readonly DependencyProperty MinimumGapProperty = DependencyProperty.Register(
        nameof(MinimumGap), typeof(double), typeof(RangeSlider), new PropertyMetadata(0.0));
    public static readonly DependencyProperty LowerValueProperty = DependencyProperty.Register(
        nameof(LowerValue), typeof(double), typeof(RangeSlider),
        new FrameworkPropertyMetadata(0.0, FrameworkPropertyMetadataOptions.BindsTwoWayByDefault, OnLayoutChanged));
    public static readonly DependencyProperty UpperValueProperty = DependencyProperty.Register(
        nameof(UpperValue), typeof(double), typeof(RangeSlider),
        new FrameworkPropertyMetadata(100.0, FrameworkPropertyMetadataOptions.BindsTwoWayByDefault, OnLayoutChanged));

    public double Minimum { get => (double)GetValue(MinimumProperty); set => SetValue(MinimumProperty, value); }
    public double Maximum { get => (double)GetValue(MaximumProperty); set => SetValue(MaximumProperty, value); }
    public double MinimumGap { get => (double)GetValue(MinimumGapProperty); set => SetValue(MinimumGapProperty, value); }
    public double LowerValue { get => (double)GetValue(LowerValueProperty); set => SetValue(LowerValueProperty, value); }
    public double UpperValue { get => (double)GetValue(UpperValueProperty); set => SetValue(UpperValueProperty, value); }

    private Canvas? _canvas;
    private FrameworkElement? _range;
    private Thumb? _lower, _upper;
    private double _dragStart, _dragPx;

    public override void OnApplyTemplate()
    {
        base.OnApplyTemplate();
        _canvas = GetTemplateChild("PART_Canvas") as Canvas;
        _range = GetTemplateChild("PART_Range") as FrameworkElement;
        _lower = GetTemplateChild("PART_Lower") as Thumb;
        _upper = GetTemplateChild("PART_Upper") as Thumb;
        if (_lower is not null)
        {
            _lower.DragStarted += (_, _) => { _dragStart = LowerValue; _dragPx = 0; };
            _lower.DragDelta += (_, e) => { _dragPx += e.HorizontalChange; SetLower(_dragStart + ToValue(_dragPx)); };
        }
        if (_upper is not null)
        {
            _upper.DragStarted += (_, _) => { _dragStart = UpperValue; _dragPx = 0; };
            _upper.DragDelta += (_, e) => { _dragPx += e.HorizontalChange; SetUpper(_dragStart + ToValue(_dragPx)); };
        }
        if (_canvas is not null)
        {
            _canvas.SizeChanged += (_, _) => Layout();
            _canvas.MouseLeftButtonDown += OnTrackClick;
        }
        Layout();
    }

    private double ThumbSize => _lower?.Width is > 0 and var w ? w : 20;
    private double Usable => Math.Max(1, (_canvas?.ActualWidth ?? 0) - ThumbSize);
    private double ToValue(double px) => px / Usable * (Maximum - Minimum);
    private double ToPx(double value) => (value - Minimum) / Math.Max(1e-9, Maximum - Minimum) * Usable;

    private void SetLower(double v) => LowerValue = Math.Round(Math.Clamp(v, Minimum, UpperValue - MinimumGap));
    private void SetUpper(double v) => UpperValue = Math.Round(Math.Clamp(v, LowerValue + MinimumGap, Maximum));

    /// <summary>Clic sur la piste : la poignée la plus proche y va.</summary>
    private void OnTrackClick(object sender, MouseButtonEventArgs e)
    {
        if (e.OriginalSource is Thumb || _canvas is null) return;
        double value = Minimum + ToValue(e.GetPosition(_canvas).X - ThumbSize / 2);
        if (Math.Abs(value - LowerValue) <= Math.Abs(value - UpperValue)) SetLower(value);
        else SetUpper(value);
    }

    private static void OnLayoutChanged(DependencyObject d, DependencyPropertyChangedEventArgs e) => ((RangeSlider)d).Layout();

    private void Layout()
    {
        if (_canvas is null || _lower is null || _upper is null || _range is null) return;
        double top = (_canvas.ActualHeight - ThumbSize) / 2;
        double l = ToPx(LowerValue), u = ToPx(UpperValue);
        Canvas.SetLeft(_lower, l);
        Canvas.SetTop(_lower, top);
        Canvas.SetLeft(_upper, u);
        Canvas.SetTop(_upper, top);
        Canvas.SetLeft(_range, l + ThumbSize / 2);
        _range.Width = Math.Max(0, u - l);
        Canvas.SetTop(_range, (_canvas.ActualHeight - _range.Height) / 2);
    }
}
