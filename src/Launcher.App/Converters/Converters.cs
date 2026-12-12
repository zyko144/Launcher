using System.Globalization;
using System.Windows;
using System.Windows.Data;
using System.Windows.Media.Imaging;

namespace Launcher.App.Converters;

/// <summary>
/// Chemin d'image → image affichable. Chargée en mémoire (le fichier de Steam n'est pas verrouillé)
/// et décodée à la largeur demandée en paramètre, pour ne pas garder des images 4K pour des vignettes.
/// </summary>
public sealed class ImagePathConverter : IValueConverter
{
    public object? Convert(object? value, Type targetType, object? parameter, CultureInfo culture)
    {
        if (value is not string path || !File.Exists(path)) return DependencyProperty.UnsetValue;
        try
        {
            var image = new BitmapImage();
            image.BeginInit();
            image.CacheOption = BitmapCacheOption.OnLoad;
            image.CreateOptions = BitmapCreateOptions.IgnoreColorProfile;
            image.UriSource = new Uri(path, UriKind.Absolute);
            if (parameter is string w && int.TryParse(w, NumberStyles.Integer, CultureInfo.InvariantCulture, out var width))
                image.DecodePixelWidth = width;
            image.EndInit();
            image.Freeze();
            return image;
        }
        catch (Exception ex) when (ex is IOException or NotSupportedException or UnauthorizedAccessException)
        {
            return DependencyProperty.UnsetValue; // image abîmée : la tuile affiche les initiales
        }
    }

    public object ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

/// <summary>Vrai → visible ; faux → masqué. Avec le paramètre « invert », l'inverse.</summary>
public sealed class BoolToVisibilityConverter : IValueConverter
{
    public object Convert(object? value, Type targetType, object? parameter, CultureInfo culture)
    {
        bool v = value is true;
        if (parameter as string == "invert") v = !v;
        return v ? Visibility.Visible : Visibility.Collapsed;
    }

    public object ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}

/// <summary>Ajoute un décalage à un nombre (ex. largeur moins les marges).</summary>
public sealed class OffsetConverter : IValueConverter
{
    public double Offset { get; set; }

    public object Convert(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        value is double d ? Math.Max(0, d + Offset) : 0.0;

    public object ConvertBack(object? value, Type targetType, object? parameter, CultureInfo culture) =>
        throw new NotSupportedException();
}
