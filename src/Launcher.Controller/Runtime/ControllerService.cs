using Launcher.Controller.Engine;
using Launcher.Controller.Input;
using Launcher.Controller.Output;

namespace Launcher.Controller.Runtime;

/// <summary>
/// Fait tourner la manette pour l'appli : lecture XInput (~1 kHz) → réglages → manette virtuelle.
/// Le profil se change à chaud (le jeu lancé applique le sien) sans couper la manette virtuelle.
/// </summary>
[System.Runtime.Versioning.SupportedOSPlatform("windows")]
public sealed class ControllerService : IDisposable
{
    private readonly Func<IControllerOutput> _outputFactory;
    private readonly object _gate = new();
    private ControllerPipeline _pipeline;
    private XInputReader? _reader;
    private IControllerOutput? _output;
    private GamepadState _lastIn, _lastOut;
    private uint? _previewSlot;

    public ControllerService(Func<IControllerOutput> outputFactory, ControllerProfile? profile = null)
    {
        _outputFactory = outputFactory;
        _pipeline = new ControllerPipeline(profile ?? ControllerProfile.Neutral);
    }

    public ControllerProfile Profile => Volatile.Read(ref _pipeline).Profile;

    public bool IsRunning => _reader is not null;

    /// <summary>Emplacement XInput (0 à 3) de la manette physique pendant que le service tourne.</summary>
    public uint? PhysicalSlot { get; private set; }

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

    public static uint? FindPhysicalSlot()
    {
        try
        {
            for (uint slot = 0; slot < 4; slot++)
                if (XInputReader.IsConnected(slot)) return slot;
        }
        catch (Exception ex) when (ex is DllNotFoundException or EntryPointNotFoundException)
        {
            // XInput absent (Windows Server, N) : pas de manette lisible
        }
        return null;
    }

    /// <summary>Crée la manette virtuelle et commence à appliquer les réglages.</summary>
    /// <exception cref="InvalidOperationException">Pas de manette branchée ou pilote absent ; le message est lisible tel quel.</exception>
    public void Start()
    {
        if (IsRunning) return;
        // La manette physique est cherchée AVANT de créer la virtuelle, sinon on risque de lire la virtuelle.
        var slot = FindPhysicalSlot() ?? throw new InvalidOperationException("Aucune manette détectée. Branche ta manette puis réessaie.");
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
        PhysicalSlot = slot;
        _reader = new XInputReader(slot, OnState);
        _reader.Start();
        StateChanged?.Invoke(this, EventArgs.Empty);
    }

    public void Stop()
    {
        _reader?.Dispose();
        _reader = null;
        _output?.Dispose();
        _output = null;
        PhysicalSlot = null;
        _previewSlot = null;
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
        }
    }

    /// <summary>
    /// État de la manette avant et après réglages, pour l'aperçu à l'écran.
    /// Quand le service est arrêté, lit la manette directement (rien n'est envoyé au jeu).
    /// </summary>
    public bool TryPreview(out GamepadState input, out GamepadState output)
    {
        if (IsRunning)
        {
            lock (_gate)
            {
                input = _lastIn;
                output = _lastOut;
            }
            return true;
        }
        _previewSlot ??= FindPhysicalSlot();
        if (_previewSlot is uint slot && XInputReader.TryRead(slot, out input, out _))
        {
            Volatile.Read(ref _pipeline).Process(in input, out output);
            return true;
        }
        _previewSlot = null; // débranchée : on recherche au prochain appel
        input = output = default;
        return false;
    }

    public void Dispose() => Stop();
}
