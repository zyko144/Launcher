using System.Windows;
using System.Windows.Threading;
using Launcher.App.ViewModels;
using Launcher.Controller.Output;
using Launcher.Controller.Runtime;
using Launcher.Controller.ViGEm;
using Launcher.Core.Games;
using Launcher.Integrations;
using Launcher.Integrations.Epic;
using Launcher.Integrations.Steam;
using Microsoft.Win32;

namespace Launcher.App;

public partial class App : Application
{
    private ControllerService? _controller;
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
            online);

        var main = new MainViewModel(services);
        MainWindow = new MainWindow { DataContext = main };
        MainWindow.ContentRendered += (_, _) =>
            Perf.FirstFrameMs = (DateTime.Now - System.Diagnostics.Process.GetCurrentProcess().StartTime).TotalMilliseconds;
        MainWindow.Show();
        await main.RefreshAsync();
        if (captures is not null) await Captures.TakeAsync((MainWindow)MainWindow, main, captures);
        else if (perf is not null) await Perf.RunAsync(MainWindow, main, perf);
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
