# Biên dịch app/PolymarketPacServer.cs thành dist/PolymarketPacServer.exe (WinForms) bằng csc.exe có sẵn
# trong .NET Framework 4. proxy.pac được nhúng vào exe: app chỉ dùng PAC này, sửa PAC thì build lại.
#   ./deploy/polymarket-pac-server.cmd build [-Version 1.2.3]
param([string]$Version = '1.0.0')
$ErrorActionPreference = 'Stop'

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw 'Khong tim thay csc.exe cua .NET Framework 4.' }

if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw "Version phai dang X.Y.Z, nhan duoc '$Version'." }

$name = 'PolymarketPacServer'
$root = $PSScriptRoot
$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null
$out = Join-Path $dist "$name.exe"

# Ghi version vào bản sao nguồn tạm để AssemblyVersion khớp tag release.
$src = Get-Content -Raw -Encoding UTF8 (Join-Path $root "app\$name.cs")
$src = $src -replace 'AssemblyVersion\("[\d.]+"\)', "AssemblyVersion(`"$Version.0`")"
$tmp = Join-Path $dist "$name.build.cs"
[System.IO.File]::WriteAllText($tmp, $src, (New-Object System.Text.UTF8Encoding $true))

try {
    & $csc /nologo /target:winexe /optimize+ /codepage:65001 "/out:$out" `
        "/resource:$(Join-Path $root 'proxy.pac'),proxy.pac" `
        /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
        /reference:System.Core.dll /reference:Microsoft.CSharp.dll $tmp
    if ($LASTEXITCODE -ne 0) { throw "csc.exe loi (exit $LASTEXITCODE)." }
} finally {
    Remove-Item $tmp -ErrorAction SilentlyContinue
}
$hash = (Get-FileHash -Algorithm SHA256 $out).Hash.ToLower()
"$hash  $name.exe" | Set-Content -Encoding ASCII (Join-Path $dist "$name.exe.sha256")
"Da build: $out (v$Version)"
"SHA256:   $hash"
