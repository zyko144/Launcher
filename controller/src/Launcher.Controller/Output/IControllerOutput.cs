using Launcher.Controller.Engine;

namespace Launcher.Controller.Output;

/// <summary>
/// Sortie vers le jeu : une manette virtuelle Xbox qui reçoit l'état traité.
/// Aucune implémentation livrable tant que le pilote n'est pas choisi
/// (ViGEmBus archivé, VirtualPad propriétaire, ou pilote maison) : voir l'analyse technique.
/// </summary>
public interface IControllerOutput : IDisposable
{
    /// <summary>Nom affiché dans l'interface (ex. "VirtualPad", "Aucune").</summary>
    string Name { get; }

    /// <summary>Le pilote est installé et utilisable.</summary>
    bool IsAvailable { get; }

    /// <summary>Crée la manette virtuelle. Échoue explicitement si le pilote manque.</summary>
    void Connect();

    /// <summary>Envoie un état. Appelé sur le thread d'entrée : doit être sans allocation.</summary>
    void Submit(in GamepadState state);

    /// <summary>Retire la manette virtuelle et rend la main à la manette physique (arrêt d'urgence compris).</summary>
    void Disconnect();
}

/// <summary>Sortie inactive : utilisée tant qu'aucun pilote n'est disponible, ou en mode test seul.</summary>
public sealed class NoOutput : IControllerOutput
{
    public string Name => "Aucune";
    public bool IsAvailable => false;
    public void Connect() => throw new InvalidOperationException("Aucun pilote de manette virtuelle n'est installé.");
    public void Submit(in GamepadState state) { }
    public void Disconnect() { }
    public void Dispose() { }
}
