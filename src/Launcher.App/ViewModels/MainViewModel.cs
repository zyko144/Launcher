using Launcher.Core.Games;
using Launcher.Core.Mvvm;

namespace Launcher.App.ViewModels;

public enum Page { Home, Library, Controller }

/// <summary>Fenêtre principale : navigation, liste des jeux partagée par les écrans, lancement.</summary>
public sealed class MainViewModel : ObservableObject
{
    private Page _page = Page.Home;
    private string _status = "";
    private bool _isBusy;

    public MainViewModel(AppServices services)
    {
        Services = services;
        Home = new HomeViewModel(this);
        Library = new LibraryViewModel(this);
        Settings = new SettingsViewModel(services);
        Controller = new ControllerHubViewModel(this);
        RefreshCommand = new RelayCommand(async () => await RefreshAsync(), () => !IsBusy);
        UpdateCommand = new RelayCommand(async () => await UpdateAsync(), () => UpdateAvailable && !_isUpdating);
        RefreshEntries(); // la dernière liste connue s'affiche tout de suite
    }

    public AppServices Services { get; }
    public HomeViewModel Home { get; }
    public LibraryViewModel Library { get; }
    public ControllerHubViewModel Controller { get; }
    public SettingsViewModel Settings { get; }

    // --- Mises à jour --------------------------------------------------------

    private Launcher.Integrations.UpdateInfo? _update;
    private string _updateText = "";
    private bool _isUpdating;

    public bool UpdateAvailable => _update is not null;
    public string UpdateText { get => _updateText; private set => Set(ref _updateText, value); }
    public RelayCommand UpdateCommand { get; private set; } = null!;

    /// <summary>Cherche une nouvelle version peu après le démarrage, puis toutes les 6 heures.</summary>
    public async void StartUpdateWatch()
    {
        if (Services.CheckUpdate is not { } check) return;
        await Task.Delay(TimeSpan.FromSeconds(5));
        using var timer = new PeriodicTimer(TimeSpan.FromHours(6));
        do
        {
            if (_update is null && !_isUpdating)
            {
                try
                {
                    _update = await check(CancellationToken.None);
                }
                catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
                {
                    // hors ligne : on réessaiera
                }
                if (_update is not null)
                {
                    UpdateText = "Nouvelle version disponible";
                    OnPropertyChanged(nameof(UpdateAvailable));
                    UpdateCommand.RaiseCanExecuteChanged();
                }
            }
        }
        while (await timer.WaitForNextTickAsync());
    }

    private async Task UpdateAsync()
    {
        if (_update is not { } update || Services.InstallUpdate is not { } install || _isUpdating) return;
        _isUpdating = true;
        UpdateCommand.RaiseCanExecuteChanged();
        Controller.FlushSave();
        var progress = new Progress<double>(p => UpdateText = $"Téléchargement {p * 100:F0} %");
        try
        {
            await install(update, progress); // l'appli redémarre à la fin
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or IOException or InvalidOperationException or UnauthorizedAccessException)
        {
            UpdateText = "Échec : " + ex.Message;
            _isUpdating = false;
            UpdateCommand.RaiseCanExecuteChanged();
        }
    }

    // --- Manette : nom, batterie, activation automatique ------------------

    private string _controllerLabel = "Aucune manette";
    private string _batteryText = "";
    private bool _batteryLow;
    private bool? _driverInstalled;

    /// <summary>Vrai si l'utilisateur a coupé la manette virtuelle : l'activation auto attend qu'il la rallume ou rebranche la manette.</summary>
    public bool UserStoppedController { get; set; }

    public string ControllerLabel { get => _controllerLabel; private set => Set(ref _controllerLabel, value); }
    public string BatteryText { get => _batteryText; private set { if (Set(ref _batteryText, value)) OnPropertyChanged(nameof(HasBattery)); } }
    public bool HasBattery => _batteryText.Length > 0;
    public bool BatteryLow { get => _batteryLow; private set => Set(ref _batteryLow, value); }
    public bool ControllerActive => Services.Controller.IsRunning;

    /// <summary>Surveille la manette chaque seconde (nom, batterie, activation auto). Tourne aussi fenêtre cachée.</summary>
    public async void StartControllerWatch()
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
        bool wasConnected = false;
        do
        {
            var controller = Services.Controller;
            bool connected = controller.EnsureReading();
            if (connected && !wasConnected) UserStoppedController = false; // manette rebranchée
            wasConnected = connected;

            if (connected && Settings.AutoActivateController && !controller.IsRunning && !UserStoppedController)
            {
                _driverInstalled ??= controller.IsVirtualDriverInstalled();
                if (_driverInstalled == true)
                {
                    try
                    {
                        controller.Start();
                        Status = "Manette virtuelle activée automatiquement.";
                    }
                    catch (InvalidOperationException)
                    {
                    }
                }
            }

            ControllerLabel = controller.ControllerName ?? "Aucune manette";
            if (controller.Battery is { } b)
            {
                BatteryText = b.Charging ? $"{b.Percent} % · en charge" : $"{b.Percent} %";
                BatteryLow = !b.Charging && b.Percent <= 20;
            }
            else
            {
                BatteryText = "";
                BatteryLow = false;
            }
            OnPropertyChanged(nameof(ControllerActive));
        }
        while (await timer.WaitForNextTickAsync());
    }
    public RelayCommand RefreshCommand { get; }
    public IReadOnlyList<GameViewModel> Games { get; private set; } = [];

    public object CurrentPage => _page switch
    {
        Page.Library => Library,
        Page.Controller => Controller,
        _ => Home,
    };

    public bool IsHome { get => _page == Page.Home; set { if (value) Go(Page.Home); } }
    public bool IsLibrary { get => _page == Page.Library; set { if (value) Go(Page.Library); } }
    public bool IsController { get => _page == Page.Controller; set { if (value) Go(Page.Controller); } }

    public string Status
    {
        get => _status;
        set => Set(ref _status, value);
    }

    public bool IsBusy
    {
        get => _isBusy;
        private set
        {
            if (Set(ref _isBusy, value)) RefreshCommand.RaiseCanExecuteChanged();
        }
    }

    public void Go(Page page)
    {
        if (_page == page) return;
        if (_page == Page.Controller) Controller.StopPreview();
        _page = page;
        if (page == Page.Controller) Controller.StartPreview();
        OnPropertyChanged(nameof(CurrentPage));
        OnPropertyChanged(nameof(IsHome));
        OnPropertyChanged(nameof(IsLibrary));
        OnPropertyChanged(nameof(IsController));
    }

    /// <summary>Relit les boutiques (disque) en arrière-plan puis met les écrans à jour.</summary>
    public async Task RefreshAsync()
    {
        if (IsBusy) return;
        IsBusy = true;
        Status = "Recherche des jeux installés…";
        try
        {
            var reports = await Task.Run(Services.Library.Refresh);
            RefreshEntries();
            ArtworkTask = FetchMissingArtworkAsync();
            var errors = reports.Where(r => r.Error is not null).Select(r => $"{GameViewModel.PlatformName(r.Platform)} : {r.Error}").ToList();
            var found = string.Join(" · ", reports.Where(r => r.Available && r.Error is null)
                .Select(r => $"{GameViewModel.PlatformName(r.Platform)} {r.GameCount}"));
            Status = errors.Count > 0 ? "Problème avec " + string.Join(" ; ", errors)
                : found.Length > 0 ? "Jeux trouvés : " + found
                : "Aucune boutique détectée. Ajoute un jeu à la main depuis la bibliothèque.";
        }
        finally
        {
            IsBusy = false;
        }
    }

    /// <summary>Téléchargement des images manquantes en cours (fini = toutes les tuiles à jour).</summary>
    public Task ArtworkTask { get; private set; } = Task.CompletedTask;

    private async Task FetchMissingArtworkAsync()
    {
        if (Services.Online is not { } online) return;
        var missing = Games.Where(g => g.NeedsArtwork).ToList();
        using var slots = new SemaphoreSlim(4); // 4 jeux à la fois
        var offline = false;
        await Task.WhenAll(missing.Select(async game =>
        {
            await slots.WaitAsync();
            try
            {
                if (offline) return;
                await online.FetchAsync(game.Game);
                game.ArtworkChanged();
            }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or IOException)
            {
                offline = true; // hors ligne : on réessaiera au prochain démarrage
            }
            finally
            {
                slots.Release();
            }
        }));
    }

    /// <summary>Reconstruit les tuiles à partir de la bibliothèque, en gardant les mêmes objets quand c'est possible.</summary>
    public void RefreshEntries()
    {
        var old = Games.ToDictionary(g => g.Id);
        var next = new List<GameViewModel>();
        foreach (var entry in Services.Library.Entries())
        {
            if (old.TryGetValue(entry.Game.Id, out var vm)) vm.Entry = entry;
            else vm = new GameViewModel(this, entry);
            next.Add(vm);
        }
        Games = next;
        OnPropertyChanged(nameof(Games));
        Home.Update();
        Library.Update();
        Controller.UpdateTargets();
    }

    /// <summary>Lance le jeu par sa boutique, applique son profil manette et compte le temps de jeu.</summary>
    public async void Launch(GameViewModel game)
    {
        string extra = "";
        // Premier lancement d'un jeu Steam sans profil : on reprend sa config manette Steam.
        if (Settings.AutoImportSteamProfiles && game.Platform == GamePlatform.Steam
            && !Services.Profiles.HasGameProfile(game.Id) && !Services.Profiles.WasAutoImported(game.Id))
        {
            var import = SteamProfileImport.TryImport(Services.SteamPath, game.Game);
            if (import.Profile is { } imported)
            {
                Services.Profiles.SetGameProfile(game.Id, imported);
                Services.Profiles.MarkAutoImported(game.Id);
                Controller.ReloadIfShowing(game.Id);
                game.Entry = game.Entry; // badge « profil manette »
                extra = " · réglages manette Steam repris";
            }
        }
        try
        {
            if (Services.Controller.IsRunning)
                Services.Controller.ApplyProfile(Services.Profiles.ProfileFor(game.Id));
            Services.LaunchGame(game.Game);
            Status = $"Lancement de {game.Title}…{extra}";
        }
        catch (Exception ex) when (ex is InvalidOperationException or IOException or System.ComponentModel.Win32Exception or ArgumentException)
        {
            Status = ex.Message;
            return;
        }

        var session = await Services.TrackSession(game.Game);
        if (session is { } s)
        {
            Services.Library.RecordSession(game.Id, s.Start, s.End);
            RefreshEntries();
            Status = $"{game.Title} : session de {(int)(s.End - s.Start).TotalMinutes} min enregistrée.";
        }
    }
}
