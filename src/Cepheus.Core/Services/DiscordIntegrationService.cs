using System.Buffers.Binary;
using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using Cepheus.Core.Data;
using Cepheus.Core.Models;

namespace Cepheus.Core.Services;

/// <summary>
/// Native .NET 11 Discord Rich Presence IPC client (named pipe \\.\pipe\discord-ipc-0..9)
/// plus optional Crimson Discovery Webhook notifications for high-value finds.
/// </summary>
public sealed class DiscordIntegrationService : IDisposable
{
    private readonly CartographyDatabase _db;
    private readonly HttpClient _http;
    private readonly SemaphoreSlim _pipeLock = new(1, 1);
    private NamedPipeClientStream? _pipe;
    private string? _connectedAppId;
    private readonly long _sessionStartUnix = DateTimeOffset.UtcNow.ToUnixTimeSeconds();

    public bool IsRpcConnected { get; private set; }
    public string RpcStatusMessage { get; private set; } = "Standby (Configure Discord App ID)";

    public event Action<bool, string>? OnStatusChanged;

    public DiscordIntegrationService(CartographyDatabase db, HttpClient? httpClient = null)
    {
        _db = db;
        _http = httpClient ?? new HttpClient { Timeout = TimeSpan.FromSeconds(10) };
    }

    public async Task UpdatePresenceAsync(
        CommanderSnapshot commander,
        StarSystemSummary? currentSystem,
        UnsoldCartographicsSummary? unsold,
        string? customActivity = null,
        CancellationToken ct = default)
    {
        var cfg = _db.GetSettings().Discord;
        if (!cfg.RichPresenceEnabled)
        {
            DisconnectPipe();
            SetStatus(false, "Disabled");
            return;
        }

        if (string.IsNullOrWhiteSpace(cfg.ApplicationId))
        {
            DisconnectPipe();
            SetStatus(false, "App ID required (Discord Developer Portal)");
            return;
        }

        await _pipeLock.WaitAsync(ct);
        try
        {
            if (!await EnsureConnectedAsync(cfg.ApplicationId.Trim(), ct))
                return;

            string details;
            if (!string.IsNullOrWhiteSpace(customActivity))
            {
                details = customActivity;
            }
            else if (commander.IsInHyperspace)
            {
                details = cfg.HideSystemName
                    ? "In Hyperspace Transit"
                    : $"Jumping → {commander.NextJumpSystemName ?? "Target System"}";
            }
            else if (currentSystem is not null)
            {
                var locLabel = cfg.HideSystemName
                    ? $"Deep Space ({currentSystem.DistanceFromSol:N0} Ly from Sol)"
                    : currentSystem.DisplayName;
                var scanInfo = currentSystem.BodyCount > 0
                    ? $" ({currentSystem.ScannedBodyCount}/{currentSystem.BodyCount} bodies)"
                    : string.Empty;
                details = $"Surveying {locLabel}{scanInfo}";
            }
            else
            {
                details = "C.E.P.H.E.U.S. Cartography Terminal";
            }

            var shipPart = !string.IsNullOrWhiteSpace(commander.ShipName)
                ? commander.ShipName
                : (!string.IsNullOrWhiteSpace(commander.ShipType) ? commander.ShipType : "Explorer");

            var stateParts = new List<string> { shipPart };
            if (currentSystem is not null && !cfg.HideSystemName)
                stateParts.Add($"{currentSystem.DistanceFromSol:N0} Ly from Sol");
            if (cfg.ShowUnsoldValue && unsold is not null && unsold.UnsoldEstimatedValue > 0)
                stateParts.Add($"Unsold: {FormatCompactCredits(unsold.UnsoldEstimatedValue)}");

            var state = string.Join(" · ", stateParts);

            var payload = new
            {
                cmd = "SET_ACTIVITY",
                args = new
                {
                    pid = Environment.ProcessId,
                    activity = new
                    {
                        details = Truncate(details, 128),
                        state = Truncate(state, 128),
                        timestamps = new { start = _sessionStartUnix },
                        assets = new
                        {
                            large_image = "cepheus_logo",
                            large_text = "C.E.P.H.E.U.S. Cartography Terminal — by 404NyanFound"
                        }
                    }
                },
                nonce = Guid.NewGuid().ToString("N")
            };

            await WriteFrameAsync(1, JsonSerializer.Serialize(payload), ct);
            _ = await TryReadFrameAsync(ct);
            SetStatus(true, "Connected to Discord Client");
        }
        catch (Exception ex)
        {
            DisconnectPipe();
            SetStatus(false, $"Discord not reachable ({ex.Message})");
        }
        finally
        {
            _pipeLock.Release();
        }
    }

    public async Task<(bool Ok, string Message)> SendDiscoveryWebhookAsync(
        string title,
        string description,
        string? systemDisplayName = null,
        string? footer = null,
        string? overrideWebhookUrl = null,
        CancellationToken ct = default)
    {
        var cfg = _db.GetSettings().Discord;
        var url = !string.IsNullOrWhiteSpace(overrideWebhookUrl) ? overrideWebhookUrl : cfg.WebhookUrl;
        if (string.IsNullOrWhiteSpace(url))
            return (false, "Discord Webhook URL is not configured.");

        if (string.IsNullOrWhiteSpace(overrideWebhookUrl) && !cfg.WebhookEnabled)
            return (false, "Discord Discovery Webhooks are disabled.");

        var loc = cfg.HideSystemName ? "Deep Space [Redacted]" : (systemDisplayName ?? "Unknown System");

        var embed = new
        {
            username = "C.E.P.H.E.U.S. Cartography",
            embeds = new[]
            {
                new
                {
                    title = $"◆ {title}",
                    description,
                    color = 0xFF2E4C, // Crimson accent
                    fields = new[]
                    {
                        new { name = "System", value = loc, inline = true },
                        new { name = "Commander", value = _db.GetCommanderSnapshot().CommanderName, inline = true }
                    },
                    footer = new { text = footer ?? "C.E.P.H.E.U.S. Terminal // by 404NyanFound" },
                    timestamp = DateTime.UtcNow.ToString("O")
                }
            }
        };

        try
        {
            using var content = new StringContent(JsonSerializer.Serialize(embed), Encoding.UTF8, "application/json");
            using var resp = await _http.PostAsync(url.Trim(), content, ct);
            return resp.IsSuccessStatusCode
                ? (true, "Discord webhook notification sent.")
                : (false, $"Discord webhook rejected (HTTP {(int)resp.StatusCode}).");
        }
        catch (Exception ex)
        {
            return (false, $"Discord webhook error: {ex.Message}");
        }
    }

    public async Task<(bool Ok, string Message)> SendSnapshotWebhookAsync(
        CartoSnapshotRecord snapshot,
        string? overrideWebhookUrl = null,
        string? overrideImageFormat = null,
        bool? overrideIncludeDescription = null,
        byte[]? overrideImageBytes = null,
        string? overrideFileName = null,
        CancellationToken ct = default)
    {
        var cfg = _db.GetSettings().Discord;
        var url = !string.IsNullOrWhiteSpace(overrideWebhookUrl) ? overrideWebhookUrl : cfg.WebhookUrl;
        if (string.IsNullOrWhiteSpace(url))
            return (false, "Discord Webhook URL is not configured in Settings → Discord.");
        if (overrideImageBytes is null && !File.Exists(snapshot.FilePath))
            return (false, "Snapshot image file no longer exists on disk.");

        try
        {
            var fileName = !string.IsNullOrWhiteSpace(overrideFileName)
                ? overrideFileName
                : Path.GetFileName(snapshot.FilePath);
            var bytes = overrideImageBytes ?? await File.ReadAllBytesAsync(snapshot.FilePath, ct);
            var loc = cfg.HideSystemName ? "Deep Space [Redacted]" : snapshot.SystemDisplayName;
            var bodyLabel = cfg.HideSystemName ? "Redacted Body" : snapshot.BodyDisplayName;
            var tagLine = snapshot.Tags.Count > 0 ? string.Join(" · ", snapshot.Tags) : snapshot.Headline;
            var cmdr = _db.GetCommanderSnapshot().CommanderName;

            var imageFormat = string.IsNullOrWhiteSpace(overrideImageFormat)
                ? (cfg.WebhookImageFormat ?? "direct_image")
                : overrideImageFormat;
            var includeDesc = overrideIncludeDescription ?? cfg.WebhookIncludeDescription;

            return await SendPngAttachmentAsync(
                url.Trim(),
                fileName,
                bytes,
                imageFormat,
                includeDesc,
                title: $"◎ TELEMETRY PLATE // {bodyLabel}",
                headline: tagLine,
                description: snapshot.WhyInteresting,
                locationLabel: loc,
                commanderName: cmdr,
                timestampUtc: snapshot.Timestamp.ToUniversalTime(),
                ct: ct);
        }
        catch (Exception ex)
        {
            return (false, $"Discord upload error: {ex.Message}");
        }
    }

    public async Task<(bool Ok, string Message)> SendTestWebhookAsync(
        string? overrideWebhookUrl = null,
        string? overrideImageFormat = null,
        bool? overrideIncludeDescription = null,
        bool? overrideAutoPostPlates = null,
        bool? overrideSendTextDiscoveries = null,
        string? systemDisplayName = null,
        string? customPngBase64 = null,
        string? customTitle = null,
        string? customHeadline = null,
        string? customDescription = null,
        string? customFileName = null,
        CancellationToken ct = default)
    {
        var cfg = _db.GetSettings().Discord;
        var url = !string.IsNullOrWhiteSpace(overrideWebhookUrl) ? overrideWebhookUrl : cfg.WebhookUrl;
        if (string.IsNullOrWhiteSpace(url))
            return (false, "Discord Webhook URL is not configured.");

        var autoPlates = overrideAutoPostPlates ?? cfg.WebhookAutoPostPlates;
        var sendText = overrideSendTextDiscoveries ?? cfg.WebhookSendTextDiscoveries;
        var imageFormat = string.IsNullOrWhiteSpace(overrideImageFormat)
            ? (cfg.WebhookImageFormat ?? "direct_image")
            : overrideImageFormat;
        var includeDesc = overrideIncludeDescription ?? cfg.WebhookIncludeDescription;

        // If a real test-rendered NASA Telemetry Plate PNG was supplied, post it directly!
        if (!string.IsNullOrWhiteSpace(customPngBase64))
        {
            var rawB64 = customPngBase64;
            var commaIdx = rawB64.IndexOf(',');
            if (commaIdx >= 0) rawB64 = rawB64[(commaIdx + 1)..];
            byte[] pngBytes;
            try
            {
                pngBytes = Convert.FromBase64String(rawB64);
            }
            catch
            {
                return (false, "Invalid test plate PNG payload.");
            }
            var loc = cfg.HideSystemName ? "Deep Space [Redacted]" : (systemDisplayName ?? "Deep Space");
            var cmdr = _db.GetCommanderSnapshot().CommanderName;
            var fileName = string.IsNullOrWhiteSpace(customFileName) ? "CEPHEUS_Test_Plate.png" : customFileName;
            return await SendPngAttachmentAsync(
                url.Trim(),
                fileName,
                pngBytes,
                imageFormat,
                includeDesc,
                title: string.IsNullOrWhiteSpace(customTitle) ? "◎ C.E.P.H.E.U.S. // TEST TELEMETRY PLATE" : $"◎ {customTitle} [TEST PLATE]",
                headline: string.IsNullOrWhiteSpace(customHeadline) ? "Telemetry Plate Test Render" : customHeadline,
                description: string.IsNullOrWhiteSpace(customDescription) ? "Test render dispatched from C.E.P.H.E.U.S. Discord Settings." : customDescription,
                locationLabel: loc,
                commanderName: cmdr,
                timestampUtc: DateTime.UtcNow,
                ct: ct);
        }

        // If configured for Telemetry Plates / Direct Images (or not sending text-only alerts),
        // test using an actual PNG image attachment so strict media-only channels accept it!
        if (autoPlates || !sendText)
        {
            var iconBytes = TryLoadMissionPatchPngBytes();
            if (iconBytes is not null)
            {
                var loc = cfg.HideSystemName ? "Deep Space [Redacted]" : (systemDisplayName ?? "Deep Space");
                var cmdr = _db.GetCommanderSnapshot().CommanderName;
                return await SendPngAttachmentAsync(
                    url.Trim(),
                    "CEPHEUS_Mission_Patch_Test.png",
                    iconBytes,
                    imageFormat,
                    includeDesc,
                    title: "◎ C.E.P.H.E.U.S. // IMAGE UPLINK VERIFIED",
                    headline: "Telemetry Plate Webhook Active",
                    description: "Deep-space image uplink verified for E.X.V. Cepheid Horizon.",
                    locationLabel: loc,
                    commanderName: cmdr,
                    timestampUtc: DateTime.UtcNow,
                    ct: ct);
            }
        }

        return await SendDiscoveryWebhookAsync(
            "C.E.P.H.E.U.S. TELEMETRY LINK VERIFIED",
            "Cartography discovery uplink active for E.X.V. Cepheid Horizon.",
            systemDisplayName ?? "Deep Space",
            overrideWebhookUrl: url,
            ct: ct);
    }

    private async Task<(bool Ok, string Message)> SendPngAttachmentAsync(
        string webhookUrl,
        string fileName,
        byte[] pngBytes,
        string imageFormat,
        bool includeDescription,
        string title,
        string headline,
        string description,
        string locationLabel,
        string commanderName,
        DateTime timestampUtc,
        CancellationToken ct)
    {
        object payloadObj;
        if (string.Equals(imageFormat, "direct_image", StringComparison.OrdinalIgnoreCase))
        {
            // Native Discord image post (zero embed card — ideal for media/screenshot-only channels!)
            if (includeDescription)
            {
                var caption = $"**{title}** · {headline}";
                if (!string.IsNullOrWhiteSpace(description))
                    caption += $"\n{description}";
                caption += $"\n*System: {locationLabel} · CMDR {commanderName}*";
                payloadObj = new
                {
                    username = "C.E.P.H.E.U.S. Cartography",
                    content = caption
                };
            }
            else
            {
                payloadObj = new
                {
                    username = "C.E.P.H.E.U.S. Cartography"
                };
            }
        }
        else
        {
            // Rich Crimson Embed Card wrapping the attached PNG
            payloadObj = new
            {
                username = "C.E.P.H.E.U.S. Cartography",
                embeds = new[]
                {
                    new
                    {
                        title,
                        description = includeDescription
                            ? (string.IsNullOrWhiteSpace(description) ? $"**{headline}**" : $"**{headline}**\n{description}")
                            : string.Empty,
                        color = 0xFF2E4C,
                        fields = includeDescription
                            ?
                            [
                                new { name = "System", value = locationLabel, inline = true },
                                new { name = "Commander", value = commanderName, inline = true }
                            ]
                            : Array.Empty<object>(),
                        image = new { url = $"attachment://{fileName}" },
                        footer = new { text = "C.E.P.H.E.U.S. Deep Space Telemetry Plate // by 404NyanFound" },
                        timestamp = timestampUtc.ToString("O")
                    }
                }
            };
        }

        using var form = new MultipartFormDataContent();
        form.Add(new StringContent(JsonSerializer.Serialize(payloadObj), Encoding.UTF8, "application/json"), "payload_json");
        var fileContent = new ByteArrayContent(pngBytes);
        var ext = Path.GetExtension(fileName).ToLowerInvariant();
        var mime = ext switch
        {
            ".webp" => "image/webp",
            ".jpg" or ".jpeg" => "image/jpeg",
            _ => "image/png"
        };
        fileContent.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue(mime);
        form.Add(fileContent, "files[0]", fileName);

        using var resp = await _http.PostAsync(webhookUrl, form, ct);
        return resp.IsSuccessStatusCode
            ? (true, string.Equals(imageFormat, "direct_image", StringComparison.OrdinalIgnoreCase)
                ? (includeDescription ? "Image + caption posted to Discord!" : "Image posted to Discord!")
                : "Telemetry plate embed posted to Discord!")
            : (false, $"Discord returned HTTP {(int)resp.StatusCode}.");
    }

    private static byte[]? TryLoadMissionPatchPngBytes()
    {
        var baseDir = AppContext.BaseDirectory;
        var candidates = new[]
        {
            Path.Combine(baseDir, "wwwroot", "cepheus-icon.png"),
            Path.GetFullPath(Path.Combine(baseDir, "..", "..", "..", "..", "assets", "cepheus-icon-512.png")),
            Path.GetFullPath(Path.Combine(baseDir, "..", "..", "..", "..", "Cepheus.Server", "wwwroot", "cepheus-icon.png"))
        };
        foreach (var path in candidates)
        {
            try
            {
                if (File.Exists(path))
                    return File.ReadAllBytes(path);
            }
            catch { }
        }
        return null;
    }

    private async Task<bool> EnsureConnectedAsync(string appId, CancellationToken ct)
    {
        if (_pipe is { IsConnected: true } && _connectedAppId == appId)
            return true;

        DisconnectPipe();

        for (int i = 0; i < 10; i++)
        {
            try
            {
                var pipe = new NamedPipeClientStream(".", $"discord-ipc-{i}", PipeDirection.InOut, PipeOptions.Asynchronous);
                await pipe.ConnectAsync(350, ct);
                _pipe = pipe;
                _connectedAppId = appId;

                var handshake = JsonSerializer.Serialize(new { v = 1, client_id = appId });
                await WriteFrameAsync(0, handshake, ct);
                var ack = await TryReadFrameAsync(ct);
                if (ack is not null)
                {
                    SetStatus(true, $"Connected on discord-ipc-{i}");
                    return true;
                }
                DisconnectPipe();
            }
            catch
            {
                DisconnectPipe();
            }
        }

        SetStatus(false, "Discord desktop client not detected");
        return false;
    }

    private async Task WriteFrameAsync(int opCode, string json, CancellationToken ct)
    {
        if (_pipe is null) return;
        var body = Encoding.UTF8.GetBytes(json);
        var frame = new byte[8 + body.Length];
        BinaryPrimitives.WriteInt32LittleEndian(frame.AsSpan(0, 4), opCode);
        BinaryPrimitives.WriteInt32LittleEndian(frame.AsSpan(4, 4), body.Length);
        body.CopyTo(frame, 8);
        await _pipe.WriteAsync(frame, ct);
        await _pipe.FlushAsync(ct);
    }

    private async Task<string?> TryReadFrameAsync(CancellationToken ct)
    {
        if (_pipe is null) return null;
        using var readCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        readCts.CancelAfter(1200);

        var header = new byte[8];
        int got = 0;
        while (got < 8)
        {
            int n = await _pipe.ReadAsync(header.AsMemory(got, 8 - got), readCts.Token);
            if (n <= 0) return null;
            got += n;
        }
        var len = BinaryPrimitives.ReadInt32LittleEndian(header.AsSpan(4, 4));
        if (len is <= 0 or > 1_048_576) return null;

        var payload = new byte[len];
        got = 0;
        while (got < len)
        {
            int n = await _pipe.ReadAsync(payload.AsMemory(got, len - got), readCts.Token);
            if (n <= 0) return null;
            got += n;
        }
        return Encoding.UTF8.GetString(payload);
    }

    private void DisconnectPipe()
    {
        try { _pipe?.Dispose(); } catch { }
        _pipe = null;
        _connectedAppId = null;
    }

    private void SetStatus(bool connected, string msg)
    {
        IsRpcConnected = connected;
        RpcStatusMessage = msg;
        OnStatusChanged?.Invoke(connected, msg);
    }

    private static string FormatCompactCredits(long val)
    {
        if (val >= 1_000_000_000) return $"{val / 1_000_000_000.0:F2}B cr";
        if (val >= 1_000_000) return $"{val / 1_000_000.0:F1}M cr";
        if (val >= 1_000) return $"{val / 1_000.0:F0}k cr";
        return $"{val:N0} cr";
    }

    private static string Truncate(string s, int max) => s.Length <= max ? s : s[..(max - 1)] + "…";

    public void Dispose()
    {
        DisconnectPipe();
        _http.Dispose();
        _pipeLock.Dispose();
    }
}
