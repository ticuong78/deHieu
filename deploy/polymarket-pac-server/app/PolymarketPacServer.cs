// Polymarket PAC Server: PAC server cục bộ để trình duyệt đưa polymarket.com qua Squid trên VPS.
// - Phục vụ PAC (nhúng lúc build từ deploy/polymarket-pac-server/proxy.pac) tại http://127.0.0.1:8787/proxy.pac.
// - Quét trình duyệt trên máy; người dùng chọn hoặc thêm đường dẫn exe.
// - "Chạy server": bật server, tự xin quyền admin (UAC) một lần để ghi policy proxy cho Edge/Chrome/Brave/Firefox;
//   trình duyệt Chromium khác được tạo shortcut Desktop kèm --proxy-pac-url.
// - Thu nhỏ xuống khay hệ thống, tùy chọn tự chạy khi đăng nhập.
// Build: ./deploy/polymarket-pac-server.cmd build  (csc.exe .NET Framework 4, C# 5: không dùng cú pháp mới hơn).
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Polymarket PAC Server")]
[assembly: AssemblyProduct("Polymarket PAC Server")]
[assembly: AssemblyVersion("1.0.0.0")]

namespace PolymarketPac
{
    static class Program
    {
        public const string AppName = "Polymarket PAC Server";

        [STAThread]
        static int Main(string[] args)
        {
            // Tiến trình con chạy bằng quyền admin chỉ để ghi/xóa policy rồi thoát.
            if (args.Length > 0 && args[0] == "--elevated") return Elevated.Run(args);

            bool background = false;
            for (int i = 0; i < args.Length; i++)
            {
                int p;
                if (args[i] == "--background") background = true;
                if (args[i] == "--port" && i + 1 < args.Length && int.TryParse(args[i + 1], out p) && p > 0 && p < 65536)
                    PacServer.Port = p;
            }

            bool created;
            using (var mutex = new Mutex(true, "Local\\PolymarketPacServer-" + PacServer.Port, out created))
            {
                if (!created)
                {
                    if (!background)
                        MessageBox.Show(AppName + " đang chạy rồi (xem biểu tượng ở khay hệ thống).", AppName,
                            MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return 0;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new MainForm(background));
            }
            return 0;
        }
    }

    // ---------------------------------------------------------------- PAC server

    sealed class PacServer
    {
        public static int Port = 8787;
        public static string Url { get { return "http://127.0.0.1:" + Port + "/proxy.pac"; } }
        public static readonly byte[] Pac = ReadEmbeddedPac();

        TcpListener listener;

        public bool Running { get { return listener != null; } }

        static byte[] ReadEmbeddedPac()
        {
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("proxy.pac"))
            using (var m = new MemoryStream())
            {
                s.CopyTo(m);
                return m.ToArray();
            }
        }

        public void Start()
        {
            if (listener != null) return;
            var l = new TcpListener(IPAddress.Loopback, Port);
            l.Start(); // SocketException nếu cổng bận
            listener = l;
            var t = new Thread(Loop) { IsBackground = true, Name = "pac-server" };
            t.Start(l);
        }

        public void Stop()
        {
            var l = listener;
            listener = null;
            if (l != null) l.Stop();
        }

        static void Loop(object state)
        {
            var l = (TcpListener)state;
            while (true)
            {
                TcpClient client;
                try { client = l.AcceptTcpClient(); }
                catch { return; }
                try { Handle(client); }
                catch { }
                finally { client.Close(); }
            }
        }

        static void Handle(TcpClient client)
        {
            client.ReceiveTimeout = 3000;
            var stream = client.GetStream();
            var buf = new byte[8192];
            int n = stream.Read(buf, 0, buf.Length);
            string first = Encoding.ASCII.GetString(buf, 0, n).Split(new[] { "\r\n" }, StringSplitOptions.None)[0];
            string[] parts = first.Split(' ');
            string path = parts.Length > 1 ? parts[1] : "";
            if (Regex.IsMatch(path, @"^/proxy\.pac(\?.*)?$"))
                Send(stream, "200 OK", "application/x-ns-proxy-autoconfig", Pac);
            else
                Send(stream, "404 Not Found", "text/plain", Encoding.ASCII.GetBytes("not found"));
        }

        static void Send(Stream s, string status, string type, byte[] body)
        {
            string head = "HTTP/1.1 " + status + "\r\nContent-Type: " + type + "\r\nContent-Length: " + body.Length +
                          "\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n";
            byte[] h = Encoding.ASCII.GetBytes(head);
            s.Write(h, 0, h.Length);
            s.Write(body, 0, body.Length);
        }

        // PID đang nghe cổng PAC (0 nếu không có).
        public static int PortOwner()
        {
            try
            {
                var psi = new ProcessStartInfo("netstat", "-ano -p TCP")
                {
                    UseShellExecute = false, RedirectStandardOutput = true, CreateNoWindow = true
                };
                using (var p = Process.Start(psi))
                {
                    string output = p.StandardOutput.ReadToEnd();
                    p.WaitForExit(3000);
                    var m = Regex.Match(output, @"TCP\s+(127\.0\.0\.1|0\.0\.0\.0):" + Port + @"\s+\S+\s+LISTENING\s+(\d+)");
                    return m.Success ? int.Parse(m.Groups[2].Value) : 0;
                }
            }
            catch { return 0; }
        }

        public static string ProcessName(int pid)
        {
            try { return Process.GetProcessById(pid).ProcessName; } catch { return "?"; }
        }
    }

    // ---------------------------------------------------------------- Trình duyệt

    enum ConfigMethod { ChromiumPolicy, FirefoxPolicy, Shortcut }

    sealed class BrowserInfo
    {
        public string Name;
        public string ExePath;
        public ConfigMethod Method;
        public string PolicyKey; // dưới HKCU / HKU\<sid>

        public string MethodText
        {
            get { return Method == ConfigMethod.Shortcut ? "shortcut Desktop" : "policy"; }
        }
    }

    static class Browsers
    {
        sealed class Known
        {
            public string Exe, Name, Key; public ConfigMethod Method;
            public Known(string exe, string name, ConfigMethod m, string key) { Exe = exe; Name = name; Method = m; Key = key; }
        }

        static readonly Known[] KnownBrowsers =
        {
            new Known("msedge.exe", "Microsoft Edge", ConfigMethod.ChromiumPolicy, @"Software\Policies\Microsoft\Edge"),
            new Known("chrome.exe", "Google Chrome", ConfigMethod.ChromiumPolicy, @"Software\Policies\Google\Chrome"),
            new Known("brave.exe", "Brave", ConfigMethod.ChromiumPolicy, @"Software\Policies\BraveSoftware\Brave"),
            new Known("firefox.exe", "Mozilla Firefox", ConfigMethod.FirefoxPolicy, @"Software\Policies\Mozilla\Firefox\Proxy"),
            new Known("vivaldi.exe", "Vivaldi", ConfigMethod.Shortcut, null),
            new Known("opera.exe", "Opera", ConfigMethod.Shortcut, null),
            new Known("launcher.exe", "Opera", ConfigMethod.Shortcut, null),
            new Known("coccoc.exe", "Cốc Cốc", ConfigMethod.Shortcut, null),
            new Known("browser.exe", "Yandex Browser", ConfigMethod.Shortcut, null),
            new Known("chromium.exe", "Chromium", ConfigMethod.Shortcut, null),
        };

        public static BrowserInfo FromPath(string path)
        {
            string exe = Path.GetFileName(path).ToLowerInvariant();
            var k = KnownBrowsers.FirstOrDefault(x => x.Exe == exe);
            string name = k != null ? k.Name : null;
            if (name == null || exe == "launcher.exe" || exe == "browser.exe")
            {
                try
                {
                    string product = FileVersionInfo.GetVersionInfo(path).ProductName;
                    if (!string.IsNullOrEmpty(product)) name = product;
                }
                catch { }
            }
            if (name == null) name = Path.GetFileNameWithoutExtension(path);
            return new BrowserInfo
            {
                Name = name,
                ExePath = path,
                Method = k != null ? k.Method : ConfigMethod.Shortcut,
                PolicyKey = k != null ? k.Key : null
            };
        }

        public static List<BrowserInfo> Detect()
        {
            var paths = new List<string>();
            // Trình duyệt đã đăng ký với Windows (Default apps).
            foreach (var hive in new[] { Registry.LocalMachine, Registry.CurrentUser })
            {
                foreach (var baseKey in new[] { @"SOFTWARE\Clients\StartMenuInternet", @"SOFTWARE\WOW6432Node\Clients\StartMenuInternet" })
                {
                    using (var k = hive.OpenSubKey(baseKey))
                    {
                        if (k == null) continue;
                        foreach (string sub in k.GetSubKeyNames())
                        {
                            using (var cmd = k.OpenSubKey(sub + @"\shell\open\command"))
                            {
                                if (cmd == null) continue;
                                string p = ExeFromCommand(cmd.GetValue("") as string);
                                if (p != null) paths.Add(p);
                            }
                        }
                    }
                }
            }
            // App Paths và vị trí cài mặc định của các trình duyệt đã biết.
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            foreach (var k in KnownBrowsers)
            {
                foreach (var hive in new[] { Registry.LocalMachine, Registry.CurrentUser })
                {
                    using (var ap = hive.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + k.Exe))
                    {
                        if (ap != null)
                        {
                            string p = ExeFromCommand(ap.GetValue("") as string);
                            if (p != null) paths.Add(p);
                        }
                    }
                }
            }
            paths.AddRange(new[]
            {
                Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(pf86, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(local, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(pf, @"BraveSoftware\Brave-Browser\Application\brave.exe"),
                Path.Combine(local, @"BraveSoftware\Brave-Browser\Application\brave.exe"),
                Path.Combine(pf, @"Mozilla Firefox\firefox.exe"),
                Path.Combine(pf86, @"Mozilla Firefox\firefox.exe"),
                Path.Combine(local, @"Vivaldi\Application\vivaldi.exe"),
                Path.Combine(local, @"Programs\Opera\launcher.exe"),
                Path.Combine(local, @"CocCoc\Browser\Application\browser.exe"),
            });

            var result = new List<BrowserInfo>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (string p in paths)
            {
                string full;
                try { full = Path.GetFullPath(p); } catch { continue; }
                if (!File.Exists(full) || !seen.Add(full)) continue;
                // Internet Explorer: đã ngừng hỗ trợ, không dùng được proxy HTTPS trong PAC.
                if (Path.GetFileName(full).Equals("iexplore.exe", StringComparison.OrdinalIgnoreCase)) continue;
                result.Add(FromPath(full));
            }
            return result;
        }

        static string ExeFromCommand(string cmd)
        {
            if (string.IsNullOrWhiteSpace(cmd)) return null;
            cmd = Environment.ExpandEnvironmentVariables(cmd.Trim());
            var m = Regex.Match(cmd, "^\"([^\"]+)\"");
            string p = m.Success ? m.Groups[1].Value : Regex.Match(cmd, @"^(.+?\.exe)", RegexOptions.IgnoreCase).Groups[1].Value;
            return p.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? p : null;
        }
    }

    // ---------------------------------------------------------------- Cấu hình proxy cho trình duyệt

    static class BrowserConfig
    {
        public static bool NeedsAdmin(BrowserInfo b) { return b.Method != ConfigMethod.Shortcut; }

        public static bool IsApplied(BrowserInfo b)
        {
            if (b.Method == ConfigMethod.Shortcut) return File.Exists(ShortcutPath(b));
            using (var k = Registry.CurrentUser.OpenSubKey(b.PolicyKey))
            {
                if (k == null) return false;
                if (b.Method == ConfigMethod.ChromiumPolicy)
                    return (k.GetValue("ProxyMode") as string) == "pac_script" && (k.GetValue("ProxyPacUrl") as string) == PacServer.Url;
                return (k.GetValue("Mode") as string) == "autoConfig" && (k.GetValue("AutoConfigURL") as string) == PacServer.Url;
            }
        }

        // Ghi policy vào hive của người dùng (root = HKU\<sid>, mở bằng quyền admin).
        public static void ApplyPolicy(RegistryKey root, BrowserInfo b, string url)
        {
            using (var k = root.CreateSubKey(b.PolicyKey))
            {
                if (b.Method == ConfigMethod.ChromiumPolicy)
                {
                    k.SetValue("ProxyMode", "pac_script", RegistryValueKind.String);
                    k.SetValue("ProxyPacUrl", url, RegistryValueKind.String);
                }
                else
                {
                    k.SetValue("Mode", "autoConfig", RegistryValueKind.String);
                    k.SetValue("AutoConfigURL", url, RegistryValueKind.String);
                }
            }
        }

        public static void RemovePolicy(RegistryKey root, BrowserInfo b)
        {
            if (b.Method == ConfigMethod.FirefoxPolicy)
            {
                root.DeleteSubKeyTree(b.PolicyKey, false);
                return;
            }
            using (var k = root.OpenSubKey(b.PolicyKey, true))
            {
                if (k == null) return;
                k.DeleteValue("ProxyMode", false);
                k.DeleteValue("ProxyPacUrl", false);
            }
        }

        public static string ShortcutPath(BrowserInfo b)
        {
            string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            return Path.Combine(desktop, b.Name + " (Polymarket proxy).lnk");
        }

        public static void CreateShortcut(BrowserInfo b)
        {
            Type t = Type.GetTypeFromProgID("WScript.Shell");
            dynamic shell = Activator.CreateInstance(t);
            dynamic s = shell.CreateShortcut(ShortcutPath(b));
            s.TargetPath = b.ExePath;
            s.Arguments = "--proxy-pac-url=" + PacServer.Url;
            s.WorkingDirectory = Path.GetDirectoryName(b.ExePath);
            s.IconLocation = b.ExePath + ",0";
            s.Description = "Mở " + b.Name + " với proxy cho polymarket.com";
            s.Save();
        }

        public static void RemoveShortcut(BrowserInfo b)
        {
            string p = ShortcutPath(b);
            if (File.Exists(p)) File.Delete(p);
        }

        // Chạy lại chính exe này với quyền admin để ghi/xóa policy. Trả false nếu người dùng từ chối UAC.
        public static bool RunElevated(string action, IList<BrowserInfo> browsers)
        {
            string sid = WindowsIdentity.GetCurrent().User.Value;
            string list = Convert.ToBase64String(Encoding.UTF8.GetBytes(string.Join("\n", browsers.Select(b => b.ExePath))));
            var psi = new ProcessStartInfo(Application.ExecutablePath,
                "--elevated " + action + " " + sid + " " + PacServer.Port + " " + list)
            {
                UseShellExecute = true, Verb = "runas", WindowStyle = ProcessWindowStyle.Hidden
            };
            try
            {
                using (var p = Process.Start(psi))
                {
                    p.WaitForExit();
                    if (p.ExitCode != 0) throw new InvalidOperationException("Tiến trình admin lỗi (exit " + p.ExitCode + ").");
                }
                return true;
            }
            catch (Win32Exception ex)
            {
                if (ex.NativeErrorCode == 1223) return false; // người dùng bấm No ở UAC
                throw;
            }
        }
    }

    static class Elevated
    {
        // --elevated apply|remove <sid> <port> <base64 danh sách exe>
        public static int Run(string[] args)
        {
            try
            {
                if (args.Length < 5) return 2;
                string action = args[1], sid = args[2];
                PacServer.Port = int.Parse(args[3]);
                string[] exes = Encoding.UTF8.GetString(Convert.FromBase64String(args[4])).Split('\n');
                if (!Regex.IsMatch(sid, @"^S-1-[0-9-]+$")) return 3;
                using (var root = Registry.Users.OpenSubKey(sid, true))
                {
                    if (root == null) return 4;
                    foreach (string exe in exes)
                    {
                        if (exe.Length == 0) continue;
                        var b = Browsers.FromPath(exe);
                        if (!BrowserConfig.NeedsAdmin(b)) continue;
                        if (action == "apply") BrowserConfig.ApplyPolicy(root, b, PacServer.Url);
                        else if (action == "remove") BrowserConfig.RemovePolicy(root, b);
                    }
                }
                return 0;
            }
            catch { return 1; }
        }
    }

    // ---------------------------------------------------------------- Lưu thiết lập

    static class Settings
    {
        const string Key = @"Software\PolymarketPacServer";
        const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";

        public static string[] Load(string name)
        {
            using (var k = Registry.CurrentUser.OpenSubKey(Key))
            {
                var v = k == null ? null : k.GetValue(name) as string[];
                return v ?? new string[0];
            }
        }

        public static void Save(string name, IEnumerable<string> values)
        {
            using (var k = Registry.CurrentUser.CreateSubKey(Key))
                k.SetValue(name, values.ToArray(), RegistryValueKind.MultiString);
        }

        public static bool AutoStart
        {
            get
            {
                using (var k = Registry.CurrentUser.OpenSubKey(RunKey))
                    return k != null && k.GetValue(Program.AppName) != null;
            }
            set
            {
                using (var k = Registry.CurrentUser.CreateSubKey(RunKey))
                {
                    if (value)
                    {
                        string args = "--background" + (PacServer.Port != 8787 ? " --port " + PacServer.Port : "");
                        k.SetValue(Program.AppName, "\"" + Application.ExecutablePath + "\" " + args);
                    }
                    else k.DeleteValue(Program.AppName, false);
                }
            }
        }
    }

    // ---------------------------------------------------------------- Giao diện

    sealed class MainForm : Form
    {
        readonly PacServer server = new PacServer();
        readonly bool startInBackground;
        List<BrowserInfo> browsers = new List<BrowserInfo>();
        bool exiting, balloonShown;

        readonly Label statusLabel = new Label();
        readonly Label detailLabel = new Label();
        readonly CheckedListBox browserList = new CheckedListBox();
        readonly TextBox pathBox = new TextBox();
        readonly Button browseButton = new Button();
        readonly Button addButton = new Button();
        readonly CheckBox autoStartBox = new CheckBox();
        readonly Button startButton = new Button();
        readonly Button stopButton = new Button();
        readonly Button removeButton = new Button();
        readonly NotifyIcon tray = new NotifyIcon();
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();

        public MainForm(bool background)
        {
            startInBackground = background;
            Text = Program.AppName;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(560, 470);
            Font = new Font("Segoe UI", 9.75f);
            Icon appIcon = null;
            try { appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            if (appIcon != null) Icon = appIcon;

            statusLabel.SetBounds(16, 12, 528, 28);
            statusLabel.Font = new Font("Segoe UI", 13f, FontStyle.Bold);
            detailLabel.SetBounds(16, 42, 528, 40);
            detailLabel.ForeColor = Color.DimGray;

            var group = new GroupBox { Text = "Trình duyệt dùng proxy cho polymarket.com" };
            group.SetBounds(16, 88, 528, 238);
            browserList.SetBounds(12, 24, 504, 142);
            browserList.CheckOnClick = true;
            browserList.HorizontalScrollbar = true;
            var hint = new Label { Text = "Không thấy trình duyệt? Nhập đường dẫn file .exe:", ForeColor = Color.DimGray };
            hint.SetBounds(12, 172, 504, 20);
            pathBox.SetBounds(12, 196, 330, 26);
            browseButton.Text = "Chọn...";
            browseButton.SetBounds(350, 195, 76, 28);
            browseButton.Click += delegate { BrowseExe(); };
            addButton.Text = "Thêm";
            addButton.SetBounds(432, 195, 84, 28);
            addButton.Click += delegate { AddCustom(pathBox.Text); };
            group.Controls.AddRange(new Control[] { browserList, hint, pathBox, browseButton, addButton });

            autoStartBox.Text = "Tự chạy server khi đăng nhập Windows (chạy ẩn ở khay hệ thống)";
            autoStartBox.SetBounds(16, 336, 528, 24);
            autoStartBox.Checked = Settings.AutoStart;
            autoStartBox.CheckedChanged += delegate { Settings.AutoStart = autoStartBox.Checked; };

            startButton.Text = "Chạy server";
            startButton.Font = new Font("Segoe UI", 10.5f, FontStyle.Bold);
            startButton.SetBounds(16, 372, 252, 44);
            startButton.Click += delegate { RunServer(); };
            stopButton.Text = "Tắt server";
            stopButton.SetBounds(292, 372, 252, 44);
            stopButton.Click += delegate { StopServer(); };
            removeButton.Text = "Gỡ cấu hình proxy khỏi trình duyệt đã chọn";
            removeButton.SetBounds(16, 424, 528, 32);
            removeButton.Click += delegate { RemoveConfig(); };

            Controls.AddRange(new Control[] { statusLabel, detailLabel, group, autoStartBox, startButton, stopButton, removeButton });
            AcceptButton = startButton;

            tray.Icon = appIcon ?? SystemIcons.Application;
            tray.Text = Program.AppName;
            tray.Visible = true;
            tray.DoubleClick += delegate { ShowWindow(); };
            var menu = new ContextMenuStrip();
            menu.Items.Add("Mở", null, delegate { ShowWindow(); });
            menu.Items.Add("Chạy server", null, delegate { RunServer(); });
            menu.Items.Add("Tắt server", null, delegate { StopServer(); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Thoát", null, delegate { ExitApp(); });
            tray.ContextMenuStrip = menu;

            LoadBrowsers();
            timer.Interval = 2000;
            timer.Tick += delegate { RefreshStatus(); };
            timer.Start();
            RefreshStatus();

            if (startInBackground)
            {
                // Chạy nền khi đăng nhập: chỉ bật server, không đụng tới cấu hình trình duyệt.
                StartServerOnly(false);
                ShowInTaskbar = false;
                WindowState = FormWindowState.Minimized;
            }
        }

        protected override void SetVisibleCore(bool value)
        {
            if (startInBackground && !IsHandleCreated)
            {
                CreateHandle();
                value = false;
            }
            base.SetVisibleCore(value);
        }

        void ShowWindow()
        {
            ShowInTaskbar = true;
            Show();
            WindowState = FormWindowState.Normal;
            Activate();
        }

        // ---- danh sách trình duyệt

        void LoadBrowsers()
        {
            browsers = Browsers.Detect();
            foreach (string p in Settings.Load("CustomPaths"))
            {
                if (File.Exists(p) && !browsers.Any(b => string.Equals(b.ExePath, p, StringComparison.OrdinalIgnoreCase)))
                    browsers.Add(Browsers.FromPath(p));
            }
            var saved = new HashSet<string>(Settings.Load("Selected"), StringComparer.OrdinalIgnoreCase);
            browserList.Items.Clear();
            foreach (var b in browsers)
            {
                bool check = saved.Count > 0 ? saved.Contains(b.ExePath) : b.ExePath.EndsWith("msedge.exe", StringComparison.OrdinalIgnoreCase);
                browserList.Items.Add(Describe(b), check);
            }
            if (browsers.Count == 0)
                detailLabel.Text = "Không tìm thấy trình duyệt nào. Nhập đường dẫn file .exe của trình duyệt ở dưới.";
        }

        static string Describe(BrowserInfo b)
        {
            string state = BrowserConfig.IsApplied(b) ? "đã cấu hình" : "chưa cấu hình";
            return b.Name + "  [" + state + ", " + b.MethodText + "]  " + b.ExePath;
        }

        void RefreshBrowserTexts()
        {
            for (int i = 0; i < browsers.Count; i++)
            {
                bool c = browserList.GetItemChecked(i);
                browserList.Items[i] = Describe(browsers[i]);
                browserList.SetItemChecked(i, c);
            }
        }

        List<BrowserInfo> SelectedBrowsers()
        {
            var list = new List<BrowserInfo>();
            for (int i = 0; i < browsers.Count; i++)
                if (browserList.GetItemChecked(i)) list.Add(browsers[i]);
            return list;
        }

        void BrowseExe()
        {
            using (var dlg = new OpenFileDialog())
            {
                dlg.Title = "Chọn file .exe của trình duyệt";
                dlg.Filter = "Ứng dụng (*.exe)|*.exe";
                dlg.InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
                if (dlg.ShowDialog(this) == DialogResult.OK)
                {
                    pathBox.Text = dlg.FileName;
                    AddCustom(dlg.FileName);
                }
            }
        }

        void AddCustom(string path)
        {
            path = (path ?? "").Trim().Trim('"');
            if (path.Length == 0) return;
            if (!File.Exists(path) || !path.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
            {
                MessageBox.Show(this, "Không tìm thấy file .exe: " + path, Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            path = Path.GetFullPath(path);
            int idx = browsers.FindIndex(b => string.Equals(b.ExePath, path, StringComparison.OrdinalIgnoreCase));
            if (idx < 0)
            {
                var b = Browsers.FromPath(path);
                browsers.Add(b);
                browserList.Items.Add(Describe(b), true);
                var custom = Settings.Load("CustomPaths").ToList();
                custom.Add(path);
                Settings.Save("CustomPaths", custom);
            }
            else browserList.SetItemChecked(idx, true);
            pathBox.Clear();
        }

        // ---- server

        void RefreshStatus()
        {
            if (server.Running)
            {
                SetStatus("● Server đang chạy", Color.ForestGreen, false, true);
                tray.Text = Program.AppName + ": đang chạy";
            }
            else
            {
                int pid = PacServer.PortOwner();
                if (pid != 0)
                {
                    SetStatus("● Cổng " + PacServer.Port + " do " + PacServer.ProcessName(pid) + " (PID " + pid + ") giữ", Color.DarkOrange, true, true);
                    tray.Text = Program.AppName + ": tiến trình khác giữ cổng";
                }
                else
                {
                    SetStatus("● Server đang tắt", Color.Firebrick, true, false);
                    tray.Text = Program.AppName + ": đang tắt";
                }
            }
            if (browsers.Count > 0)
                detailLabel.Text = "PAC: " + PacServer.Url + " (nhúng trong exe, " + PacServer.Pac.Length + " byte)\n" +
                                   "Chọn trình duyệt rồi bấm Chạy server. Lần đầu Windows sẽ hỏi quyền admin.";
        }

        void SetStatus(string text, Color color, bool canStart, bool canStop)
        {
            statusLabel.Text = text;
            statusLabel.ForeColor = color;
            startButton.Enabled = true; // luôn cho bấm để áp lại cấu hình trình duyệt
            startButton.Text = canStart ? "Chạy server" : "Áp dụng cấu hình";
            stopButton.Enabled = canStop;
        }

        // Bật server; nếu cổng do bản script PowerShell giữ thì dừng bản đó và chạy thay.
        bool StartServerOnly(bool showErrors)
        {
            if (server.Running) return true;
            int pid = PacServer.PortOwner();
            if (pid != 0)
            {
                string name = PacServer.ProcessName(pid);
                if (name == "powershell" || name == "pwsh")
                {
                    try { Process.GetProcessById(pid).Kill(); Thread.Sleep(500); } catch { }
                }
                else
                {
                    if (showErrors)
                        MessageBox.Show(this, "Cổng " + PacServer.Port + " đang do " + name + " (PID " + pid + ") dùng. Đóng chương trình đó rồi thử lại.",
                            Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return false;
                }
            }
            try { server.Start(); return true; }
            catch (Exception ex)
            {
                if (showErrors)
                    MessageBox.Show(this, "Không bật được server: " + ex.Message, Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return false;
            }
            finally { RefreshStatus(); }
        }

        void RunServer()
        {
            var selected = SelectedBrowsers();
            Settings.Save("Selected", selected.Select(b => b.ExePath));
            if (!StartServerOnly(true)) return;
            if (selected.Count == 0)
            {
                MessageBox.Show(this, "Server đã chạy, nhưng chưa chọn trình duyệt nào để cấu hình.", Program.AppName,
                    MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }

            var changed = new List<BrowserInfo>();
            var needAdmin = selected.Where(b => BrowserConfig.NeedsAdmin(b) && !BrowserConfig.IsApplied(b)).ToList();
            if (needAdmin.Count > 0)
            {
                try
                {
                    if (!BrowserConfig.RunElevated("apply", needAdmin))
                    {
                        MessageBox.Show(this, "Đã hủy cấp quyền admin, chưa cấu hình được: " + string.Join(", ", needAdmin.Select(b => b.Name)) +
                            ".\nServer vẫn đang chạy. Bấm lại để thử.", Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    }
                    else changed.AddRange(needAdmin.Where(BrowserConfig.IsApplied));
                }
                catch (Exception ex)
                {
                    MessageBox.Show(this, "Lỗi khi ghi policy: " + ex.Message, Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
            }
            foreach (var b in selected.Where(x => x.Method == ConfigMethod.Shortcut && !BrowserConfig.IsApplied(x)))
            {
                try { BrowserConfig.CreateShortcut(b); changed.Add(b); }
                catch (Exception ex)
                {
                    MessageBox.Show(this, "Không tạo được shortcut cho " + b.Name + ": " + ex.Message, Program.AppName,
                        MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
            }
            RefreshBrowserTexts();
            if (changed.Count > 0) ReportChanged(changed);
        }

        void ReportChanged(List<BrowserInfo> changed)
        {
            var sb = new StringBuilder("Đã cấu hình xong.\n\n");
            var policy = changed.Where(b => b.Method != ConfigMethod.Shortcut).ToList();
            var shortcut = changed.Where(b => b.Method == ConfigMethod.Shortcut).ToList();
            if (policy.Count > 0)
                sb.Append("Đóng hẳn rồi mở lại: " + string.Join(", ", policy.Select(b => b.Name)) + ".\n");
            if (shortcut.Count > 0)
                sb.Append("Mở bằng shortcut mới trên Desktop (đóng hẳn trình duyệt trước): " +
                          string.Join(", ", shortcut.Select(b => Path.GetFileNameWithoutExtension(BrowserConfig.ShortcutPath(b)))) + ".\n");
            sb.Append("\nLần đầu vào polymarket.com, trình duyệt sẽ hỏi user/mật khẩu proxy.");
            MessageBox.Show(this, sb.ToString(), Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Information);
        }

        void StopServer()
        {
            if (server.Running) server.Stop();
            else
            {
                int pid = PacServer.PortOwner();
                string name = pid != 0 ? PacServer.ProcessName(pid) : null;
                if (name == "powershell" || name == "pwsh")
                {
                    try { Process.GetProcessById(pid).Kill(); } catch { }
                }
            }
            Thread.Sleep(300);
            RefreshStatus();
        }

        void RemoveConfig()
        {
            var selected = SelectedBrowsers().Where(BrowserConfig.IsApplied).ToList();
            if (selected.Count == 0)
            {
                MessageBox.Show(this, "Các trình duyệt đã chọn chưa được cấu hình.", Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            var needAdmin = selected.Where(BrowserConfig.NeedsAdmin).ToList();
            try
            {
                if (needAdmin.Count > 0 && !BrowserConfig.RunElevated("remove", needAdmin)) return;
                foreach (var b in selected.Where(x => x.Method == ConfigMethod.Shortcut)) BrowserConfig.RemoveShortcut(b);
            }
            catch (Exception ex)
            {
                MessageBox.Show(this, "Lỗi khi gỡ cấu hình: " + ex.Message, Program.AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            RefreshBrowserTexts();
            MessageBox.Show(this, "Đã gỡ cấu hình. Đóng hẳn rồi mở lại trình duyệt để áp dụng.", Program.AppName,
                MessageBoxButtons.OK, MessageBoxIcon.Information);
        }

        // ---- đóng / thoát

        void ExitApp()
        {
            exiting = true;
            Close();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!exiting && e.CloseReason == CloseReason.UserClosing && server.Running)
            {
                // Server đang chạy: thu xuống khay thay vì tắt.
                e.Cancel = true;
                Hide();
                if (!balloonShown)
                {
                    tray.ShowBalloonTip(4000, Program.AppName, "Server vẫn chạy ở khay hệ thống. Chuột phải biểu tượng để tắt hoặc thoát.", ToolTipIcon.Info);
                    balloonShown = true;
                }
                return;
            }
            server.Stop();
            tray.Visible = false;
            base.OnFormClosing(e);
        }
    }
}
