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
        Controller = new ControllerHubViewModel(this);
        RefreshCommand = new RelayCommand(async () => await RefreshAsync(), () => !IsBusy);
        RefreshEntries(); // la dernière liste connue s'affiche tout de suite
    }

    public AppServices Services { get; }
    public HomeViewModel Home { get; }
    public LibraryViewModel Library { get; }
    public ControllerHubViewModel Controller { get; }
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
        try
        {
            if (Services.Controller.IsRunning)
                Services.Controller.ApplyProfile(Services.Profiles.ProfileFor(game.Id));
            Services.LaunchGame(game.Game);
            Status = $"Lancement de {game.Title}…";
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
