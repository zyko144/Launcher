using System.Globalization;
using Launcher.Core.Games;
using Launcher.Core.Vdf;

namespace Launcher.Integrations.Steam;

/// <summary>
/// Jeux Steam installés, lus dans les fichiers du client (rien n'est demandé à Internet) :
/// steamapps\libraryfolders.vdf donne les bibliothèques, puis chaque appmanifest_&lt;id&gt;.acf décrit un jeu.
/// Lancement par l'adresse steam://rungameid/&lt;id&gt;, que Steam gère lui-même.
/// </summary>
public sealed class SteamScanner : IStoreScanner
{
    /// <summary>Outils installés par Steam qui ne sont pas des jeux.</summary>
    private static readonly HashSet<string> NotGames =
    [
        "228980",  // Steamworks Common Redistributables
        "1070560", // Steam Linux Runtime
        "1391110", // Steam Linux Runtime - Soldier
        "1628350", // Steam Linux Runtime - Sniper
    ];

    private readonly string _steamPath;

    public SteamScanner(string? steamPath = null) => _steamPath = steamPath ?? FindSteamPath();

    public GamePlatform Platform => GamePlatform.Steam;

    public bool IsAvailable => File.Exists(Path.Combine(_steamPath, "steamapps", "libraryfolders.vdf"));

    public IReadOnlyList<Game> Scan()
    {
        var games = new Dictionary<string, Game>();
        foreach (var library in LibraryPaths())
        {
            var steamapps = Path.Combine(library, "steamapps");
            if (!Directory.Exists(steamapps)) continue; // disque débranché : on passe
            foreach (var manifest in Directory.EnumerateFiles(steamapps, "appmanifest_*.acf"))
            {
                var game = ReadManifest(manifest, steamapps);
                if (game is not null) games[game.Id] = game;
            }
        }
        return games.Values.ToList();
    }

    /// <summary>Dossiers de bibliothèque Steam (le dossier principal + ceux d'autres disques).</summary>
    public IReadOnlyList<string> LibraryPaths()
    {
        var paths = new List<string> { _steamPath };
        var file = Path.Combine(_steamPath, "steamapps", "libraryfolders.vdf");
        if (File.Exists(file))
        {
            var root = KeyValues.Parse(File.ReadAllText(file)).Child("libraryfolders");
            if (root is not null)
                foreach (var lib in root.Children.Where(c => c.IsBlock))
                    if (lib.Get("path") is { Length: > 0 } p) paths.Add(p);
        }
        return paths.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
    }

    public static Game? ReadManifest(string manifestPath, string steamappsDir)
    {
        KvNode? state;
        try { state = KeyValues.Parse(File.ReadAllText(manifestPath)).Child("AppState"); }
        catch (FormatException) { return null; } // fichier en cours d'écriture par Steam
        if (state is null) return null;

        var appId = state.Get("appid");
        var name = state.Get("name");
        if (string.IsNullOrEmpty(appId) || string.IsNullOrEmpty(name) || NotGames.Contains(appId)) return null;
        if (name.StartsWith("Proton", StringComparison.OrdinalIgnoreCase) || name.StartsWith("Steamworks", StringComparison.OrdinalIgnoreCase))
            return null;

        // StateFlags : bit 4 (valeur 4) = entièrement installé. Une installation en cours n'a pas ce bit.
        _ = int.TryParse(state.Get("StateFlags"), NumberStyles.Integer, CultureInfo.InvariantCulture, out var flags);
        var installDir = state.Get("installdir");
        var installPath = installDir is null ? null : Path.Combine(steamappsDir, "common", installDir);

        DateTimeOffset? lastPlayed = null;
        if (long.TryParse(state.Get("LastPlayed"), NumberStyles.Integer, CultureInfo.InvariantCulture, out var unix) && unix > 0)
            lastPlayed = DateTimeOffset.FromUnixTimeSeconds(unix);
        long? size = long.TryParse(state.Get("SizeOnDisk"), NumberStyles.Integer, CultureInfo.InvariantCulture, out var s) ? s : null;

        return new Game
        {
            Id = Game.MakeId(GamePlatform.Steam, appId),
            Title = name,
            Platform = GamePlatform.Steam,
            PlatformGameId = appId,
            IsInstalled = (flags & 4) != 0,
            InstallPath = installPath,
            LaunchTarget = $"steam://rungameid/{appId}",
            SizeOnDiskBytes = size,
            LastPlayedByStore = lastPlayed,
        };
    }

    /// <summary>Dossier de Steam (registre Windows, sinon l'emplacement par défaut).</summary>
    public static string FindSteamPath()
    {
        if (OperatingSystem.IsWindows())
        {
            try
            {
                using var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam");
                if (key?.GetValue("SteamPath") is string p && Directory.Exists(p)) return p.Replace('/', '\\');
            }
            catch (System.Security.SecurityException) { }
        }
        return @"C:\Program Files (x86)\Steam";
    }
}
