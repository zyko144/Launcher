using Launcher.Controller.Engine;

namespace Launcher.Controller.Input;

public enum PlayStationModel { DualSense, DualSenseEdge, DualShock4 }

/// <summary>
/// Traduit un rapport HID de manette PlayStation (PS5 DualSense, DualSense Edge, PS4 DualShock 4)
/// en état de manette Xbox (même format que XInput), en USB comme en Bluetooth.
/// Disposition des octets : documentation libre du pilote hid-playstation de Linux et de SDL.
/// </summary>
public static class PlayStationReport
{
    // Boutons XInput (XUSB)
    public const ushort DpadUp = 0x0001, DpadDown = 0x0002, DpadLeft = 0x0004, DpadRight = 0x0008,
        Start = 0x0010, Back = 0x0020, LeftThumb = 0x0040, RightThumb = 0x0080,
        LeftShoulder = 0x0100, RightShoulder = 0x0200, Guide = 0x0400, A = 0x1000, B = 0x2000, X = 0x4000, Y = 0x8000;

    /// <summary>
    /// Lit un rapport d'entrée complet (premier octet = numéro du rapport).
    /// Renvoie faux pour un rapport qui n'est pas un état de manette.
    /// </summary>
    public static bool TryParse(ReadOnlySpan<byte> report, PlayStationModel model, out GamepadState state)
    {
        state = default;
        if (report.Length < 10) return false;
        byte id = report[0];

        if (model == PlayStationModel.DualShock4)
        {
            // USB : rapport 0x01 ; Bluetooth complet : 0x11 avec 2 octets de plus au début.
            int o = id == 0x01 ? 1 : id == 0x11 ? 3 : -1;
            if (o < 0 || report.Length < o + 9) return false;
            state = Build(report, o, sticks: o, buttons: o + 4, l2: o + 7, r2: o + 8);
            return true;
        }

        // DualSense : USB 0x01 (64 octets) ; Bluetooth complet 0x31 (1 octet de plus) ;
        // Bluetooth « simple » 0x01 court (avant activation du mode complet) : disposition de la PS4.
        if (id == 0x01 && report.Length >= 64) { state = Build(report, 1, sticks: 1, buttons: 8, l2: 5, r2: 6); return true; }
        if (id == 0x31 && report.Length >= 12) { state = Build(report, 2, sticks: 2, buttons: 9, l2: 6, r2: 7); return true; }
        if (id == 0x01) { state = Build(report, 1, sticks: 1, buttons: 5, l2: 8, r2: 9); return true; }
        return false;
    }

    private static GamepadState Build(ReadOnlySpan<byte> r, int start, int sticks, int buttons, int l2, int r2)
    {
        byte b0 = r[buttons], b1 = r[buttons + 1], b2 = r[buttons + 2];
        ushort x = (b0 & 0x0F) switch // croix directionnelle : 0 = haut, puis sens horaire, 8 = rien
        {
            0 => DpadUp,
            1 => DpadUp | DpadRight,
            2 => DpadRight,
            3 => DpadDown | DpadRight,
            4 => DpadDown,
            5 => DpadDown | DpadLeft,
            6 => DpadLeft,
            7 => DpadUp | DpadLeft,
            _ => 0,
        };
        if ((b0 & 0x10) != 0) x |= X;   // Carré
        if ((b0 & 0x20) != 0) x |= A;   // Croix
        if ((b0 & 0x40) != 0) x |= B;   // Rond
        if ((b0 & 0x80) != 0) x |= Y;   // Triangle
        if ((b1 & 0x01) != 0) x |= LeftShoulder;   // L1
        if ((b1 & 0x02) != 0) x |= RightShoulder;  // R1
        if ((b1 & 0x10) != 0) x |= Back;           // Create / Share
        if ((b1 & 0x20) != 0) x |= Start;          // Options
        if ((b1 & 0x40) != 0) x |= LeftThumb;      // L3
        if ((b1 & 0x80) != 0) x |= RightThumb;     // R3
        if ((b2 & 0x01) != 0) x |= Guide;          // bouton PS
        if ((b2 & 0x02) != 0) x |= Back;           // clic du pavé tactile → Back aussi (comme Steam par défaut)

        return new GamepadState
        {
            Buttons = x,
            LeftTrigger = r[l2],
            RightTrigger = r[r2],
            ThumbLX = Axis8(r[sticks]),
            ThumbLY = Axis8Inverted(r[sticks + 1]), // HID : 0 = haut ; XInput : positif = haut
            ThumbRX = Axis8(r[sticks + 2]),
            ThumbRY = Axis8Inverted(r[sticks + 3]),
        };
    }

    /// <summary>0..255 (128 = centre) → -32768..32767, avec les extrémités atteintes exactement.</summary>
    public static short Axis8(byte v) => v >= 128 ? (short)((v - 128) * 32767 / 127) : (short)((v - 128) * 256);

    /// <summary>Même chose, sens inversé (axes verticaux) ; 128 reste le centre exact.</summary>
    public static short Axis8Inverted(byte v) => (short)Math.Clamp(-(int)Axis8(v), short.MinValue, short.MaxValue);
}

/// <summary>Niveau de batterie d'une manette sans fil.</summary>
public readonly record struct BatteryInfo(int Percent, bool Charging);

public static class PlayStationBattery
{
    /// <summary>
    /// Lit la batterie dans un rapport d'entrée (octet d'état, même disposition que le pilote hid-playstation de Linux).
    /// DualSense : octet 53 en USB, 54 en Bluetooth. DualShock 4 : 30 en USB, 32 en Bluetooth.
    /// </summary>
    public static bool TryParse(ReadOnlySpan<byte> report, PlayStationModel model, out BatteryInfo battery)
    {
        battery = default;
        if (report.Length == 0) return false;
        byte id = report[0];
        if (model == PlayStationModel.DualShock4)
        {
            int at = id == 0x01 ? 30 : id == 0x11 ? 32 : -1;
            if (at < 0 || report.Length <= at) return false;
            int level = report[at] & 0x0F;
            bool cable = (report[at] & 0x10) != 0;
            battery = cable && level >= 11 ? new BatteryInfo(100, false) : new BatteryInfo(Math.Min(level * 10 + 5, 100), cable);
            return true;
        }
        int pos = id == 0x01 && report.Length >= 64 ? 53 : id == 0x31 && report.Length > 54 ? 54 : -1;
        if (pos < 0) return false;
        int capacity = report[pos] & 0x0F, status = report[pos] >> 4;
        battery = status switch
        {
            0 => new BatteryInfo(Math.Min(capacity * 10 + 5, 100), false),
            1 => new BatteryInfo(Math.Min(capacity * 10 + 5, 100), true),
            2 => new BatteryInfo(100, false), // pleine
            _ => default,
        };
        return status <= 2;
    }
}
