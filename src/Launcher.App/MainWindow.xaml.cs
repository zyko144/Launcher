using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using Launcher.App.ViewModels;
using Launcher.App.Views;

namespace Launcher.App;

public partial class MainWindow : Window
{
    public MainWindow()
    {
        InitializeComponent();
        SourceInitialized += (_, _) => UseDarkTitleBar();
        // Le halo d'ambiance s'illumine ~2,5 s toutes les 12 à 20 s ; aucune animation entre deux.
        var rng = new Random();
        var pulse = new System.Windows.Threading.DispatcherTimer { Interval = TimeSpan.FromSeconds(4) };
        pulse.Tick += (_, _) =>
        {
            pulse.Interval = TimeSpan.FromSeconds(12 + rng.NextDouble() * 8);
            if (!IsVisible || WindowState == WindowState.Minimized || !SystemParameters.ClientAreaAnimation) return;
            var breathe = new System.Windows.Media.Animation.DoubleAnimation(0.55, 1.0, TimeSpan.FromSeconds(1.2))
            {
                AutoReverse = true,
                EasingFunction = new System.Windows.Media.Animation.SineEase { EasingMode = System.Windows.Media.Animation.EasingMode.EaseInOut },
                FillBehavior = System.Windows.Media.Animation.FillBehavior.Stop,
            };
            Ambient.BeginAnimation(OpacityProperty, breathe);
        };
        Loaded += (_, _) => pulse.Start();
        DataContextChanged += (_, e) =>
        {
            if (e.OldValue is MainViewModel old) old.PropertyChanged -= OnPageChanged;
            if (e.NewValue is MainViewModel vm) vm.PropertyChanged += OnPageChanged;
        };
    }

    /// <summary>Crée la page Bibliothèque ou Controller Hub la première fois qu'on l'ouvre, puis la garde.</summary>
    private void OnPageChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (sender is not MainViewModel vm) return;
        if (vm.IsLibrary && LibraryHost.Content is null) LibraryHost.Content = new LibraryView { DataContext = vm.Library };
        if (vm.IsController && ControllerHost.Content is null) ControllerHost.Content = new ControllerHubView { DataContext = vm.Controller };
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
