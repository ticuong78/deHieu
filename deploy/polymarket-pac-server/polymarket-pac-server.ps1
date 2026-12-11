# Polymarket PAC Server, chế độ script: PAC server cục bộ để trình duyệt đưa polymarket.com qua Squid trên VPS.
# Xem docs/polymarket-pac-server.md.
#   ./deploy/polymarket-pac-server.cmd [lệnh] [-Browser edge,chrome,brave,firefox] [-Port 8787]
#     start      chạy server ẩn rồi cấu hình trình duyệt (-Browser, mặc định edge); tự hỏi quyền admin nếu cần
#     status     server có chạy không, PAC trả 200 không, trình duyệt nào đã cấu hình, có tự chạy khi đăng nhập
#     stop       dừng server; trình duyệt sẽ kết nối thẳng (polymarket không vào được)
#     restart    dừng rồi chạy lại server
#     run        chạy server ngay trong cửa sổ này (Ctrl+C để dừng), dùng khi cần xem lỗi
#     configure  chỉ ghi policy proxy cho -Browser (quyền admin)
#     unconfigure gỡ policy proxy khỏi -Browser (quyền admin)
#     browsers   liệt kê trình duyệt hỗ trợ và trạng thái
#     enable     tự chạy server mỗi lần đăng nhập Windows (shortcut trong Startup)
#     disable    bỏ tự chạy khi đăng nhập (không dừng server đang chạy)
#     build      biên dịch app có giao diện thành deploy/polymarket-pac-server/dist/PolymarketPacServer.exe
param(
    [Parameter(Position = 0)]
    [ValidateSet('start', 'status', 'stop', 'restart', 'run', 'configure', 'unconfigure', 'browsers', 'enable', 'disable', 'build')]
    [string]$Action = 'start',
    [string[]]$Browser = @('edge'),
    [int]$Port = 8787,
    [string]$Version = '1.0.0'
)

$server = Join-Path $PSScriptRoot 'pac-server.ps1'
$psExe = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$psArgs = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$server`" -Port $Port"
$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'Polymarket PAC Server (script).lnk'
$url = "http://127.0.0.1:$Port/proxy.pac"

# Policy proxy theo trình duyệt (dưới HKCU của người dùng). Firefox dùng khóa con Proxy.
$policies = [ordered]@{
    edge    = @{ Name = 'Microsoft Edge'; Key = 'Software\Policies\Microsoft\Edge'; Firefox = $false }
    chrome  = @{ Name = 'Google Chrome'; Key = 'Software\Policies\Google\Chrome'; Firefox = $false }
    brave   = @{ Name = 'Brave'; Key = 'Software\Policies\BraveSoftware\Brave'; Firefox = $false }
    firefox = @{ Name = 'Mozilla Firefox'; Key = 'Software\Policies\Mozilla\Firefox\Proxy'; Firefox = $true }
}

function Get-SelectedBrowsers {
    $ids = @($Browser | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim().ToLower() } | Where-Object { $_ })
    foreach ($id in $ids) { if (-not $policies.Contains($id)) { throw "Trinh duyet khong ho tro: '$id'. Chon: $($policies.Keys -join ', ')" } }
    $ids
}

function Test-BrowserConfigured($id) {
    $p = $policies[$id]
    $k = Get-ItemProperty -Path "HKCU:\$($p.Key)" -ErrorAction SilentlyContinue
    if (-not $k) { return $false }
    if ($p.Firefox) { return $k.Mode -eq 'autoConfig' -and $k.AutoConfigURL -eq $url }
    $k.ProxyMode -eq 'pac_script' -and $k.ProxyPacUrl -eq $url
}

# Ghi/xóa policy bằng quyền admin, vào HKU\<SID> của người dùng hiện tại (đúng cả khi admin là tài khoản khác).
function Invoke-PolicyChange([string]$mode, [string[]]$ids) {
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $lines = @('$ErrorActionPreference = "Stop"')
    foreach ($id in $ids) {
        $p = $policies[$id]
        $path = "Registry::HKEY_USERS\$sid\$($p.Key)"
        if ($mode -eq 'apply') {
            $lines += "New-Item -Path '$path' -Force | Out-Null"
            if ($p.Firefox) {
                $lines += "Set-ItemProperty -Path '$path' -Name Mode -Value 'autoConfig' -Type String"
                $lines += "Set-ItemProperty -Path '$path' -Name AutoConfigURL -Value '$url' -Type String"
            } else {
                $lines += "Set-ItemProperty -Path '$path' -Name ProxyMode -Value 'pac_script' -Type String"
                $lines += "Set-ItemProperty -Path '$path' -Name ProxyPacUrl -Value '$url' -Type String"
            }
        } elseif ($p.Firefox) {
            $lines += "Remove-Item -Path '$path' -Recurse -Force -ErrorAction SilentlyContinue"
        } else {
            $lines += "Remove-ItemProperty -Path '$path' -Name ProxyMode, ProxyPacUrl -ErrorAction SilentlyContinue"
        }
    }
    $encoded = [Convert]::ToBase64String([System.Text.Encoding]::Unicode.GetBytes($lines -join "`n"))
    try {
        $p = Start-Process $psExe -Verb RunAs -Wait -PassThru -WindowStyle Hidden `
            -ArgumentList "-NoProfile -ExecutionPolicy Bypass -EncodedCommand $encoded"
        if ($p.ExitCode -ne 0) { throw "Tien trinh admin loi (exit $($p.ExitCode))." }
        $true
    } catch [System.InvalidOperationException] {
        'Da huy cap quyen admin: chua cau hinh trinh duyet.'
        $false
    }
}

function Set-BrowserConfig([string]$mode) {
    $ids = @(Get-SelectedBrowsers)
    $todo = if ($mode -eq 'apply') { @($ids | Where-Object { -not (Test-BrowserConfigured $_) }) } else { @($ids | Where-Object { Test-BrowserConfigured $_ }) }
    if (-not $todo.Count) { "Trinh duyet ($($ids -join ', ')): khong can thay doi."; return }
    "Can quyen admin de $(if ($mode -eq 'apply') { 'cau hinh' } else { 'go cau hinh' }): $(($todo | ForEach-Object { $policies[$_].Name }) -join ', ')"
    $ok = Invoke-PolicyChange $mode $todo
    if ($ok -eq $true) { "Xong. Dong han roi mo lai: $(($todo | ForEach-Object { $policies[$_].Name }) -join ', ')." }
}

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
    "Tu chay khi dang nhap: $(if (Test-Path $lnk) { 'co' } else { 'khong' })"
    Show-Browsers
}

function Show-Browsers {
    foreach ($id in $policies.Keys) {
        "  {0,-8} {1,-16} {2}" -f $id, $policies[$id].Name, $(if (Test-BrowserConfigured $id) { 'da cau hinh' } else { 'chua' })
    }
}

function Start-PacServer {
    $procs = @(Get-PacServer)
    if ($procs.Count) { "Server da chay san (PID $($procs.Id -join ', '))."; return }
    Start-Process $psExe -ArgumentList $psArgs -WindowStyle Hidden
    for ($i = 0; $i -lt 10 -and -not @(Get-PacServer).Count; $i++) { Start-Sleep -Milliseconds 300 }
    if (@(Get-PacServer).Count) { 'Da chay server.' } else { "Server khong khoi dong duoc. Chay 'run' de xem loi." }
}

function Stop-PacServer {
    $procs = @(Get-PacServer)
    if (-not $procs.Count) { 'Server khong chay.'; return }
    foreach ($p in $procs) {
        if ($p.ProcessName -notin 'powershell', 'pwsh', 'PolymarketPacServer') {
            "Cong $Port do '$($p.ProcessName)' (PID $($p.Id)) giu, khong phai PAC server: bo qua."
            continue
        }
        Stop-Process -Id $p.Id -Force
        "Da dung server (PID $($p.Id))."
    }
}

switch ($Action) {
    'start'       { Start-PacServer; Set-BrowserConfig 'apply'; Show-Status }
    'status'      { Show-Status }
    'stop'        { Stop-PacServer; Show-Status }
    'restart'     { Stop-PacServer; Start-Sleep -Milliseconds 500; Start-PacServer; Show-Status }
    'run'         { "Phuc vu $url (Ctrl+C de dung)"; & $server -Port $Port }
    'configure'   { Set-BrowserConfig 'apply' }
    'unconfigure' { Set-BrowserConfig 'remove' }
    'browsers'    { Show-Browsers }
    'enable'      {
        $s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
        $s.TargetPath = $psExe
        $s.Arguments = $psArgs
        $s.WorkingDirectory = $PSScriptRoot
        $s.WindowStyle = 7
        $s.Save()
        "Da bat tu chay: $lnk"
    }
    'disable'     { if (Test-Path $lnk) { Remove-Item $lnk; "Da bo tu chay: $lnk" } else { 'Chua bat tu chay.' } }
    'build'       { & (Join-Path $PSScriptRoot 'build.ps1') -Version $Version }
}
