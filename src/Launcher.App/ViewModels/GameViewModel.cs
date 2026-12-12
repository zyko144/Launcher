using System.Globalization;
using Launcher.Core.Games;
using Launcher.Core.Mvvm;

namespace Launcher.App.ViewModels;

/// <summary>Une tuile de jeu (accueil, bibliothèque).</summary>
public sealed class GameViewModel : ObservableObject
{
    private readonly MainViewModel _main;
    private LibraryEntry _entry;
    private GameArtwork? _artwork;

    public GameViewModel(MainViewModel main, LibraryEntry entry)
    {
        _main = main;
        _entry = entry;
        SearchKey = Game.Normalize(entry.DisplayTitle);
        PlayCommand = new RelayCommand(() => _main.Launch(this), () => IsInstalled);
        ToggleFavoriteCommand = new RelayCommand(() => IsFavorite = !IsFavorite);
    }

    /// <summary>Titre normalisé, calculé une fois (la recherche le compare à chaque frappe).</summary>
    public string SearchKey { get; private set; } = "";

    public LibraryEntry Entry
    {
        get => _entry;
        set
        {
            _entry = value;
            SearchKey = Game.Normalize(value.DisplayTitle);
            OnPropertyChanged(string.Empty); // tout peut avoir changé
            PlayCommand.RaiseCanExecuteChanged();
        }
    }

    public Game Game => _entry.Game;
    public string Id => _entry.Game.Id;
    public string Title => _entry.DisplayTitle;
    public GamePlatform Platform => _entry.Game.Platform;
    public string PlatformLabel => PlatformName(Platform);
    public bool IsInstalled => _entry.Game.IsInstalled;
    public string ActionLabel => IsInstalled ? "Jouer" : "Non installé";

    public bool IsFavorite
    {
        get => _entry.User.IsFavorite;
        set
        {
            if (value == IsFavorite) return;
            _main.Services.Library.SetFavorite(Id, value);
            _main.RefreshEntries();
        }
    }

    private GameArtwork Artwork => _artwork ??= FindArtwork();

    private GameArtwork FindArtwork()
    {
        var local = _main.Services.Artwork.TryGetValue(Platform, out var provider) ? SafeFind(provider) : GameArtwork.None;
        if (local.Cover is not null || _main.Services.Online is not { } online) return local;
        var web = online.Cached(Game);
        return new GameArtwork(local.Cover ?? web.Cover, local.Hero ?? web.Hero, local.Logo ?? web.Logo, local.Header ?? web.Header);
    }

    /// <summary>Sans jaquette sur le disque : à chercher en ligne.</summary>
    public bool NeedsArtwork => Artwork.Cover is null && _main.Services.Online is { } o && !o.AlreadyTried(Game);

    /// <summary>Appelé quand des images viennent d'être téléchargées.</summary>
    public void ArtworkChanged()
    {
        _artwork = null;
        OnPropertyChanged(nameof(CoverPath));
        OnPropertyChanged(nameof(HeroPath));
        OnPropertyChanged(nameof(LogoPath));
        OnPropertyChanged(nameof(HasCover));
    }

    public string? CoverPath => Artwork.Cover;
    public string? HeroPath => Artwork.Hero ?? Artwork.Header;
    public string? LogoPath => Artwork.Logo;
    public bool HasCover => CoverPath is not null;

    /// <summary>Initiales affichées quand il n'y a pas de jaquette.</summary>
    public string Initials => string.Concat(Title.Split(' ', StringSplitOptions.RemoveEmptyEntries)
        .Where(w => char.IsLetterOrDigit(w[0])).Take(2).Select(w => char.ToUpperInvariant(w[0])));

    public bool HasControllerProfile => _main.Services.Profiles.HasGameProfile(Id);

    public string PlaytimeText
    {
        get
        {
            var t = TimeSpan.FromSeconds(_entry.User.PlaytimeSeconds);
            if (t.TotalMinutes < 1) return "Pas encore joué ici";
            return t.TotalHours < 1 ? $"{t.Minutes} min" : $"{(int)t.TotalHours} h {t.Minutes:00}";
        }
    }

    public string LastPlayedText => _entry.LastPlayed is { } d ? RelativeDay(d) : "Jamais lancé";

    public RelayCommand PlayCommand { get; }
    public RelayCommand ToggleFavoriteCommand { get; }

    public static string PlatformName(GamePlatform p) => p switch
    {
        GamePlatform.Steam => "Steam",
        GamePlatform.Epic => "Epic Games",
        GamePlatform.Gog => "GOG",
        GamePlatform.Ubisoft => "Ubisoft Connect",
        GamePlatform.Ea => "EA app",
        GamePlatform.BattleNet => "Battle.net",
        GamePlatform.Xbox => "Xbox",
        _ => "Ajouté à la main",
    };

    public static string RelativeDay(DateTimeOffset when, DateTimeOffset? now = null)
    {
        var today = (now ?? DateTimeOffset.Now).LocalDateTime.Date;
        var days = (today - when.LocalDateTime.Date).Days;
        return days switch
        {
            <= 0 => "Aujourd'hui",
            1 => "Hier",
            < 7 => $"Il y a {days} jours",
            _ => when.LocalDateTime.ToString("d MMM yyyy", CultureInfo.GetCultureInfo("fr-FR")),
        };
    }

    private GameArtwork SafeFind(IArtworkProvider provider)
    {
        try { return provider.Find(Game); }
        catch (IOException) { return GameArtwork.None; }
        catch (UnauthorizedAccessException) { return GameArtwork.None; }
    }
}
