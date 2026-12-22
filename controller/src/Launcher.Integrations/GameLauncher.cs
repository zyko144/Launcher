using System.Diagnostics;
using Launcher.Core.Games;

namespace Launcher.Integrations;

/// <summary>
/// Lance un jeu par sa boutique (adresse steam://, com.epicgames.launcher://) ou son exécutable.
/// Le launcher ne contourne aucune boutique : c'est Steam ou Epic qui démarre le jeu.
/// </summary>
public static class GameLauncher
{
    public static void Launch(Game game)
    {
        if (string.IsNullOrWhiteSpace(game.LaunchTarget))
            throw new InvalidOperationException($"« {game.Title} » n'a pas de moyen de lancement connu.");
        if (!game.IsInstalled)
            throw new InvalidOperationException($"« {game.Title} » n'est pas installé.");

        var target = game.LaunchTarget;
        bool isUri = target.Contains("://", StringComparison.Ordinal);
        if (!isUri && !File.Exists(target))
            throw new FileNotFoundException($"Exécutable introuvable pour « {game.Title} ».", target);

        var start = new ProcessStartInfo(target) { UseShellExecute = true };
        if (!isUri) start.WorkingDirectory = Path.GetDirectoryName(target);
        Process.Start(start);
    }
}
