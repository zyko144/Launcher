using System.Text;
using System.Text.Json;
using Launcher.Core.Games;

namespace Launcher.Integrations.Epic;

/// <summary>
/// Images des jeux Epic d'après le catalogue que le launcher Epic garde sur le disque
/// (Data\Catalog\catcache.bin : du JSON encodé en base64, avec les « keyImages » de chaque jeu).
/// Sert surtout aux exclusivités Epic (Fortnite, Alan Wake 2…), absentes de Steam.
/// Format pris sur les outils libres qui le lisent ; pas encore vérifié sur un fichier réel.
/// </summary>
public sealed class EpicCatalog
{
    public const string DefaultPath = @"C:\ProgramData\Epic\EpicGamesLauncher\Data\Catalog\catcache.bin";

    private readonly Dictionary<string, Dictionary<string, string>> _byAppName = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, Dictionary<string, string>> _byTitle = new(StringComparer.Ordinal);

    private EpicCatalog() { }

    public static EpicCatalog Load(string path = DefaultPath)
    {
        try
        {
            return File.Exists(path) ? Parse(File.ReadAllText(path)) : new EpicCatalog();
        }
        catch (IOException)
        {
            return new EpicCatalog();
        }
        catch (UnauthorizedAccessException)
        {
            return new EpicCatalog();
        }
    }

    public static EpicCatalog Parse(string content)
    {
        var catalog = new EpicCatalog();
        string json;
        try { json = Encoding.UTF8.GetString(Convert.FromBase64String(content.Trim())); }
        catch (FormatException) { json = content; } // déjà du JSON
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Array) return catalog;
            foreach (var item in doc.RootElement.EnumerateArray())
            {
                var images = new Dictionary<string, string>();
                if (item.TryGetProperty("keyImages", out var keys) && keys.ValueKind == JsonValueKind.Array)
                    foreach (var k in keys.EnumerateArray())
                        if (k.TryGetProperty("type", out var t) && k.TryGetProperty("url", out var u) && t.GetString() is { } type && u.GetString() is { } url)
                            images.TryAdd(type, url);
                if (images.Count == 0) continue;
                var files = new Dictionary<string, string>();
                void Pick(string target, params string[] types)
                {
                    foreach (var type in types)
                        if (images.TryGetValue(type, out var url)) { files[target] = url; return; }
                }
                Pick("cover.jpg", "DieselGameBoxTall", "OfferImageTall", "Thumbnail");
                Pick("hero.jpg", "DieselStoreFrontWide", "DieselGameBox", "OfferImageWide");
                Pick("logo.png", "DieselGameBoxLogo");
                Pick("header.jpg", "DieselGameBox", "OfferImageWide");

                if (item.TryGetProperty("releaseInfo", out var releases) && releases.ValueKind == JsonValueKind.Array)
                    foreach (var r in releases.EnumerateArray())
                        if (r.TryGetProperty("appId", out var a) && a.GetString() is { Length: > 0 } appId)
                            catalog._byAppName.TryAdd(appId, files);
                if (item.TryGetProperty("title", out var title) && title.GetString() is { } name)
                    catalog._byTitle.TryAdd(Game.Normalize(name), files);
            }
        }
        catch (JsonException) { }
        return catalog;
    }

    /// <summary>Adresses des images d'un jeu Epic, par nom de fichier local (cover.jpg, hero.jpg, logo.png, header.jpg).</summary>
    public IReadOnlyDictionary<string, string> UrlsFor(Game game)
    {
        if (game.Platform != GamePlatform.Epic) return new Dictionary<string, string>();
        if (_byAppName.TryGetValue(game.PlatformGameId, out var byId)) return byId;
        return _byTitle.TryGetValue(Game.Normalize(game.Title), out var byTitle) ? byTitle : new Dictionary<string, string>();
    }
}
