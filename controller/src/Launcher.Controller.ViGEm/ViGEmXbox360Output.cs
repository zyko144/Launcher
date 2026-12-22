using System.Runtime.Versioning;
using Launcher.Controller.Engine;
using Launcher.Controller.Output;
using Nefarius.ViGEm.Client;
using Nefarius.ViGEm.Client.Exceptions;
using Nefarius.ViGEm.Client.Targets;

namespace Launcher.Controller.ViGEm;

/// <summary>
/// Sortie vers les jeux via le pilote ViGEmBus : une manette Xbox 360 virtuelle.
///
/// Choix gratuit en attendant mieux : ViGEmBus est archivé (plus de mises à jour depuis
/// novembre 2023) mais ses binaires signés fonctionnent sur Windows 10/11. Le pilote est
/// installé par l'utilisateur, avec son accord ; l'appli ne le télécharge jamais elle-même.
/// Remplaçable sans toucher au reste grâce à IControllerOutput.
/// </summary>
[SupportedOSPlatform("windows")]
public sealed class ViGEmXbox360Output : IControllerOutput
{
    private ViGEmClient? _client;
    private IXbox360Controller? _pad;

    public string Name => "ViGEmBus (Xbox 360 virtuelle)";

    /// <summary>Le pilote répond. Ouvre puis ferme une connexion de test.</summary>
    public bool IsAvailable
    {
        get
        {
            if (_client is not null) return true;
            try
            {
                using var probe = new ViGEmClient();
                return true;
            }
            catch (VigemBusNotFoundException) { return false; }
            catch (DllNotFoundException) { return false; }
        }
    }

    /// <summary>Emplacement XInput (0 à 3) pris par la manette virtuelle, ou -1 si inconnu.</summary>
    public int UserIndex
    {
        get
        {
            try { return _pad?.UserIndex ?? -1; }
            catch (Exception) { return -1; }
        }
    }

    public bool IsConnected => _pad is not null;

    public void Connect()
    {
        if (_pad is not null) return;
        try
        {
            _client = new ViGEmClient();
        }
        catch (VigemBusNotFoundException ex)
        {
            throw new InvalidOperationException(
                "Le pilote ViGEmBus n'est pas installé. Installe ViGEmBus 1.22 (gratuit) puis relance.", ex);
        }

        var pad = _client.CreateXbox360Controller();
        pad.AutoSubmitReport = false; // un seul envoi par état, pas un par axe
        pad.Connect();
        _pad = pad;
    }

    /// <summary>Écrit directement dans le rapport natif puis l'envoie : aucune allocation.</summary>
    public void Submit(in GamepadState state)
    {
        var pad = _pad;
        if (pad is null) return;
        pad.ButtonState = state.Buttons;
        pad.LeftTrigger = state.LeftTrigger;
        pad.RightTrigger = state.RightTrigger;
        pad.LeftThumbX = state.ThumbLX;
        pad.LeftThumbY = state.ThumbLY;
        pad.RightThumbX = state.ThumbRX;
        pad.RightThumbY = state.ThumbRY;
        pad.SubmitReport();
    }

    /// <summary>Débranche la manette virtuelle. Sert aussi d'arrêt d'urgence ; ne lève jamais.</summary>
    public void Disconnect()
    {
        var pad = _pad;
        _pad = null;
        try { pad?.Disconnect(); } catch (Exception) { /* déjà débranchée */ }
        _client?.Dispose();
        _client = null;
    }

    public void Dispose() => Disconnect();
}
