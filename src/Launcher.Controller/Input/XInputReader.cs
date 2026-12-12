using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using Launcher.Controller.Engine;

namespace Launcher.Controller.Input;

/// <summary>
/// Lecture XInput pour la preuve de concept. XInput n'émet pas d'événements : on interroge
/// la manette en boucle et on ne traite que les paquets nouveaux (dwPacketNumber change).
/// La version finale passera par GameInput, qui notifie chaque nouvelle lecture.
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class XInputReader : IGamepadReader
{
    public delegate void StateHandler(in GamepadState state, long timestamp);

    private readonly uint _slot;
    private readonly StateHandler _onState;
    private Thread? _thread;
    private volatile bool _running;
    private volatile bool _alive = true;

    public string Name => "Manette Xbox (XInput)";

    public bool IsAlive => _alive;

    /// <summary>Batterie d'une manette Xbox sans fil (4 niveaux côté Windows), null si filaire.</summary>
    public BatteryInfo? Battery
    {
        get
        {
            try
            {
                if (NativeMethods.XInputGetBatteryInformation(_slot, 0, out var info) != 0) return null;
                return info.BatteryType switch
                {
                    1 => new BatteryInfo(100, true), // filaire
                    2 or 3 => new BatteryInfo(info.BatteryLevel switch { 0 => 5, 1 => 33, 2 => 66, _ => 100 }, false),
                    _ => null,
                };
            }
            catch (EntryPointNotFoundException)
            {
                return null;
            }
        }
    }

    public XInputReader(uint slot, StateHandler onState)
    {
        if (slot > 3) throw new ArgumentOutOfRangeException(nameof(slot), "XInput gère les emplacements 0 à 3.");
        _slot = slot;
        _onState = onState ?? throw new ArgumentNullException(nameof(onState));
    }

    public static bool IsConnected(uint slot) => NativeMethods.XInputGetState(slot, out _) == 0;

    /// <summary>Lecture ponctuelle d'un emplacement (sert aussi à relire la manette virtuelle pour mesurer la latence).</summary>
    public static bool TryRead(uint slot, out GamepadState state, out uint packet)
    {
        if (NativeMethods.XInputGetState(slot, out var native) != 0)
        {
            state = default;
            packet = 0;
            return false;
        }
        packet = native.dwPacketNumber;
        state = new GamepadState
        {
            Buttons = native.Gamepad.wButtons,
            LeftTrigger = native.Gamepad.bLeftTrigger,
            RightTrigger = native.Gamepad.bRightTrigger,
            ThumbLX = native.Gamepad.sThumbLX,
            ThumbLY = native.Gamepad.sThumbLY,
            ThumbRX = native.Gamepad.sThumbRX,
            ThumbRY = native.Gamepad.sThumbRY,
        };
        return true;
    }

    public void Start()
    {
        if (_running) return;
        _running = true;
        _thread = new Thread(Loop) { IsBackground = true, Priority = ThreadPriority.Highest, Name = "XInput" };
        _thread.Start();
    }

    private void Loop()
    {
        NativeMethods.timeBeginPeriod(1);
        try
        {
            uint lastPacket = uint.MaxValue;
            while (_running)
            {
                uint result = NativeMethods.XInputGetState(_slot, out var native);
                if (result == 1167 /* ERROR_DEVICE_NOT_CONNECTED */)
                {
                    _alive = false;
                    break;
                }
                if (result == 0 && native.dwPacketNumber != lastPacket)
                {
                    lastPacket = native.dwPacketNumber;
                    var state = new GamepadState
                    {
                        Buttons = native.Gamepad.wButtons,
                        LeftTrigger = native.Gamepad.bLeftTrigger,
                        RightTrigger = native.Gamepad.bRightTrigger,
                        ThumbLX = native.Gamepad.sThumbLX,
                        ThumbLY = native.Gamepad.sThumbLY,
                        ThumbRX = native.Gamepad.sThumbRX,
                        ThumbRY = native.Gamepad.sThumbRY,
                    };
                    _onState(in state, Stopwatch.GetTimestamp());
                }
                Thread.Sleep(1); // ≈ 1 kHz avec timeBeginPeriod(1)
            }
        }
        finally
        {
            NativeMethods.timeEndPeriod(1);
        }
    }

    public void Dispose()
    {
        _running = false;
        _thread?.Join(500);
    }

    private static class NativeMethods
    {
        [StructLayout(LayoutKind.Sequential)]
        public struct XINPUT_GAMEPAD
        {
            public ushort wButtons;
            public byte bLeftTrigger;
            public byte bRightTrigger;
            public short sThumbLX;
            public short sThumbLY;
            public short sThumbRX;
            public short sThumbRY;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct XINPUT_STATE
        {
            public uint dwPacketNumber;
            public XINPUT_GAMEPAD Gamepad;
        }

        [DllImport("xinput1_4.dll")]
        public static extern uint XInputGetState(uint dwUserIndex, out XINPUT_STATE pState);

        [StructLayout(LayoutKind.Sequential)]
        public struct XINPUT_BATTERY_INFORMATION
        {
            public byte BatteryType;
            public byte BatteryLevel;
        }

        [DllImport("xinput1_4.dll")]
        public static extern uint XInputGetBatteryInformation(uint dwUserIndex, byte devType, out XINPUT_BATTERY_INFORMATION info);

        [DllImport("winmm.dll")]
        public static extern uint timeBeginPeriod(uint uPeriod);

        [DllImport("winmm.dll")]
        public static extern uint timeEndPeriod(uint uPeriod);
    }
}
