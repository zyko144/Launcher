using System.Globalization;
using System.Text;

namespace Launcher.Core.Games;

public enum GamePlatform
{
    Steam,
    Epic,
    Gog,
    Ubisoft,
    Ea,
    BattleNet,
    Xbox,
    Manual,
}

/// <summary>Un jeu tel qu'une boutique le décrit (données lues, jamais inventées).</summary>
public sealed record Game
{
    /// <summary>Identifiant stable dans le launcher : "steam:252950", "epic:Sugar", "manual:…".</summary>
    public required string Id { get; init; }
    public required string Title { get; init; }
    public required GamePlatform Platform { get; init; }
    public required string PlatformGameId { get; init; }
    public bool IsInstalled { get; init; }
    public string? InstallPath { get; init; }

    /// <summary>Ce qui lance le jeu : une adresse (steam://…) ou le chemin d'un exécutable.</summary>
    public string? LaunchTarget { get; init; }

    public long? SizeOnDiskBytes { get; init; }

    /// <summary>Dernier lancement connu par la boutique (Steam l'enregistre), en UTC.</summary>
    public DateTimeOffset? LastPlayedByStore { get; init; }

    public static string MakeId(GamePlatform platform, string platformGameId) =>
        $"{platform.ToString().ToLowerInvariant()}:{platformGameId}";

    /// <summary>Titre normalisé pour repérer un même jeu sur deux boutiques.</summary>
    public string NormalizedTitle => Normalize(Title);

    public static string Normalize(string title)
    {
        var decomposed = title.Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(decomposed.Length);
        foreach (char c in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(c) == UnicodeCategory.NonSpacingMark) continue;
            if (char.IsLetterOrDigit(c)) sb.Append(char.ToLowerInvariant(c));
        }
        return sb.ToString();
    }
}

/// <summary>Ce que le joueur ajoute lui-même : favoris, temps de jeu suivi par le launcher, titre modifié.</summary>
public sealed record UserGameData
{
    public bool IsFavorite { get; init; }
    public long PlaytimeSeconds { get; init; }
    public DateTimeOffset? LastPlayed { get; init; }
    public DateTimeOffset AddedAt { get; init; } = DateTimeOffset.UtcNow;
    public string? CustomTitle { get; init; }
    public bool IsHidden { get; init; }
}

/// <summary>Un jeu de la bibliothèque : données de la boutique + données du joueur.</summary>
public sealed record LibraryEntry(Game Game, UserGameData User)
{
    public string DisplayTitle => User.CustomTitle ?? Game.Title;

    public DateTimeOffset? LastPlayed =>
        new[] { User.LastPlayed, Game.LastPlayedByStore }.Where(d => d is not null).DefaultIfEmpty(null).Max();
}
