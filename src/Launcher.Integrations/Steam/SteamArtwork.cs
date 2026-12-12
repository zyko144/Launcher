using Launcher.Core.Games;

namespace Launcher.Integrations.Steam;

/// <summary>
/// Images que Steam a déjà téléchargées (appcache\librarycache), donc rien à télécharger :
/// - format récent : librarycache\&lt;appid&gt;\&lt;empreinte&gt;\library_capsule.jpg, library_hero.jpg, logo.png, library_header.jpg ;
/// - ancien format : librarycache\&lt;appid&gt;_library_600x900.jpg, _library_hero.jpg, _logo.png, _header.jpg.
/// Le dossier est parcouru une seule fois puis indexé (au lieu d'une recherche disque par jeu).
/// </summary>
public sealed class SteamArtwork : IArtworkProvider
{
    private readonly string _cache;
    private readonly object _gate = new();
    private Dictionary<string, List<string>>? _index;

    public SteamArtwork(string steamPath) => _cache = Path.Combine(steamPath, "appcache", "librarycache");

    public GamePlatform Platform => GamePlatform.Steam;

    /// <summary>Oublie l'index (Steam a pu télécharger de nouvelles images).</summary>
    public void Invalidate()
    {
        lock (_gate) _index = null;
    }

    public GameArtwork Find(Game game)
    {
        var id = game.PlatformGameId;
        if (!Index().TryGetValue(id, out var files)) return GameArtwork.None;

        string? Pick(params string[] names)
        {
            foreach (var name in names)
            {
                var hit = files.Where(f => string.Equals(Path.GetFileName(f), name, StringComparison.OrdinalIgnoreCase)
                                        || string.Equals(Path.GetFileName(f), id + "_" + name, StringComparison.OrdinalIgnoreCase))
                    .OrderByDescending(File.GetLastWriteTimeUtc).FirstOrDefault();
                if (hit is not null) return hit;
            }
            return null;
        }

        return new GameArtwork(
            Cover: Pick("library_capsule.jpg", "library_600x900.jpg"),
            Hero: Pick("library_hero.jpg"),
            Logo: Pick("logo.png"),
            Header: Pick("library_header.jpg", "header.jpg"));
    }

    private Dictionary<string, List<string>> Index()
    {
        lock (_gate)
        {
            if (_index is not null) return _index;
            var index = new Dictionary<string, List<string>>(StringComparer.Ordinal);
            if (Directory.Exists(_cache))
            {
                foreach (var file in Directory.EnumerateFiles(_cache, "*", SearchOption.AllDirectories))
                {
                    var relative = Path.GetRelativePath(_cache, file);
                    var sep = relative.IndexOfAny(['\\', '/']);
                    // Nouveau format : 1er dossier = appid ; ancien : préfixe « appid_ » du nom de fichier.
                    var appId = sep > 0 ? relative[..sep] : relative.Split('_')[0];
                    if (appId.Length == 0 || !appId.All(char.IsAsciiDigit)) continue;
                    if (!index.TryGetValue(appId, out var list)) index[appId] = list = [];
                    list.Add(file);
                }
            }
            return _index = index;
        }
    }
}
