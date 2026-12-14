using Launcher.Controller.Engine;
using Launcher.Controller.SteamImport;
using Launcher.Core.Vdf;
using Xunit;

namespace Launcher.Controller.Tests;

public class SteamImportTests
{
    private static string Fixture(string name) =>
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Fixtures", name));

    [Fact]
    public void KeyValues_reads_nested_blocks_repeated_keys_and_comments()
    {
        var root = KeyValues.Parse("// note\n\"a\" { \"g\" { \"id\" \"1\" } \"g\" { \"id\" \"2\" } \"x\" \"va\\\"l\" }");
        var a = root.Child("a")!;
        Assert.Equal(2, a.All("g").Count());
        Assert.Equal("va\"l", a.Get("x"));
    }

    [Fact]
    public void KeyValues_rejects_broken_files()
    {
        Assert.Throws<FormatException>(() => KeyValues.Parse("\"a\" { \"b\" \"c\""));
        Assert.Throws<FormatException>(() => KeyValues.Parse("\"a\" \"b\" }"));
    }

    [Fact]
    public void Import_maps_each_stick_through_the_preset_bindings()
    {
        var import = SteamControllerImport.Import(Fixture("steam_rl_example.vdf"));
        Assert.Equal("Rocket League - croix", import.Title);
        Assert.Equal(2400, import.LeftStick!.Settings.InnerDeadzoneSteam);
        Assert.Equal(7199, import.RightStick!.Settings.InnerDeadzoneSteam);
        Assert.Equal("joystick_move", import.LeftStick.Mode);
    }

    [Fact]
    public void Unknown_settings_are_reported_not_guessed()
    {
        var import = SteamControllerImport.Import(Fixture("steam_rl_example.vdf"));
        Assert.Contains("deadzone_shape", import.LeftStick!.UnmappedKeys);
        Assert.Equal("2", import.LeftStick.RawSettings["deadzone_shape"]);
        Assert.Equal(DeadZoneShape.Circle, import.LeftStick.Settings.Shape); // pas deviné
        Assert.False(import.IsComplete);
        Assert.True(import.RightStick!.UnmappedKeys.Count == 0);
    }

    [Fact]
    public void Missing_inner_radius_falls_back_to_steam_default()
    {
        const string vdf = "\"controller_mappings\" { \"group\" { \"id\" \"3\" \"mode\" \"joystick_move\" } \"preset\" { \"id\" \"0\" \"group_source_bindings\" { \"3\" \"left_joystick active\" } } }";
        var import = SteamControllerImport.Import(vdf);
        Assert.Equal(SteamUnits.DefaultDeadzone, import.LeftStick!.Settings.InnerDeadzoneSteam);
        Assert.Null(import.RightStick);
    }

    [Fact]
    public void Locator_finds_configs_in_both_steam_folders()
    {
        var steam = Path.Combine(Path.GetTempPath(), "steam-test-" + Guid.NewGuid().ToString("N"));
        try
        {
            var a = Path.Combine(steam, "steamapps", "common", "Steam Controller Configs", "123", "config", "252950");
            var b = Path.Combine(steam, "userdata", "123", "241100", "remote", "controller_config", "252950");
            Directory.CreateDirectory(a);
            Directory.CreateDirectory(b);
            File.WriteAllText(Path.Combine(a, "controller_xboxone.vdf"), "x");
            File.WriteAllText(Path.Combine(b, "mine.vdf"), "x");
            Assert.Equal(2, SteamConfigLocator.FindConfigs(steam, "252950").Count);
            Assert.Empty(SteamConfigLocator.FindConfigs(steam, "999"));
        }
        finally
        {
            Directory.Delete(steam, true);
        }
    }
}

public class SteamImportRealFileTests
{
    // Vraie config Rocket League (appid 252950) du PC d'Ath, manette PS5, sans la ligne "creator".
    private static SteamConfigImport Load() => SteamControllerImport.Import(
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Fixtures", "steam_rl_ath_ps5.vdf")));

    [Fact]
    public void Real_file_finds_both_sticks()
    {
        var import = Load();
        Assert.Equal("(LEGACY) Official Psyonix Bindings", import.Title);
        Assert.Equal("left_joystick", import.LeftStick!.Source); // lu depuis "joystick active"
        Assert.Equal("joystick_move", import.LeftStick.Mode);
        Assert.Equal("joystick_move", import.RightStick!.Mode);
    }

    [Fact]
    public void Real_file_left_stick_keeps_raw_deadzone_settings()
    {
        var left = Load().LeftStick!;
        Assert.Equal("0", left.RawSettings["deadzone_shape"]);
        Assert.Equal("2", left.RawSettings["deadzone_enable_type"]);
        Assert.Equal("24995", left.RawSettings["edge_binding_radius"]);
    }

    [Fact]
    public void Real_file_left_stick_matches_what_steam_shows()
    {
        // Vu à l'écran dans Steam : source Personnalisée, curseur 0 à 88, forme Croix, courbe Linéaire.
        var import = Load();
        var left = import.LeftStick!.Settings;
        Assert.Equal(DeadZoneShape.Cross, left.Shape);
        Assert.Equal(0, left.NoOutputPercent);
        Assert.Equal(88, left.MaxOutputPercent);
        Assert.Equal(ResponseCurve.Linear, left.Curve);
        Assert.Empty(import.LeftStick.UnmappedKeys);
        Assert.True(import.IsComplete);
    }
}
