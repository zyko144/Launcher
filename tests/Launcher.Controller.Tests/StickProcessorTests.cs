using System.Numerics;
using Launcher.Controller.Engine;
using Xunit;

namespace Launcher.Controller.Tests;

public class StickProcessorTests
{
    private const double Eps = 1e-4;
    private static readonly float Diag = MathF.Sqrt(0.5f);

    private static StickProcessor Make(DeadZoneShape shape, float inner = 0.1f, float outer = 0f) =>
        new(new StickSettings { Shape = shape, InnerDeadzone = inner, OuterDeadzone = outer });

    [Fact]
    public void Neutral_profile_returns_input_unchanged()
    {
        var p = new StickProcessor(StickSettings.Neutral);
        Assert.True(p.IsPassthrough);
        var v = new Vector2(0.123f, -0.987f);
        Assert.Equal(v, p.Process(v));
    }

    [Fact]
    public void Circle_inside_inner_deadzone_is_zero()
    {
        var p = Make(DeadZoneShape.Circle);
        Assert.Equal(Vector2.Zero, p.Process(new Vector2(0.06f, 0.06f))); // rayon 0,085 < 0,1
    }

    [Fact]
    public void Circle_starts_at_zero_just_past_inner_deadzone()
    {
        var p = Make(DeadZoneShape.Circle);
        var o = p.Process(new Vector2(0.1001f, 0f));
        Assert.InRange(o.X, 0f, 0.001f);
    }

    [Fact]
    public void Circle_full_deflection_has_length_one_and_keeps_direction()
    {
        var p = Make(DeadZoneShape.Circle);
        var o = p.Process(new Vector2(Diag, Diag));
        Assert.Equal(1.0, o.Length(), Eps);
        Assert.Equal(Diag, o.X, Eps);
        Assert.Equal(Diag, o.Y, Eps);
    }

    [Fact]
    public void Circle_keeps_output_on_unit_circle_for_square_hardware_corners()
    {
        var p = Make(DeadZoneShape.Circle);
        var o = p.Process(new Vector2(1f, 1f));
        Assert.Equal(1.0, o.Length(), Eps);
    }

    [Fact]
    public void Circle_is_linear_between_deadzones()
    {
        var p = Make(DeadZoneShape.Circle, inner: 0.2f);
        Assert.Equal(0.5, p.Process(new Vector2(0.6f, 0f)).X, Eps); // (0,6 - 0,2) / 0,8
    }

    [Fact]
    public void Outer_deadzone_saturates_early()
    {
        var p = Make(DeadZoneShape.Circle, inner: 0.1f, outer: 0.1f);
        Assert.Equal(1.0, p.Process(new Vector2(0.9f, 0f)).X, Eps);
        Assert.Equal(1.0, p.Process(new Vector2(0.95f, 0f)).X, Eps);
    }

    [Fact]
    public void Square_reaches_full_diagonal()
    {
        var p = Make(DeadZoneShape.Square);
        var o = p.Process(new Vector2(1f, 1f));
        Assert.Equal(1.0, o.X, Eps);
        Assert.Equal(1.0, o.Y, Eps);
    }

    [Fact]
    public void Square_deadzone_is_square()
    {
        var p = Make(DeadZoneShape.Square);
        Assert.Equal(Vector2.Zero, p.Process(new Vector2(0.095f, 0.095f))); // hors du cercle, dans le carré
    }

    [Fact]
    public void Cross_snaps_small_offsets_to_axis()
    {
        var p = Make(DeadZoneShape.Cross);
        var o = p.Process(new Vector2(0.8f, 0.08f));
        Assert.Equal(0.0, o.Y, Eps);
        Assert.True(o.X > 0.7f);
    }

    [Fact]
    public void Cross_full_diagonal_outputs_one_one()
    {
        var p = Make(DeadZoneShape.Cross, inner: 0.1f, outer: 0.2f);
        var o = p.Process(new Vector2(Diag, Diag)); // 0,707 < saturation 0,8 : pas encore au maximum
        Assert.True(o.X < 1f);
        var full = p.Process(new Vector2(0.85f, 0.85f));
        Assert.Equal(1.0, full.X, Eps);
        Assert.Equal(1.0, full.Y, Eps);
    }

    [Fact]
    public void Anti_deadzone_jumps_to_minimum_output()
    {
        var p = new StickProcessor(new StickSettings { InnerDeadzone = 0.1f, AntiDeadzone = 0.25f });
        var o = p.Process(new Vector2(0.11f, 0f));
        Assert.InRange(o.X, 0.25f, 0.27f);
    }

    [Fact]
    public void Anti_deadzone_buffer_removes_the_jump()
    {
        var p = new StickProcessor(new StickSettings { InnerDeadzone = 0.1f, AntiDeadzone = 0.25f, AntiDeadzoneBuffer = 0.1f });
        Assert.InRange(p.Process(new Vector2(0.101f, 0f)).X, 0f, 0.01f);
        AssertMonotonic(p, new Vector2(1f, 0f));
    }

    [Fact]
    public void Steam_order_and_corrected_order_differ_with_curve_and_anti_deadzone()
    {
        var steam = new StickProcessor(new StickSettings { AntiDeadzone = 0.25f, Curve = ResponseCurve.Wide, SteamCurveOrder = true });
        var fixedOrder = new StickProcessor(new StickSettings { AntiDeadzone = 0.25f, Curve = ResponseCurve.Wide, SteamCurveOrder = false });
        var input = new Vector2(0.01f, 0f);
        // Ordre Steam : courbe appliquée après l'anti-zone morte → 0,25² ≈ 0,06 au départ.
        Assert.Equal(0.0625, steam.Process(input).X, 0.01);
        // Ordre corrigé : la sortie démarre bien à l'anti-zone morte.
        Assert.Equal(0.25, fixedOrder.Process(input).X, 0.01);
    }

    [Fact]
    public void Sensitivity_above_one_saturates_earlier()
    {
        var p = new StickProcessor(new StickSettings { Sensitivity = 2f });
        Assert.Equal(1.0, p.Process(new Vector2(0.5f, 0f)).X, Eps);
        Assert.Equal(0.5, p.Process(new Vector2(0.25f, 0f)).X, Eps);
    }

    [Fact]
    public void Invert_flags_flip_axes()
    {
        var p = new StickProcessor(new StickSettings { InvertY = true });
        var o = p.Process(new Vector2(0.5f, 0.5f));
        Assert.True(o.X > 0f);
        Assert.True(o.Y < 0f);
    }

    [Fact]
    public void Every_shape_and_curve_is_monotonic_and_bounded()
    {
        foreach (DeadZoneShape shape in Enum.GetValues<DeadZoneShape>())
        foreach (ResponseCurve curve in Enum.GetValues<ResponseCurve>())
        foreach (bool steamOrder in new[] { true, false })
        {
            var p = new StickProcessor(new StickSettings
            {
                Shape = shape, Curve = curve, CustomExponent = 1.8f, InnerDeadzone = 0.12f, OuterDeadzone = 0.05f,
                AntiDeadzone = 0.2f, AntiDeadzoneBuffer = 0.05f, SteamCurveOrder = steamOrder,
            });
            for (int a = 0; a < 16; a++)
            {
                float angle = a * MathF.PI / 8f;
                AssertMonotonic(p, new Vector2(MathF.Cos(angle), MathF.Sin(angle)));
            }
        }
    }

    [Fact]
    public void Calibration_recenters_a_drifting_stick()
    {
        var calibration = new StickCalibration { Center = new Vector2(0.05f, -0.03f) };
        var p = new StickProcessor(new StickSettings { InnerDeadzone = 0.02f }, calibration);
        Assert.Equal(Vector2.Zero, p.Process(new Vector2(0.05f, -0.03f)));
        Assert.Equal(1.0, p.Process(new Vector2(1f, -0.03f)).X, Eps);
    }

    [Fact]
    public void Calibrator_builds_center_and_extents()
    {
        var c = new StickCalibrator();
        for (int i = 0; i < 60; i++) c.AddRestSample(new Vector2(0.04f, 0.02f));
        for (int i = 0; i < 360; i++)
        {
            float a = i * MathF.PI / 180f;
            c.AddSweepSample(new Vector2(0.04f + 0.9f * MathF.Cos(a), 0.02f + 0.9f * MathF.Sin(a)));
        }
        var cal = c.Build();
        Assert.Equal(0.04, cal.Center.X, Eps);
        Assert.Equal(0.94, cal.MaxX, 0.01);
        Assert.Equal(-0.86, cal.MinX, 0.01);
    }

    [Fact]
    public void Invalid_settings_are_rejected()
    {
        Assert.Throws<ArgumentException>(() => new StickProcessor(new StickSettings { InnerDeadzone = 0.6f, OuterDeadzone = 0.4f }));
        Assert.Throws<ArgumentOutOfRangeException>(() => new StickProcessor(new StickSettings { Sensitivity = float.NaN }));
    }

    [Fact]
    public void Process_allocates_nothing()
    {
        var p = new StickProcessor(new StickSettings { InnerDeadzone = 0.1f, Curve = ResponseCurve.Relaxed, AntiDeadzone = 0.1f });
        p.Process(new Vector2(0.5f, 0.5f)); // échauffement JIT
        long before = GC.GetAllocatedBytesForCurrentThread();
        float sink = 0f;
        for (int i = 0; i < 100_000; i++)
            sink += p.Process(new Vector2((i % 200) / 100f - 1f, 0.3f)).X;
        long after = GC.GetAllocatedBytesForCurrentThread();
        Assert.Equal(0L, after - before);
        Assert.False(float.IsNaN(sink));
    }

    private static void AssertMonotonic(StickProcessor p, Vector2 direction)
    {
        float previous = 0f;
        for (int i = 0; i <= 200; i++)
        {
            float m = p.Process(direction * (i / 200f)).Length();
            Assert.False(float.IsNaN(m));
            Assert.InRange(m, previous - 1e-5f, MathF.Sqrt(2f) + 1e-5f);
            previous = m;
        }
    }
}
