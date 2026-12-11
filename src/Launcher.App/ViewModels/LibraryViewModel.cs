using Launcher.Core.Games;
using Launcher.Core.Mvvm;

namespace Launcher.App.ViewModels;

/// <summary>Un filtre de boutique (« Tous », « Steam », …) avec le nombre de jeux.</summary>
public sealed class PlatformFilter : ObservableObject
{
    private readonly LibraryViewModel _owner;
    private bool _isSelected;

    public PlatformFilter(LibraryViewModel owner, GamePlatform? platform, string label, int count)
    {
        _owner = owner;
        Platform = platform;
        Label = label;
        Count = count;
    }

    public GamePlatform? Platform { get; }
    public string Label { get; }
    public int Count { get; }

    public bool IsSelected
    {
        get => _isSelected;
        set
        {
            if (Set(ref _isSelected, value) && value) _owner.Select(this);
        }
    }

    /// <summary>Change la sélection sans relancer le filtrage.</summary>
    internal void SetQuietly(bool selected) => Set(ref _isSelected, selected, nameof(IsSelected));
}

/// <summary>Bibliothèque : recherche, filtres par boutique, tri, ajout d'un jeu à la main.</summary>
public sealed class LibraryViewModel : ObservableObject
{
    private readonly MainViewModel _main;
    private string _search = "";
    private bool _installedOnly;
    private Option<string> _sort;
    private GamePlatform? _platform;

    public LibraryViewModel(MainViewModel main)
    {
        _main = main;
        _sort = SortOptions[0];
        AddGameCommand = new RelayCommand(AddGame);
    }

    public IReadOnlyList<Option<string>> SortOptions { get; } =
    [
        new("recent", "Joués récemment"),
        new("az", "Nom (A → Z)"),
        new("time", "Temps de jeu"),
    ];

    public IReadOnlyList<PlatformFilter> Filters { get; private set; } = [];
    public IReadOnlyList<GameViewModel> Visible { get; private set; } = [];
    public string CountText => $"{Visible.Count} jeu{(Visible.Count > 1 ? "x" : "")}";
    public bool IsEmpty => Visible.Count == 0;
    public RelayCommand AddGameCommand { get; }

    public string Search
    {
        get => _search;
        set { if (Set(ref _search, value ?? "")) Apply(); }
    }

    public bool InstalledOnly
    {
        get => _installedOnly;
        set { if (Set(ref _installedOnly, value)) Apply(); }
    }

    public Option<string> Sort
    {
        get => _sort;
        set { if (value is not null && Set(ref _sort, value)) Apply(); }
    }

    internal void Select(PlatformFilter chosen)
    {
        foreach (var f in Filters) if (f != chosen) f.SetQuietly(false);
        _platform = chosen.Platform;
        Apply();
    }

    public void Update()
    {
        var games = _main.Games;
        var filters = new List<PlatformFilter> { new(this, null, "Tous", games.Count) };
        foreach (var group in games.GroupBy(g => g.Platform).OrderBy(g => g.Key))
            filters.Add(new PlatformFilter(this, group.Key, GameViewModel.PlatformName(group.Key), group.Count()));
        var selected = filters.FirstOrDefault(f => f.Platform == _platform) ?? filters[0];
        _platform = selected.Platform;
        selected.SetQuietly(true);
        Filters = filters;
        OnPropertyChanged(nameof(Filters));
        Apply();
    }

    private void Apply()
    {
        IEnumerable<GameViewModel> q = _main.Games;
        if (_platform is { } p) q = q.Where(g => g.Platform == p);
        if (_installedOnly) q = q.Where(g => g.IsInstalled);
        var search = Game.Normalize(_search);
        if (search.Length > 0) q = q.Where(g => Game.Normalize(g.Title).Contains(search, StringComparison.Ordinal));
        q = _sort.Value switch
        {
            "az" => q.OrderBy(g => g.Title, StringComparer.CurrentCultureIgnoreCase),
            "time" => q.OrderByDescending(g => g.Entry.User.PlaytimeSeconds).ThenBy(g => g.Title, StringComparer.CurrentCultureIgnoreCase),
            _ => q.OrderByDescending(g => g.Entry.LastPlayed ?? DateTimeOffset.MinValue).ThenBy(g => g.Title, StringComparer.CurrentCultureIgnoreCase),
        };
        Visible = q.ToList();
        OnPropertyChanged(nameof(Visible));
        OnPropertyChanged(nameof(CountText));
        OnPropertyChanged(nameof(IsEmpty));
    }

    private void AddGame()
    {
        var exe = _main.Services.PickExecutable();
        if (exe is null) return;
        try
        {
            _main.Services.Library.AddManualGame(exe);
            _main.RefreshEntries();
            _main.Status = $"« {Path.GetFileNameWithoutExtension(exe)} » ajouté à la bibliothèque.";
        }
        catch (Exception ex) when (ex is IOException or ArgumentException or UnauthorizedAccessException)
        {
            _main.Status = ex.Message;
        }
    }
}
