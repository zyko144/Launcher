using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace Launcher.App.Converters;

/// <summary>
/// Image chargée en arrière-plan, décodée à la taille affichée et gardée en cache.
/// Remplace un Source/ImageSource lié à un chemin : l'interface ne bloque plus pendant le décodage,
/// et revenir sur une page ne redécode rien.
/// Usage : &lt;ImageBrush conv:AsyncImage.Path="{Binding CoverPath}" conv:AsyncImage.Width="168" /&gt;
/// </summary>
public static class AsyncImage
{
    public static readonly DependencyProperty PathProperty = DependencyProperty.RegisterAttached(
        "Path", typeof(string), typeof(AsyncImage), new PropertyMetadata(null, OnChanged));

    /// <summary>Largeur affichée en pixels logiques ; le décodage tient compte de l'échelle Windows.</summary>
    public static readonly DependencyProperty WidthProperty = DependencyProperty.RegisterAttached(
        "Width", typeof(int), typeof(AsyncImage), new PropertyMetadata(0, OnChanged));

    public static string? GetPath(DependencyObject o) => (string?)o.GetValue(PathProperty);
    public static void SetPath(DependencyObject o, string? value) => o.SetValue(PathProperty, value);
    public static int GetWidth(DependencyObject o) => (int)o.GetValue(WidthProperty);
    public static void SetWidth(DependencyObject o, int value) => o.SetValue(WidthProperty, value);

    private const int CacheSize = 300;
    private static readonly Dictionary<(string, int), LinkedListNode<((string, int) Key, BitmapSource Image)>> Index = new();
    private static readonly LinkedList<((string, int) Key, BitmapSource Image)> Recent = new();
    private static readonly SemaphoreSlim Decoders = new(Math.Max(2, Environment.ProcessorCount / 2));
    private static double? _scale;

    private static double Scale => _scale ??= Application.Current?.MainWindow is { } w ? VisualTreeHelper.GetDpi(w).DpiScaleX : 1.0;

    private static async void OnChanged(DependencyObject target, DependencyPropertyChangedEventArgs e)
    {
        var path = GetPath(target);
        int width = GetWidth(target);
        if (string.IsNullOrEmpty(path))
        {
            Apply(target, null);
            return;
        }
        int pixels = width > 0 ? (int)Math.Ceiling(width * Scale) : 0;
        var key = (path, pixels);
        if (TryGet(key, out var cached))
        {
            Apply(target, cached);
            return;
        }
        Apply(target, null); // tuile recyclée : pas d'ancienne image pendant le chargement
        var image = await Task.Run(() => Decode(path, pixels));
        if (image is null) return;
        Add(key, image);
        if (GetPath(target) == path) Apply(target, image); // toujours la même image demandée ?
    }

    private static BitmapSource? Decode(string path, int pixels)
    {
        Decoders.Wait();
        try
        {
            var bytes = File.ReadAllBytes(path); // lecture puis décodage en mémoire : le fichier n'est jamais verrouillé
            var image = new BitmapImage();
            image.BeginInit();
            image.CacheOption = BitmapCacheOption.OnLoad;
            image.CreateOptions = BitmapCreateOptions.IgnoreColorProfile;
            image.StreamSource = new MemoryStream(bytes);
            if (pixels > 0) image.DecodePixelWidth = pixels;
            image.EndInit();
            image.Freeze();
            return image;
        }
        catch (Exception ex) when (ex is IOException or NotSupportedException or UnauthorizedAccessException or ArgumentException)
        {
            return null; // image abîmée : la tuile garde ses initiales
        }
        finally
        {
            Decoders.Release();
        }
    }

    private static void Apply(DependencyObject target, ImageSource? image)
    {
        switch (target)
        {
            case ImageBrush brush: brush.ImageSource = image; break;
            case Image img: img.Source = image; break;
        }
    }

    private static bool TryGet((string, int) key, out BitmapSource image)
    {
        if (Index.TryGetValue(key, out var node))
        {
            Recent.Remove(node);
            Recent.AddFirst(node);
            image = node.Value.Image;
            return true;
        }
        image = null!;
        return false;
    }

    private static void Add((string, int) key, BitmapSource image)
    {
        if (Index.ContainsKey(key)) return;
        Index[key] = Recent.AddFirst((key, image));
        while (Recent.Count > CacheSize)
        {
            Index.Remove(Recent.Last!.Value.Key);
            Recent.RemoveLast();
        }
    }
}
