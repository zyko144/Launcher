using Launcher.Core.Games;
using Launcher.Integrations.Epic;
using Launcher.Integrations.Steam;
using Xunit;

namespace Launcher.Core.Tests;

public class StoreScannerTests
{
    private static string Fx(string name) => Path.Combine(AppContext.BaseDirectory, "Fixtures", name);

    private static string MakeSteam(params string[] manifests)
    {
        var steam = Path.Combine(Path.GetTempPath(), "steam-" + Guid.NewGuid().ToString("N"));
        var apps = Path.Combine(steam, "steamapps");
        Directory.CreateDirectory(apps);
        File.WriteAllText(Path.Combine(apps, "libraryfolders.vdf"), "\"libraryfolders\" { \"0\" { \"path\" \"" + steam.Replace("\\", "\\\\") + "\" } }");
        foreach (var m in manifests) File.Copy(Fx(m), Path.Combine(apps, m));
        return steam;
    }

    [Fact]
    public void Steam_reads_library_folders_from_the_real_file_format()
    {
        var steam = Path.Combine(Path.GetTempPath(), "steam-lf-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(Path.Combine(steam, "steamapps"));
        File.Copy(Fx("libraryfolders_ath.vdf"), Path.Combine(steam, "steamapps", "libraryfolders.vdf"));
        var paths = new SteamScanner(steam).LibraryPaths();
        Assert.Contains(@"D:\SteamLibrary", paths);
        Assert.Contains(@"C:\Program Files (x86)\Steam", paths);
        Directory.Delete(steam, true);
    }

    [Fact]
    public void Steam_finds_games_and_skips_tools()
    {
        var steam = MakeSteam("appmanifest_252950.acf", "appmanifest_228980.acf", "appmanifest_999.acf");
        var games = new SteamScanner(steam).Scan();
        var rl = games.Single(g => g.PlatformGameId == "252950");
        Assert.Equal("Rocket League", rl.Title);
        Assert.True(rl.IsInstalled);
        Assert.Equal("steam://rungameid/252950", rl.LaunchTarget);
        Assert.NotNull(rl.LastPlayedByStore);
        Assert.DoesNotContain(games, g => g.PlatformGameId == "228980");
        Assert.False(games.Single(g => g.PlatformGameId == "999").IsInstalled);
        Directory.Delete(steam, true);
    }

    [Fact]
    public void Epic_reads_main_game_and_ignores_dlc()
    {
        var rl = EpicScanner.ReadManifest(File.ReadAllText(Fx("epic_main.item")))!;
        Assert.Equal("epic:Sugar", rl.Id);
        Assert.True(rl.IsInstalled);
        Assert.StartsWith("com.epicgames.launcher://apps/9773aa1aa54f4f7b80e44bef04986cea%3A530145df28a24424923f5828cc9031a1%3ASugar", rl.LaunchTarget);
        Assert.Null(EpicScanner.ReadManifest(File.ReadAllText(Fx("epic_dlc.item"))));
        Assert.Null(EpicScanner.ReadManifest("pas du json"));
    }

    [Fact]
    public void Same_game_on_two_stores_shows_once_preferring_installed()
    {
        Assert.Equal(Game.Normalize("Rocket League"), Game.Normalize("Rocket League®"));
        var data = Path.Combine(Path.GetTempPath(), "lib-" + Guid.NewGuid().ToString("N") + ".json");
        var steamGame = new Game { Id = "steam:252950", Title = "Rocket League", Platform = GamePlatform.Steam, PlatformGameId = "252950", IsInstalled = false };
        var epicGame = new Game { Id = "epic:Sugar", Title = "Rocket League®", Platform = GamePlatform.Epic, PlatformGameId = "Sugar", IsInstalled = true };
        var lib = new LibraryService([new FakeScanner(GamePlatform.Steam, steamGame), new FakeScanner(GamePlatform.Epic, epicGame)], data);
        lib.Refresh();
        var entry = Assert.Single(lib.Entries());
        Assert.Equal("epic:Sugar", entry.Game.Id);
        Assert.Single(lib.Duplicates());
        File.Delete(data);
    }

    [Fact]
    public void User_data_survives_restart_and_a_broken_store_does_not_stop_others()
    {
        var data = Path.Combine(Path.GetTempPath(), "lib-" + Guid.NewGuid().ToString("N") + ".json");
        var g = new Game { Id = "steam:1", Title = "Jeu A", Platform = GamePlatform.Steam, PlatformGameId = "1", IsInstalled = true };
        var lib = new LibraryService([new FakeScanner(GamePlatform.Steam, g), new BrokenScanner()], data);
        var reports = lib.Refresh();
        Assert.Contains(reports, r => r.Platform == GamePlatform.Epic && r.Error is not null);
        lib.SetFavorite("steam:1", true);
        lib.RecordSession("steam:1", DateTimeOffset.UtcNow.AddMinutes(-30), DateTimeOffset.UtcNow);

        var reopened = new LibraryService([], data); // sans boutique : la dernière liste connue s'affiche
        var entry = Assert.Single(reopened.Entries());
        Assert.True(entry.User.IsFavorite);
        Assert.InRange(entry.User.PlaytimeSeconds, 1790, 1810);
        File.Delete(data);
    }

    [Fact]
    public void Manual_game_must_exist_and_is_kept()
    {
        var data = Path.Combine(Path.GetTempPath(), "lib-" + Guid.NewGuid().ToString("N") + ".json");
        var exe = Path.GetTempFileName();
        var lib = new LibraryService([], data);
        Assert.Throws<FileNotFoundException>(() => lib.AddManualGame(exe + ".absent"));
        var game = lib.AddManualGame(exe, "Mon jeu");
        lib.Refresh();
        Assert.Equal("Mon jeu", Assert.Single(lib.Entries()).DisplayTitle);
        Assert.Equal(exe, game.LaunchTarget);
        File.Delete(exe);
        File.Delete(data);
    }

    private sealed class FakeScanner(GamePlatform platform, params Game[] games) : IStoreScanner
    {
        public GamePlatform Platform => platform;
        public bool IsAvailable => true;
        public IReadOnlyList<Game> Scan() => games;
    }

    private sealed class BrokenScanner : IStoreScanner
    {
        public GamePlatform Platform => GamePlatform.Epic;
        public bool IsAvailable => true;
        public IReadOnlyList<Game> Scan() => throw new IOException("Dossier illisible");
    }
}

public class ArtworkTests
{
    [Fact]
    public void Steam_artwork_found_in_new_and_old_cache_layouts()
    {
        var steam = Path.Combine(Path.GetTempPath(), "steam-art-" + Guid.NewGuid().ToString("N"));
        var cache = Path.Combine(steam, "appcache", "librarycache");
        // Format vu chez Ath : un sous-dossier par image, nommé par une empreinte.
        Directory.CreateDirectory(Path.Combine(cache, "252950", "161e2a08"));
        Directory.CreateDirectory(Path.Combine(cache, "252950", "4a928c7a"));
        File.WriteAllText(Path.Combine(cache, "252950", "161e2a08", "library_capsule.jpg"), "x");
        File.WriteAllText(Path.Combine(cache, "252950", "4a928c7a", "library_hero.jpg"), "x");
        File.WriteAllText(Path.Combine(cache, "10_library_600x900.jpg"), "x");

        var art = new SteamArtwork(steam);
        Game G(string id) => new() { Id = "steam:" + id, Title = id, Platform = GamePlatform.Steam, PlatformGameId = id };
        var rl = art.Find(G("252950"));
        Assert.EndsWith("library_capsule.jpg", rl.Cover!);
        Assert.EndsWith("library_hero.jpg", rl.Hero!);
        Assert.Null(rl.Logo);
        Assert.EndsWith("10_library_600x900.jpg", art.Find(G("10")).Cover!);
        Assert.Equal(GameArtwork.None, art.Find(G("404")));
        Directory.Delete(steam, true);
    }

    [Fact]
    public void Running_game_is_matched_by_its_folder_only()
    {
        var root = Path.Combine(Path.GetTempPath(), "rocketleague");
        Assert.True(Launcher.Integrations.GameSessionTracker.IsUnder(Path.Combine(root, "Binaries", "RocketLeague.exe"), root));
        Assert.False(Launcher.Integrations.GameSessionTracker.IsUnder(Path.Combine(root + "2", "x.exe"), root));
    }
}

public class OnlineArtworkTests
{
    [Fact]
    public void Steam_search_match_is_exact_after_normalizing()
    {
        var json = """{"total":3,"items":[{"type":"app","name":"Hades II","id":1145350},{"type":"app","name":"Hades","id":1145360},{"type":"sub","name":"Hades","id":9}]}""";
        var results = Launcher.Integrations.OnlineArtwork.ParseSearch(json);
        Assert.Equal(2, results.Count);
        Assert.Equal("1145360", Launcher.Integrations.OnlineArtwork.BestMatch("Hades", results));
        Assert.Equal("1145360", Launcher.Integrations.OnlineArtwork.BestMatch("HADES®", results));
        Assert.Null(Launcher.Integrations.OnlineArtwork.BestMatch("Fortnite", results));
        Assert.Empty(Launcher.Integrations.OnlineArtwork.ParseSearch("pas du json"));
    }

    [Fact]
    public void Recent_games_use_the_exact_image_address_from_the_steam_store()
    {
        var json = """{"response":{"store_items":[{"appid":990080,"assets":{"asset_url_format":"steam/apps/990080/abc123/${FILENAME}?t=1","library_capsule":"library_600x900.jpg","library_hero":"library_hero.jpg","header":"header.jpg"}}]}}""";
        var urls = Launcher.Integrations.OnlineArtwork.ParseAssets(json);
        Assert.Equal("https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/990080/abc123/library_600x900.jpg?t=1", urls["library_capsule"]);
        Assert.False(urls.ContainsKey("asset_url_format"));
        Assert.Empty(Launcher.Integrations.OnlineArtwork.ParseAssets("{}"));
    }

    [Fact]
    public void Epic_game_gets_steam_images_once_and_unknown_game_is_not_asked_again()
    {
        var dir = Path.Combine(Path.GetTempPath(), "art-" + Guid.NewGuid().ToString("N"));
        var handler = new FakeWeb();
        var art = new Launcher.Integrations.OnlineArtwork(new HttpClient(handler), dir);
        Game G(string id, string title) => new() { Id = "epic:" + id, Title = title, Platform = GamePlatform.Epic, PlatformGameId = id };

        var hades = art.FetchAsync(G("Min", "Hades")).GetAwaiter().GetResult();
        Assert.NotNull(hades.Cover);
        Assert.NotNull(hades.Hero);
        Assert.Null(hades.Logo); // 404 sur les deux serveurs
        int calls = handler.Calls;
        art.FetchAsync(G("Min", "Hades")).GetAwaiter().GetResult();
        Assert.Equal(calls, handler.Calls); // déjà en cache

        var fortnite = art.FetchAsync(G("Fn", "Fortnite")).GetAwaiter().GetResult();
        Assert.Equal(GameArtwork.None, fortnite);
        Assert.True(art.AlreadyTried(G("Fn", "Fortnite")));
        Directory.Delete(dir, true);
    }

    private sealed class FakeWeb : HttpMessageHandler
    {
        public int Calls;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel)
        {
            Calls++;
            var url = request.RequestUri!.ToString();
            HttpResponseMessage R(System.Net.HttpStatusCode code, HttpContent? c = null) => new(code) { Content = c ?? new StringContent("") };
            if (url.Contains("storesearch"))
                return Task.FromResult(R(System.Net.HttpStatusCode.OK, new StringContent(url.Contains("Hades")
                    ? """{"items":[{"type":"app","name":"Hades","id":1145360}]}""" : """{"items":[]}""")));
            if (url.EndsWith("logo.png")) return Task.FromResult(R(System.Net.HttpStatusCode.NotFound));
            return Task.FromResult(R(System.Net.HttpStatusCode.OK, new ByteArrayContent(new byte[2048])));
        }
    }
}

public class EpicCatalogTests
{
    [Fact]
    public void Epic_exclusive_gets_images_from_the_local_catalog()
    {
        var json = """[{"title":"Alan Wake 2","releaseInfo":[{"appId":"AlanWake2"}],"keyImages":[{"type":"DieselGameBoxTall","url":"https://cdn1.epicgames.com/tall.jpg"},{"type":"DieselGameBox","url":"https://cdn1.epicgames.com/wide.jpg"},{"type":"DieselGameBoxLogo","url":"https://cdn1.epicgames.com/logo.png"}]}]""";
        var catalog = Launcher.Integrations.Epic.EpicCatalog.Parse(Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(json)));
        Game G(string id, string title) => new() { Id = "epic:" + id, Title = title, Platform = GamePlatform.Epic, PlatformGameId = id };
        var urls = catalog.UrlsFor(G("AlanWake2", "Alan Wake 2"));
        Assert.Equal("https://cdn1.epicgames.com/tall.jpg", urls["cover.jpg"]);
        Assert.Equal("https://cdn1.epicgames.com/wide.jpg", urls["hero.jpg"]);
        Assert.Equal("https://cdn1.epicgames.com/logo.png", urls["logo.png"]);
        Assert.Equal("https://cdn1.epicgames.com/tall.jpg", catalog.UrlsFor(G("autreId", "ALAN WAKE 2®"))["cover.jpg"]); // par le nom
        Assert.Empty(catalog.UrlsFor(G("x", "Inconnu")));
        Assert.Empty(Launcher.Integrations.Epic.EpicCatalog.Parse("n'importe quoi").UrlsFor(G("AlanWake2", "Alan Wake 2")));
    }
}

public class UpdaterTests
{
    private const string Release = """
        {"target_commitish":"098c1a69e686dae1bd102979da3fdf16bcd1c6e9","assets":[
          {"name":"notes.txt","size":3,"browser_download_url":"https://x/notes.txt"},
          {"name":"Pulse.exe","size":173555092,"digest":"sha256:ae68","browser_download_url":"https://github.com/zyko144/Launcher/releases/download/dernier/Pulse.exe"}]}
        """;

    [Fact]
    public void Newer_release_is_an_update_same_commit_is_not()
    {
        var update = Launcher.Integrations.AppUpdater.Parse(Release, "5f89f46aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
        Assert.NotNull(update);
        Assert.Equal("ae68", update!.Sha256);
        Assert.Equal(173555092, update.Size);
        Assert.EndsWith("Pulse.exe", update.DownloadUrl);
        Assert.Null(Launcher.Integrations.AppUpdater.Parse(Release, "098c1a69e686dae1bd102979da3fdf16bcd1c6e9"));
        Assert.Null(Launcher.Integrations.AppUpdater.Parse(Release, "098c1a6")); // commit court
        Assert.Null(Launcher.Integrations.AppUpdater.Parse("{}", "abc1234"));
    }

    [Fact]
    public void Download_is_checked_against_github_digest()
    {
        var bytes = new byte[5000];
        new Random(1).NextBytes(bytes);
        var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes));
        var dir = Path.Combine(Path.GetTempPath(), "upd-" + Guid.NewGuid().ToString("N"));
        var updater = new Launcher.Integrations.AppUpdater(new HttpClient(new Fixed(bytes)));

        var ok = updater.DownloadAsync(new("abc1234", "https://x/Pulse.exe", bytes.Length, hash), dir).GetAwaiter().GetResult();
        Assert.Equal(bytes.Length, new FileInfo(ok).Length);
        Assert.Throws<InvalidDataException>(() => updater.DownloadAsync(new("abc1234", "https://x/Pulse.exe", bytes.Length, new string('0', 64)), dir).GetAwaiter().GetResult());
        Assert.Throws<InvalidDataException>(() => updater.DownloadAsync(new("abc1234", "https://x/Pulse.exe", bytes.Length + 1, null), dir).GetAwaiter().GetResult());
        Directory.Delete(dir, true);
    }

    private sealed class Fixed(byte[] body) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel) =>
            Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.OK) { Content = new ByteArrayContent(body) });
    }
}
