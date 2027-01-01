using System.Diagnostics;
using System.Runtime.InteropServices;
using Cepheus.Server;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Cepheus.Desktop;

public sealed partial class MainForm : Form
{
    private readonly WebView2 _webView = new();
    private TerminalServerHost? _serverHost;
    private bool _isFullscreen;
    private FormBorderStyle _prevBorderStyle = FormBorderStyle.Sizable;
    private FormWindowState _prevWindowState = FormWindowState.Normal;

    [LibraryImport("dwmapi.dll")]
    private static partial int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    public MainForm()
    {
        Text = "C.E.P.H.E.U.S. // Galactic Cartography Terminal — by 404NyanFound";
        Width = 1480;
        Height = 900;
        MinimumSize = new Size(1024, 680);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.Black;
        KeyPreview = true;

        try
        {
            var appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            if (appIcon is not null) Icon = appIcon;
        }
        catch { }

        _webView.Dock = DockStyle.Fill;
        _webView.DefaultBackgroundColor = Color.Black;
        Controls.Add(_webView);

        Load += OnFormLoad;
        FormClosing += OnFormClosing;
        KeyDown += OnKeyDown;
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        // Enable dark Windows 11/10 titlebar
        int dark = 1;
        _ = DwmSetWindowAttribute(Handle, 20, ref dark, sizeof(int));
        _ = DwmSetWindowAttribute(Handle, 19, ref dark, sizeof(int));
    }

    private async void OnFormLoad(object? sender, EventArgs e)
    {
        try
        {
            _serverHost = await TerminalServerHost.StartAsync(
                pickFolderHandler: initialDir =>
                {
                    var tcs = new TaskCompletionSource<string?>();
                    BeginInvoke(() =>
                    {
                        try
                        {
                            using var dlg = new FolderBrowserDialog
                            {
                                Description = "Select C.E.P.H.E.U.S. Data Storage Directory",
                                UseDescriptionForTitle = true,
                                ShowNewFolderButton = true
                            };
                            if (!string.IsNullOrWhiteSpace(initialDir) && Directory.Exists(initialDir))
                                dlg.InitialDirectory = initialDir;

                            tcs.TrySetResult(dlg.ShowDialog(this) == DialogResult.OK ? dlg.SelectedPath : null);
                        }
                        catch
                        {
                            tcs.TrySetResult(null);
                        }
                    });
                    return tcs.Task;
                });

            var userDataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Cepheus", "WebView2Cache");
            Directory.CreateDirectory(userDataFolder);

            var options = new CoreWebView2EnvironmentOptions
            {
                // Allow Web Audio sci-fi voices & chimes immediately without requiring an initial click
                AdditionalBrowserArguments = "--autoplay-policy=no-user-gesture-required"
            };
            var env = await CoreWebView2Environment.CreateAsync(null, userDataFolder, options);
            await _webView.EnsureCoreWebView2Async(env);

            _webView.CoreWebView2.Settings.IsStatusBarEnabled = false;
            _webView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            _webView.CoreWebView2.Settings.AreDevToolsEnabled = true;

            // Open external https:// links (like EDSM ↗ system pages) cleanly in the user's real default browser
            _webView.CoreWebView2.NewWindowRequested += (_, args) =>
            {
                if (args.Uri.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
                    args.Uri.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
                {
                    args.Handled = true;
                    try
                    {
                        Process.Start(new ProcessStartInfo(args.Uri) { UseShellExecute = true });
                    }
                    catch { }
                }
            };

            _webView.Source = new Uri(_serverHost.BaseUrl);
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                $"Failed to initialize C.E.P.H.E.U.S. Cartography Terminal:\n\n{ex.Message}",
                "C.E.P.H.E.U.S. Startup Error",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
    }

    private void OnKeyDown(object? sender, KeyEventArgs e)
    {
        if (e.KeyCode == Keys.F11)
        {
            ToggleFullscreen();
            e.Handled = true;
        }
    }

    private void ToggleFullscreen()
    {
        if (!_isFullscreen)
        {
            _prevBorderStyle = FormBorderStyle;
            _prevWindowState = WindowState;
            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Maximized;
            _isFullscreen = true;
        }
        else
        {
            FormBorderStyle = _prevBorderStyle;
            WindowState = _prevWindowState;
            _isFullscreen = false;
        }
    }

    private async void OnFormClosing(object? sender, FormClosingEventArgs e)
    {
        if (_serverHost is not null)
        {
            var host = _serverHost;
            _serverHost = null;
            await host.DisposeAsync();
        }
    }
}
