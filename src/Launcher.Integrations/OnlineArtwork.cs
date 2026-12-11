using System.Net;
using System.Text.Json;
using Launcher.Core.Games;

namespace Launcher.Integrations;

/// <summary>
/// Images pour les jeux qui n'en ont pas sur le disque (Epic, jeux ajoutés à la main, jeux Steam pas encore ouverts).
/// Cherche le jeu par son nom dans la boutique Steam (API publique, sans compte), demande à la boutique l'adresse
/// exacte de ses images (les jeux récents ont une empreinte dans le chemin), puis les télécharge une seule fois
/// dans %LOCALAPPDATA%\PCGamingLauncher\images.
/// Le nom doit correspondre exactement (accents, ® et ponctuation ignorés) : mieux vaut pas d'image qu'une fausse.
/// Un jeu absent de Steam (ex. Fortnite) garde ses initiales.
/// </summary>
public sealed class OnlineArtwork
{
    private const string AssetsHost = "https://shared.cloudflare.steamstatic.com/store_item_assets/";

    /// <summary>Anciennes adresses, essayées si la boutique ne donne rien.</summary>
    private static readonly string[] Cdns =
    [
        "https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/",
        "https://cdn.cloudflare.steamstatic.com/steam/apps/",
    ];

    /// <summary>Image voulue : nom dans la réponse de la boutique, ancien nom de fichier, fichier local.</summary>
    private static readonly (string Key, string File, string Target)[] Images =
    [
        ("library_capsule", "library_600x900.jpg", "cover.jpg"),
        ("library_hero", "library_hero.jpg", "hero.jpg"),
        ("library_logo", "logo.png", "logo.png"),
        ("header", "header.jpg", "header.jpg"),
    ];

    private readonly HttpClient _http;
    private readonly string _cacheDir;

    private readonly Func<Game, IReadOnlyDictionary<string, string>>? _storeUrls;

    /// <param name="storeUrls">Adresses d'images fournies par la boutique du jeu (ex. catalogue Epic), essayées en premier.</param>
    public OnlineArtwork(HttpClient http, string cacheDir, Func<Game, IReadOnlyDictionary<string, string>>? storeUrls = null)
    {
        _http = http;
        _cacheDir = cacheDir;
        _storeUrls = storeUrls;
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

        var store = _storeUrls?.Invoke(game) ?? new Dictionary<string, string>();
        // Steam en secours, sauf si la boutique du jeu a déjà tout fourni.
        bool storeComplete = Images.All(i => store.ContainsKey(i.Target));
        string? appId = game.Platform == GamePlatform.Steam ? game.PlatformGameId
            : storeComplete ? null : await FindSteamAppAsync(game.Title, cancel);
        var exact = appId is null ? [] : await GetAssetUrlsAsync(appId, cancel);
        var log = new List<string>
        {
            store.Count > 0 ? "images de la boutique du jeu" : "pas d'images de la boutique du jeu",
            appId is null ? "pas sur Steam (ou inutile)" : "steam " + appId,
        };
        foreach (var (key, file, target) in Images)
        {
            var urls = new List<string>();
            if (store.TryGetValue(target, out var own)) urls.Add(own);
            if (appId is not null)
            {
                if (exact.TryGetValue(key, out var url)) urls.Add(url);
                urls.AddRange(Cdns.Select(cdn => cdn + appId + "/" + file));
            }
            bool ok = urls.Count > 0 && await DownloadAsync(urls, Path.Combine(dir, target), cancel);
            log.Add($"{target} : {(ok ? "ok" : "absent")}");
        }
        await File.WriteAllLinesAsync(Path.Combine(dir, "source.txt"), log, cancel);
        return Cached(game);
    }

    /// <summary>
    /// Recherche en anglais d'abord (les boutiques affichent en général le nom anglais), puis en français :
    /// en français Steam renvoie parfois le nom traduit (« Hogwarts Legacy : L'Héritage de Poudlard »).
    /// </summary>
    private async Task<string?> FindSteamAppAsync(string title, CancellationToken cancel)
    {
        foreach (var language in new[] { "english", "french" })
        {
            var url = $"https://store.steampowered.com/api/storesearch/?l={language}&cc=FR&term=" + Uri.EscapeDataString(title);
            using var response = await _http.GetAsync(url, cancel);
            if (!response.IsSuccessStatusCode) continue;
            if (BestMatch(title, ParseSearch(await response.Content.ReadAsStringAsync(cancel))) is { } id) return id;
        }
        return null;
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

    private async Task<Dictionary<string, string>> GetAssetUrlsAsync(string appId, CancellationToken cancel)
    {
        var input = "{\"ids\":[{\"appid\":" + appId + "}],\"context\":{\"language\":\"french\",\"country_code\":\"FR\"},\"data_request\":{\"include_assets\":true}}";
        try
        {
            using var response = await _http.GetAsync(
                "https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=" + Uri.EscapeDataString(input), cancel);
            if (!response.IsSuccessStatusCode) return [];
            return ParseAssets(await response.Content.ReadAsStringAsync(cancel));
        }
        catch (HttpRequestException)
        {
            return [];
        }
    }

    /// <summary>Lit la réponse de IStoreBrowseService/GetItems : nom de l'image → adresse complète.</summary>
    public static Dictionary<string, string> ParseAssets(string json)
    {
        var urls = new Dictionary<string, string>();
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (!doc.RootElement.TryGetProperty("response", out var r) || !r.TryGetProperty("store_items", out var items)
                || items.ValueKind != JsonValueKind.Array || items.GetArrayLength() == 0) return urls;
            if (!items[0].TryGetProperty("assets", out var assets) || !assets.TryGetProperty("asset_url_format", out var fmt)) return urls;
            var format = fmt.GetString() ?? "";
            foreach (var prop in assets.EnumerateObject())
                if (prop.Value.ValueKind == JsonValueKind.String && prop.Name != "asset_url_format")
                    urls[prop.Name] = AssetsHost + format.Replace("${FILENAME}", prop.Value.GetString(), StringComparison.Ordinal);
        }
        catch (JsonException) { }
        return urls;
    }

    private async Task<bool> DownloadAsync(IEnumerable<string> urls, string target, CancellationToken cancel)
    {
        foreach (var url in urls)
        {
            try
            {
                using var response = await _http.GetAsync(url, cancel);
                if (!response.IsSuccessStatusCode) continue;
                var bytes = await response.Content.ReadAsByteArrayAsync(cancel);
                if (bytes.Length < 512) continue; // page d'erreur, pas une image
                var tmp = target + ".tmp";
                await File.WriteAllBytesAsync(tmp, bytes, cancel);
                File.Move(tmp, target, overwrite: true);
                return true;
            }
            catch (HttpRequestException)
            {
            }
        }
        return false;
    }
}
