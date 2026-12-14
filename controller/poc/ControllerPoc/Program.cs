// Preuve de concept : lit une vraie manette (XInput), applique un profil, l'envoie aux jeux
// via une manette Xbox virtuelle (ViGEmBus) et mesure les temps en direct.
//
//   dotnet run -c Release -- [cercle|carre|croix] [zone morte 0-32767, ou "defaut" = 8192 comme Steam] [--sortie] [--latence]
//   ex. : dotnet run -c Release -- croix 8192 --sortie --latence
//
//   --sortie   crée la manette virtuelle (pilote ViGEmBus requis) : les jeux reçoivent la sortie traitée
//   --latence  mesure le délai envoi → manette virtuelle visible dans XInput (occupe un cœur pendant le test)
//   --steam <appid>  reprend les réglages manette Steam du jeu (Rocket League = 252950) au lieu de la forme et de la zone morte
//                    ex. : dotnet run -c Release -- --steam 252950 --sortie
//
// Touches : Espace = coupe/rétablit la sortie (comparer avec et sans), Échap = quitter (débranche tout).
using System.Diagnostics;
using Launcher.Controller.Engine;
using Launcher.Controller.Input;
using Launcher.Controller.Output;
using Launcher.Controller.SteamImport;
using Launcher.Controller.ViGEm;

var options = args.Where(a => a.StartsWith("--")).Select(a => a.ToLowerInvariant()).ToHashSet();
var positional = args.Where(a => !a.StartsWith("--")).ToArray();
bool wantOutput = options.Contains("--sortie");
bool wantLatency = options.Contains("--latence") && wantOutput;

var shape = (positional.Length > 0 ? positional[0] : "cercle").ToLowerInvariant() switch
{
    "carre" or "carré" or "square" => DeadZoneShape.Square,
    "croix" or "cross" => DeadZoneShape.Cross,
    _ => DeadZoneShape.Circle,
};
int innerSteam = positional.Length > 1 && int.TryParse(positional[1], out var v) ? Math.Clamp(v, 0, 29000) : SteamUnits.DefaultDeadzone;
var stick = StickSettings.FromSteam(DeadzoneMode.Custom, innerDeadzone: innerSteam, shape: shape);

var profile = new ControllerProfile
{
    Name = $"{shape}, zone morte {innerSteam}",
    LeftStick = stick,
    RightStick = stick,
};

int steamFlag = Array.FindIndex(args, a => a.Equals("--steam", StringComparison.OrdinalIgnoreCase));
if (steamFlag >= 0)
{
    if (steamFlag + 1 >= args.Length) { Console.WriteLine("Donne l'identifiant Steam du jeu, ex. : --steam 252950"); return 1; }
    string appId = args[steamFlag + 1];
    var files = SteamConfigLocator.FindConfigs(SteamConfigLocator.DefaultSteamPath, appId);
    if (files.Count == 0)
    {
        Console.WriteLine($"Aucune config manette Steam trouvée pour le jeu {appId} dans {SteamConfigLocator.DefaultSteamPath}.");
        Console.WriteLine("Ouvre une fois la config manette du jeu dans Steam (et modifie-la) pour que Steam l'enregistre.");
        return 1;
    }
    Console.WriteLine($"Configs trouvées ({files.Count}) :");
    foreach (var f in files) Console.WriteLine($"  {f}");
    var import = SteamControllerImport.ImportFile(files[0]);
    Console.WriteLine($"\nImport de : {files[0]}  (titre : {import.Title ?? "sans titre"})");
    foreach (var s in new[] { import.LeftStick, import.RightStick })
    {
        if (s is null) continue;
        Console.WriteLine($"  {s.Source} · mode {s.Mode} · zone morte appliquée {s.Settings.InnerDeadzoneSteam}");
        foreach (var kv in s.RawSettings) Console.WriteLine($"      {kv.Key} = {kv.Value}{(s.UnmappedKeys.Contains(kv.Key) ? "   (pas encore traduit)" : "")}");
    }
    if (!import.IsComplete)
        Console.WriteLine("\nCertains réglages Steam ne sont pas encore traduits : copie ce texte à Claude pour qu'il les ajoute.");
    profile = import.ToProfile($"Steam {appId}");
    Console.WriteLine("\nAppuie sur Entrée pour lancer la démo avec ces réglages.");
    Console.ReadLine();
}
var pipeline = new ControllerPipeline(profile);

// 1. Trouver la manette physique AVANT de créer la virtuelle (sinon on risque de lire la virtuelle).
uint slot = 0;
while (slot < 4 && !XInputReader.IsConnected(slot)) slot++;
if (slot == 4)
{
    Console.WriteLine("Aucune manette XInput détectée. Branche une manette Xbox (ou compatible) et relance.");
    return 1;
}

// 2. Sortie virtuelle, si demandée.
IControllerOutput output = new NoOutput();
int virtualSlot = -1;
if (wantOutput)
{
    var vigem = new ViGEmXbox360Output();
    try
    {
        vigem.Connect();
        output = vigem;
        Thread.Sleep(300); // laisse Windows énumérer la manette virtuelle
        virtualSlot = vigem.UserIndex;
    }
    catch (InvalidOperationException ex)
    {
        Console.WriteLine(ex.Message);
        Console.WriteLine("Lien : https://github.com/nefarius/ViGEmBus/releases (ViGEmBus_1.22.0_x64_x86_arm64.exe)");
        vigem.Dispose();
        return 2;
    }
}
if (wantLatency && virtualSlot < 0)
{
    Console.WriteLine("Emplacement de la manette virtuelle inconnu : mesure de latence désactivée.");
    wantLatency = false;
}

// 3. Boucle d'entrée : lecture → traitement → envoi. Rien n'alloue ici.
var processTicks = new long[4096];
var hopTicks = new long[4096];
long processCount = 0, hopCount = 0, pollGapMaxTicks = 0, lastPollTs = 0;
var outputEnabled = new Flag { Value = true };
GamepadState lastIn = default, lastOut = default;
short lastSentLX = 0;
long lastSentTs = 0;
object gate = new();

using var reader = new XInputReader(slot, (in GamepadState input, long readTs) =>
{
    long t0 = Stopwatch.GetTimestamp();
    pipeline.Process(in input, out var processed);
    long t1 = Stopwatch.GetTimestamp();
    if (outputEnabled.Value) output.Submit(in processed);
    else output.Submit(in input); // sortie coupée : la virtuelle recopie la physique telle quelle
    long t2 = Stopwatch.GetTimestamp();
    lock (gate)
    {
        processTicks[processCount++ & 4095] = (t1 - t0) + (t2 - t1);
        if (lastPollTs != 0) pollGapMaxTicks = Math.Max(pollGapMaxTicks, readTs - lastPollTs);
        lastPollTs = readTs;
        lastIn = input;
        lastOut = outputEnabled.Value ? processed : input;
        lastSentLX = lastOut.ThumbLX;
        lastSentTs = t2;
    }
});
reader.Start();

// 4. Mesure optionnelle : temps entre l'envoi et l'apparition de la valeur sur la manette virtuelle.
var latencyCts = new CancellationTokenSource();
Thread? latencyThread = null;
if (wantLatency)
{
    latencyThread = new Thread(() =>
    {
        uint lastPacket = 0;
        while (!latencyCts.IsCancellationRequested)
        {
            if (XInputReader.TryRead((uint)virtualSlot, out var v, out var packet) && packet != lastPacket)
            {
                long now = Stopwatch.GetTimestamp();
                lastPacket = packet;
                lock (gate)
                {
                    if (v.ThumbLX == lastSentLX && lastSentTs != 0)
                    {
                        hopTicks[hopCount++ & 4095] = now - lastSentTs;
                        lastSentTs = 0; // une mesure par envoi
                    }
                }
            }
            Thread.SpinWait(50);
        }
    }) { IsBackground = true, Priority = ThreadPriority.AboveNormal, Name = "Latence" };
    latencyThread.Start();
}

// 5. Affichage (thread séparé de la boucle d'entrée).
Console.CursorVisible = false;
Console.Clear();
Console.WriteLine($"Manette physique : emplacement {slot}   ·   profil : {profile.Name}");
Console.WriteLine(wantOutput
    ? $"Sortie : {output.Name}, emplacement {virtualSlot}   ·   Espace = couper/rétablir   ·   Échap = quitter"
    : "Sortie : aucune (ajoute --sortie pour envoyer aux jeux)   ·   Échap = quitter");
static double Us(long ticks) => ticks * 1_000_000.0 / Stopwatch.Frequency;
static string Stats(long[] buffer, long n)
{
    int len = (int)Math.Min(n, buffer.Length);
    if (len == 0) return "pas encore de mesure";
    var copy = buffer[..len];
    Array.Sort(copy);
    return $"médiane {Us(copy[len / 2]),7:F1} µs   99e centile {Us(copy[(int)(len * 0.99)]),7:F1} µs   max {Us(copy[len - 1]),7:F1} µs";
}

while (true)
{
    if (Console.KeyAvailable)
    {
        var key = Console.ReadKey(true).Key;
        if (key == ConsoleKey.Escape) break;
        if (key == ConsoleKey.Spacebar) outputEnabled.Value = !outputEnabled.Value;
    }

    GamepadState i, o;
    string process, hop;
    long gap;
    lock (gate)
    {
        i = lastIn;
        o = lastOut;
        process = Stats(processTicks, processCount);
        hop = Stats(hopTicks, hopCount);
        gap = pollGapMaxTicks;
    }

    Console.SetCursorPosition(0, 3);
    Console.WriteLine($"Réglages : {(outputEnabled.Value ? "ACTIFS            " : "COUPÉS (passage direct)")}");
    Console.WriteLine($"Stick gauche  entrée {Fmt(i.ThumbLX, i.ThumbLY)}   sortie {Fmt(o.ThumbLX, o.ThumbLY)}      ");
    Console.WriteLine($"Stick droit   entrée {Fmt(i.ThumbRX, i.ThumbRY)}   sortie {Fmt(o.ThumbRX, o.ThumbRY)}      ");
    Console.WriteLine($"Gâchettes     entrée {i.LeftTrigger,3} / {i.RightTrigger,3}          sortie {o.LeftTrigger,3} / {o.RightTrigger,3}      ");
    Console.WriteLine();
    Console.WriteLine($"Traitement + envoi        : {process}      ");
    if (wantLatency)
        Console.WriteLine($"Envoi → visible en XInput : {hop}      ");
    Console.WriteLine($"Écart max entre 2 lectures : {Us(gap) / 1000.0,5:F2} ms (lecture XInput par interrogation, ≈ 1 ms)      ");
    Console.WriteLine("Objectif : moins de 1 ms ajoutée au total.");
    Thread.Sleep(50);
}

latencyCts.Cancel();
latencyThread?.Join(200);
reader.Dispose();
output.Dispose(); // débranche la manette virtuelle : le jeu retrouve la manette physique
Console.CursorVisible = true;
return 0;

static string Fmt(short x, short y) => $"({Axis.ToUnit(x),6:F3}, {Axis.ToUnit(y),6:F3})";

/// <summary>Booléen partagé entre threads sans verrou.</summary>
sealed class Flag
{
    public volatile bool Value;
}
