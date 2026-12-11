# Polymarket PAC Server (chế độ script): phục vụ file PAC cho trình duyệt tại http://127.0.0.1:<Port>/proxy.pac.
# Trình duyệt Chromium không đọc PAC qua file://, nên cần một địa chỉ http. Chỉ nghe loopback: máy khác không truy cập được.
# File được đọc lại mỗi lần Edge xin, nên sửa PAC xong chỉ cần khởi động lại Edge.
# Thường không chạy trực tiếp: dùng ./deploy/polymarket-pac-server.cmd start|stop|status|...
param(
    [int]$Port = 8787,
    [string]$PacFile = (Join-Path $PSScriptRoot 'proxy.pac')
)
$ErrorActionPreference = 'Stop'

$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
try { $listener.Start() } catch { Write-Error "Cong $Port dang duoc dung: $_"; exit 1 }

function Send-Response($stream, [int]$code, [string]$status, [string]$type, [byte[]]$body) {
    $head = "HTTP/1.1 $code $status`r`nContent-Type: $type`r`nContent-Length: $($body.Length)`r`nCache-Control: no-cache`r`nConnection: close`r`n`r`n"
    $h = [System.Text.Encoding]::ASCII.GetBytes($head)
    $stream.Write($h, 0, $h.Length)
    if ($body.Length) { $stream.Write($body, 0, $body.Length) }
}

while ($true) {
    $client = $listener.AcceptTcpClient()
    try {
        $client.ReceiveTimeout = 3000
        $stream = $client.GetStream()
        $buf = New-Object byte[] 8192
        $n = $stream.Read($buf, 0, $buf.Length)
        $line = ([System.Text.Encoding]::ASCII.GetString($buf, 0, $n) -split "`r`n")[0]
        $path = ($line -split ' ')[1]
        if ($path -match '^/proxy\.pac(\?.*)?$' -and (Test-Path $PacFile)) {
            Send-Response $stream 200 'OK' 'application/x-ns-proxy-autoconfig' ([System.IO.File]::ReadAllBytes($PacFile))
        } else {
            Send-Response $stream 404 'Not Found' 'text/plain' ([System.Text.Encoding]::ASCII.GetBytes('not found'))
        }
    } catch {
    } finally {
        $client.Close()
    }
}
