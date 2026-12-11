# Polymarket PAC Server: trình duyệt vào polymarket.com qua proxy VPS

Squid trên VPS là proxy cá nhân cho máy Windows, không phải một phần của arb-ops. Backend, task-runner
và Chrome trên VPS vẫn kết nối thẳng (xem [deploy/README.md](../deploy/README.md) mục 6.2).

```text
Trình duyệt --PAC-->    polymarket.com, *.polymarket.com --TLS + user/mật khẩu--> Squid api.dehieu.tech:3129 --> Internet
                     \-------> mọi trang khác: kết nối thẳng
```

- Proxy: `https://api.dehieu.tech:3129` (Squid `https_port`, chứng chỉ Let's Encrypt của Caddy).
- Xác thực: Basic auth (user `ticuong78`), không giới hạn IP. Mật khẩu **không** lưu trong repo.
- Máy Windows: trình duyệt đọc PAC tại `http://127.0.0.1:8787/proxy.pac`, do **Polymarket PAC Server** phục vụ.

## 1. VPS: Squid

Các file cấu hình đang dùng trên VPS nằm trong [deploy/squid](../deploy/squid):

| File trong repo | Vị trí trên VPS |
| --- | --- |
| `squid.conf` | `/etc/squid/squid.conf` |
| `squid-sync-cert` | `/usr/local/sbin/squid-sync-cert` (chmod 755) |
| `squid-sync-cert.service`, `squid-sync-cert.timer` | `/etc/systemd/system/` |
| `fail2ban-filter-squid-auth.conf` | `/etc/fail2ban/filter.d/squid-auth.conf` |
| `fail2ban-jail-squid-auth.local` | `/etc/fail2ban/jail.d/squid-auth.local` |

Dựng lại từ đầu (chạy trên VPS, cần Caddy đã có chứng chỉ cho `api.dehieu.tech`):

```bash
sudo apt install -y squid apache2-utils fail2ban
sudo cp /etc/squid/squid.conf /etc/squid/squid.conf.orig
# chép các file ở bảng trên vào đúng vị trí, rồi:
sudo htpasswd -cB /etc/squid/passwd ticuong78          # nhập mật khẩu khi được hỏi
sudo chown root:proxy /etc/squid/passwd && sudo chmod 640 /etc/squid/passwd
sudo /usr/local/sbin/squid-sync-cert                    # chép chứng chỉ Caddy sang /etc/squid/tls
sudo systemctl daemon-reload
sudo systemctl enable --now squid squid-sync-cert.timer fail2ban
sudo ufw allow 3129/tcp comment "squid TLS - xac thuc bang mat khau"
```

Ghi chú:

- Cổng `3128` không mã hóa chỉ nghe `127.0.0.1`; không mở 3128 ra ngoài vì Basic auth qua HTTP thường
  để lộ mật khẩu trên Wi-Fi công cộng.
- Squid xóa `X-Forwarded-For`/`Via` và không cache. Log truy cập: `/var/log/squid/access.log`.
- `squid-sync-cert.timer` chạy mỗi 6 giờ: khi Caddy gia hạn chứng chỉ, script chép bản mới và
  `squid -k reconfigure`.
- fail2ban chặn 1 giờ IP có trên 30 lần `TCP_DENIED/407` trong 10 phút. Ngưỡng cao vì trình duyệt luôn
  nhận một 407 trước khi gửi mật khẩu. Xem/gỡ chặn: `sudo fail2ban-client status squid-auth`,
  `sudo fail2ban-client set squid-auth unbanip <IP>`.
- Đổi mật khẩu: `sudo htpasswd -B /etc/squid/passwd ticuong78 && sudo systemctl reload squid`.
- Squid trên Ubuntu 26.04 build với GnuTLS: `https_port ... tls-cert= tls-key=` hoạt động.

Kiểm tra từ Windows (ký tự `@` trong mật khẩu viết thành `%40` trong URL):

```powershell
curl.exe -x "https://ticuong78:<mat-khau>@api.dehieu.tech:3129" https://api.ipify.org
```

Kết quả phải là IP VPS `189.31.45.8`.

## 2. Windows: Polymarket PAC Server

*PAC server* chỉ phục vụ file PAC (Proxy Auto-Config); nó không chuyển traffic. Trình duyệt chạy
`FindProxyForURL()` trong [proxy.pac](../deploy/polymarket-pac-server/proxy.pac): chỉ `polymarket.com` và tên
miền con trả về `HTTPS api.dehieu.tech:3129`, còn lại `DIRECT`; sau đó trình duyệt **tự kết nối thẳng tới
Squid**. Request từ trang polymarket sang tên miền khác (ví, RPC…) vẫn đi thẳng; thêm tên miền vào PAC nếu cần.

Trình duyệt Chromium không đọc PAC qua `file://` (`edge://net-internals/#proxy` báo `Use DIRECT connections`),
nên PAC phải được phục vụ qua http, chỉ nghe `127.0.0.1:8787`.

Cấu hình proxy cho từng trình duyệt:

| Trình duyệt | Cách cấu hình | Khóa registry (dưới HKCU, ghi bằng quyền admin) |
| --- | --- | --- |
| Microsoft Edge | policy `ProxyMode=pac_script`, `ProxyPacUrl` | `Software\Policies\Microsoft\Edge` |
| Google Chrome | như trên | `Software\Policies\Google\Chrome` |
| Brave | như trên | `Software\Policies\BraveSoftware\Brave` |
| Mozilla Firefox | policy `Mode=autoConfig`, `AutoConfigURL` | `Software\Policies\Mozilla\Firefox\Proxy` |
| Chromium khác (Cốc Cốc, Opera, Vivaldi, exe tự nhập…) | shortcut Desktop `<tên> (Polymarket proxy).lnk` chạy kèm `--proxy-pac-url=...` | (không cần admin) |

Policy chỉ ảnh hưởng trình duyệt đó; cài đặt proxy của Windows không đổi. Sau khi cấu hình phải **đóng hẳn
rồi mở lại** trình duyệt. Lần đầu vào polymarket.com, trình duyệt hỏi user/mật khẩu proxy (trình duyệt không
cho lưu sẵn mật khẩu proxy qua policy). Kiểm tra trên Edge/Chrome: `edge://policy` / `chrome://policy` và
`edge://net-internals/#proxy` (Effective proxy settings phải là PAC script).

### 2.1. Chế độ app (khuyên dùng): PolymarketPacServer.exe

Tải `PolymarketPacServer.exe` từ GitHub Releases (hoặc tự build, mục 2.3) rồi mở:

1. App tự quét trình duyệt đã cài (Default apps, App Paths, thư mục cài mặc định). Edge được chọn sẵn.
   Không thấy trình duyệt: nhập đường dẫn `.exe` hoặc bấm **Chọn...**, rồi **Thêm**.
2. Bấm **Chạy server**: app bật server, tự xin quyền admin (UAC) **một lần** để ghi policy cho các trình
   duyệt đã chọn, tạo shortcut cho trình duyệt Chromium khác, rồi báo trình duyệt nào cần mở lại.
   Lần sau đã cấu hình rồi thì không hỏi admin nữa.
3. Tick **Tự chạy server khi đăng nhập Windows**: app chạy ẩn ở khay hệ thống mỗi lần đăng nhập
   (`HKCU\...\Run`, tham số `--background`), không cần mở lại app.

Khác:

- Đóng cửa sổ khi server đang chạy: app thu xuống khay hệ thống. Chuột phải biểu tượng: Mở / Chạy server /
  Tắt server / Thoát.
- **Tắt server**: trình duyệt về kết nối thẳng, polymarket không vào được.
  **Gỡ cấu hình proxy…**: xóa policy/shortcut của trình duyệt đang chọn (hỏi admin).
- PAC được nhúng vào exe lúc build; app không đọc file PAC bên ngoài. Sửa PAC thì build/phát hành lại.
- Nếu cổng 8787 đang do bản script PowerShell giữ, **Chạy server** dừng bản đó và chạy thay.
- `PolymarketPacServer.exe --port 8788`: cổng khác (policy ghi theo cổng này). Thiết lập lưu ở
  `HKCU\Software\PolymarketPacServer`.
- Quyền admin được dùng qua tiến trình con `--elevated`, ghi vào `HKU\<SID người dùng>` nên đúng cả khi tài
  khoản admin khác tài khoản đang đăng nhập.
- Exe không ký số nên SmartScreen có thể cảnh báo lần đầu (More info → Run anyway).

### 2.2. Chế độ script

Chạy từ gốc repo, trong Git Bash hoặc PowerShell (wrapper `.cmd` tự bỏ qua execution policy):

```powershell
./deploy/polymarket-pac-server.cmd start                          # chạy server + cấu hình Edge (hỏi admin nếu cần)
./deploy/polymarket-pac-server.cmd start -Browser edge,chrome,firefox
./deploy/polymarket-pac-server.cmd status                         # server, PAC, trình duyệt đã cấu hình
./deploy/polymarket-pac-server.cmd stop
./deploy/polymarket-pac-server.cmd restart
./deploy/polymarket-pac-server.cmd run                            # chạy trong cửa sổ hiện tại để xem lỗi
./deploy/polymarket-pac-server.cmd configure -Browser brave        # chỉ ghi policy
./deploy/polymarket-pac-server.cmd unconfigure -Browser edge       # gỡ policy
./deploy/polymarket-pac-server.cmd browsers                       # edge, chrome, brave, firefox + trạng thái
./deploy/polymarket-pac-server.cmd enable                         # tự chạy khi đăng nhập (shortcut Startup)
./deploy/polymarket-pac-server.cmd disable
```

Bản script đọc lại `proxy.pac` trong repo mỗi lần trình duyệt xin, nên sửa PAC xong chỉ cần mở lại trình duyệt.
`-Port <số>` để dùng cổng khác. Script chỉ cấu hình bằng policy (edge, chrome, brave, firefox).

### 2.3. Build

```powershell
./deploy/polymarket-pac-server.cmd build                 # ra deploy/polymarket-pac-server/dist/PolymarketPacServer.exe + .sha256
./deploy/polymarket-pac-server.cmd build -Version 1.2.0
```

Dùng `csc.exe` có sẵn trong .NET Framework 4, không cần cài thêm. Mã nguồn C# 5 (giới hạn của csc .NET
Framework): không dùng `$"..."`, `?.`, `nameof`… `dist/` nằm trong `.gitignore`.

### 2.4. Phát hành lên GitHub Releases

Workflow [.github/workflows/polymarket-pac-server-release.yml](../.github/workflows/polymarket-pac-server-release.yml)
build trên `windows-latest` và tạo release kèm `PolymarketPacServer.exe` và `.sha256` khi đẩy tag
`polymarket-pac-server-v*` (version trong exe lấy từ tag):

```powershell
git tag polymarket-pac-server-v1.0.0
git push origin polymarket-pac-server-v1.0.0
```

## 3. Cấu trúc thư mục

```text
deploy/
  polymarket-pac-server.cmd           lệnh chung cho Git Bash/PowerShell
  polymarket-pac-server/
    proxy.pac                         quy tắc: chỉ polymarket qua proxy (nhúng vào exe khi build)
    pac-server.ps1                    PAC server bản script
    polymarket-pac-server.ps1         start/stop/status/configure/.../build
    build.ps1                         biên dịch app -> dist/PolymarketPacServer.exe
    app/PolymarketPacServer.cs        app WinForms
    dist/                             (bỏ qua trong git) kết quả build
  squid/                              cấu hình Squid, đồng bộ chứng chỉ, fail2ban trên VPS
.github/workflows/polymarket-pac-server-release.yml
```

## 4. Xử lý sự cố

| Hiện tượng | Kiểm tra |
| --- | --- |
| polymarket `ERR_TIMED_OUT`, không hỏi mật khẩu | `edge://net-internals/#proxy`: `Use DIRECT connections` nghĩa là server không chạy hoặc policy sai cổng. Mở app / `status` |
| Không thấy request polymarket trong log Squid | `sudo grep polymarket /var/log/squid/access.log` trên VPS; nếu trống, trình duyệt chưa dùng PAC |
| Liên tục bị hỏi mật khẩu / 407 | Sai mật khẩu, hoặc IP bị fail2ban chặn (`fail2ban-client status squid-auth`) |
| Lỗi chứng chỉ khi kết nối proxy | `sudo systemctl start squid-sync-cert` rồi xem `/etc/squid/tls/cert.pem` còn hạn |
| Shortcut không có tác dụng | Trình duyệt đang chạy sẵn sẽ bỏ qua `--proxy-pac-url`: đóng hẳn rồi mở bằng shortcut |
