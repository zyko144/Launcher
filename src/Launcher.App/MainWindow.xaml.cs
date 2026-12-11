using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;

namespace Launcher.App;

public partial class MainWindow : Window
{
    public MainWindow()
    {
        InitializeComponent();
        SourceInitialized += (_, _) => UseDarkTitleBar();
    }

    /// <summary>Barre de titre Windows sombre, pour aller avec le reste (Windows 10 20H1 et plus).</summary>
    private void UseDarkTitleBar()
    {
        var handle = new WindowInteropHelper(this).Handle;
        int on = 1;
        _ = DwmSetWindowAttribute(handle, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, ref on, sizeof(int));
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);
}
