using System.Text.Json;

namespace Launcher.Core.Settings;

/// <summary>Réglages de l'appli, enregistrés dans settings.json.</summary>
public sealed class AppSettings
{
    /// <summary>Lancer le launcher (réduit) à l'ouverture de session Windows.</summary>
    public bool StartWithWindows { get; set; }

    /// <summary>Fermer la fenêtre garde le launcher dans la zone de notification (la manette reste active).</summary>
    public bool KeepRunningInBackground { get; set; } = true;

    /// <summary>Activer la manette virtuelle dès qu'une manette est branchée.</summary>
    public bool AutoActivateController { get; set; }

    /// <summary>Au premier lancement d'un jeu Steam, reprendre sa config manette Steam.</summary>
    public bool AutoImportSteamProfiles { get; set; } = true;
}

public sealed class SettingsStore
{
    private static readonly JsonSerializerOptions Json = new() { WriteIndented = true };
    private readonly string _file;

    public SettingsStore(string file)
    {
        _file = file;
        try
        {
            Current = File.Exists(file) ? JsonSerializer.Deserialize<AppSettings>(File.ReadAllText(file), Json) ?? new() : new();
        }
        catch (JsonException)
        {
            Current = new();
        }
    }

    public AppSettings Current { get; }

    public void Save()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(_file)!);
        var tmp = _file + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(Current, Json));
        File.Move(tmp, _file, overwrite: true);
    }
}
