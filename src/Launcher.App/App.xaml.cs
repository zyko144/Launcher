using System.Windows;
using System.Windows.Threading;
using Launcher.App.ViewModels;
using Launcher.Controller.Output;
using Launcher.Controller.Runtime;
using Launcher.Controller.ViGEm;
using Launcher.Core.Games;
using Launcher.Core.Settings;
using Launcher.Integrations;
using Launcher.Integrations.Epic;
using Launcher.Integrations.Steam;
using Microsoft.Win32;

namespace Launcher.App;

public partial class App : Application
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string RunValue = "PCGamingLauncher";

    private ControllerService? _controller;
    private TrayIcon? _tray;
    private Mutex? _instance;
    private EventWaitHandle? _showSignal;
    private SettingsStore? _settings;
    private bool _quitting;
    private bool _toldAboutTray;
    private string _dataDir = Path.GetDirectoryName(LibraryService.DefaultDataFile)!;
    private bool _capturing;

    protected override async void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        DispatcherUnhandledException += OnUnhandled;

        // --demo <dossier> : fausses boutiques et données à part (captures d'écran, essais) ; --captures <dossier> : photographie les écrans puis quitte.
        var demo = Arg(e.Args, "--demo");
        var captures = Arg(e.Args, "--captures");
        var perf = Arg(e.Args, "--perf");
        var dataDir = _dataDir = demo is null ? _dataDir : Path.Combine(demo, "data");
        _capturing = captures is not null || perf is not null;
        bool minimized = e.Args.Contains("--minimized");

        // Une seule instance : relancer l'appli (ou le raccourci) rouvre la fenêtre existante.
        if (demo is null)
        {
            _instance = new Mutex(true, "PCGamingLauncher.Instance", out bool first);
            if (!first)
            {
                try { EventWaitHandle.OpenExisting("PCGamingLauncher.Show").Set(); }
                catch (WaitHandleCannotBeOpenedException) { }
                Shutdown();
                return;
            }
            _showSignal = new EventWaitHandle(false, EventResetMode.AutoReset, "PCGamingLauncher.Show");
            new Thread(() =>
            {
                while (_showSignal.WaitOne()) Dispatcher.Invoke(ShowMain);
            }) { IsBackground = true, Name = "Instance unique" }.Start();
        }
        _settings = new SettingsStore(Path.Combine(dataDir, "settings.json"));
        if (_settings.Current.StartWithWindows && demo is null) SetRunAtStartup(true); // l'exe a pu être déplacé
        var steamPath = demo is null ? SteamScanner.FindSteamPath() : Path.Combine(demo, "Steam");
        var epicPath = demo is null ? EpicScanner.DefaultManifestsPath : Path.Combine(demo, "Epic", "Manifests");

        var library = new LibraryService([new SteamScanner(steamPath), new EpicScanner(epicPath)], Path.Combine(dataDir, "library.json"));
        _controller = new ControllerService(() => new ViGEmXbox360Output());
        var profiles = new ProfileStore(Path.Combine(dataDir, "controller.json"));
        var http = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("PCGamingLauncher/0.1");
        var epicCatalog = EpicCatalog.Load(demo is null ? EpicCatalog.DefaultPath : Path.Combine(demo, "Epic", "catcache.bin"));
        var online = new OnlineArtwork(http, Path.Combine(dataDir, "images"), epicCatalog.UrlsFor);

        var services = new AppServices(
            library,
            new Dictionary<GamePlatform, IArtworkProvider> { [GamePlatform.Steam] = new SteamArtwork(steamPath) },
            _controller,
            profiles,
            steamPath,
            GameLauncher.Launch,
            game => GameSessionTracker.TrackAsync(game),
            PickExecutable,
            online,
            _settings,
            demo is null ? SetRunAtStartup : null);

        var main = new MainViewModel(services);
        MainWindow = new MainWindow { DataContext = main };
        MainWindow.ContentRendered += (_, _) =>
            Perf.FirstFrameMs = (DateTime.Now - System.Diagnostics.Process.GetCurrentProcess().StartTime).TotalMilliseconds;
        MainWindow.Closing += OnMainWindowClosing;
        if (!_capturing)
        {
            _tray = new TrayIcon(ShowMain, () => main.Controller.ToggleCommand.Execute(null), () => _controller.IsRunning, Quit);
            main.StartControllerWatch();
        }
        if (!minimized) MainWindow.Show(); // --minimized : démarrage avec Windows, seulement l'icône
        await main.RefreshAsync();
        if (captures is not null) await Captures.TakeAsync((MainWindow)MainWindow, main, captures);
        else if (perf is not null) await Perf.RunAsync(MainWindow, main, perf);
    }

    private void ShowMain()
    {
        if (MainWindow is null) return;
        MainWindow.Show();
        if (MainWindow.WindowState == WindowState.Minimized) MainWindow.WindowState = WindowState.Normal;
        MainWindow.Activate();
    }

    /// <summary>Fermer la fenêtre la cache si le fonctionnement en fond est activé ; sinon quitte.</summary>
    private void OnMainWindowClosing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        if (_quitting || _capturing) return;
        if (_settings?.Current.KeepRunningInBackground == true && _tray is not null)
        {
            e.Cancel = true;
            MainWindow!.Hide();
            if (!_toldAboutTray)
            {
                _tray.Notify("Le launcher reste actif ici. Clic droit sur l'icône pour quitter.");
                _toldAboutTray = true;
            }
            return;
        }
        Quit();
    }

    private void Quit()
    {
        _quitting = true;
        Shutdown();
    }

    /// <summary>Ajoute ou retire le launcher des programmes lancés à l'ouverture de session (registre de l'utilisateur, sans droits admin).</summary>
    private static void SetRunAtStartup(bool enabled)
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunKey, writable: true) ?? Registry.CurrentUser.CreateSubKey(RunKey);
            if (enabled && Environment.ProcessPath is { } exe) key.SetValue(RunValue, $"\"{exe}\" --minimized");
            else key.DeleteValue(RunValue, throwOnMissingValue: false);
        }
        catch (Exception ex) when (ex is UnauthorizedAccessException or System.Security.SecurityException or IOException)
        {
        }
    }

    private static string? Arg(string[] args, string name)
    {
        int i = Array.IndexOf(args, name);
        return i >= 0 && i + 1 < args.Length ? Path.GetFullPath(args[i + 1]) : null;
    }

    protected override void OnExit(ExitEventArgs e)
    {
        (MainWindow?.DataContext as MainViewModel)?.Controller.FlushSave();
        _controller?.Dispose(); // retire la manette virtuelle avant de quitter
        _tray?.Dispose();
        _showSignal?.Dispose();
        _instance?.Dispose();
        base.OnExit(e);
    }

    private static string? PickExecutable()
    {
        var dialog = new OpenFileDialog
        {
            Title = "Choisir le jeu à ajouter",
            Filter = "Jeux (*.exe)|*.exe",
            CheckFileExists = true,
        };
        return dialog.ShowDialog() == true ? dialog.FileName : null;
    }

    private void OnUnhandled(object sender, DispatcherUnhandledExceptionEventArgs e)
    {
        var log = Path.Combine(_dataDir, "erreurs.log");
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(log)!);
            File.AppendAllText(log, $"{DateTimeOffset.Now:u} {e.Exception}\n\n");
        }
        catch (IOException) { }
        if (_capturing)
        {
            e.Handled = true;
            Shutdown(1); // pas de fenêtre de message : personne pour la fermer
            return;
        }
        MessageBox.Show($"Une erreur inattendue est survenue :\n{e.Exception.Message}\n\nDétails dans {log}",
            "PC Gaming Launcher", MessageBoxButton.OK, MessageBoxImage.Warning);
        e.Handled = true;
    }
}
