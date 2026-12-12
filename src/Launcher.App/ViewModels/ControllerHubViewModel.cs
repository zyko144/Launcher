using Launcher.Controller.Engine;
using Launcher.Controller.SteamImport;
using Launcher.Core.Games;
using Launcher.Core.Mvvm;

namespace Launcher.App.ViewModels;

/// <summary>
/// Controller Hub : choisir le profil (par défaut ou d'un jeu), régler les deux joysticks comme dans Steam,
/// importer les réglages Steam d'un jeu, activer la manette virtuelle, voir l'effet en direct.
/// </summary>
public sealed class ControllerHubViewModel : ObservableObject
{
    private readonly MainViewModel _main;
    private Option<string?> _target;
    private bool _loading;
    private bool _controllerConnected;
    private bool? _driverInstalled;
    private string _message = "";
    private CancellationTokenSource? _previewLoop;

    public ControllerHubViewModel(MainViewModel main)
    {
        _main = main;
        Left = new StickViewModel("Joystick gauche");
        Right = new StickViewModel("Joystick droit");
        Left.Changed += (_, _) => SaveAndApply();
        Right.Changed += (_, _) => SaveAndApply();
        _target = Targets[0];
        ToggleCommand = new RelayCommand(Toggle);
        ImportSteamCommand = new RelayCommand(ImportSteam, () => SelectedGame?.Platform == GamePlatform.Steam);
        ResetCommand = new RelayCommand(Reset);
        _main.Services.Controller.StateChanged += (_, _) => RefreshState();
        LoadTarget();
    }

    public SettingsViewModel Settings => _main.Settings;
    public StickViewModel Left { get; }
    public StickViewModel Right { get; }
    public RelayCommand ToggleCommand { get; }
    public RelayCommand ImportSteamCommand { get; }
    public RelayCommand ResetCommand { get; }

    /// <summary>« Par défaut » puis chaque jeu installé (valeur : id du jeu).</summary>
    public IReadOnlyList<Option<string?>> Targets { get; private set; } = [new(null, "Par défaut (tous les jeux)")];

    public Option<string?> Target
    {
        get => _target;
        set
        {
            if (value is null || value == _target) return;
            FlushSave(); // le réglage en cours appartient à l'ancien profil
            Set(ref _target, value);
            Message = "";
            LoadTarget();
        }
    }

    private GameViewModel? SelectedGame => _target.Value is { } id ? _main.Games.FirstOrDefault(g => g.Id == id) : null;

    public string TargetHint => _target.Value is null
        ? "Utilisé pour tous les jeux qui n'ont pas leur propre profil."
        : _main.Services.Profiles.HasGameProfile(_target.Value)
            ? "Profil propre à ce jeu : appliqué automatiquement quand tu le lances d'ici."
            : "Ce jeu utilise le profil par défaut. Modifie un réglage pour lui créer son propre profil.";

    public bool IsRunning => _main.Services.Controller.IsRunning;
    public string ToggleLabel => IsRunning ? "Désactiver" : "Activer la manette";

    public string StatusText => IsRunning
        ? $"{ControllerName} · actif : le jeu reçoit la manette virtuelle avec tes réglages."
        : _controllerConnected ? $"{ControllerName} · réglages non appliqués au jeu" : "Aucune manette détectée (USB ou Bluetooth)";

    private string ControllerName => _main.Services.Controller.ControllerName ?? "Manette";

    public bool ControllerConnected
    {
        get => _controllerConnected;
        private set { if (Set(ref _controllerConnected, value)) OnPropertyChanged(nameof(StatusText)); }
    }

    public bool DriverMissing => _driverInstalled == false;

    public string Message
    {
        get => _message;
        private set { if (Set(ref _message, value)) OnPropertyChanged(nameof(HasMessage)); }
    }

    public bool HasMessage => _message.Length > 0;

    public void UpdateTargets()
    {
        var current = _target.Value;
        Targets = [new(null, "Par défaut (tous les jeux)"),
            .. _main.Games.Where(g => g.IsInstalled).OrderBy(g => g.Title, StringComparer.CurrentCultureIgnoreCase)
                .Select(g => new Option<string?>(g.Id, g.Title))];
        _target = Targets.FirstOrDefault(t => t.Value == current) ?? Targets[0];
        OnPropertyChanged(nameof(Targets));
        OnPropertyChanged(nameof(Target));
        ImportSteamCommand.RaiseCanExecuteChanged();
    }

    private void LoadTarget()
    {
        var profile = _main.Services.Profiles.ProfileFor(_target.Value);
        _loading = true;
        Left.Load(profile.LeftStick);
        Right.Load(profile.RightStick);
        _loading = false;
        Apply(profile);
        OnPropertyChanged(nameof(TargetHint));
        ImportSteamCommand.RaiseCanExecuteChanged();
    }

    private ControllerProfile CurrentProfile() => new()
    {
        Name = _target.Label,
        LeftStick = Left.Settings,
        RightStick = Right.Settings,
    };

    private void SaveAndApply()
    {
        if (_loading) return;
        var profile = CurrentProfile();
        Apply(profile); // effet immédiat sur la manette
        SaveSoon(_target.Value, profile);
    }

    private CancellationTokenSource? _pendingSave;

    /// <summary>Enregistre sur le disque 300 ms après le dernier réglage (un curseur qu'on glisse = une seule écriture).</summary>
    private async void SaveSoon(string? gameId, ControllerProfile profile)
    {
        _pendingSave?.Cancel();
        var cts = _pendingSave = new CancellationTokenSource();
        try
        {
            await Task.Delay(300, cts.Token);
        }
        catch (OperationCanceledException)
        {
            return;
        }
        Save(gameId, profile);
    }

    private void Save(string? gameId, ControllerProfile profile)
    {
        if (gameId is not null) _main.Services.Profiles.SetGameProfile(gameId, profile);
        else _main.Services.Profiles.SetDefault(profile);
        OnPropertyChanged(nameof(TargetHint));
    }

    /// <summary>Écrit tout de suite un réglage en attente (changement de profil, fermeture).</summary>
    public void FlushSave()
    {
        if (_pendingSave is null || _pendingSave.IsCancellationRequested) return;
        _pendingSave.Cancel();
        Save(_target.Value, CurrentProfile());
    }

    /// <summary>Ce que tu règles est appliqué tout de suite, pour le voir dans l'aperçu.</summary>
    private void Apply(ControllerProfile profile)
    {
        try
        {
            _main.Services.Controller.ApplyProfile(profile);
        }
        catch (ArgumentException ex)
        {
            Message = "Réglage refusé : " + ex.Message;
        }
    }

    private void RefreshState()
    {
        OnPropertyChanged(nameof(IsRunning));
        OnPropertyChanged(nameof(ToggleLabel));
        OnPropertyChanged(nameof(StatusText));
    }

    private void Toggle()
    {
        var controller = _main.Services.Controller;
        if (controller.IsRunning)
        {
            controller.Stop();
            _main.UserStoppedController = true; // l'activation auto ne la rallume pas tout de suite
            Message = "";
        }
        else
        {
            _driverInstalled ??= controller.IsVirtualDriverInstalled();
            OnPropertyChanged(nameof(DriverMissing));
            if (_driverInstalled == false)
            {
                Message = "Le pilote de manette virtuelle ViGEmBus 1.22 n'est pas installé (voir docs/TESTER_LA_MANETTE.md).";
                return;
            }
            try
            {
                controller.Start();
                _main.UserStoppedController = false;
                Message = "Pense à masquer ta manette physique avec HidHide (et à autoriser ce launcher dans HidHide), sinon le jeu voit deux manettes.";
            }
            catch (InvalidOperationException ex)
            {
                Message = ex.Message;
            }
        }
        OnPropertyChanged(nameof(IsRunning));
        OnPropertyChanged(nameof(ToggleLabel));
        OnPropertyChanged(nameof(StatusText));
    }

    private void ImportSteam()
    {
        if (SelectedGame is not { } game) return;
        var result = SteamProfileImport.TryImport(_main.Services.SteamPath, game.Game);
        if (result.Profile is not { } profile)
        {
            Message = result.Problem ?? "";
            return;
        }
        _loading = true;
        Left.Load(profile.LeftStick);
        Right.Load(profile.RightStick);
        _loading = false;
        SaveAndApply();
        _main.Services.Profiles.MarkAutoImported(game.Id);
        Message = result.Unmapped.Count == 0
            ? $"Réglages Steam de {game.Title} importés."
            : $"Réglages Steam importés, sauf : {string.Join(", ", result.Unmapped)} (pas encore traduits).";
    }

    /// <summary>Recharge le profil affiché (il a pu changer ailleurs, ex. reprise auto au lancement).</summary>
    public void ReloadIfShowing(string gameId)
    {
        if (_target.Value == gameId) LoadTarget();
    }

    private void Reset()
    {
        if (_target.Value is { } gameId)
        {
            _main.Services.Profiles.RemoveGameProfile(gameId);
            _main.Services.Profiles.MarkAutoImported(gameId); // ne pas reprendre la config Steam au prochain lancement
            Message = "Ce jeu reprend le profil par défaut.";
        }
        else
        {
            _main.Services.Profiles.SetDefault(new ControllerProfile { Name = "Par défaut" });
            Message = "Profil par défaut remis comme Steam (zone morte 8192).";
        }
        LoadTarget();
        _main.RefreshEntries();
    }

    /// <summary>Lance l'aperçu en direct (~30 images/s) tant que la page est affichée.</summary>
    public async void StartPreview()
    {
        StopPreview();
        var cts = _previewLoop = new CancellationTokenSource();
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(33));
        try
        {
            while (await timer.WaitForNextTickAsync(cts.Token))
            {
                if (_main.Services.Controller.TryPreview(out var input, out var output))
                {
                    if (!ControllerConnected) OnPropertyChanged(nameof(StatusText)); // nom de la manette
                    ControllerConnected = true;
                    Left.UpdatePreview(Axis.ToUnit(input.ThumbLX), Axis.ToUnit(input.ThumbLY), Axis.ToUnit(output.ThumbLX), Axis.ToUnit(output.ThumbLY));
                    Right.UpdatePreview(Axis.ToUnit(input.ThumbRX), Axis.ToUnit(input.ThumbRY), Axis.ToUnit(output.ThumbRX), Axis.ToUnit(output.ThumbRY));
                }
                else
                {
                    ControllerConnected = false;
                }
            }
        }
        catch (OperationCanceledException)
        {
        }
    }

    public void StopPreview()
    {
        _previewLoop?.Cancel();
        _previewLoop = null;
    }
}
