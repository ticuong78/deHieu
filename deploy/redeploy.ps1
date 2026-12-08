# Redeploy backend lên VPS từ máy Windows. VPS lấy code từ GitHub (nhánh master), nên phải
# commit + push trước. Script gửi deploy/redeploy.sh ở máy này lên VPS rồi chạy bằng root.
#   powershell -ExecutionPolicy Bypass -File deploy\redeploy.ps1
#   powershell -ExecutionPolicy Bypass -File deploy\redeploy.ps1 -Force         # build lại dù không có commit mới
#   powershell -ExecutionPolicy Bypass -File deploy\redeploy.ps1 -SkipMigrate
param(
  [string]$VpsHost = 'dehieu-api.duckdns.org',
  [string]$User = 'root',
  [switch]$Force,
  [switch]$SkipMigrate
)

$repo = Split-Path $PSScriptRoot -Parent

git -C $repo fetch -q origin master
if ($LASTEXITCODE -ne 0) { Write-Host 'Khong fetch duoc origin/master.' -ForegroundColor Red; exit 1 }

$branch = (git -C $repo rev-parse --abbrev-ref HEAD).Trim()
if ($branch -ne 'master') {
  Write-Host "Dang o nhanh '$branch'. VPS chi deploy origin/master." -ForegroundColor Yellow
} else {
  $ahead = [int](git -C $repo rev-list --count origin/master..HEAD)
  if ($ahead -gt 0) {
    Write-Host "Co $ahead commit chua push. Chay 'git push' truoc, VPS chi lay code tu GitHub." -ForegroundColor Red
    exit 1
  }
}
if (git -C $repo status --porcelain --untracked-files=no) {
  Write-Host 'Co thay doi chua commit o may nay; chung se KHONG duoc deploy.' -ForegroundColor Yellow
}

$sh = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'redeploy.sh')) -replace "`r`n", "`n"
$b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($sh))
$flags = @()
if ($Force) { $flags += '--force' }
if ($SkipMigrate) { $flags += '--skip-migrate' }

$remote = "f=`$(mktemp) && echo $b64 | base64 -d > `$f && bash `$f $($flags -join ' '); rc=`$?; rm -f `$f; exit `$rc"
ssh -o ServerAliveInterval=30 "$User@$VpsHost" $remote
$rc = $LASTEXITCODE
if ($rc -eq 0) { Write-Host "`nOK." -ForegroundColor Green } else { Write-Host "`nRedeploy loi (exit $rc)." -ForegroundColor Red }
exit $rc
