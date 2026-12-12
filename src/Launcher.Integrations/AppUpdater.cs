using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;

namespace Launcher.Integrations;

/// <summary>Une version plus récente publiée sur GitHub.</summary>
public sealed record UpdateInfo(string Commit, string DownloadUrl, long Size, string? Sha256);

/// <summary>
/// Mises à jour depuis la Release « dernier » du dépôt GitHub (public, aucun compte nécessaire).
/// La version de l'appli est le commit dont elle est construite ; une Release d'un autre commit = mise à jour.
/// Le fichier téléchargé est vérifié (taille et empreinte SHA-256 données par GitHub) avant d'être utilisé.
/// </summary>
public sealed class AppUpdater
{
    private readonly HttpClient _http;
    private readonly string _releaseUrl;

    public AppUpdater(HttpClient http, string repository = "zyko144/Launcher", string tag = "dernier")
    {
        _http = http;
        _releaseUrl = $"https://api.github.com/repos/{repository}/releases/tags/{tag}";
    }

    /// <summary>Commit de cette version (ajouté par la compilation : « 1.0.0+&lt;commit&gt; »), ou null en développement.</summary>
    public static string? CurrentCommit()
    {
        var version = Assembly.GetEntryAssembly()?.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
        int plus = version?.IndexOf('+') ?? -1;
        return plus >= 0 && version!.Length > plus + 7 ? version[(plus + 1)..] : null;
    }

    public async Task<UpdateInfo?> CheckAsync(string currentCommit, CancellationToken cancel = default)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, _releaseUrl);
        request.Headers.Accept.ParseAdd("application/vnd.github+json");
        using var response = await _http.SendAsync(request, cancel);
        if (!response.IsSuccessStatusCode) return null;
        return Parse(await response.Content.ReadAsStringAsync(cancel), currentCommit);
    }

    /// <summary>Lit la réponse de l'API GitHub ; null si c'est déjà cette version ou s'il n'y a pas de .exe.</summary>
    public static UpdateInfo? Parse(string json, string currentCommit)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            var commit = root.TryGetProperty("target_commitish", out var c) ? c.GetString() ?? "" : "";
            if (commit.Length < 7 || SameCommit(commit, currentCommit)) return null;
            if (!root.TryGetProperty("assets", out var assets) || assets.ValueKind != JsonValueKind.Array) return null;
            foreach (var asset in assets.EnumerateArray())
            {
                var name = asset.GetProperty("name").GetString() ?? "";
                if (!name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) continue;
                string? sha = asset.TryGetProperty("digest", out var d) && d.GetString() is { } digest && digest.StartsWith("sha256:", StringComparison.Ordinal)
                    ? digest["sha256:".Length..] : null;
                return new UpdateInfo(commit, asset.GetProperty("browser_download_url").GetString()!, asset.GetProperty("size").GetInt64(), sha);
            }
        }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException)
        {
        }
        return null;
    }

    private static bool SameCommit(string a, string b) =>
        a.StartsWith(b, StringComparison.OrdinalIgnoreCase) || b.StartsWith(a, StringComparison.OrdinalIgnoreCase);

    /// <summary>Télécharge et vérifie le nouveau .exe ; renvoie son chemin.</summary>
    /// <exception cref="InvalidDataException">Fichier incomplet ou empreinte différente : rien n'est remplacé.</exception>
    public async Task<string> DownloadAsync(UpdateInfo update, string folder, IProgress<double>? progress = null, CancellationToken cancel = default)
    {
        Directory.CreateDirectory(folder);
        var target = Path.Combine(folder, "nouvelle-version.exe");
        using var response = await _http.GetAsync(update.DownloadUrl, HttpCompletionOption.ResponseHeadersRead, cancel);
        response.EnsureSuccessStatusCode();
        using var sha = SHA256.Create();
        await using (var input = await response.Content.ReadAsStreamAsync(cancel))
        await using (var output = File.Create(target))
        {
            var buffer = new byte[1 << 16];
            long total = 0;
            int read;
            while ((read = await input.ReadAsync(buffer, cancel)) > 0)
            {
                await output.WriteAsync(buffer.AsMemory(0, read), cancel);
                sha.TransformBlock(buffer, 0, read, null, 0);
                total += read;
                progress?.Report(update.Size > 0 ? (double)total / update.Size : 0);
            }
            sha.TransformFinalBlock([], 0, 0);
            if (total != update.Size) throw new InvalidDataException("Téléchargement incomplet.");
        }
        var hash = Convert.ToHexString(sha.Hash!);
        if (update.Sha256 is not null && !hash.Equals(update.Sha256, StringComparison.OrdinalIgnoreCase))
        {
            File.Delete(target);
            throw new InvalidDataException("Le fichier téléchargé ne correspond pas à celui publié.");
        }
        return target;
    }
}
