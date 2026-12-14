using Launcher.Controller.Engine;
using Launcher.Controller.Input;
using Xunit;

namespace Launcher.Controller.Tests;

public class PlayStationTests
{
    private const ushort Expected = PlayStationReport.DpadUp | PlayStationReport.A | PlayStationReport.LeftShoulder
                                    | PlayStationReport.Start | PlayStationReport.Guide;

    /// <summary>Stick gauche à fond à droite et en haut, L2 à 200, croix + haut + L1 + Options + PS.</summary>
    private static byte[] DualSense(int offset, byte id, int length)
    {
        var r = new byte[length];
        r[0] = id;
        r[offset + 0] = 255; r[offset + 1] = 0; r[offset + 2] = 128; r[offset + 3] = 128; // LX LY RX RY
        r[offset + 4] = 200; r[offset + 5] = 0;                                             // L2 R2
        r[offset + 7] = 0x00 | 0x20;                                                        // haut + Croix
        r[offset + 8] = 0x01 | 0x20;                                                        // L1 + Options
        r[offset + 9] = 0x01;                                                               // PS
        return r;
    }

    private static void AssertExpected(GamepadState s)
    {
        Assert.Equal(32767, s.ThumbLX);
        Assert.Equal(32767, s.ThumbLY); // haut sur la manette = positif côté Xbox
        Assert.Equal(0, s.ThumbRX);
        Assert.Equal(0, s.ThumbRY);
        Assert.Equal(200, s.LeftTrigger);
        Assert.Equal(0, s.RightTrigger);
        Assert.Equal(Expected, s.Buttons);
    }

    [Fact]
    public void DualSense_usb_report()
    {
        Assert.True(PlayStationReport.TryParse(DualSense(1, 0x01, 64), PlayStationModel.DualSense, out var s));
        AssertExpected(s);
    }

    [Fact]
    public void DualSense_bluetooth_full_report_is_shifted_by_one()
    {
        Assert.True(PlayStationReport.TryParse(DualSense(2, 0x31, 78), PlayStationModel.DualSense, out var s));
        AssertExpected(s);
    }

    [Fact]
    public void DualShock4_usb_report()
    {
        var r = new byte[64];
        r[0] = 0x01;
        r[1] = 255; r[2] = 0; r[3] = 128; r[4] = 128;
        r[5] = 0x20; r[6] = 0x01 | 0x20; r[7] = 0x01; r[8] = 200; r[9] = 0;
        Assert.True(PlayStationReport.TryParse(r, PlayStationModel.DualShock4, out var s));
        AssertExpected(s);
    }

    [Fact]
    public void Dpad_diagonal_and_released()
    {
        var r = DualSense(1, 0x01, 64);
        r[8] = 0x03; // bas-droite
        PlayStationReport.TryParse(r, PlayStationModel.DualSense, out var s);
        Assert.Equal(PlayStationReport.DpadDown | PlayStationReport.DpadRight, s.Buttons & 0x000F);
        r[8] = 0x08; // relâchée
        PlayStationReport.TryParse(r, PlayStationModel.DualSense, out s);
        Assert.Equal(0, s.Buttons & 0x000F);
    }

    [Fact]
    public void Axis_extremes_and_center()
    {
        Assert.Equal(-32768, PlayStationReport.Axis8(0));
        Assert.Equal(0, PlayStationReport.Axis8(128));
        Assert.Equal(32767, PlayStationReport.Axis8(255));
        Assert.Equal(32767, PlayStationReport.Axis8Inverted(0));
    }

    [Fact]
    public void Other_reports_are_ignored()
    {
        Assert.False(PlayStationReport.TryParse(new byte[] { 0x05, 1, 2, 3, 4, 5, 6, 7, 8, 9 }, PlayStationModel.DualSense, out _));
        Assert.False(PlayStationReport.TryParse(new byte[] { 0x01, 2, 3 }, PlayStationModel.DualSense, out _));
    }
}

public class BatteryTests
{
    [Fact]
    public void DualSense_battery_usb_and_bluetooth()
    {
        var usb = new byte[64];
        usb[0] = 0x01;
        usb[53] = 0x07; // 7/10, sur batterie
        Assert.True(PlayStationBattery.TryParse(usb, PlayStationModel.DualSense, out var b));
        Assert.Equal(new BatteryInfo(75, false), b);
        usb[53] = 0x14; // en charge, 4/10
        PlayStationBattery.TryParse(usb, PlayStationModel.DualSense, out b);
        Assert.Equal(new BatteryInfo(45, true), b);
        usb[53] = 0x20; // pleine
        PlayStationBattery.TryParse(usb, PlayStationModel.DualSense, out b);
        Assert.Equal(new BatteryInfo(100, false), b);

        var bt = new byte[78];
        bt[0] = 0x31;
        bt[54] = 0x0A; // 10/10
        Assert.True(PlayStationBattery.TryParse(bt, PlayStationModel.DualSense, out b));
        Assert.Equal(100, b.Percent);
        bt[54] = 0xF0; // état inconnu
        Assert.False(PlayStationBattery.TryParse(bt, PlayStationModel.DualSense, out _));
    }

    [Fact]
    public void DualShock4_battery()
    {
        var usb = new byte[64];
        usb[0] = 0x01;
        usb[30] = 0x1B; // câble branché, pleine
        Assert.True(PlayStationBattery.TryParse(usb, PlayStationModel.DualShock4, out var b));
        Assert.Equal(new BatteryInfo(100, false), b);
        usb[30] = 0x03;
        PlayStationBattery.TryParse(usb, PlayStationModel.DualShock4, out b);
        Assert.Equal(new BatteryInfo(35, false), b);
    }
}
