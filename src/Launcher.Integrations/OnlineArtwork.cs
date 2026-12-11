using System.Net;
using System.Text.Json;
using Launcher.Core.Games;

namespace Launcher.Integrations;

/// <summary>
/// Images pour les jeux qui n'en ont pas sur le disque (Epic, jeux ajoutés à la main, jeux Steam pas encore ouverts).
/// Cherche le jeu par son nom dans la boutique Steam (API publique, sans compte), puis télécharge
/// jaquette, bannière et logo une seule fois dans %LOCALAPPDATA%\PCGamingLauncher\images.
/// Le nom doit correspondre exactement (accents, ® et ponctuation ignorés) : mieux vaut pas d'image qu'une fausse.
/// Un jeu absent de Steam (ex. Fortnite) garde ses initiales.
/// </summary>
public sealed class OnlineArtwork
{
    private static readonly string[] Cdns =
    [
        "https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/",
        "https://cdn.cloudflare.steamstatic.com/steam/apps/",
    ];

    private readonly HttpClient _http;
    private readonly string _cacheDir;

    public OnlineArtwork(HttpClient http, string cacheDir)
    {
        _http = http;
        _cacheDir = cacheDir;
    }

    public static string DefaultCacheDir => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PCGamingLauncher", "images");

    private string Folder(Game game) => Path.Combine(_cacheDir, string.Concat(game.Id.Select(c => char.IsLetterOrDigit(c) ? c : '_')));

    /// <summary>Images déjà téléchargées (aucun accès réseau).</summary>
    public GameArtwork Cached(Game game)
    {
        var dir = Folder(game);
        string? F(string name) => File.Exists(Path.Combine(dir, name)) ? Path.Combine(dir, name) : null;
        return new GameArtwork(F("cover.jpg"), F("hero.jpg"), F("logo.png"), F("header.jpg"));
    }

    /// <summary>Vrai si une recherche a déjà été faite (trouvée ou non) : on ne redemande pas à chaque démarrage.</summary>
    public bool AlreadyTried(Game game) => File.Exists(Path.Combine(Folder(game), "source.txt"));

    public async Task<GameArtwork> FetchAsync(Game game, CancellationToken cancel = default)
    {
        if (AlreadyTried(game)) return Cached(game);
        var dir = Folder(game);
        Directory.CreateDirectory(dir);

        string? appId = game.Platform == GamePlatform.Steam ? game.PlatformGameId : await FindSteamAppAsync(game.Title, cancel);
        if (appId is not null)
        {
            await DownloadAsync(appId, "library_600x900.jpg", Path.Combine(dir, "cover.jpg"), cancel);
            await DownloadAsync(appId, "library_hero.jpg", Path.Combine(dir, "hero.jpg"), cancel);
            await DownloadAsync(appId, "logo.png", Path.Combine(dir, "logo.png"), cancel);
            await DownloadAsync(appId, "header.jpg", Path.Combine(dir, "header.jpg"), cancel);
        }
        await File.WriteAllTextAsync(Path.Combine(dir, "source.txt"), appId is null ? "introuvable" : "steam " + appId, cancel);
        return Cached(game);
    }

    private async Task<string?> FindSteamAppAsync(string title, CancellationToken cancel)
    {
        var url = "https://store.steampowered.com/api/storesearch/?l=french&cc=FR&term=" + Uri.EscapeDataString(title);
        using var response = await _http.GetAsync(url, cancel);
        if (!response.IsSuccessStatusCode) return null;
        var json = await response.Content.ReadAsStringAsync(cancel);
        return BestMatch(title, ParseSearch(json));
    }

    public static IReadOnlyList<(string Id, string Name)> ParseSearch(string json)
    {
        var results = new List<(string, string)>();
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (!doc.RootElement.TryGetProperty("items", out var items) || items.ValueKind != JsonValueKind.Array) return results;
            foreach (var item in items.EnumerateArray())
            {
                if (item.TryGetProperty("type", out var t) && t.GetString() != "app") continue;
                if (!item.TryGetProperty("id", out var id) || !item.TryGetProperty("name", out var name)) continue;
                results.Add((id.ToString(), name.GetString() ?? ""));
            }
        }
        catch (JsonException) { }
        return results;
    }

    /// <summary>Le résultat dont le nom est identique une fois normalisé, sinon rien.</summary>
    public static string? BestMatch(string title, IEnumerable<(string Id, string Name)> results)
    {
        var wanted = Game.Normalize(title);
        return results.FirstOrDefault(r => Game.Normalize(r.Name) == wanted).Id;
    }

    private async Task DownloadAsync(string appId, string file, string target, CancellationToken cancel)
    {
        foreach (var cdn in Cdns)
        {
            try
            {
                using var response = await _http.GetAsync(cdn + appId + "/" + file, cancel);
                if (response.StatusCode == HttpStatusCode.NotFound) continue;
                if (!response.IsSuccessStatusCode) continue;
                var bytes = await response.Content.ReadAsByteArrayAsync(cancel);
                if (bytes.Length < 512) continue; // page d'erreur, pas une image
                var tmp = target + ".tmp";
                await File.WriteAllBytesAsync(tmp, bytes, cancel);
                File.Move(tmp, target, overwrite: true);
                return;
            }
            catch (HttpRequestException)
            {
            }
        }
    }
}
