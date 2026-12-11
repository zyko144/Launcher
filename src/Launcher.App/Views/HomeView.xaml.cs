using System.Windows.Controls;
using System.Windows.Input;

namespace Launcher.App.Views;

public partial class HomeView : UserControl
{
    public HomeView() => InitializeComponent();

    /// <summary>La molette fait défiler la page, même au-dessus des rangées horizontales (qui la captureraient sinon).</summary>
    private void OnPreviewMouseWheel(object sender, MouseWheelEventArgs e)
    {
        PageScroll.ScrollToVerticalOffset(PageScroll.VerticalOffset - e.Delta);
        e.Handled = true;
    }
}
