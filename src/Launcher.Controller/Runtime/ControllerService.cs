using Launcher.Controller.Engine;
using Launcher.Controller.Input;
using Launcher.Controller.Output;

namespace Launcher.Controller.Runtime;

/// <summary>
/// Fait tourner la manette pour l'appli : lecture de la manette physique → réglages → manette virtuelle.
/// Manettes lues : PlayStation (PS5 DualSense, DualSense Edge, PS4) en direct par HID, USB ou Bluetooth ;
/// sinon toute manette XInput (Xbox).
/// La lecture tourne dès que l'aperçu ou la manette virtuelle en a besoin ; la manette virtuelle seulement une fois activée.
/// Le profil se change à chaud (le jeu lancé applique le sien) sans couper la manette virtuelle.
/// </summary>
[System.Runtime.Versioning.SupportedOSPlatform("windows")]
public sealed class ControllerService : IDisposable
{
    private readonly Func<IControllerOutput> _outputFactory;
    private readonly object _gate = new();
    private ControllerPipeline _pipeline;
    private IGamepadReader? _reader;
    private IControllerOutput? _output;
    private GamepadState _lastIn, _lastOut;
    private bool _hasState;
    private long _nextSearch;

    public ControllerService(Func<IControllerOutput> outputFactory, ControllerProfile? profile = null)
    {
        _outputFactory = outputFactory;
        _pipeline = new ControllerPipeline(profile ?? ControllerProfile.Neutral);
    }

    public ControllerProfile Profile => Volatile.Read(ref _pipeline).Profile;

    /// <summary>Vrai quand la manette virtuelle est active (le jeu reçoit les réglages).</summary>
    public bool IsRunning => _output is not null;

    /// <summary>Nom de la manette physique lue, ou null si aucune.</summary>
    public string? ControllerName => _reader is { IsAlive: true } r ? r.Name : null;

    /// <summary>Batterie de la manette lue, si elle en donne une.</summary>
    public BatteryInfo? Battery => _reader is { IsAlive: true } r ? r.Battery : null;

    public event EventHandler? StateChanged;

    /// <summary>Remplace les réglages appliqués. Sûr pendant que la manette tourne.</summary>
    public void ApplyProfile(ControllerProfile profile)
    {
        profile.LeftStick.Validate();
        profile.RightStick.Validate();
        profile.LeftTrigger.Validate();
        profile.RightTrigger.Validate();
        Volatile.Write(ref _pipeline, new ControllerPipeline(profile));
        StateChanged?.Invoke(this, EventArgs.Empty);
    }

    /// <summary>Vrai si le pilote de manette virtuelle (ViGEmBus) est installé.</summary>
    public bool IsVirtualDriverInstalled()
    {
        using var probe = _outputFactory();
        return probe.IsAvailable;
    }

    public static uint? FindXInputSlot()
    {
        try
        {
            for (uint slot = 0; slot < 4; slot++)
                if (XInputReader.IsConnected(slot)) return slot;
        }
        catch (Exception ex) when (ex is DllNotFoundException or EntryPointNotFoundException)
        {
            // XInput absent (Windows Server, N) : pas de manette Xbox lisible
        }
        return null;
    }

    /// <summary>
    /// S'assure qu'une manette physique est lue. Cherche au plus une fois par seconde (la recherche HID coûte quelques ms).
    /// Une manette PlayStation passe avant XInput : sinon on lirait la manette Xbox virtuelle créée pour elle.
    /// </summary>
    public bool EnsureReading()
    {
        if (_reader is { IsAlive: true }) return true;
        if (_reader is not null)
        {
            _reader.Dispose(); // débranchée
            _reader = null;
            StateChanged?.Invoke(this, EventArgs.Empty);
        }
        long now = Environment.TickCount64;
        if (now < _nextSearch) return false;
        _nextSearch = now + 1000;

        IGamepadReader? reader = null;
        try
        {
            reader = PlayStationHidReader.TryOpen(OnState);
        }
        catch (Exception ex) when (ex is DllNotFoundException or EntryPointNotFoundException)
        {
        }
        // Manette virtuelle active : XInput la verrait, donc pas de repli XInput.
        if (reader is null && !IsRunning && FindXInputSlot() is uint slot) reader = new XInputReader(slot, OnState);
        if (reader is null) return false;

        lock (_gate) _hasState = false;
        _reader = reader;
        reader.Start();
        StateChanged?.Invoke(this, EventArgs.Empty);
        return true;
    }

    /// <summary>Crée la manette virtuelle et commence à appliquer les réglages.</summary>
    /// <exception cref="InvalidOperationException">Pas de manette branchée ou pilote absent ; le message est lisible tel quel.</exception>
    public void Start()
    {
        if (IsRunning) return;
        _nextSearch = 0;
        // La manette physique est trouvée AVANT de créer la virtuelle, sinon on risque de lire la virtuelle.
        if (!EnsureReading()) throw new InvalidOperationException("Aucune manette détectée. Branche ta manette (USB ou Bluetooth) puis réessaie.");
        var output = _outputFactory();
        try
        {
            output.Connect();
        }
        catch
        {
            output.Dispose();
            throw;
        }
        _output = output;
        StateChanged?.Invoke(this, EventArgs.Empty);
    }

    /// <summary>Retire la manette virtuelle. La lecture continue pour l'aperçu.</summary>
    public void Stop()
    {
        var output = _output;
        _output = null;
        output?.Dispose();
        StateChanged?.Invoke(this, EventArgs.Empty);
    }

    private void OnState(in GamepadState input, long timestamp)
    {
        Volatile.Read(ref _pipeline).Process(in input, out var processed);
        _output?.Submit(in processed);
        lock (_gate)
        {
            _lastIn = input;
            _lastOut = processed;
            _hasState = true;
        }
    }

    /// <summary>État de la manette avant et après réglages, pour l'aperçu à l'écran (rien n'est envoyé au jeu sans activation).</summary>
    public bool TryPreview(out GamepadState input, out GamepadState output)
    {
        if (EnsureReading())
        {
            lock (_gate)
            {
                input = _lastIn;
                output = _lastOut;
                if (_hasState) return true;
            }
            // Manette trouvée mais pas encore de rapport (une manette PS n'envoie rien tant qu'on ne la touche pas en Bluetooth).
            input = output = default;
            return true;
        }
        input = output = default;
        return false;
    }

    public void Dispose()
    {
        Stop();
        _reader?.Dispose();
        _reader = null;
    }
}
