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
    Launcher.Integrations.OnlineArtwork? Online = null);

/// <summary>Un choix dans une liste déroulante : la valeur et son libellé affiché.</summary>
public sealed record Option<T>(T Value, string Label)
{
    public override string ToString() => Label;
}
