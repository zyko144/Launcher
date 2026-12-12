using Launcher.Core.Mvvm;
using Launcher.Core.Settings;

namespace Launcher.App.ViewModels;

/// <summary>Réglages « fonctionnement en fond » et reprise des configs Steam.</summary>
public sealed class SettingsViewModel : ObservableObject
{
    private readonly AppServices _services;
    private readonly AppSettings _s;

    public SettingsViewModel(AppServices services)
    {
        _services = services;
        _s = services.Settings?.Current ?? new AppSettings();
    }

    public AppSettings Current => _s;

    public bool StartWithWindows
    {
        get => _s.StartWithWindows;
        set
        {
            if (_s.StartWithWindows == value) return;
            _s.StartWithWindows = value;
            _services.SetRunAtStartup?.Invoke(value);
            Save();
        }
    }

    public bool KeepRunningInBackground
    {
        get => _s.KeepRunningInBackground;
        set { if (_s.KeepRunningInBackground != value) { _s.KeepRunningInBackground = value; Save(); } }
    }

    public bool AutoActivateController
    {
        get => _s.AutoActivateController;
        set { if (_s.AutoActivateController != value) { _s.AutoActivateController = value; Save(); } }
    }

    public bool AutoImportSteamProfiles
    {
        get => _s.AutoImportSteamProfiles;
        set { if (_s.AutoImportSteamProfiles != value) { _s.AutoImportSteamProfiles = value; Save(); } }
    }

    private void Save()
    {
        try { _services.Settings?.Save(); }
        catch (IOException) { }
        OnPropertyChanged(string.Empty);
    }
}
