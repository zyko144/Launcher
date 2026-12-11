using System.Text.Json;
using System.Text.Json.Serialization;

namespace Launcher.Core.Games;

/// <summary>Une boutique qu'on sait lire. Chaque scanner est indépendant : s'il échoue, les autres continuent.</summary>
public interface IStoreScanner
{
    GamePlatform Platform { get; }

    /// <summary>La boutique semble installée sur ce PC.</summary>
    bool IsAvailable { get; }

    IReadOnlyList<Game> Scan();
}

/// <summary>Résultat d'une boutique lors d'une analyse : jeux trouvés, ou erreur lisible.</summary>
public sealed record ScanReport(GamePlatform Platform, bool Available, int GameCount, string? Error);

/// <summary>
/// Bibliothèque : regroupe les boutiques, garde les données du joueur (favoris, temps de jeu, jeux ajoutés à la main)
/// dans un fichier JSON local, et ne supprime jamais rien sur le disque.
/// </summary>
public sealed class LibraryService
{
    private static readonly JsonSerializerOptions Json = new()
    {
        WriteIndented = true,
        Converters = { new JsonStringEnumConverter() },
    };

    private readonly IReadOnlyList<IStoreScanner> _scanners;
    private readonly string _dataFile;
    private readonly object _gate = new();
    private Dictionary<string, Game> _games = new();
    private LibraryData _data = new();

    public LibraryService(IEnumerable<IStoreScanner> scanners, string dataFile)
    {
        _scanners = scanners.ToList();
        _dataFile = dataFile;
        Load();
    }

    public static string DefaultDataFile => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PCGamingLauncher", "library.json");

    public event EventHandler? Changed;

    public IReadOnlyList<ScanReport> LastScan { get; private set; } = [];

    /// <summary>Relit toutes les boutiques. Les jeux ajoutés à la main restent toujours.</summary>
    public IReadOnlyList<ScanReport> Refresh()
    {
        var games = new Dictionary<string, Game>();
        var reports = new List<ScanReport>();
        foreach (var scanner in _scanners)
        {
            try
            {
                if (!scanner.IsAvailable)
                {
                    reports.Add(new ScanReport(scanner.Platform, false, 0, null));
                    continue;
                }
                var found = scanner.Scan();
                foreach (var g in found) games[g.Id] = g;
                reports.Add(new ScanReport(scanner.Platform, true, found.Count, null));
            }
            catch (Exception ex)
            {
                reports.Add(new ScanReport(scanner.Platform, true, 0, ex.Message));
            }
        }

        lock (_gate)
        {
            foreach (var manual in _data.ManualGames) games[manual.Id] = manual;
            foreach (var g in games.Values)
                if (!_data.Users.ContainsKey(g.Id)) _data.Users[g.Id] = new UserGameData();
            _data.LastKnownGames = games.Values.OrderBy(g => g.Title, StringComparer.CurrentCultureIgnoreCase).ToList();
            _games = games;
            Save();
        }
        LastScan = reports;
        Changed?.Invoke(this, EventArgs.Empty);
        return reports;
    }

    /// <summary>Tous les jeux visibles, sans doublon : un même titre sur deux boutiques garde la version installée.</summary>
    public IReadOnlyList<LibraryEntry> Entries()
    {
        lock (_gate)
        {
            return _games.Values
                .Select(g => new LibraryEntry(g, _data.Users.GetValueOrDefault(g.Id) ?? new UserGameData()))
                .Where(e => !e.User.IsHidden)
                .GroupBy(e => e.Game.NormalizedTitle)
                .Select(grp => grp.OrderByDescending(e => e.Game.IsInstalled).ThenByDescending(e => e.LastPlayed).First())
                .OrderBy(e => e.DisplayTitle, StringComparer.CurrentCultureIgnoreCase)
                .ToList();
        }
    }

    /// <summary>Jeux présents sur plusieurs boutiques (pour l'afficher au joueur).</summary>
    public IReadOnlyList<IReadOnlyList<Game>> Duplicates()
    {
        lock (_gate)
        {
            return _games.Values.GroupBy(g => g.NormalizedTitle).Where(g => g.Count() > 1)
                .Select(g => (IReadOnlyList<Game>)g.ToList()).ToList();
        }
    }

    public void SetFavorite(string gameId, bool favorite) =>
        UpdateUser(gameId, u => u with { IsFavorite = favorite });

    public void SetHidden(string gameId, bool hidden) =>
        UpdateUser(gameId, u => u with { IsHidden = hidden });

    public void RenameGame(string gameId, string? customTitle) =>
        UpdateUser(gameId, u => u with { CustomTitle = string.IsNullOrWhiteSpace(customTitle) ? null : customTitle.Trim() });

    /// <summary>Enregistre une session de jeu suivie par le launcher.</summary>
    public void RecordSession(string gameId, DateTimeOffset start, DateTimeOffset end)
    {
        if (end <= start) return;
        UpdateUser(gameId, u => u with
        {
            PlaytimeSeconds = u.PlaytimeSeconds + (long)(end - start).TotalSeconds,
            LastPlayed = end,
        });
    }

    /// <summary>Ajoute un exécutable à la main. Vérifie qu'il existe ; ne le copie ni ne le modifie.</summary>
    public Game AddManualGame(string exePath, string? title = null)
    {
        if (!File.Exists(exePath)) throw new FileNotFoundException("Exécutable introuvable.", exePath);
        var full = Path.GetFullPath(exePath);
        var id = Game.MakeId(GamePlatform.Manual, Convert.ToHexString(System.Security.Cryptography.SHA1.HashData(
            System.Text.Encoding.UTF8.GetBytes(full.ToLowerInvariant())))[..12]);
        var game = new Game
        {
            Id = id,
            Title = string.IsNullOrWhiteSpace(title) ? Path.GetFileNameWithoutExtension(full) : title.Trim(),
            Platform = GamePlatform.Manual,
            PlatformGameId = full,
            IsInstalled = true,
            InstallPath = Path.GetDirectoryName(full),
            LaunchTarget = full,
        };
        lock (_gate)
        {
            _data.ManualGames.RemoveAll(g => g.Id == id);
            _data.ManualGames.Add(game);
            _games[id] = game;
            if (!_data.Users.ContainsKey(id)) _data.Users[id] = new UserGameData();
            Save();
        }
        Changed?.Invoke(this, EventArgs.Empty);
        return game;
    }

    /// <summary>Retire un jeu ajouté à la main de la liste (le fichier du jeu n'est pas touché).</summary>
    public void RemoveManualGame(string gameId)
    {
        lock (_gate)
        {
            _data.ManualGames.RemoveAll(g => g.Id == gameId);
            _games.Remove(gameId);
            Save();
        }
        Changed?.Invoke(this, EventArgs.Empty);
    }

    private void UpdateUser(string gameId, Func<UserGameData, UserGameData> change)
    {
        lock (_gate)
        {
            var current = _data.Users.GetValueOrDefault(gameId) ?? new UserGameData();
            _data.Users[gameId] = change(current);
            Save();
        }
        Changed?.Invoke(this, EventArgs.Empty);
    }

    private void Load()
    {
        try
        {
            if (!File.Exists(_dataFile)) return;
            _data = JsonSerializer.Deserialize<LibraryData>(File.ReadAllText(_dataFile), Json) ?? new LibraryData();
            // Affiche tout de suite la dernière liste connue, avant la prochaine analyse des boutiques.
            _games = _data.LastKnownGames.Concat(_data.ManualGames).GroupBy(g => g.Id).ToDictionary(g => g.Key, g => g.Last());
        }
        catch (JsonException)
        {
            // Fichier abîmé : on le garde de côté plutôt que de l'écraser.
            File.Copy(_dataFile, _dataFile + ".corrompu-" + DateTime.Now.ToString("yyyyMMdd-HHmmss"), overwrite: false);
            _data = new LibraryData();
        }
    }

    private void Save()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(_dataFile)!);
        var tmp = _dataFile + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(_data, Json));
        File.Move(tmp, _dataFile, overwrite: true); // écriture atomique : pas de fichier à moitié écrit
    }

    private sealed class LibraryData
    {
        public int Version { get; set; } = 1;
        public Dictionary<string, UserGameData> Users { get; set; } = new();
        public List<Game> ManualGames { get; set; } = new();
        public List<Game> LastKnownGames { get; set; } = new();
    }
}
