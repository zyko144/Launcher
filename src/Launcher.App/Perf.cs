using System.Diagnostics;
using System.Windows;
using System.Windows.Threading;
using Launcher.App.ViewModels;

namespace Launcher.App;

/// <summary>
/// Mode --perf : mesure démarrage, changement de page, recherche et mémoire, écrit perf.txt puis quitte.
/// Sert à comparer avant / après une optimisation, sur la même machine (build GitHub).
/// </summary>
internal static class Perf
{
    /// <summary>Temps entre le lancement du processus et la première image de la fenêtre.</summary>
    public static double FirstFrameMs { get; set; }

    public static async Task RunAsync(Window window, MainViewModel main, string file)
    {
        await main.ArtworkTask;
        var lines = new List<string>
        {
            $"jeux : {main.Games.Count}",
            $"premiere_image_ms : {FirstFrameMs:F0}",
        };

        await IdleAsync(window);
        lines.Add($"accueil_pret_ms : {(DateTime.Now - Process.GetCurrentProcess().StartTime).TotalMilliseconds:F0}");

        // Premier affichage de la bibliothèque, puis allers-retours.
        lines.Add($"bibliotheque_1er_ms : {await TimeAsync(window, () => main.Go(Page.Library)):F0}");
        var switches = new List<double>();
        for (int i = 0; i < 5; i++)
        {
            await TimeAsync(window, () => main.Go(Page.Home));
            switches.Add(await TimeAsync(window, () => main.Go(Page.Library)));
        }
        lines.Add($"bibliotheque_retour_ms : {switches.Average():F0}");

        var search = new List<double>();
        foreach (var text in new[] { "j", "je", "jeu 1", "jeu 12", "" })
            search.Add(await TimeAsync(window, () => main.Library.Search = text));
        lines.Add($"recherche_ms : {search.Average():F0}");

        lines.Add($"hub_ms : {await TimeAsync(window, () => main.Go(Page.Controller)):F0}");
        await TimeAsync(window, () => main.Go(Page.Library));

        GC.Collect();
        GC.WaitForPendingFinalizers();
        GC.Collect();
        var p = Process.GetCurrentProcess();
        p.Refresh();
        lines.Add($"memoire_privee_mo : {p.PrivateMemorySize64 / 1048576}");
        lines.Add($"memoire_vive_mo : {p.WorkingSet64 / 1048576}");

        File.WriteAllLines(file, lines);
        Application.Current.Shutdown();
    }

    private static async Task<double> TimeAsync(Window window, Action action)
    {
        var watch = Stopwatch.StartNew();
        action();
        await IdleAsync(window);
        return watch.Elapsed.TotalMilliseconds;
    }

    /// <summary>Attend que la mise en page et le rendu soient finis.</summary>
    private static async Task IdleAsync(Window window)
    {
        window.UpdateLayout();
        await window.Dispatcher.InvokeAsync(() => { }, DispatcherPriority.ApplicationIdle);
    }
}
