# Xem Chrome (csgoempire) đang chạy trên VPS từ máy Windows: mở SSH tunnel tới noVNC (chỉ nghe loopback
# trên VPS) rồi mở trình duyệt. Đóng cửa sổ PowerShell / Ctrl+C là đóng tunnel.
#   powershell -ExecutionPolicy Bypass -File deploy\vps-browser.ps1
#   powershell -ExecutionPolicy Bypass -File deploy\vps-browser.ps1 -VpsHost dehieu-api.duckdns.org
param(
  [string]$VpsHost = '189.31.45.8',
  [string]$User = 'root',
  [int]$LocalPort = 6081
)

$url = "http://127.0.0.1:$LocalPort/vnc.html?autoconnect=1&resize=scale&reconnect=1"
Write-Host "Tunnel 127.0.0.1:$LocalPort -> ${VpsHost}:6080 (noVNC). Mat khau = mat khau VNC da dat tren VPS."
Start-Job -ScriptBlock { param($u) Start-Sleep -Seconds 3; Start-Process $u } -ArgumentList $url | Out-Null
ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -L "${LocalPort}:127.0.0.1:6080" "$User@$VpsHost"
