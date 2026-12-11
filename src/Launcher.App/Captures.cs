using System.Numerics;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Launcher.App.ViewModels;
using Launcher.Controller.Engine;
using Launcher.Core.Games;

namespace Launcher.App;

/// <summary>Photographie chaque écran en PNG (mode --captures), pour voir l'appli sans l'ouvrir.</summary>
internal static class Captures
{
    public static async Task TakeAsync(MainWindow window, MainViewModel main, string dir)
    {
        Directory.CreateDirectory(dir);
        await main.ArtworkTask;

        // Un peu d'historique pour que l'accueil ressemble à un vrai usage.
        var library = main.Services.Library;
        var now = DateTimeOffset.UtcNow;
        foreach (var (title, hours, fav) in new[] { ("Rocket League", 342, true), ("Hollow Knight", 41, true), ("Elden Ring", 96, false), ("Hades", 23, false) })
            if (main.Games.FirstOrDefault(g => g.Title.StartsWith(title, StringComparison.Ordinal)) is { } g)
            {
                library.RecordSession(g.Id, now.AddHours(-hours - 1), now.AddHours(-1).AddMinutes(-hours));
                if (fav) library.SetFavorite(g.Id, true);
            }
        main.RefreshEntries();

        main.Go(Page.Home);
        await ShotAsync(window, Path.Combine(dir, "1-accueil.png"));

        main.Go(Page.Library);
        await ShotAsync(window, Path.Combine(dir, "2-bibliotheque.png"));

        if (main.Library.Filters.FirstOrDefault(f => f.Platform == GamePlatform.Epic) is { } epic)
        {
            epic.IsSelected = true;
            await ShotAsync(window, Path.Combine(dir, "3-bibliotheque-epic.png"));
            main.Library.Filters[0].IsSelected = true;
        }

        main.Go(Page.Controller);
        var hub = main.Controller;
        if (hub.Targets.FirstOrDefault(t => t.Label.StartsWith("Rocket League", StringComparison.Ordinal)) is { } rl)
        {
            hub.Target = rl;
            hub.Left.Mode = hub.Left.ModeOptions.First(o => o.Value == DeadzoneMode.Custom);
            hub.Left.Shape = hub.Left.ShapeOptions.First(o => o.Value == DeadZoneShape.Cross);
            hub.Left.NoOutput = 12;
        }
        // Stick un peu poussé en diagonale, pour montrer l'effet de la croix.
        Preview(hub.Left, new Vector2(0.62f, 0.08f));
        Preview(hub.Right, new Vector2(-0.35f, 0.5f));
        await ShotAsync(window, Path.Combine(dir, "4-controller-hub.png"));

        Application.Current.Shutdown();
    }

    private static void Preview(StickViewModel stick, Vector2 raw)
    {
        var output = new StickProcessor(stick.Settings).Process(raw);
        stick.UpdatePreview(raw.X, raw.Y, output.X, output.Y);
    }

    private static async Task ShotAsync(Window window, string file)
    {
        await Task.Delay(1500); // images chargées, mise en page finie
        await window.Dispatcher.InvokeAsync(() => { }, DispatcherPriority.ApplicationIdle);
        var root = (FrameworkElement)window.Content;
        var dpi = VisualTreeHelper.GetDpi(window);
        var bitmap = new RenderTargetBitmap((int)(root.ActualWidth * dpi.DpiScaleX), (int)(root.ActualHeight * dpi.DpiScaleY),
            dpi.PixelsPerInchX, dpi.PixelsPerInchY, PixelFormats.Pbgra32);
        bitmap.Render(root);
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(bitmap));
        using var stream = File.Create(file);
        encoder.Save(stream);
    }
}
