using Forms = System.Windows.Forms;

namespace Launcher.App;

/// <summary>Icône dans la zone de notification (près de l'horloge) : ouvrir, manette virtuelle, quitter.</summary>
internal sealed class TrayIcon : IDisposable
{
    private readonly Forms.NotifyIcon _icon;

    public TrayIcon(Action open, Action toggleController, Func<bool> controllerActive, Action quit)
    {
        var menu = new Forms.ContextMenuStrip();
        menu.Items.Add("Ouvrir Pulse", null, (_, _) => open());
        var controller = new Forms.ToolStripMenuItem("Manette virtuelle", null, (_, _) => toggleController());
        menu.Items.Add(controller);
        menu.Items.Add(new Forms.ToolStripSeparator());
        menu.Items.Add("Quitter", null, (_, _) => quit());
        menu.Opening += (_, _) => controller.Checked = controllerActive();

        _icon = new Forms.NotifyIcon
        {
            Icon = (Environment.ProcessPath is { } exe ? System.Drawing.Icon.ExtractAssociatedIcon(exe) : null) ?? System.Drawing.SystemIcons.Application,
            Text = "Pulse",
            ContextMenuStrip = menu,
            Visible = true,
        };
        _icon.MouseClick += (_, e) =>
        {
            if (e.Button == Forms.MouseButtons.Left) open();
        };
    }

    public void Notify(string text) => _icon.ShowBalloonTip(4000, "Pulse", text, Forms.ToolTipIcon.None);

    public void Dispose()
    {
        _icon.Visible = false;
        _icon.Dispose();
    }
}
