using System.Text.Json;
using System.Text.Json.Serialization;
using Launcher.Controller.Engine;

namespace Launcher.Controller.Runtime;

/// <summary>
/// Réglages manette enregistrés : un profil par défaut et, si besoin, un profil par jeu
/// (appliqué automatiquement quand le jeu est lancé depuis le launcher).
/// </summary>
public sealed class ProfileStore
{
    private static readonly JsonSerializerOptions Json = new()
    {
        WriteIndented = true,
        Converters = { new JsonStringEnumConverter() },
    };

    private readonly string _file;
    private Data _data;

    public ProfileStore(string file)
    {
        _file = file;
        _data = Load(file);
    }

    public static string DefaultFile => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PCGamingLauncher", "controller.json");

    public ControllerProfile Default => _data.Default;

    public IReadOnlyDictionary<string, ControllerProfile> GameProfiles => _data.Games;

    public ControllerProfile ProfileFor(string? gameId) =>
        gameId is not null && _data.Games.TryGetValue(gameId, out var p) ? p : _data.Default;

    public bool HasGameProfile(string gameId) => _data.Games.ContainsKey(gameId);

    public void SetDefault(ControllerProfile profile)
    {
        _data.Default = profile;
        Save();
    }

    public void SetGameProfile(string gameId, ControllerProfile profile)
    {
        _data.Games[gameId] = profile;
        Save();
    }

    /// <summary>Vrai si la config Steam de ce jeu a déjà été reprise (ou refusée) : on ne la reprend plus toute seule.</summary>
    public bool WasAutoImported(string gameId) => _data.AutoImported.Contains(gameId);

    public void MarkAutoImported(string gameId)
    {
        if (_data.AutoImported.Add(gameId)) Save();
    }

    public void RemoveGameProfile(string gameId)
    {
        if (_data.Games.Remove(gameId)) Save();
    }

    private static Data Load(string file)
    {
        if (!File.Exists(file)) return new Data();
        try
        {
            return JsonSerializer.Deserialize<Data>(File.ReadAllText(file), Json) ?? new Data();
        }
        catch (JsonException)
        {
            // Fichier abîmé : on le garde de côté plutôt que de l'écraser.
            File.Copy(file, file + ".corrompu", overwrite: true);
            return new Data();
        }
    }

    private void Save()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(_file)!);
        var tmp = _file + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(_data, Json));
        File.Move(tmp, _file, overwrite: true);
    }

    private sealed class Data
    {
        public int Version { get; set; } = 1;
        public ControllerProfile Default { get; set; } = new() { Name = "Par défaut" };
        public Dictionary<string, ControllerProfile> Games { get; set; } = new();
        public HashSet<string> AutoImported { get; set; } = new();
    }
}
