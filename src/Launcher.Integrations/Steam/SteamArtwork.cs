using Launcher.Core.Games;

namespace Launcher.Integrations.Steam;

/// <summary>
/// Images que Steam a déjà téléchargées (appcache\librarycache), donc rien à télécharger :
/// - format récent : librarycache\&lt;appid&gt;\&lt;empreinte&gt;\library_capsule.jpg, library_hero.jpg, logo.png, library_header.jpg ;
/// - ancien format : librarycache\&lt;appid&gt;_library_600x900.jpg, _library_hero.jpg, _logo.png, _header.jpg.
/// </summary>
public sealed class SteamArtwork : IArtworkProvider
{
    private readonly string _cache;

    public SteamArtwork(string steamPath) => _cache = Path.Combine(steamPath, "appcache", "librarycache");

    public GamePlatform Platform => GamePlatform.Steam;

    public GameArtwork Find(Game game)
    {
        var id = game.PlatformGameId;
        var folder = Path.Combine(_cache, id);
        string? InFolder(string name)
        {
            if (!Directory.Exists(folder)) return null;
            return Directory.EnumerateFiles(folder, name, SearchOption.AllDirectories)
                .OrderByDescending(File.GetLastWriteTimeUtc)
                .FirstOrDefault();
        }
        string? Flat(string suffix)
        {
            var path = Path.Combine(_cache, id + suffix);
            return File.Exists(path) ? path : null;
        }

        return new GameArtwork(
            Cover: InFolder("library_capsule.jpg") ?? InFolder("library_600x900.jpg") ?? Flat("_library_600x900.jpg"),
            Hero: InFolder("library_hero.jpg") ?? Flat("_library_hero.jpg"),
            Logo: InFolder("logo.png") ?? Flat("_logo.png"),
            Header: InFolder("library_header.jpg") ?? InFolder("header.jpg") ?? Flat("_header.jpg"));
    }
}
