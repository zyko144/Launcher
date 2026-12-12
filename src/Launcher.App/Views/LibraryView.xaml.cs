using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using Launcher.App.ViewModels;

namespace Launcher.App.Views;

/// <summary>
/// Découpe la liste des jeux en rangées selon la largeur, pour que la grille soit virtualisée
/// (WPF ne virtualise pas un WrapPanel).
/// </summary>
public partial class LibraryView : UserControl
{
    private const double TileWidth = 168 + 16; // tuile + marge (Themes/Controls.xaml, GameTile)
    private LibraryViewModel? _vm;
    private int _columns;

    public LibraryView()
    {
        InitializeComponent();
        DataContextChanged += (_, _) =>
        {
            if (_vm is not null) _vm.PropertyChanged -= OnVmChanged;
            _vm = DataContext as LibraryViewModel;
            if (_vm is not null) _vm.PropertyChanged += OnVmChanged;
            Rebuild();
        };
    }

    private void OnVmChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (e.PropertyName is nameof(LibraryViewModel.Visible) or "" or null) Rebuild();
    }

    private void OnSizeChanged(object sender, SizeChangedEventArgs e)
    {
        if (Columns() != _columns) Rebuild();
    }

    private int Columns() => Math.Max(1, (int)((Rows.ActualWidth - 12) / TileWidth)); // 12 : barre de défilement

    private void Rebuild()
    {
        if (_vm is null) return;
        _columns = Columns();
        var games = _vm.Visible;
        var rows = new List<GameViewModel[]>((games.Count + _columns - 1) / _columns);
        for (int i = 0; i < games.Count; i += _columns)
            rows.Add(games.Skip(i).Take(_columns).ToArray());
        Rows.ItemsSource = rows;
    }
}
