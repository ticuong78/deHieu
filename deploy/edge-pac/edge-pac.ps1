# Điều khiển server PAC cho Edge (chỉ polymarket.com đi qua Squid trên VPS). Xem docs/edge-polymarket-proxy.md.
#   ./deploy/edge-pac.cmd [status|start|stop|restart|run|enable|disable|policy] [-Port 8787]
#     status   server có chạy không (PID), PAC có phục vụ được không, có tự chạy khi đăng nhập không
#     start    chạy server ẩn (bỏ qua nếu đang chạy)
#     stop     dừng server; Edge sẽ kết nối thẳng cho mọi trang (polymarket không vào được)
#     restart  dừng rồi chạy lại
#     run      chạy server ngay trong cửa sổ này (Ctrl+C để dừng), dùng khi cần xem lỗi
#     enable   tự chạy server mỗi lần đăng nhập Windows (shortcut trong Startup)
#     disable  bỏ tự chạy khi đăng nhập (không dừng server đang chạy)
#     policy   in lệnh (cần PowerShell Administrator) để Edge dùng PAC này
#     build    biên dịch app có giao diện Bật/Tắt thành deploy/edge-pac/dist/EdgePac.exe
param(
    [Parameter(Position = 0)]
    [ValidateSet('status', 'start', 'stop', 'restart', 'run', 'enable', 'disable', 'policy', 'build')]
    [string]$Action = 'status',
    [int]$Port = 8787,
    [string]$Version = '1.0.0'
)

$server = Join-Path $PSScriptRoot 'pac-server.ps1'
$psExe = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$psArgs = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$server`" -Port $Port"
$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'PAC server (Edge proxy).lnk'
$url = "http://127.0.0.1:$Port/proxy.pac"

# Tiến trình đang nghe cổng PAC (nhận diện theo cổng, không phụ thuộc command line).
function Get-PacServer {
    Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
        ForEach-Object { Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue } |
        Sort-Object Id -Unique
}

function Show-Status {
    $procs = @(Get-PacServer)
    if ($procs.Count) { "Server: dang chay (PID $($procs.Id -join ', '), $($procs.ProcessName -join ', '))" }
    else { 'Server: KHONG chay' }
    try {
        $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 $url
        "PAC:    $url -> $($r.StatusCode)"
    } catch { "PAC:    $url -> khong truy cap duoc" }
    if (Test-Path $lnk) {
        $target = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk).Arguments
        if ($target -like "*$server*") { 'Tu chay khi dang nhap: co' }
        else { "Tu chay khi dang nhap: co, nhung tro toi script khac ($target). Chay 'enable' de tro ve repo." }
    } else { 'Tu chay khi dang nhap: khong' }
}

function Start-PacServer {
    if (@(Get-PacServer).Count) { 'Server da chay san.'; return }
    Start-Process $psExe -ArgumentList $psArgs -WindowStyle Hidden
    for ($i = 0; $i -lt 10 -and -not @(Get-PacServer).Count; $i++) { Start-Sleep -Milliseconds 300 }
    if (@(Get-PacServer).Count) { 'Da chay server.' } else { "Server khong khoi dong duoc. Chay '$($MyInvocation.MyCommand.Name) run' de xem loi." }
}

function Stop-PacServer {
    $procs = @(Get-PacServer)
    if (-not $procs.Count) { 'Server khong chay.'; return }
    foreach ($p in $procs) {
        if ($p.ProcessName -notin 'powershell', 'pwsh') {
            "Cong $Port do '$($p.ProcessName)' (PID $($p.Id)) giu, khong phai server PAC: bo qua."
            continue
        }
        Stop-Process -Id $p.Id -Force
        "Da dung server (PID $($p.Id))."
    }
}

switch ($Action) {
    'status'  { Show-Status }
    'start'   { Start-PacServer; Show-Status }
    'stop'    { Stop-PacServer; Show-Status }
    'restart' { Stop-PacServer; Start-Sleep -Milliseconds 500; Start-PacServer; Show-Status }
    'run'     { "Phuc vu $url (Ctrl+C de dung)"; & $server -Port $Port }
    'enable'  {
        $s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
        $s.TargetPath = $psExe
        $s.Arguments = $psArgs
        $s.WorkingDirectory = $PSScriptRoot
        $s.WindowStyle = 7
        $s.Save()
        "Da bat tu chay: $lnk"
    }
    'disable' {
        if (Test-Path $lnk) { Remove-Item $lnk; "Da bo tu chay: $lnk" } else { 'Chua bat tu chay.' }
    }
    'build'   { & (Join-Path $PSScriptRoot 'build.ps1') -Version $Version }
    'policy'  {
        'Chay trong PowerShell (Run as administrator), sau do tat han Edge va mo lai:'
        '  reg add HKCU\Software\Policies\Microsoft\Edge /v ProxyMode /t REG_SZ /d pac_script /f'
        "  reg add HKCU\Software\Policies\Microsoft\Edge /v ProxyPacUrl /t REG_SZ /d $url /f"
        'Go bo (Edge ve ket noi thang):'
        '  reg delete HKCU\Software\Policies\Microsoft\Edge /v ProxyMode /f'
        '  reg delete HKCU\Software\Policies\Microsoft\Edge /v ProxyPacUrl /f'
    }
}
