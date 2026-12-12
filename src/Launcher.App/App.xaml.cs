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
        bool updated = e.Args.Contains("--updated");

        // Une seule instance : relancer l'appli (ou le raccourci) rouvre la fenêtre existante.
        if (demo is null)
        {
            _instance = new Mutex(true, "PCGamingLauncher.Instance", out bool first);
            if (!first && updated)
            {
                // Après une mise à jour, l'ancienne version est en train de se fermer : on l'attend.
                try { first = _instance.WaitOne(TimeSpan.FromSeconds(15)); }
                catch (AbandonedMutexException) { first = true; }
            }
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
        if (Environment.ProcessPath is { } self)
        {
            try { File.Delete(self + ".old"); } // reste d'une mise à jour
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        }
        if (_settings.Current.StartWithWindows && demo is null) SetRunAtStartup(true); // l'exe a pu être déplacé
        var steamPath = demo is null ? SteamScanner.FindSteamPath() : Path.Combine(demo, "Steam");
        var epicPath = demo is null ? EpicScanner.DefaultManifestsPath : Path.Combine(demo, "Epic", "Manifests");

        var library = new LibraryService([new SteamScanner(steamPath), new EpicScanner(epicPath)], Path.Combine(dataDir, "library.json"));
        _controller = new ControllerService(() => new ViGEmXbox360Output());
        var profiles = new ProfileStore(Path.Combine(dataDir, "controller.json"));
        var http = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("Pulse/0.1");
        var updater = new AppUpdater(http);
        // Mises à jour seulement pour le .exe publié (un seul fichier), pas en développement ni en démo.
        var commit = AppUpdater.CurrentCommit();
        bool canUpdate = demo is null && commit is not null && string.IsNullOrEmpty(typeof(App).Assembly.Location) && Environment.ProcessPath is not null;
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
            demo is null ? SetRunAtStartup : null,
            canUpdate ? ct => updater.CheckAsync(commit!, ct) : null,
            canUpdate ? async (info, progress) => InstallUpdate(await updater.DownloadAsync(info, Path.Combine(dataDir, "mise-a-jour"), progress)) : null);

        var main = new MainViewModel(services);
        MainWindow = new MainWindow { DataContext = main };
        MainWindow.ContentRendered += (_, _) =>
            Perf.FirstFrameMs = (DateTime.Now - System.Diagnostics.Process.GetCurrentProcess().StartTime).TotalMilliseconds;
        MainWindow.Closing += OnMainWindowClosing;
        if (!_capturing)
        {
            _tray = new TrayIcon(ShowMain, () => main.Controller.ToggleCommand.Execute(null), () => _controller.IsRunning, Quit);
            main.StartControllerWatch();
            main.StartUpdateWatch();
            if (updated) _tray.Notify("Pulse a été mis à jour.");
        }
        if (!minimized) MainWindow.Show(); // --minimized : démarrage avec Windows, seulement l'icône
        await main.RefreshAsync();
        if (captures is not null) await Captures.TakeAsync((MainWindow)MainWindow, main, captures);
        else if (perf is not null) await Perf.RunAsync(MainWindow, main, perf);
    }

    /// <summary>
    /// Remplace l'exe en cours par la nouvelle version puis redémarre.
    /// Windows permet de renommer un exe qui tourne : l'ancien devient « Pulse.exe.old » (effacé au prochain démarrage).
    /// </summary>
    private void InstallUpdate(string newExe)
    {
        var current = Environment.ProcessPath!;
        var old = current + ".old";
        try
        {
            if (File.Exists(old)) File.Delete(old);
            File.Move(current, old);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            throw new InvalidOperationException("impossible de remplacer Pulse.exe dans ce dossier. Mets Pulse.exe dans un dossier à toi (ex. Documents) puis réessaie.");
        }
        try
        {
            File.Move(newExe, current);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            File.Move(old, current); // on remet l'ancienne version
            throw new InvalidOperationException("la nouvelle version n'a pas pu être mise en place : " + ex.Message);
        }
        (MainWindow?.DataContext as MainViewModel)?.Controller.FlushSave();
        System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(current, "--updated") { UseShellExecute = false });
        Quit();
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
            "Pulse", MessageBoxButton.OK, MessageBoxImage.Warning);
        e.Handled = true;
    }
}
