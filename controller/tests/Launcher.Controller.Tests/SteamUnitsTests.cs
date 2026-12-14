using System.Numerics;
using Launcher.Controller.Engine;
using Xunit;

namespace Launcher.Controller.Tests;

public class SteamUnitsTests
{
    [Fact]
    public void Default_profile_uses_steam_default_8192()
    {
        Assert.Equal(8192, StickSettings.Default.InnerDeadzoneSteam);
        Assert.Equal(8192, StickSettings.FromSteam(DeadzoneMode.Default).InnerDeadzoneSteam);
    }

    [Fact]
    public void Steam_units_round_trip()
    {
        foreach (int v in new[] { 0, 1, 2000, 8192, 16384, 32767 })
            Assert.Equal(v, SteamUnits.FromFraction(SteamUnits.ToFraction(v)));
        Assert.Equal(1.0, SteamUnits.ToFraction(40000), 1e-6);
        Assert.Equal(0.0, SteamUnits.ToFraction(-5), 1e-6);
    }

    [Fact]
    public void None_mode_has_no_deadzone_and_custom_keeps_values()
    {
        Assert.Equal(0, StickSettings.FromSteam(DeadzoneMode.None, innerDeadzone: 9000).InnerDeadzoneSteam);
        var custom = StickSettings.FromSteam(DeadzoneMode.Custom, innerDeadzone: 4000, outerDeadzone: 2000);
        Assert.Equal(4000, custom.InnerDeadzoneSteam);
        Assert.Equal(2000, custom.OuterDeadzoneSteam);
    }

    [Fact]
    public void Steam_custom_range_matches_steam_slider()
    {
        var s = StickSettings.FromSteamCustom(10, 88);
        var p = new StickProcessor(s);
        Assert.Equal(Vector2.Zero, p.Process(new Vector2(0.09f, 0f)));      // sous « aucune sortie »
        Assert.Equal(1.0, p.Process(new Vector2(0.88f, 0f)).X, 1e-4);       // « sortie max » atteinte à 88
        Assert.Equal(0.5, p.Process(new Vector2(0.49f, 0f)).X, 1e-3);       // milieu de la plage utile
    }

    [Fact]
    public void Steam_axis_sensitivity_scales_each_axis()
    {
        var p = new StickProcessor(new StickSettings { SensitivityX = 0.5f });
        var o = p.Process(new Vector2(0.4f, 0.4f));
        Assert.Equal(0.2, o.X, 1e-4);
        Assert.Equal(0.4, o.Y, 1e-4);
    }

    [Fact]
    public void Steam_default_ignores_a_stick_pushed_below_8192()
    {
        var p = new StickProcessor(StickSettings.Default);
        Assert.Equal(Vector2.Zero, p.Process(new Vector2(Axis.ToUnit(8000), 0f)));
        Assert.True(p.Process(new Vector2(Axis.ToUnit(9000), 0f)).X > 0f);
    }
}

public class OutputSectionTests
{
    [Fact]
    public void Output_axis_can_keep_only_one_axis()
    {
        var h = new StickProcessor(new StickSettings { OutputAxis = OutputAxis.HorizontalOnly });
        var o = h.Process(new Vector2(0.5f, 0.5f));
        Assert.Equal(0.5, o.X, 1e-4);
        Assert.Equal(0.0, o.Y, 1e-4);
    }

    [Fact]
    public void Output_rotation_90_turns_up_into_right()
    {
        var p = new StickProcessor(new StickSettings { OutputRotationDegrees = 90f });
        var o = p.Process(new Vector2(0f, 0.8f));
        Assert.Equal(0.8, o.X, 1e-4);
        Assert.Equal(0.0, o.Y, 1e-4);
    }

    [Fact]
    public void Output_target_swaps_sticks_in_the_pipeline()
    {
        var profile = new ControllerProfile
        {
            LeftStick = new StickSettings { OutputTarget = StickOutputTarget.RightStick },
            RightStick = new StickSettings { OutputTarget = StickOutputTarget.LeftStick },
        };
        var pipeline = new ControllerPipeline(profile);
        var input = new GamepadState { ThumbLX = 20000, ThumbRY = -15000 };
        pipeline.Process(in input, out var output);
        Assert.Equal(20000, output.ThumbRX);
        Assert.Equal(-15000, output.ThumbLY);
        Assert.Equal(0, output.ThumbLX);
    }

    [Fact]
    public void Output_settings_still_allocate_nothing()
    {
        var p = new StickProcessor(new StickSettings { OutputRotationDegrees = 30f, OutputAxis = OutputAxis.VerticalOnly, InnerDeadzone = 0.1f });
        p.Process(new Vector2(0.5f, 0.5f));
        long before = GC.GetAllocatedBytesForCurrentThread();
        for (int i = 0; i < 50_000; i++) p.Process(new Vector2(0.3f, (i % 100) / 100f));
        Assert.Equal(0L, GC.GetAllocatedBytesForCurrentThread() - before);
    }
}

public class ProfileStoreTests
{
    [Fact]
    public void Profiles_survive_a_restart_and_games_fall_back_to_default()
    {
        var file = Path.Combine(Path.GetTempPath(), "ctl-" + Guid.NewGuid().ToString("N") + ".json");
        var store = new Launcher.Controller.Runtime.ProfileStore(file);
        var rl = new ControllerProfile
        {
            Name = "Rocket League",
            LeftStick = StickSettings.FromSteamCustom(noOutput: 7, maxOutput: 88, shape: DeadZoneShape.Cross),
        };
        store.SetGameProfile("steam:252950", rl);

        var reopened = new Launcher.Controller.Runtime.ProfileStore(file);
        Assert.Equal(rl, reopened.ProfileFor("steam:252950"));
        Assert.Equal(DeadZoneShape.Cross, reopened.ProfileFor("steam:252950").LeftStick.Shape);
        Assert.Equal(reopened.Default, reopened.ProfileFor("epic:Autre"));
        Assert.Equal(reopened.Default, reopened.ProfileFor(null));
        File.Delete(file);
    }
}
