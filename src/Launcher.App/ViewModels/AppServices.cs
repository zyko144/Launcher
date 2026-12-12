using Launcher.Controller.Runtime;
using Launcher.Core.Games;

namespace Launcher.App.ViewModels;

/// <summary>Ce dont les écrans ont besoin. Construit une fois dans App.xaml.cs.</summary>
public sealed record AppServices(
    LibraryService Library,
    IReadOnlyDictionary<GamePlatform, IArtworkProvider> Artwork,
    ControllerService Controller,
    ProfileStore Profiles,
    string SteamPath,
    Action<Game> LaunchGame,
    Func<Game, Task<(DateTimeOffset Start, DateTimeOffset End)?>> TrackSession,
    Func<string?> PickExecutable,
    Launcher.Integrations.OnlineArtwork? Online = null,
    Launcher.Core.Settings.SettingsStore? Settings = null,
    Action<bool>? SetRunAtStartup = null,
    Func<CancellationToken, Task<Launcher.Integrations.UpdateInfo?>>? CheckUpdate = null,
    Func<Launcher.Integrations.UpdateInfo, IProgress<double>, Task>? InstallUpdate = null);

/// <summary>Un choix dans une liste déroulante : la valeur et son libellé affiché.</summary>
public sealed record Option<T>(T Value, string Label)
{
    public override string ToString() => Label;
}

/// <summary>Reprise de la config manette Steam d'un jeu (bouton « Importer » et reprise automatique au lancement).</summary>
public static class SteamProfileImport
{
    public sealed record Result(Launcher.Controller.Engine.ControllerProfile? Profile, IReadOnlyList<string> Unmapped, string? Problem);

    public static Result TryImport(string steamPath, Game game)
    {
        var files = Launcher.Controller.SteamImport.SteamConfigLocator.FindConfigs(steamPath, game.PlatformGameId);
        if (files.Count == 0)
            return new(null, [], $"Aucune config manette Steam trouvée pour {game.Title}. Ouvre une fois la config manette du jeu dans Steam puis réessaie.");
        Launcher.Controller.SteamImport.SteamConfigImport import;
        try
        {
            import = Launcher.Controller.SteamImport.SteamControllerImport.ImportFile(files[0]);
        }
        catch (Exception ex) when (ex is IOException or FormatException or UnauthorizedAccessException)
        {
            return new(null, [], "Config Steam illisible : " + ex.Message);
        }
        if (import.LeftStick is null && import.RightStick is null)
            return new(null, [], $"La config Steam de {game.Title} ne règle pas les joysticks.");
        var profile = new Launcher.Controller.Engine.ControllerProfile
        {
            Name = game.Title,
            LeftStick = import.LeftStick?.Settings ?? Launcher.Controller.Engine.StickSettings.Default,
            RightStick = import.RightStick?.Settings ?? Launcher.Controller.Engine.StickSettings.Default,
        };
        var unmapped = (import.LeftStick?.UnmappedKeys ?? []).Concat(import.RightStick?.UnmappedKeys ?? []).Distinct().ToList();
        return new(profile, unmapped, null);
    }
}
