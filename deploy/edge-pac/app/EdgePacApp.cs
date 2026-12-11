// EdgePac: cửa sổ Bật/Tắt server PAC cho Microsoft Edge (chỉ polymarket.com đi qua Squid trên VPS).
// Server chạy ngay trong tiến trình này, nghe 127.0.0.1:8787 và phục vụ /proxy.pac.
// PAC được nhúng vào exe lúc build (deploy/edge-pac/proxy.pac); app không đọc file PAC nào bên ngoài.
// Build: ./deploy/edge-pac.cmd build  (csc.exe của .NET Framework 4, C# 5: không dùng cú pháp mới hơn).
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("EdgePac")]
[assembly: AssemblyProduct("EdgePac - PAC server cho Edge")]
[assembly: AssemblyVersion("1.0.0.0")]

namespace EdgePac
{
    static class Program
    {
        [STAThread]
        static void Main(string[] args)
        {
            // Tùy chọn: EdgePac.exe --port 8788 (mặc định 8787, khớp ProxyPacUrl trong policy Edge)
            for (int i = 0; i + 1 < args.Length; i++)
            {
                int p;
                if (args[i] == "--port" && int.TryParse(args[i + 1], out p) && p > 0 && p < 65536) PacServer.Port = p;
            }
            bool created;
            using (var mutex = new Mutex(true, "Local\\EdgePacApp-" + PacServer.Port, out created))
            {
                if (!created)
                {
                    MessageBox.Show("EdgePac đang mở rồi.", "EdgePac", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new MainForm());
            }
        }
    }

    sealed class PacServer
    {
        public static int Port = 8787;
        TcpListener listener;
        Thread thread;
        readonly Func<byte[]> loadPac;

        public PacServer(Func<byte[]> loadPac) { this.loadPac = loadPac; }

        public bool Running { get { return listener != null; } }

        public void Start()
        {
            if (listener != null) return;
            var l = new TcpListener(IPAddress.Loopback, Port);
            l.Start(); // ném SocketException nếu cổng đang bận
            listener = l;
            thread = new Thread(Loop) { IsBackground = true, Name = "pac-server" };
            thread.Start(l);
        }

        public void Stop()
        {
            var l = listener;
            listener = null;
            if (l != null) l.Stop();
        }

        void Loop(object state)
        {
            var l = (TcpListener)state;
            while (true)
            {
                TcpClient client;
                try { client = l.AcceptTcpClient(); }
                catch { return; } // listener đã dừng
                try { Handle(client); }
                catch { }
                finally { client.Close(); }
            }
        }

        void Handle(TcpClient client)
        {
            client.ReceiveTimeout = 3000;
            var stream = client.GetStream();
            var buf = new byte[8192];
            int n = stream.Read(buf, 0, buf.Length);
            string first = Encoding.ASCII.GetString(buf, 0, n).Split(new[] { "\r\n" }, StringSplitOptions.None)[0];
            string[] parts = first.Split(' ');
            string path = parts.Length > 1 ? parts[1] : "";
            if (Regex.IsMatch(path, @"^/proxy\.pac(\?.*)?$"))
                Send(stream, "200 OK", "application/x-ns-proxy-autoconfig", loadPac());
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
    }

    sealed class MainForm : Form
    {
        static readonly string PacUrl = "http://127.0.0.1:" + PacServer.Port + "/proxy.pac";
        static readonly byte[] EmbeddedPac = ReadEmbeddedPac();
        readonly PacServer server;
        readonly Label statusLabel = new Label();
        readonly Label detailLabel = new Label();
        readonly Button startButton = new Button();
        readonly Button stopButton = new Button();
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();

        public MainForm()
        {
            server = new PacServer(LoadPac);

            Text = "EdgePac - proxy polymarket cho Edge";
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(460, 210);
            Font = new Font("Segoe UI", 10f);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            statusLabel.SetBounds(20, 18, 420, 30);
            statusLabel.Font = new Font("Segoe UI", 13f, FontStyle.Bold);

            detailLabel.SetBounds(20, 54, 420, 80);
            detailLabel.ForeColor = Color.DimGray;

            startButton.Text = "Bật server";
            startButton.SetBounds(20, 150, 200, 40);
            startButton.Click += delegate { StartServer(); };

            stopButton.Text = "Tắt server";
            stopButton.SetBounds(240, 150, 200, 40);
            stopButton.Click += delegate { StopServer(); };

            Controls.AddRange(new Control[] { statusLabel, detailLabel, startButton, stopButton });

            timer.Interval = 1500;
            timer.Tick += delegate { RefreshStatus(); };
            timer.Start();

            Shown += delegate { StartServer(); }; // mở app là bật server luôn
        }

        static byte[] LoadPac() { return EmbeddedPac; }

        static byte[] ReadEmbeddedPac()
        {
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("proxy.pac"))
            using (var m = new MemoryStream())
            {
                s.CopyTo(m);
                return m.ToArray();
            }
        }

        static readonly string PacSource = "nhúng trong exe (" + EmbeddedPac.Length + " byte)";

        // PID đang nghe 127.0.0.1:8787 (0 nếu không có), đọc từ netstat.
        static int PortOwner()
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
                    var m = Regex.Match(output, @"TCP\s+(127\.0\.0\.1|0\.0\.0\.0):" + PacServer.Port + @"\s+\S+\s+LISTENING\s+(\d+)");
                    return m.Success ? int.Parse(m.Groups[2].Value) : 0;
                }
            }
            catch { return 0; }
        }

        static string ProcessName(int pid)
        {
            try { return Process.GetProcessById(pid).ProcessName; } catch { return "?"; }
        }

        void RefreshStatus()
        {
            string pac = "PAC: " + PacUrl + "\nNguồn: " + PacSource;
            if (server.Running)
            {
                statusLabel.Text = "● Server đang chạy";
                statusLabel.ForeColor = Color.ForestGreen;
                detailLabel.Text = pac + "\nEdge đưa polymarket.com qua proxy VPS.";
                startButton.Enabled = false;
                stopButton.Enabled = true;
                return;
            }
            int pid = PortOwner();
            if (pid != 0)
            {
                statusLabel.Text = "● Server đang chạy ở tiến trình khác";
                statusLabel.ForeColor = Color.DarkOrange;
                detailLabel.Text = pac + "\nCổng " + PacServer.Port + " do " + ProcessName(pid) + " (PID " + pid + ") giữ, ví dụ bản chạy bằng script.";
                startButton.Enabled = false;
                stopButton.Enabled = true;
                return;
            }
            statusLabel.Text = "● Server đang tắt";
            statusLabel.ForeColor = Color.Firebrick;
            detailLabel.Text = pac + "\nEdge đang kết nối thẳng; polymarket.com sẽ không vào được.";
            startButton.Enabled = true;
            stopButton.Enabled = false;
        }

        void StartServer()
        {
            if (!server.Running && PortOwner() == 0)
            {
                try { server.Start(); }
                catch (Exception ex)
                {
                    MessageBox.Show(this, "Không bật được server: " + ex.Message, "EdgePac", MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
            }
            RefreshStatus();
        }

        void StopServer()
        {
            if (server.Running)
            {
                server.Stop();
            }
            else
            {
                int pid = PortOwner();
                if (pid != 0)
                {
                    string name = ProcessName(pid);
                    if (name != "powershell" && name != "pwsh")
                    {
                        MessageBox.Show(this, "Cổng " + PacServer.Port + " do " + name + " (PID " + pid + ") giữ, không phải server PAC. Không tắt.",
                            "EdgePac", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    }
                    else
                    {
                        try { Process.GetProcessById(pid).Kill(); }
                        catch (Exception ex)
                        {
                            MessageBox.Show(this, "Không tắt được PID " + pid + ": " + ex.Message, "EdgePac", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        }
                    }
                }
            }
            Thread.Sleep(300);
            RefreshStatus();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (server.Running && e.CloseReason == CloseReason.UserClosing)
            {
                var answer = MessageBox.Show(this, "Đóng cửa sổ sẽ tắt server, Edge sẽ không vào được polymarket.com. Đóng?",
                    "EdgePac", MessageBoxButtons.YesNo, MessageBoxIcon.Question);
                if (answer != DialogResult.Yes) { e.Cancel = true; return; }
            }
            server.Stop();
            base.OnFormClosing(e);
        }
    }
}
