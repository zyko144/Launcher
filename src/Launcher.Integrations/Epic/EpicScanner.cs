using System.Text.Json;
using Launcher.Core.Games;

namespace Launcher.Integrations.Epic;

/// <summary>
/// Jeux Epic installés, lus dans les manifests locaux du launcher Epic
/// (C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests\*.item, du JSON).
/// Epic n'a pas d'API publique pour la bibliothèque complète : seuls les jeux installés sont vus.
/// Lancement par com.epicgames.launcher://apps/…?action=launch, géré par le launcher Epic.
/// </summary>
public sealed class EpicScanner : IStoreScanner
{
    public const string DefaultManifestsPath = @"C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests";

    private readonly string _manifestsPath;

    public EpicScanner(string? manifestsPath = null) => _manifestsPath = manifestsPath ?? DefaultManifestsPath;

    public GamePlatform Platform => GamePlatform.Epic;

    public bool IsAvailable => Directory.Exists(_manifestsPath);

    public IReadOnlyList<Game> Scan()
    {
        var games = new List<Game>();
        foreach (var file in Directory.EnumerateFiles(_manifestsPath, "*.item"))
        {
            var game = ReadManifest(File.ReadAllText(file));
            if (game is not null) games.Add(game);
        }
        return games;
    }

    public static Game? ReadManifest(string json)
    {
        JsonElement root;
        try { root = JsonDocument.Parse(json).RootElement; }
        catch (JsonException) { return null; }

        string? Str(string name) => root.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
        bool Bool(string name) => root.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.True;

        var appName = Str("AppName");
        var title = Str("DisplayName");
        if (string.IsNullOrEmpty(appName) || string.IsNullOrEmpty(title)) return null;

        // Les DLC ont leur propre manifest : on ne garde que le jeu principal.
        var main = Str("MainGameAppName");
        if (!string.IsNullOrEmpty(main) && !string.Equals(main, appName, StringComparison.OrdinalIgnoreCase)) return null;

        var ns = Str("CatalogNamespace");
        var item = Str("CatalogItemId");
        var launchId = ns is not null && item is not null ? $"{ns}%3A{item}%3A{appName}" : appName;
        long? size = root.TryGetProperty("InstallSize", out var sz) && sz.TryGetInt64(out var bytes) ? bytes : null;

        return new Game
        {
            Id = Game.MakeId(GamePlatform.Epic, appName),
            Title = title,
            Platform = GamePlatform.Epic,
            PlatformGameId = appName,
            IsInstalled = !Bool("bIsIncompleteInstall"),
            InstallPath = Str("InstallLocation"),
            LaunchTarget = $"com.epicgames.launcher://apps/{launchId}?action=launch&silent=true",
            SizeOnDiskBytes = size,
        };
    }
}
