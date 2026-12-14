// Mesure du coût du moteur manette, et export des sorties pour visualisation.
//   dotnet run -c Release                → mesure
//   dotnet run -c Release -- dump <dir>  → CSV des transformations (pour les images)
using System.Diagnostics;
using System.Globalization;
using System.Numerics;
using Launcher.Controller.Engine;

if (args.Length >= 2 && args[0] == "dump")
{
    Dump(args[1]);
    return;
}

var profiles = new (string Name, ControllerProfile Profile)[]
{
    ("Neutre (passage direct)", ControllerProfile.Neutral),
    ("Cercle, défaut Steam (8192)", new ControllerProfile()),
    ("Croix + courbe + anti-zone morte", new ControllerProfile
    {
        LeftStick = new StickSettings { Shape = DeadZoneShape.Cross, InnerDeadzone = 0.1f, OuterDeadzone = 0.05f, Curve = ResponseCurve.Wide, AntiDeadzone = 0.2f, AntiDeadzoneBuffer = 0.05f },
        RightStick = new StickSettings { Shape = DeadZoneShape.Square, InnerDeadzone = 0.1f, Curve = ResponseCurve.Custom, CustomExponent = 1.7f, Sensitivity = 1.2f },
        LeftTrigger = new TriggerSettings { InnerDeadzone = 0.05f, Curve = ResponseCurve.Relaxed },
        RightTrigger = new TriggerSettings { InnerDeadzone = 0.05f },
    }),
};

const int Samples = 20_000_000;
var inputs = new GamepadState[4096];
var rng = new Random(42);
for (int i = 0; i < inputs.Length; i++)
{
    inputs[i] = new GamepadState
    {
        ThumbLX = (short)rng.Next(short.MinValue, short.MaxValue), ThumbLY = (short)rng.Next(short.MinValue, short.MaxValue),
        ThumbRX = (short)rng.Next(short.MinValue, short.MaxValue), ThumbRY = (short)rng.Next(short.MinValue, short.MaxValue),
        LeftTrigger = (byte)rng.Next(256), RightTrigger = (byte)rng.Next(256),
    };
}

Console.WriteLine($"Machine : {Environment.ProcessorCount} cœurs, {RuntimeInformationText()}");
Console.WriteLine($"{Samples:N0} états de manette complets (2 sticks + 2 gâchettes) par profil\n");
foreach (var (name, profile) in profiles)
{
    var pipeline = new ControllerPipeline(profile);
    long checksum = 0;
    for (int i = 0; i < 200_000; i++) { pipeline.Process(in inputs[i & 4095], out var w); checksum += w.ThumbLX; }

    long allocBefore = GC.GetAllocatedBytesForCurrentThread();
    long t0 = Stopwatch.GetTimestamp();
    for (int i = 0; i < Samples; i++)
    {
        pipeline.Process(in inputs[i & 4095], out var o);
        checksum += o.ThumbLX + o.ThumbRY + o.LeftTrigger;
    }
    long t1 = Stopwatch.GetTimestamp();
    long alloc = GC.GetAllocatedBytesForCurrentThread() - allocBefore;
    double ns = Stopwatch.GetElapsedTime(t0, t1).TotalNanoseconds / Samples;
    Console.WriteLine($"{name,-34} {ns,7:F1} ns par état   alloc : {alloc} octet(s)   (contrôle {checksum % 1000})");
}

Console.WriteLine("\nRepère : une manette à 1000 Hz envoie un état toutes les 1 000 000 ns.");

static string RuntimeInformationText() =>
    $"{System.Runtime.InteropServices.RuntimeInformation.OSDescription.Trim()}, {System.Runtime.InteropServices.RuntimeInformation.FrameworkDescription}";

static void Dump(string dir)
{
    Directory.CreateDirectory(dir);
    var ci = CultureInfo.InvariantCulture;
    var shapes = new (string File, StickSettings Settings)[]
    {
        ("circle", new StickSettings { Shape = DeadZoneShape.Circle, InnerDeadzone = 0.2f, OuterDeadzone = 0.1f }),
        ("square", new StickSettings { Shape = DeadZoneShape.Square, InnerDeadzone = 0.2f, OuterDeadzone = 0.1f }),
        ("cross", new StickSettings { Shape = DeadZoneShape.Cross, InnerDeadzone = 0.2f, OuterDeadzone = 0.1f }),
    };
    foreach (var (file, settings) in shapes)
    {
        var p = new StickProcessor(settings);
        using var w = new StreamWriter(Path.Combine(dir, $"grid_{file}.csv"));
        w.WriteLine("ix,iy,ox,oy");
        const int n = 160;
        for (int i = 0; i <= n; i++)
        for (int j = 0; j <= n; j++)
        {
            var v = new Vector2(i * 2f / n - 1f, j * 2f / n - 1f);
            if (v.Length() > 1.0001f) continue; // stick physique : course circulaire
            var o = p.Process(v);
            w.WriteLine(string.Create(ci, $"{v.X},{v.Y},{o.X},{o.Y}"));
        }
    }

    using (var w = new StreamWriter(Path.Combine(dir, "curves.csv")))
    {
        w.WriteLine("curve,input,output");
        foreach (ResponseCurve c in new[] { ResponseCurve.Aggressive, ResponseCurve.Linear, ResponseCurve.Relaxed, ResponseCurve.Wide, ResponseCurve.ExtraWide })
        {
            var p = new StickProcessor(new StickSettings { InnerDeadzone = 0.1f, Curve = c });
            for (int i = 0; i <= 200; i++)
            {
                float x = i / 200f;
                w.WriteLine(string.Create(ci, $"{c},{x},{p.Process(new Vector2(x, 0f)).X}"));
            }
        }
    }

    using (var w = new StreamWriter(Path.Combine(dir, "anti.csv")))
    {
        w.WriteLine("mode,input,output");
        var modes = new (string Name, StickSettings S)[]
        {
            ("sans", new StickSettings { InnerDeadzone = 0.1f, Curve = ResponseCurve.Wide }),
            ("steam", new StickSettings { InnerDeadzone = 0.1f, Curve = ResponseCurve.Wide, AntiDeadzone = 0.25f, SteamCurveOrder = true }),
            ("corrige", new StickSettings { InnerDeadzone = 0.1f, Curve = ResponseCurve.Wide, AntiDeadzone = 0.25f, SteamCurveOrder = false }),
        };
        foreach (var (name, s) in modes)
        {
            var p = new StickProcessor(s);
            for (int i = 0; i <= 400; i++)
            {
                float x = i / 400f;
                w.WriteLine(string.Create(ci, $"{name},{x},{p.Process(new Vector2(x, 0f)).X}"));
            }
        }
    }
    Console.WriteLine($"CSV écrits dans {dir}");
}
