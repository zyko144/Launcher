namespace Launcher.Core.Games;

/// <summary>Images d'un jeu trouvées sur le disque (chemins de fichiers, tous facultatifs).</summary>
public sealed record GameArtwork(string? Cover, string? Hero, string? Logo, string? Header)
{
    public static GameArtwork None { get; } = new(null, null, null, null);
}

/// <summary>Trouve les images d'un jeu dans le cache local d'une boutique.</summary>
public interface IArtworkProvider
{
    GamePlatform Platform { get; }
    GameArtwork Find(Game game);
}
