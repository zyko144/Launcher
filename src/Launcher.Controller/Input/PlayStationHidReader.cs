using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using Launcher.Controller.Engine;
using Microsoft.Win32.SafeHandles;

namespace Launcher.Controller.Input;

/// <summary>
/// Lit directement une manette PlayStation branchée en USB ou en Bluetooth, par l'interface HID de Windows,
/// sans Steam ni DS4Windows. Les rapports arrivent au rythme de la manette (jusqu'à ~1000/s en USB).
/// Si HidHide masque la manette aux jeux, ce launcher doit être dans la liste des applications autorisées de HidHide.
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class PlayStationHidReader : IGamepadReader
{
    private const ushort Sony = 0x054C;

    private static readonly Dictionary<ushort, (PlayStationModel Model, string Name)> Products = new()
    {
        [0x0CE6] = (PlayStationModel.DualSense, "Manette PS5 (DualSense)"),
        [0x0DF2] = (PlayStationModel.DualSenseEdge, "Manette PS5 (DualSense Edge)"),
        [0x05C4] = (PlayStationModel.DualShock4, "Manette PS4 (DualShock 4)"),
        [0x09CC] = (PlayStationModel.DualShock4, "Manette PS4 (DualShock 4)"),
    };

    private readonly XInputReader.StateHandler _onState;
    private readonly PlayStationModel _model;
    private readonly SafeFileHandle _handle;
    private readonly int _reportLength;
    private Thread? _thread;
    private volatile bool _running;
    private volatile bool _alive = true;

    private PlayStationHidReader(SafeFileHandle handle, PlayStationModel model, string name, int reportLength, XInputReader.StateHandler onState)
    {
        _handle = handle;
        _model = model;
        Name = name;
        _reportLength = reportLength;
        _onState = onState;
    }

    public string Name { get; }
    public bool IsAlive => _alive;

    private volatile int _battery = -1; // pourcentage, +1000 si en charge, -1 inconnu

    public BatteryInfo? Battery => _battery < 0 ? null : new BatteryInfo(_battery % 1000, _battery >= 1000);

    /// <summary>Ouvre la première manette PlayStation trouvée, ou null s'il n'y en a pas.</summary>
    public static PlayStationHidReader? TryOpen(XInputReader.StateHandler onState)
    {
        foreach (var path in HidDevicePaths())
        {
            var handle = Native.CreateFile(path, Native.GENERIC_READ | Native.GENERIC_WRITE,
                Native.FILE_SHARE_READ | Native.FILE_SHARE_WRITE, IntPtr.Zero, Native.OPEN_EXISTING, 0, IntPtr.Zero);
            if (handle.IsInvalid)
            {
                // Lecture seule si un autre programme refuse l'écriture partagée.
                handle = Native.CreateFile(path, Native.GENERIC_READ, Native.FILE_SHARE_READ | Native.FILE_SHARE_WRITE,
                    IntPtr.Zero, Native.OPEN_EXISTING, 0, IntPtr.Zero);
                if (handle.IsInvalid) continue;
            }

            var attributes = new Native.HIDD_ATTRIBUTES { Size = Marshal.SizeOf<Native.HIDD_ATTRIBUTES>() };
            if (!Native.HidD_GetAttributes(handle, ref attributes) || attributes.VendorID != Sony
                || !Products.TryGetValue(attributes.ProductID, out var product) || InputReportLength(handle) is not int length || length < 10)
            {
                handle.Dispose();
                continue;
            }

            bool bluetooth = length != 64 || path.Contains("00001124-0000-1000-8000-00805f9b34fb", StringComparison.OrdinalIgnoreCase);
            if (bluetooth) EnableFullReports(handle, product.Model);
            return new PlayStationHidReader(handle, product.Model, product.Name + (bluetooth ? " · Bluetooth" : " · USB"), length, onState);
        }
        return null;
    }

    /// <summary>
    /// En Bluetooth, la manette envoie d'abord des rapports réduits. Lire le rapport de calibration (0x05)
    /// la fait passer en rapports complets, comme le fait le pilote de Linux.
    /// </summary>
    private static void EnableFullReports(SafeFileHandle handle, PlayStationModel model)
    {
        // DualSense : rapport de fonctionnalité 0x05 (41 octets) ; DualShock 4 : 0x02 (37 octets).
        var buffer = model == PlayStationModel.DualShock4 ? new byte[37] : new byte[41];
        buffer[0] = model == PlayStationModel.DualShock4 ? (byte)0x02 : (byte)0x05;
        _ = Native.HidD_GetFeature(handle, buffer, buffer.Length);
    }

    public void Start()
    {
        if (_running) return;
        _running = true;
        _thread = new Thread(Loop) { IsBackground = true, Priority = ThreadPriority.Highest, Name = "HID PlayStation" };
        _thread.Start();
    }

    private void Loop()
    {
        var buffer = new byte[_reportLength];
        try
        {
            using var stream = new FileStream(_handle, FileAccess.Read, 0, isAsync: false);
            while (_running)
            {
                int read = stream.Read(buffer, 0, buffer.Length); // attend le prochain rapport
                if (read <= 0) break;
                var report = buffer.AsSpan(0, read);
                if (PlayStationReport.TryParse(report, _model, out var state))
                    _onState(in state, Stopwatch.GetTimestamp());
                if (PlayStationBattery.TryParse(report, _model, out var battery))
                    _battery = battery.Percent + (battery.Charging ? 1000 : 0);
            }
        }
        catch (Exception ex) when (ex is IOException or ObjectDisposedException or OperationCanceledException)
        {
            // Manette débranchée, ou lecteur arrêté.
        }
        finally
        {
            _alive = false;
        }
    }

    public void Dispose()
    {
        _running = false;
        _ = Native.CancelIoEx(_handle, IntPtr.Zero); // débloque la lecture en attente
        _handle.Dispose();
        _thread?.Join(500);
    }

    private static int? InputReportLength(SafeFileHandle handle)
    {
        if (!Native.HidD_GetPreparsedData(handle, out var data)) return null;
        try
        {
            return Native.HidP_GetCaps(data, out var caps) == Native.HIDP_STATUS_SUCCESS ? caps.InputReportByteLength : null;
        }
        finally
        {
            Native.HidD_FreePreparsedData(data);
        }
    }

    private static IEnumerable<string> HidDevicePaths()
    {
        Native.HidD_GetHidGuid(out var guid);
        var set = Native.SetupDiGetClassDevs(ref guid, IntPtr.Zero, IntPtr.Zero, Native.DIGCF_PRESENT | Native.DIGCF_DEVICEINTERFACE);
        if (set == new IntPtr(-1)) yield break;
        try
        {
            var data = new Native.SP_DEVICE_INTERFACE_DATA { cbSize = Marshal.SizeOf<Native.SP_DEVICE_INTERFACE_DATA>() };
            for (uint i = 0; Native.SetupDiEnumDeviceInterfaces(set, IntPtr.Zero, ref guid, i, ref data); i++)
            {
                Native.SetupDiGetDeviceInterfaceDetail(set, ref data, IntPtr.Zero, 0, out int size, IntPtr.Zero);
                if (size <= 0) continue;
                var detail = Marshal.AllocHGlobal(size);
                try
                {
                    Marshal.WriteInt32(detail, IntPtr.Size == 8 ? 8 : 6); // cbSize de SP_DEVICE_INTERFACE_DETAIL_DATA_W
                    if (!Native.SetupDiGetDeviceInterfaceDetail(set, ref data, detail, size, out _, IntPtr.Zero)) continue;
                    if (Marshal.PtrToStringUni(detail + 4) is { } path) yield return path;
                }
                finally
                {
                    Marshal.FreeHGlobal(detail);
                }
            }
        }
        finally
        {
            Native.SetupDiDestroyDeviceInfoList(set);
        }
    }

    private static class Native
    {
        public const uint GENERIC_READ = 0x80000000, GENERIC_WRITE = 0x40000000;
        public const uint FILE_SHARE_READ = 1, FILE_SHARE_WRITE = 2, OPEN_EXISTING = 3;
        public const int DIGCF_PRESENT = 0x02, DIGCF_DEVICEINTERFACE = 0x10;
        public const int HIDP_STATUS_SUCCESS = 0x00110000;

        [StructLayout(LayoutKind.Sequential)]
        public struct SP_DEVICE_INTERFACE_DATA
        {
            public int cbSize;
            public Guid InterfaceClassGuid;
            public int Flags;
            public IntPtr Reserved;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct HIDD_ATTRIBUTES
        {
            public int Size;
            public ushort VendorID;
            public ushort ProductID;
            public ushort VersionNumber;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct HIDP_CAPS
        {
            public ushort Usage;
            public ushort UsagePage;
            public ushort InputReportByteLength;
            public ushort OutputReportByteLength;
            public ushort FeatureReportByteLength;
            [MarshalAs(UnmanagedType.ByValArray, SizeConst = 17)]
            public ushort[] Reserved;
            public ushort NumberLinkCollectionNodes;
            public ushort NumberInputButtonCaps;
            public ushort NumberInputValueCaps;
            public ushort NumberInputDataIndices;
            public ushort NumberOutputButtonCaps;
            public ushort NumberOutputValueCaps;
            public ushort NumberOutputDataIndices;
            public ushort NumberFeatureButtonCaps;
            public ushort NumberFeatureValueCaps;
            public ushort NumberFeatureDataIndices;
        }

        [DllImport("hid.dll")]
        public static extern void HidD_GetHidGuid(out Guid guid);

        [DllImport("hid.dll", SetLastError = true)]
        public static extern bool HidD_GetAttributes(SafeFileHandle device, ref HIDD_ATTRIBUTES attributes);

        [DllImport("hid.dll", SetLastError = true)]
        public static extern bool HidD_GetFeature(SafeFileHandle device, byte[] buffer, int length);

        [DllImport("hid.dll", SetLastError = true)]
        public static extern bool HidD_GetPreparsedData(SafeFileHandle device, out IntPtr data);

        [DllImport("hid.dll")]
        public static extern bool HidD_FreePreparsedData(IntPtr data);

        [DllImport("hid.dll")]
        public static extern int HidP_GetCaps(IntPtr data, out HIDP_CAPS caps);

        [DllImport("setupapi.dll", SetLastError = true)]
        public static extern IntPtr SetupDiGetClassDevs(ref Guid classGuid, IntPtr enumerator, IntPtr parent, int flags);

        [DllImport("setupapi.dll", SetLastError = true)]
        public static extern bool SetupDiEnumDeviceInterfaces(IntPtr set, IntPtr info, ref Guid guid, uint index, ref SP_DEVICE_INTERFACE_DATA data);

        [DllImport("setupapi.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        public static extern bool SetupDiGetDeviceInterfaceDetail(IntPtr set, ref SP_DEVICE_INTERFACE_DATA data, IntPtr detail, int size, out int required, IntPtr info);

        [DllImport("setupapi.dll")]
        public static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);

        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        public static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);

        [DllImport("kernel32.dll")]
        public static extern bool CancelIoEx(SafeFileHandle handle, IntPtr overlapped);
    }
}
