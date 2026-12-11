# Proxy riêng cho Edge vào polymarket.com qua VPS

Squid trên VPS là proxy cá nhân cho máy Windows, không phải một phần của arb-ops. Backend, task-runner
và Chrome trên VPS vẫn kết nối thẳng (xem [deploy/README.md](../deploy/README.md) mục 6.2).

```text
Edge (Windows) --PAC--> polymarket.com, *.polymarket.com --TLS + user/mật khẩu--> Squid api.dehieu.tech:3129 --> Internet
               \-------> mọi trang khác: kết nối thẳng
```

- Proxy: `https://api.dehieu.tech:3129` (Squid `https_port`, chứng chỉ Let's Encrypt của Caddy).
- Xác thực: Basic auth (user `ticuong78`), không giới hạn IP. Mật khẩu **không** lưu trong repo.
- Máy Windows: Edge đọc PAC tại `http://127.0.0.1:8787/proxy.pac`, do server PAC cục bộ phục vụ.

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

## 2. Windows: Edge chỉ dùng proxy cho polymarket

PAC: [deploy/edge-pac/proxy.pac](../deploy/edge-pac/proxy.pac). Chỉ `polymarket.com` và tên miền con
trả về `HTTPS api.dehieu.tech:3129`; còn lại `DIRECT`. Edge chỉ hỏi proxy cho đúng các tên miền đó;
request từ trang polymarket sang tên miền khác (ví, RPC…) vẫn đi thẳng. Thêm tên miền vào PAC nếu cần.

**Edge không đọc PAC qua `file://`** (`edge://net-internals/#proxy` sẽ báo `Use DIRECT connections`),
nên PAC phải được phục vụ qua http bởi server cục bộ chỉ nghe `127.0.0.1:8787`.

### 2.1. Policy Edge (một lần, cần quyền Administrator)

```powershell
reg add HKCU\Software\Policies\Microsoft\Edge /v ProxyMode /t REG_SZ /d pac_script /f
reg add HKCU\Software\Policies\Microsoft\Edge /v ProxyPacUrl /t REG_SZ /d http://127.0.0.1:8787/proxy.pac /f
```

Tắt hẳn Edge rồi mở lại. Kiểm tra `edge://policy` (hai policy trạng thái OK) và
`edge://net-internals/#proxy` (Effective proxy settings là PAC script). Lần đầu vào polymarket.com, Edge
hỏi user/mật khẩu proxy. `./deploy/edge-pac.cmd policy` in lại các lệnh này, kèm lệnh gỡ bỏ.

Chính sách chỉ ảnh hưởng Edge; cài đặt proxy của Windows và ứng dụng khác không đổi.

### 2.2. Chế độ script

Chạy từ gốc repo, trong Git Bash hoặc PowerShell (wrapper `.cmd` tự bỏ qua execution policy):

```powershell
./deploy/edge-pac.cmd start      # chạy server ẩn
./deploy/edge-pac.cmd status     # PID, PAC trả 200 không, có tự chạy khi đăng nhập không
./deploy/edge-pac.cmd stop       # dừng; Edge về kết nối thẳng, polymarket không vào được
./deploy/edge-pac.cmd restart
./deploy/edge-pac.cmd run        # chạy trong cửa sổ hiện tại để xem lỗi (Ctrl+C dừng)
./deploy/edge-pac.cmd enable     # tự chạy khi đăng nhập (shortcut trong thư mục Startup)
./deploy/edge-pac.cmd disable    # bỏ tự chạy
```

Thêm `-Port <số>` để chạy trên cổng khác (khi đó `ProxyPacUrl` cũng phải đổi theo). Server nhận diện
theo tiến trình đang nghe cổng, và `stop` chỉ dừng tiến trình `powershell`/`pwsh`.
Server đọc lại `proxy.pac` mỗi lần Edge xin: sửa PAC xong chỉ cần mở lại Edge.

### 2.3. Chế độ app (EdgePac.exe)

`EdgePac.exe` là app WinForms có nút **Bật server** / **Tắt server**; server chạy ngay trong app (mở app
là bật luôn, đóng cửa sổ là tắt). Nếu cổng 8787 đang do bản script giữ, app báo "đang chạy ở tiến trình
khác" và nút Tắt dừng tiến trình đó.

- PAC: `deploy/edge-pac/proxy.pac` được nhúng vào exe lúc build; app không đọc file PAC nào bên ngoài, nên
  chỉ cần mang mỗi file exe. Sửa PAC thì build lại (hoặc phát hành bản mới).
- `EdgePac.exe --port 8788`: chạy trên cổng khác (mỗi cổng chỉ một bản app).

Build cục bộ (dùng `csc.exe` có sẵn trong .NET Framework 4, không cần cài thêm):

```powershell
./deploy/edge-pac.cmd build                 # ra deploy/edge-pac/dist/EdgePac.exe + .sha256
./deploy/edge-pac.cmd build -Version 1.2.0
```

`deploy/edge-pac/dist/` đã nằm trong `.gitignore`. Mã nguồn app: C# 5 (giới hạn của csc .NET Framework),
không dùng `$"..."`, `?.`, v.v.

### 2.4. Phát hành lên GitHub Releases

Workflow [.github/workflows/edge-pac-release.yml](../.github/workflows/edge-pac-release.yml) build trên
`windows-latest` và tạo release kèm `EdgePac.exe` và `EdgePac.exe.sha256` khi đẩy tag `edge-pac-v*`:

```powershell
git tag edge-pac-v1.0.0
git push origin edge-pac-v1.0.0
```

Version trong exe lấy từ tag. Exe không ký số nên Windows SmartScreen có thể cảnh báo khi mở lần đầu.

## 3. Cấu trúc thư mục

```text
deploy/
  edge-pac.cmd                lệnh chung cho Git Bash/PowerShell
  edge-pac/
    proxy.pac                 quy tắc: chỉ polymarket qua proxy
    pac-server.ps1            server PAC (chế độ script)
    edge-pac.ps1              start/stop/status/enable/disable/policy/build
    build.ps1                 biên dịch app -> dist/EdgePac.exe
    app/EdgePacApp.cs         app WinForms Bật/Tắt
    dist/                     (bỏ qua trong git) kết quả build
  squid/                      cấu hình Squid, đồng bộ chứng chỉ, fail2ban trên VPS
.github/workflows/edge-pac-release.yml
```

## 4. Xử lý sự cố

| Hiện tượng | Kiểm tra |
| --- | --- |
| polymarket `ERR_TIMED_OUT`, không hỏi mật khẩu | `edge://net-internals/#proxy`: nếu `Use DIRECT connections` thì server PAC không chạy hoặc `ProxyPacUrl` sai. `./deploy/edge-pac.cmd status` |
| Không thấy request polymarket trong log Squid | `sudo grep polymarket /var/log/squid/access.log` trên VPS; nếu trống, Edge chưa dùng PAC |
| Liên tục bị hỏi mật khẩu / 407 | Sai mật khẩu, hoặc IP bị fail2ban chặn (`fail2ban-client status squid-auth`) |
| Lỗi chứng chỉ khi kết nối proxy | `sudo systemctl start squid-sync-cert` rồi xem `/etc/squid/tls/cert.pem` còn hạn |
