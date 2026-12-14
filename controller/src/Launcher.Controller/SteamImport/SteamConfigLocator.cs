namespace Launcher.Controller.SteamImport;

/// <summary>
/// Trouve les fichiers de config manette Steam d'un jeu. Deux emplacements connus :
/// - Steam\steamapps\common\Steam Controller Configs\&lt;compte&gt;\config\&lt;jeu&gt;\*.vdf
/// - Steam\userdata\&lt;compte&gt;\241100\remote\controller_config\&lt;appid&gt;\*.vdf (configs « locales »)
/// Ne modifie jamais rien : lecture seule.
/// </summary>
public static class SteamConfigLocator
{
    public const string DefaultSteamPath = @"C:\Program Files (x86)\Steam";

    public static IReadOnlyList<string> FindConfigs(string steamPath, string appId)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(appId);
        var found = new List<string>();

        var common = Path.Combine(steamPath, "steamapps", "common", "Steam Controller Configs");
        foreach (var account in SafeDirs(common))
            AddVdfs(found, Path.Combine(account, "config", appId));

        var userdata = Path.Combine(steamPath, "userdata");
        foreach (var account in SafeDirs(userdata))
            AddVdfs(found, Path.Combine(account, "241100", "remote", "controller_config", appId));

        // Le plus récent d'abord : c'est en général celui que le joueur utilise.
        return found.Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderByDescending(File.GetLastWriteTimeUtc)
            .ToList();
    }

    private static IEnumerable<string> SafeDirs(string path)
    {
        try { return Directory.Exists(path) ? Directory.GetDirectories(path) : []; }
        catch (UnauthorizedAccessException) { return []; }
        catch (IOException) { return []; }
    }

    private static void AddVdfs(List<string> into, string dir)
    {
        try
        {
            if (Directory.Exists(dir))
                into.AddRange(Directory.GetFiles(dir, "*.vdf", SearchOption.AllDirectories));
        }
        catch (UnauthorizedAccessException) { }
        catch (IOException) { }
    }
}
