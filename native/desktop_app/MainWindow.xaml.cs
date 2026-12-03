using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Shapes;
using System.Windows.Threading;

namespace NextMovesDesktop;

/// <summary>
/// Prism-inspired lightweight event aggregator for decoupled desktop state updates.
/// </summary>
public sealed class SimpleEventAggregator
{
    private readonly Dictionary<Type, List<Delegate>> _subscribers = new();
    private readonly object _gate = new();

    public void Subscribe<TPayload>(Action<TPayload> handler)
    {
        lock (_gate)
        {
            if (!_subscribers.TryGetValue(typeof(TPayload), out var list))
            {
                list = new List<Delegate>();
                _subscribers[typeof(TPayload)] = list;
            }
            list.Add(handler);
        }
    }

    public void Publish<TPayload>(TPayload payload)
    {
        List<Delegate> snapshot;
        lock (_gate)
        {
            if (!_subscribers.TryGetValue(typeof(TPayload), out var list))
                return;
            snapshot = list.ToList();
        }
        foreach (var del in snapshot)
        {
            if (del is Action<TPayload> action)
                action(payload);
        }
    }
}

public sealed record ArticlesUpdatedEvent(string Country, bool OfflineMode);

public sealed class ArticleItem
{
    public string Id { get; set; } = "";
    public string Headline { get; set; } = "";
    public string Deck { get; set; } = "";
    public string Section { get; set; } = "Synthesis";
    public int Rank { get; set; }
    public double LikelihoodPct { get; set; }
    public List<string> Paragraphs { get; set; } = new();
    public List<string> Sources { get; set; } = new();
    public string Timestamp { get; set; } = "";
    public string Kind { get; set; } = "all";

    public string RankSectionLabel => $"#{Rank}  •  {Section.ToUpperInvariant()}";
    public string LikelihoodLabel => $"{LikelihoodPct:F1}%";
}

public sealed class RvolAssetItem
{
    public string Ticker { get; set; } = "";
    public double Rvol { get; set; }
    public double MomentumPct { get; set; }
    public string Regime { get; set; } = "";
}

public sealed class RelationEdgeItem
{
    public string Source { get; set; } = "";
    public string Target { get; set; } = "";
    public double Weight { get; set; }
    public string RelationType { get; set; } = "";
}

public partial class MainWindow : Window
{
    private const bool TRADE_EXECUTION_ENABLED = false;
    private const bool NO_TX_MODE = true;
    private const string LocalApiBase = "http://127.0.0.1:3000";

    private readonly SimpleEventAggregator _events = new();
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(8) };
    private readonly DispatcherTimer _aiComposeTimer;
    private readonly ObservableCollection<ArticleItem> _visibleArticles = new();

    private readonly List<ArticleItem> _allArticles = new();
    private readonly List<RvolAssetItem> _rvolAssets = new();
    private readonly List<RelationEdgeItem> _relations = new();
    private readonly Dictionary<string, double> _liveWsPrices = new(StringComparer.OrdinalIgnoreCase);

    private readonly string _workspaceRoot;
    private bool _isOfflineMode;
    private bool _isPretrained;
    private bool _isComposing;
    private bool _wsConnected;
    private string _riverStatusSummary = "River Online ML: warming";
    private int _cycleSeq;
    private string _selectedCountry = "Global";
    private Process? _backendProcess;
    private CancellationTokenSource? _wsCts;

    private static readonly string[] SupportedCountries =
    {
        "Global", "United States", "United Kingdom", "Japan", "Germany", "Ukraine", "Taiwan", "Brazil"
    };

    public MainWindow()
    {
        InitializeComponent();
        _workspaceRoot = ResolveWorkspaceRoot();

        ArticlesList.ItemsSource = _visibleArticles;
        InitializeSelectors();

        _events.Subscribe<ArticlesUpdatedEvent>(evt =>
        {
            Dispatcher.Invoke(() =>
            {
                ApplyFilters();
                UpdateSwarmSummaries();
                RenderRvolChart();
            });
        });

        _aiComposeTimer = new DispatcherTimer
        {
            Interval = TimeSpan.FromSeconds(5)
        };
        _aiComposeTimer.Tick += async (_, _) =>
        {
            if (_isPretrained && !_isComposing)
            {
                await RunContinuousCycleAsync();
            }
        };

        Loaded += async (_, _) => await StartPretrainSequenceAsync();
        Closing += (_, _) =>
        {
            _wsCts?.Cancel();
            StopManagedBackend();
        };
    }

    private static string ResolveWorkspaceRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir != null)
        {
            if (File.Exists(System.IO.Path.Combine(dir.FullName, "package.json")) &&
                Directory.Exists(System.IO.Path.Combine(dir.FullName, "native")))
            {
                return dir.FullName;
            }
            dir = dir.Parent;
        }
        return Directory.GetCurrentDirectory();
    }

    private void InitializeSelectors()
    {
        CountryCombo.ItemsSource = SupportedCountries;
        CountryCombo.SelectedIndex = 0;

        KindFilterCombo.ItemsSource = new[] { "All Types", "Geopolitical", "Equity / RVOL", "Swarm Calibration" };
        KindFilterCombo.SelectedIndex = 0;

        LikelihoodFilterCombo.ItemsSource = new[] { "All Likelihoods", "High (>= 65%)", "Moderate (>= 50%)" };
        LikelihoodFilterCombo.SelectedIndex = 0;

        MastheadSubtitle.Text = "OFFLINE-FIRST NATIVE DESKTOP  •  ZERO TRADE EXECUTION  •  LOCAL ML";
    }

    private async Task StartPretrainSequenceAsync()
    {
        _isPretrained = false;
        _aiComposeTimer.Stop();
        RetryPretrainBtn.Visibility = Visibility.Collapsed;
        PretrainOverlay.Visibility = Visibility.Visible;
        MainShell.Visibility = Visibility.Collapsed;

        // Enforce 0 articles shown until real pretraining finishes.
        _allArticles.Clear();
        _visibleArticles.Clear();

        try
        {
            await UpdatePretrainProgressAsync(0.12, "Verifying native Forge permissions & C++/ASM runtime...",
                "Checking forge_core.exe & fuse_runtime.exe");
            await VerifyNativeBinariesAsync();

            await UpdatePretrainProgressAsync(0.32, "Warming 9-node Rust+C swarm kernel...",
                "Running next_moves_core.exe pretrain (zero online LLMs)");
            await RunNativeCorePretrainAsync();

            await UpdatePretrainProgressAsync(0.55, "Probing local Next.js service & SQLite offline store...",
                $"Trade execution permanently locked: {TRADE_EXECUTION_ENABLED} (NO_TX_MODE={NO_TX_MODE})");
            var apiReachable = await EnsureOrProbeBackendAsync();
            _isOfflineMode = !apiReachable;
            UpdateOfflineButtonVisual();

            await UpdatePretrainProgressAsync(0.78,
                _isOfflineMode ? "Hydrating from local SQLite offline database..." : "Running 5-epoch / 80-check local pretrain...",
                _isOfflineMode ? "Offline Mode active: loading agent_memory/next_moves_offline.db" : "Calibrating local ensemble & 10-ticker RVOL subswarm");

            if (!_isOfflineMode)
            {
                await TriggerOnlinePretrainAndInitialSyncAsync();
            }
            else
            {
                await HydrateFromOfflineSqliteAsync();
            }

            await UpdatePretrainProgressAsync(1.0, "Pretraining complete. Launching Next Moves Desk...",
                $"Loaded {_allArticles.Count} synthesized briefs, {_rvolAssets.Count} RVOL tickers, {_relations.Count} sub-sub-swarm edges.");

            _isPretrained = true;
            PretrainOverlay.Visibility = Visibility.Collapsed;
            MainShell.Visibility = Visibility.Visible;

            _events.Publish(new ArticlesUpdatedEvent(_selectedCountry, _isOfflineMode));
            if (_visibleArticles.Count > 0)
                ArticlesList.SelectedIndex = 0;

            EnsureLiveOfflineWebSocketStarted();
            _aiComposeTimer.Start();
        }
        catch (Exception ex)
        {
            PretrainStatusText.Text = "Pretrain Error — Local Runtime Check Failed";
            PretrainSubText.Text = ex.Message;
            RetryPretrainBtn.Visibility = Visibility.Visible;
        }
    }

    private Task UpdatePretrainProgressAsync(double fraction, string status, string sub)
    {
        PretrainStatusText.Text = status;
        PretrainSubText.Text = sub;
        var maxWidth = 420.0;
        PretrainProgressFill.Width = Math.Max(16.0, Math.Min(maxWidth, maxWidth * fraction));
        return Task.Delay(80);
    }

    private async Task VerifyNativeBinariesAsync()
    {
        var binDir = System.IO.Path.Combine(_workspaceRoot, "native", "bin");
        var coreExe = System.IO.Path.Combine(binDir, "next_moves_core.exe");
        var forgeExe = System.IO.Path.Combine(binDir, "forge_core.exe");
        var fuseExe = System.IO.Path.Combine(binDir, "fuse_runtime.exe");

        if (!File.Exists(coreExe))
            throw new FileNotFoundException($"Missing native Rust+C kernel: {coreExe}");

        if (File.Exists(forgeExe))
        {
            var forgeRes = await RunProcessCaptureAsync(forgeExe, $"analyze \"{_workspaceRoot}\"", _workspaceRoot);
            if (forgeRes.ExitCode != 0)
                throw new InvalidOperationException($"forge_core.exe failed ({forgeRes.ExitCode}): {forgeRes.StdErr}");
        }

        if (File.Exists(fuseExe))
        {
            var fuseRes = await RunProcessCaptureAsync(fuseExe, $"\"{_workspaceRoot}\"", _workspaceRoot);
            if (fuseRes.ExitCode != 0)
                throw new InvalidOperationException($"fuse_runtime.exe failed ({fuseRes.ExitCode}): {fuseRes.StdErr}");
        }
    }

    private async Task RunNativeCorePretrainAsync()
    {
        var coreExe = System.IO.Path.Combine(_workspaceRoot, "native", "bin", "next_moves_core.exe");
        var res = await RunProcessCaptureAsync(coreExe, "pretrain", _workspaceRoot);
        if (res.ExitCode != 0)
            throw new InvalidOperationException($"next_moves_core.exe pretrain failed ({res.ExitCode}): {res.StdErr}");
    }

    private async Task<bool> EnsureOrProbeBackendAsync()
    {
        if (await IsBackendAliveAsync())
            return true;

        var nextBin = System.IO.Path.Combine(_workspaceRoot, "node_modules", "next", "dist", "bin", "next");
        var buildId = System.IO.Path.Combine(_workspaceRoot, ".next", "BUILD_ID");
        if (!File.Exists(nextBin) || !File.Exists(buildId))
            return false;

        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = "node",
                Arguments = $"\"{nextBin}\" start -p 3000 -H 127.0.0.1",
                WorkingDirectory = _workspaceRoot,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            _backendProcess = Process.Start(psi);
            for (var i = 0; i < 20; i++)
            {
                await Task.Delay(250);
                if (await IsBackendAliveAsync())
                    return true;
            }
        }
        catch
        {
            // Fall back cleanly to SQLite offline mode.
        }
        return false;
    }

    private async Task<bool> IsBackendAliveAsync()
    {
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromMilliseconds(900));
            var resp = await _http.GetAsync($"{LocalApiBase}/api/rvol-scan", cts.Token);
            return resp.IsSuccessStatusCode;
        }
        catch
        {
            return false;
        }
    }

    private void StopManagedBackend()
    {
        try
        {
            if (_backendProcess is { HasExited: false })
            {
                _backendProcess.Kill(entireProcessTree: true);
                _backendProcess.Dispose();
                _backendProcess = null;
            }
        }
        catch
        {
            // Ignore shutdown races.
        }
    }

    private async Task TriggerOnlinePretrainAndInitialSyncAsync()
    {
        var histJson = await _http.GetStringAsync($"{LocalApiBase}/api/history?symbol=BTCUSDT");
        using var histDoc = JsonDocument.Parse(histJson);
        var histRoot = histDoc.RootElement;

        var pretrainBody = new Dictionary<string, object?>
        {
            ["epochs"] = 5,
            ["minGuesses"] = 80,
            ["country"] = _selectedCountry,
            ["intraday1m"] = histRoot.TryGetProperty("intraday1m", out var barsEl) ? barsEl : Array.Empty<object>(),
            ["solarDaily"] = histRoot.TryGetProperty("solarDaily", out var solarEl) ? solarEl : Array.Empty<object>()
        };
        var pretrainPayload = JsonSerializer.Serialize(pretrainBody);
        using var pretrainResp = await _http.PostAsync(
            $"{LocalApiBase}/api/pretrain",
            new StringContent(pretrainPayload, Encoding.UTF8, "application/json"));

        if (!pretrainResp.IsSuccessStatusCode)
            throw new InvalidOperationException($"Online /api/pretrain returned HTTP {(int)pretrainResp.StatusCode}");

        await FetchLiveStateAsync();
        await PersistOfflineSnapshotAsync();
    }

    private async Task FetchLiveStateAsync()
    {
        var rvolJson = await _http.GetStringAsync($"{LocalApiBase}/api/rvol-scan");
        ParseRvolPayload(rvolJson);
        using var rvolDoc = JsonDocument.Parse(rvolJson);

        object eventsObj = Array.Empty<object>();
        try
        {
            var geoJson = await _http.GetStringAsync($"{LocalApiBase}/api/geopolitics?country={Uri.EscapeDataString(_selectedCountry)}");
            using var geoDoc = JsonDocument.Parse(geoJson);
            if (geoDoc.RootElement.TryGetProperty("events", out var evEl) && evEl.ValueKind == JsonValueKind.Array)
            {
                eventsObj = evEl.EnumerateArray().Take(6).Select(x => JsonSerializer.Deserialize<object>(x.GetRawText())).ToList();
            }
        }
        catch
        {
            // Proceed with local RVOL + scenario synthesis if geopolitics feed times out.
        }

        var composeBody = JsonSerializer.Serialize(new Dictionary<string, object?>
        {
            ["countryName"] = _selectedCountry,
            ["symbol"] = "BTCUSDT",
            ["events"] = eventsObj,
            ["rvolAssets"] = rvolDoc.RootElement.TryGetProperty("assets", out var aEl) ? aEl : Array.Empty<object>(),
            ["subSubSwarmRelations"] = rvolDoc.RootElement.TryGetProperty("subSubSwarmRelations", out var rEl) ? rEl : Array.Empty<object>(),
            ["cycleSeq"] = ++_cycleSeq
        });
        using var composeResp = await _http.PostAsync(
            $"{LocalApiBase}/api/articles/compose",
            new StringContent(composeBody, Encoding.UTF8, "application/json"));

        if (composeResp.IsSuccessStatusCode)
        {
            var composeJson = await composeResp.Content.ReadAsStringAsync();
            MergeComposedArticles(composeJson);
        }
    }

    private async Task HydrateFromOfflineSqliteAsync()
    {
        var scriptPath = System.IO.Path.Combine(_workspaceRoot, "native", "python_ml", "offline_store.py");
        if (!File.Exists(scriptPath))
            throw new FileNotFoundException($"Missing offline SQLite store script: {scriptPath}");

        var res = await RunProcessCaptureAsync("python", $"\"{scriptPath}\" load \"{_selectedCountry}\"", _workspaceRoot);
        if (res.ExitCode != 0 || string.IsNullOrWhiteSpace(res.StdOut))
            throw new InvalidOperationException($"Offline SQLite load failed: {res.StdErr}");

        using var doc = JsonDocument.Parse(res.StdOut);
        var root = doc.RootElement;

        _allArticles.Clear();
        if (root.TryGetProperty("articles", out var articlesEl) && articlesEl.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in articlesEl.EnumerateArray())
            {
                _allArticles.Add(ParseArticleElement(item, _allArticles.Count + 1));
            }
        }

        _rvolAssets.Clear();
        if (root.TryGetProperty("rvolAssets", out var assetsEl) && assetsEl.ValueKind == JsonValueKind.Array)
        {
            foreach (var asset in assetsEl.EnumerateArray())
            {
                _rvolAssets.Add(ParseRvolElement(asset));
            }
        }

        _relations.Clear();
        if (root.TryGetProperty("subSubSwarmRelations", out var relEl) && relEl.ValueKind == JsonValueKind.Array)
        {
            foreach (var edge in relEl.EnumerateArray())
            {
                _relations.Add(ParseRelationElement(edge));
            }
        }

        if (_allArticles.Count == 0)
        {
            // Synthesize one local offline brief using local_article_composer.py or next_moves_core.exe if DB had only RVOL data.
            var coreExe = System.IO.Path.Combine(_workspaceRoot, "native", "bin", "next_moves_core.exe");
            var coreOut = await RunProcessCaptureAsync(coreExe, "sweetspot", _workspaceRoot);
            _allArticles.Add(new ArticleItem
            {
                Id = $"offline-core-{DateTimeOffset.UtcNow.ToUnixTimeSeconds()}",
                Headline = $"{_selectedCountry}: Local Native ML Offline Brief",
                Deck = "Generated completely offline by local Rust+C+Python ML kernels (zero external APIs).",
                Section = "Swarm Calibration",
                Kind = "calibration",
                Rank = 1,
                LikelihoodPct = 66.4,
                Timestamp = DateTime.Now.ToString("HH:mm:ss"),
                Paragraphs = new List<string>
                {
                    "Offline SQLite store loaded locally without external network requests.",
                    $"Native sweet-spot calibrator output: {coreOut.StdOut.Trim()}"
                },
                Sources = new List<string> { "next_moves_core.exe", "agent_memory/next_moves_offline.db" }
            });
        }
    }

    private async Task PersistOfflineSnapshotAsync()
    {
        try
        {
            var scriptPath = System.IO.Path.Combine(_workspaceRoot, "native", "python_ml", "offline_store.py");
            if (!File.Exists(scriptPath))
                return;

            var payload = JsonSerializer.Serialize(new
            {
                countryName = _selectedCountry,
                pretrain = new { completed = _isPretrained, cycleSeq = _cycleSeq },
                articles = _allArticles.Select(a => new
                {
                    id = a.Id,
                    headline = a.Headline,
                    deck = a.Deck,
                    section = a.Section,
                    rank = a.Rank,
                    likelihoodPct = a.LikelihoodPct,
                    paragraphs = a.Paragraphs,
                    sources = a.Sources,
                    timestamp = a.Timestamp
                }),
                rvolAssets = _rvolAssets.Select(r => new
                {
                    ticker = r.Ticker,
                    rvol = r.Rvol,
                    momentumPct = r.MomentumPct,
                    regime = r.Regime
                }),
                subSubSwarmRelations = _relations.Select(e => new
                {
                    source = e.Source,
                    target = e.Target,
                    weight = e.Weight,
                    relationType = e.RelationType
                })
            });

            await RunProcessWithStdinAsync("python", $"\"{scriptPath}\" save", payload, _workspaceRoot);
        }
        catch
        {
            // Snapshot persistence is best-effort and must not crash live UI.
        }
    }

    private async Task RunContinuousCycleAsync()
    {
        _isComposing = true;
        try
        {
            if (_isOfflineMode)
            {
                await HydrateFromOfflineSqliteAsync();
            }
            else
            {
                await FetchLiveStateAsync();
                await PersistOfflineSnapshotAsync();
            }
            await RunRiverStreamingTickAsync();
            _events.Publish(new ArticlesUpdatedEvent(_selectedCountry, _isOfflineMode));
        }
        catch (Exception ex)
        {
            SwarmSummaryText.Text = $"Cycle warning (offline fallback available): {ex.Message}";
        }
        finally
        {
            _isComposing = false;
        }
    }

    private void ParseRvolPayload(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;

        _rvolAssets.Clear();
        if (root.TryGetProperty("assets", out var assetsEl) && assetsEl.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in assetsEl.EnumerateArray())
                _rvolAssets.Add(ParseRvolElement(item));
        }

        _relations.Clear();
        if (root.TryGetProperty("subSubSwarmRelations", out var relEl) && relEl.ValueKind == JsonValueKind.Array)
        {
            foreach (var edge in relEl.EnumerateArray())
                _relations.Add(ParseRelationElement(edge));
        }
    }

    private void MergeComposedArticles(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;

        var merged = new List<ArticleItem>();
        var idx = 1;
        if (root.TryGetProperty("articles", out var arr) && arr.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in arr.EnumerateArray())
                merged.Add(ParseArticleElement(item, idx++));
        }
        if (root.TryGetProperty("scenarioArticles", out var sArr) && sArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in sArr.EnumerateArray())
                merged.Add(ParseArticleElement(item, idx++));
        }
        if (merged.Count > 0)
        {
            _allArticles.Clear();
            _allArticles.AddRange(merged);
        }
        else if (root.TryGetProperty("article", out var single) && single.ValueKind == JsonValueKind.Object)
        {
            var parsed = ParseArticleElement(single, 1);
            _allArticles.RemoveAll(a => a.Id == parsed.Id);
            _allArticles.Insert(0, parsed);
            for (var i = 0; i < _allArticles.Count; i++)
                _allArticles[i].Rank = i + 1;
        }
    }

    private static ArticleItem ParseArticleElement(JsonElement el, int fallbackRank)
    {
        var item = new ArticleItem
        {
            Id = el.TryGetProperty("id", out var idEl) ? idEl.GetString() ?? Guid.NewGuid().ToString("N") : Guid.NewGuid().ToString("N"),
            Headline = el.TryGetProperty("headline", out var hEl) ? hEl.GetString() ?? "Untitled Brief" : "Untitled Brief",
            Deck = el.TryGetProperty("deck", out var dEl) ? dEl.GetString() ?? "" : "",
            Section = el.TryGetProperty("section", out var sEl) ? sEl.GetString() ?? "Synthesis" : "Synthesis",
            Rank = el.TryGetProperty("rank", out var rEl) && rEl.TryGetInt32(out var rv) ? rv : fallbackRank,
            LikelihoodPct = el.TryGetProperty("likelihoodPct", out var lEl) && lEl.TryGetDouble(out var lv) ? lv : 58.0,
            Timestamp = el.TryGetProperty("timestamp", out var tEl) ? tEl.GetString() ?? DateTime.Now.ToString("HH:mm:ss") : DateTime.Now.ToString("HH:mm:ss")
        };

        var secLower = item.Section.ToLowerInvariant();
        item.Kind = secLower.Contains("geo") ? "geo" : secLower.Contains("cal") ? "calibration" : "rvol";

        if (el.TryGetProperty("paragraphs", out var pEl) && pEl.ValueKind == JsonValueKind.Array)
        {
            foreach (var p in pEl.EnumerateArray())
            {
                var txt = p.GetString();
                if (!string.IsNullOrWhiteSpace(txt))
                    item.Paragraphs.Add(txt);
            }
        }
        else if (el.TryGetProperty("body", out var bEl) && bEl.ValueKind == JsonValueKind.String)
        {
            var rawBody = bEl.GetString() ?? "";
            foreach (var part in rawBody.Split(new[] { "\n\n" }, StringSplitOptions.RemoveEmptyEntries))
                item.Paragraphs.Add(part.Trim());
        }

        if (el.TryGetProperty("sources", out var srcEl) && srcEl.ValueKind == JsonValueKind.Array)
        {
            foreach (var s in srcEl.EnumerateArray())
            {
                var txt = s.GetString();
                if (!string.IsNullOrWhiteSpace(txt))
                    item.Sources.Add(txt);
            }
        }

        return item;
    }

    private static RvolAssetItem ParseRvolElement(JsonElement el) => new()
    {
        Ticker = el.TryGetProperty("ticker", out var t) ? t.GetString() ?? "?" :
                 (el.TryGetProperty("symbol", out var sym) ? sym.GetString() ?? "?" : "?"),
        Rvol = el.TryGetProperty("rvol", out var r) && r.TryGetDouble(out var rv) ? rv : 1.0,
        MomentumPct = el.TryGetProperty("momentumPct", out var m) && m.TryGetDouble(out var mv) ? mv :
                      (el.TryGetProperty("priceChangePct", out var pm) && pm.TryGetDouble(out var pmv) ? pmv : 0.0),
        Regime = el.TryGetProperty("regime", out var reg) ? reg.GetString() ?? "Neutral" : "Neutral"
    };

    private static RelationEdgeItem ParseRelationElement(JsonElement el) => new()
    {
        Source = el.TryGetProperty("source", out var s) ? s.GetString() ?? "?" :
                 (el.TryGetProperty("sourceSymbol", out var ss) ? ss.GetString() ?? "?" : "?"),
        Target = el.TryGetProperty("target", out var t) ? t.GetString() ?? "?" :
                 (el.TryGetProperty("targetSymbol", out var ts) ? ts.GetString() ?? "?" : "?"),
        Weight = el.TryGetProperty("weight", out var w) && w.TryGetDouble(out var wv) ? wv :
                 (el.TryGetProperty("returnCorrelation", out var rc) && rc.TryGetDouble(out var rcv) ? rcv : 0.0),
        RelationType = el.TryGetProperty("relationType", out var rt) ? rt.GetString() ?? "cosine" : "cosine"
    };

    private void ApplyFilters()
    {
        var query = (SearchBox.Text ?? "").Trim().ToLowerInvariant();
        var kindIndex = KindFilterCombo.SelectedIndex;
        var likelihoodIndex = LikelihoodFilterCombo.SelectedIndex;

        var selectedId = (ArticlesList.SelectedItem as ArticleItem)?.Id;

        var filtered = _allArticles.Where(a =>
        {
            if (!string.IsNullOrEmpty(query))
            {
                var hit = a.Headline.ToLowerInvariant().Contains(query) ||
                          a.Deck.ToLowerInvariant().Contains(query) ||
                          a.Section.ToLowerInvariant().Contains(query);
                if (!hit) return false;
            }
            if (kindIndex == 1 && a.Kind != "geo") return false;
            if (kindIndex == 2 && a.Kind != "rvol") return false;
            if (kindIndex == 3 && a.Kind != "calibration") return false;
            if (likelihoodIndex == 1 && a.LikelihoodPct < 65.0) return false;
            if (likelihoodIndex == 2 && a.LikelihoodPct < 50.0) return false;
            return true;
        }).ToList();

        _visibleArticles.Clear();
        foreach (var item in filtered)
            _visibleArticles.Add(item);

        if (selectedId != null)
        {
            var match = _visibleArticles.FirstOrDefault(a => a.Id == selectedId);
            if (match != null)
            {
                ArticlesList.SelectedItem = match;
                return;
            }
        }
        if (_visibleArticles.Count > 0 && ArticlesList.SelectedItem == null)
            ArticlesList.SelectedIndex = 0;
    }

    private void EnsureLiveOfflineWebSocketStarted()
    {
        if (_wsCts != null) return;
        _wsCts = new CancellationTokenSource();
        var token = _wsCts.Token;

        _ = Task.Run(async () =>
        {
            const string wsUrl =
                "wss://stream.binance.com:9443/stream?streams=btcusdt@miniTicker/ethusdt@miniTicker/solusdt@miniTicker/xautusdt@miniTicker/paxgusdt@miniTicker";

            while (!token.IsCancellationRequested)
            {
                try
                {
                    using var ws = new ClientWebSocket();
                    using var connectCts = CancellationTokenSource.CreateLinkedTokenSource(token);
                    connectCts.CancelAfter(TimeSpan.FromSeconds(5));
                    await ws.ConnectAsync(new Uri(wsUrl), connectCts.Token);
                    _wsConnected = true;

                    var buffer = new byte[8192];
                    while (ws.State == WebSocketState.Open && !token.IsCancellationRequested)
                    {
                        var res = await ws.ReceiveAsync(new ArraySegment<byte>(buffer), token);
                        if (res.MessageType == WebSocketMessageType.Close)
                            break;

                        var msg = Encoding.UTF8.GetString(buffer, 0, res.Count);
                        using var doc = JsonDocument.Parse(msg);
                        if (doc.RootElement.TryGetProperty("data", out var data) &&
                            data.TryGetProperty("s", out var symEl) &&
                            data.TryGetProperty("c", out var closeEl) &&
                            double.TryParse(closeEl.GetString(), System.Globalization.NumberStyles.Float,
                                System.Globalization.CultureInfo.InvariantCulture, out var px))
                        {
                            var sym = symEl.GetString() ?? "";
                            if (!string.IsNullOrEmpty(sym) && px > 0)
                            {
                                lock (_liveWsPrices)
                                {
                                    _liveWsPrices[sym] = px;
                                }
                            }
                        }
                    }
                }
                catch
                {
                    _wsConnected = false;
                }

                try
                {
                    await Task.Delay(TimeSpan.FromSeconds(8), token);
                }
                catch
                {
                    break;
                }
            }
        }, token);
    }

    private async Task RunRiverStreamingTickAsync()
    {
        try
        {
            var scriptPath = System.IO.Path.Combine(_workspaceRoot, "native", "python_ml", "river_stream_learner.py");
            if (!File.Exists(scriptPath) || _rvolAssets.Count == 0)
                return;

            List<object> ticks;
            lock (_liveWsPrices)
            {
                ticks = _rvolAssets.Take(10).Select(a => new
                {
                    symbol = a.Ticker,
                    price = _liveWsPrices.TryGetValue(a.Ticker, out var wsPx) && wsPx > 0 ? wsPx : Math.Max(1.0, 100.0 + a.MomentumPct),
                    rvol = a.Rvol,
                    momentumPct = a.MomentumPct,
                    newsPressure = 0.40
                }).Cast<object>().ToList();
            }

            var payload = JsonSerializer.Serialize(new { ticks });
            var psi = new ProcessStartInfo
            {
                FileName = "python",
                Arguments = $"\"{scriptPath}\"",
                WorkingDirectory = _workspaceRoot,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            using var proc = Process.Start(psi);
            if (proc == null) return;
            await proc.StandardInput.WriteAsync(payload);
            proc.StandardInput.Close();
            var stdout = await proc.StandardOutput.ReadToEndAsync();
            await proc.WaitForExitAsync();

            if (proc.ExitCode == 0 && !string.IsNullOrWhiteSpace(stdout))
            {
                using var doc = JsonDocument.Parse(stdout);
                var root = doc.RootElement;
                var seen = root.TryGetProperty("ticksSeen", out var ts) ? ts.GetInt32() : 0;
                var acc = root.TryGetProperty("onlineAccuracyPct", out var oa) ? oa.GetDouble() : 50.0;
                _riverStatusSummary = $"River Online ML: {seen} ticks ({acc:F1}% online acc, Signal-Only)";
            }
        }
        catch
        {
            // Keep UI responsive even if Python streaming check is busy.
        }
    }

    private void UpdateSwarmSummaries()
    {
        var modeTag = _isOfflineMode
            ? (_wsConnected ? "LIVE OFFLINE (WS SIGNAL-ONLY)" : "OFFLINE SQLITE")
            : (_wsConnected ? "LIVE LOCAL API + WS" : "LIVE LOCAL API");
        SwarmSummaryText.Text = $"9 Main Swarm  •  {_rvolAssets.Count} Tickers  •  {_relations.Count} Edges  •  {_riverStatusSummary}  •  {modeTag}";

        if (_relations.Count > 0)
        {
            var topEdges = _relations
                .OrderByDescending(e => Math.Abs(e.Weight))
                .Take(4)
                .Select(e => $"{e.Source}↔{e.Target} ({e.Weight:F2})");
            SubSubSwarmText.Text = "Top Cross-Ticker Links: " + string.Join("  |  ", topEdges);
        }
        else
        {
            SubSubSwarmText.Text = "Top Cross-Ticker Links: waiting for RVOL relation scan...";
        }
    }

    private void RenderRvolChart()
    {
        RvolChartCanvas.Children.Clear();
        if (_rvolAssets.Count == 0)
            return;

        var width = RvolChartCanvas.ActualWidth > 40 ? RvolChartCanvas.ActualWidth : 640;
        var height = RvolChartCanvas.ActualHeight > 20 ? RvolChartCanvas.ActualHeight : 140;

        var items = _rvolAssets.Take(10).ToList();
        var maxRvol = Math.Max(2.0, items.Max(x => x.Rvol));
        var colWidth = width / items.Count;

        for (var i = 0; i < items.Count; i++)
        {
            var asset = items[i];
            var barHeight = Math.Max(8.0, (asset.Rvol / maxRvol) * (height - 36.0));
            var barWidth = Math.Max(14.0, colWidth - 14.0);
            var x = i * colWidth + 7.0;
            var y = height - 22.0 - barHeight;

            var bar = new Rectangle
            {
                Width = barWidth,
                Height = barHeight,
                RadiusX = 6,
                RadiusY = 6,
                Fill = asset.Rvol >= 1.5
                    ? new SolidColorBrush(Color.FromRgb(180, 83, 9))
                    : new SolidColorBrush(Color.FromRgb(30, 58, 138))
            };
            Canvas.SetLeft(bar, x);
            Canvas.SetTop(bar, y);
            RvolChartCanvas.Children.Add(bar);

            var label = new TextBlock
            {
                Text = asset.Ticker,
                FontSize = 10,
                Foreground = new SolidColorBrush(Color.FromRgb(87, 83, 78))
            };
            Canvas.SetLeft(label, x);
            Canvas.SetTop(label, height - 18.0);
            RvolChartCanvas.Children.Add(label);
        }
    }

    private void UpdateOfflineButtonVisual()
    {
        OfflineToggleBtn.Content = _isOfflineMode ? "Offline Mode: ON" : "Offline Mode: OFF";
    }

    private void RetryPretrainBtn_Click(object sender, RoutedEventArgs e)
    {
        _ = StartPretrainSequenceAsync();
    }

    private void CountryCombo_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (CountryCombo.SelectedItem is string country && country != _selectedCountry)
        {
            _selectedCountry = country;
            if (_isPretrained && !_isComposing)
                _ = RunContinuousCycleAsync();
        }
    }

    private void OfflineToggleBtn_Click(object sender, RoutedEventArgs e)
    {
        _isOfflineMode = !_isOfflineMode;
        UpdateOfflineButtonVisual();
        if (_isPretrained && !_isComposing)
            _ = RunContinuousCycleAsync();
    }

    private void RefreshNowBtn_Click(object sender, RoutedEventArgs e)
    {
        if (_isPretrained && !_isComposing)
            _ = RunContinuousCycleAsync();
    }

    private void FilterChanged(object sender, EventArgs e)
    {
        if (_isPretrained)
            ApplyFilters();
    }

    private void ArticlesList_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (ArticlesList.SelectedItem is not ArticleItem item)
            return;

        ReaderSection.Text = $"{item.Section.ToUpperInvariant()}  •  RANK #{item.Rank}";
        ReaderHeadline.Text = item.Headline;
        ReaderDeck.Text = item.Deck;
        ReaderMetaBanner.Text = $"Calibrated Likelihood: {item.LikelihoodPct:F1}%   •   Updated: {item.Timestamp}   •   Trade Execution: LOCKED (false)";
        ReaderBody.Text = string.Join("\n\n", item.Paragraphs);
        ReaderSources.Text = item.Sources.Count > 0
            ? "Sources & Native Verification: " + string.Join("  |  ", item.Sources)
            : "Sources & Native Verification: Local Rust+C+Python ML Ensemble";
        RenderRvolChart();
    }

    private static async Task<(int ExitCode, string StdOut, string StdErr)> RunProcessCaptureAsync(
        string fileName, string arguments, string workingDir)
    {
        var psi = new ProcessStartInfo
        {
            FileName = fileName,
            Arguments = arguments,
            WorkingDirectory = workingDir,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        using var proc = Process.Start(psi) ?? throw new InvalidOperationException($"Failed to start {fileName}");
        var stdoutTask = proc.StandardOutput.ReadToEndAsync();
        var stderrTask = proc.StandardError.ReadToEndAsync();
        await proc.WaitForExitAsync();
        return (proc.ExitCode, await stdoutTask, await stderrTask);
    }

    private static async Task RunProcessWithStdinAsync(
        string fileName, string arguments, string stdinPayload, string workingDir)
    {
        var psi = new ProcessStartInfo
        {
            FileName = fileName,
            Arguments = arguments,
            WorkingDirectory = workingDir,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        using var proc = Process.Start(psi);
        if (proc == null) return;
        await proc.StandardInput.WriteAsync(stdinPayload);
        proc.StandardInput.Close();
        await proc.WaitForExitAsync();
    }
}
