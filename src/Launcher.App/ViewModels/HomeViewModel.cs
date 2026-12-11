using Launcher.Core.Mvvm;

namespace Launcher.App.ViewModels;

/// <summary>Accueil : reprendre le dernier jeu, jeux récents, favoris.</summary>
public sealed class HomeViewModel : ObservableObject
{
    private readonly MainViewModel _main;

    public HomeViewModel(MainViewModel main) => _main = main;

    public GameViewModel? Featured { get; private set; }
    public IReadOnlyList<GameViewModel> Recent { get; private set; } = [];
    public IReadOnlyList<GameViewModel> Favorites { get; private set; } = [];
    public bool HasFeatured => Featured is not null;
    public bool HasFavorites => Favorites.Count > 0;
    public bool IsEmpty => _main.Games.Count == 0;
    public string Summary { get; private set; } = "";

    public void Update()
    {
        var games = _main.Games;
        var installed = games.Where(g => g.IsInstalled).ToList();
        Featured = installed.OrderByDescending(g => g.Entry.LastPlayed ?? DateTimeOffset.MinValue).FirstOrDefault();
        Recent = games.Where(g => g != Featured && g.Entry.LastPlayed is not null)
            .OrderByDescending(g => g.Entry.LastPlayed).Take(8).ToList();
        if (Recent.Count == 0) Recent = installed.Where(g => g != Featured).Take(8).ToList();
        Favorites = games.Where(g => g.IsFavorite).OrderBy(g => g.Title, StringComparer.CurrentCultureIgnoreCase).ToList();
        Summary = games.Count == 0 ? "" : $"{games.Count} jeu{(games.Count > 1 ? "x" : "")} · {installed.Count} installé{(installed.Count > 1 ? "s" : "")}";
        OnPropertyChanged(string.Empty);
    }
}
