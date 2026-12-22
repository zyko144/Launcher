using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Text;
using Launcher.Core.Games;

namespace Launcher.Integrations;

/// <summary>
/// Mesure le temps de jeu : après un lancement, attend qu'un programme du dossier du jeu tourne,
/// puis qu'il n'y en ait plus. Fonctionne aussi pour les jeux lancés via Steam ou Epic.
/// Lit seulement le chemin des programmes (accès minimal, marche avec les jeux protégés par anti-triche).
/// </summary>
[SupportedOSPlatform("windows")]
public static class GameSessionTracker
{
    public static readonly TimeSpan StartTimeout = TimeSpan.FromMinutes(3);

    /// <summary>Renvoie le début et la fin de la session, ou null si le jeu n'a jamais été vu.</summary>
    public static async Task<(DateTimeOffset Start, DateTimeOffset End)?> TrackAsync(Game game, CancellationToken cancel = default)
    {
        var folder = game.InstallPath;
        if (string.IsNullOrEmpty(folder) && game.LaunchTarget is { } t && File.Exists(t)) folder = Path.GetDirectoryName(t);
        if (string.IsNullOrEmpty(folder)) return null;

        var waitUntil = DateTimeOffset.UtcNow + StartTimeout;
        while (!IsRunning(folder))
        {
            if (DateTimeOffset.UtcNow > waitUntil) return null;
            await Task.Delay(3000, cancel).ConfigureAwait(false);
        }
        var start = DateTimeOffset.UtcNow;
        // Deux contrôles vides d'affilée : un jeu qui redémarre (patch, lanceur maison) n'arrête pas la session.
        int misses = 0;
        while (misses < 2)
        {
            await Task.Delay(5000, cancel).ConfigureAwait(false);
            misses = IsRunning(folder) ? 0 : misses + 1;
        }
        return (start, DateTimeOffset.UtcNow);
    }

    public static bool IsUnder(string exePath, string folder)
    {
        var root = Path.GetFullPath(folder).TrimEnd('\\', '/') + Path.DirectorySeparatorChar;
        return Path.GetFullPath(exePath).StartsWith(root, StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsRunning(string folder)
    {
        foreach (var p in Process.GetProcesses())
        {
            using (p)
            {
                var path = ExePath(p.Id);
                if (path is not null && IsUnder(path, folder)) return true;
            }
        }
        return false;
    }

    private static string? ExePath(int pid)
    {
        var handle = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
        if (handle == IntPtr.Zero) return null;
        try
        {
            var buffer = new StringBuilder(1024);
            int size = buffer.Capacity;
            return QueryFullProcessImageNameW(handle, 0, buffer, ref size) ? buffer.ToString(0, size) : null;
        }
        finally
        {
            CloseHandle(handle);
        }
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr OpenProcess(int access, bool inherit, int pid);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool QueryFullProcessImageNameW(IntPtr process, int flags, StringBuilder name, ref int size);

    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);
}
