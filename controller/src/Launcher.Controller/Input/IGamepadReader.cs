namespace Launcher.Controller.Input;

/// <summary>Une manette physique lue en continu (XInput ou HID PlayStation).</summary>
public interface IGamepadReader : IDisposable
{
    /// <summary>Nom affiché, ex. « Manette PS5 (DualSense) · USB ».</summary>
    string Name { get; }

    /// <summary>Faux quand la manette a été débranchée.</summary>
    bool IsAlive { get; }

    /// <summary>Batterie, ou null pour une manette filaire ou inconnue.</summary>
    BatteryInfo? Battery { get; }

    void Start();
}
