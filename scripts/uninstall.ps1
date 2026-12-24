#requires -Version 5.1
<#
 孔明 (dsh-kongming) · 卸载脚本
 用法：powershell -ExecutionPolicy Bypass -File scripts\uninstall.ps1 [-Profile desktop] [-PurgeData] [-Force]
 默认保留 ~/.dsh/kongming 数据（trace/health/tuning）；-PurgeData 才删除。
 退出码：0 成功 / 1 失败 / 2 DSH 正在运行
#>
param(
  [string]$Profile = 'desktop',
  [string]$DshHome = '',
  [switch]$PurgeData,
  [switch]$Force
)
$ErrorActionPreference = 'Stop'
if (-not $DshHome) { if ($env:DSH_HOME) { $DshHome = $env:DSH_HOME } else { $DshHome = Join-Path $HOME '.dsh' } }
$profileDir = Join-Path $DshHome ("profiles\" + $Profile)
$utf8 = New-Object System.Text.UTF8Encoding($false)
$pkgFile = Join-Path $profileDir 'package.json'
if (-not (Test-Path $pkgFile)) { Write-Host "[孔明][失败] 找不到 $pkgFile"; exit 1 }
$running = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like 'DeepSeek Harness*' })
if ($running.Count -gt 0 -and -not $Force) { Write-Host "[孔明][门禁] DSH 正在运行，请完全退出后再卸载（或 -Force）。"; exit 2 }

$dataDir = Join-Path $DshHome 'kongming'
$backupDir = Join-Path $dataDir ("backup\uninstall-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
foreach ($f in 'package.json','cordis.patch.yml','pnpm-lock.yaml') {
  $src = Join-Path $profileDir $f
  if (Test-Path $src) { Copy-Item -LiteralPath $src -Destination (Join-Path $backupDir $f) -Force }
}

$pkg = Get-Content -LiteralPath $pkgFile -Raw -Encoding UTF8 | ConvertFrom-Json
if ($pkg.dsh.profile.bundles) { $pkg.dsh.profile.bundles = @($pkg.dsh.profile.bundles | Where-Object { $_ -ne 'dsh-kongming' }) }
if ($pkg.dependencies -and ($pkg.dependencies.PSObject.Properties.Name -contains 'dsh-kongming')) { $pkg.dependencies.PSObject.Properties.Remove('dsh-kongming') }
[IO.File]::WriteAllText($pkgFile, ($pkg | ConvertTo-Json -Depth 20), $utf8)

$node = Join-Path $DshHome 'dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
$pnpm = Join-Path $DshHome 'dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.cjs'
if ((Test-Path $node) -and (Test-Path $pnpm)) {
  & $node $pnpm install --dir $profileDir --registry https://registry.npmmirror.com *> (Join-Path $backupDir 'pnpm-install.log')
  if ($LASTEXITCODE -ne 0) { Write-Host ("[孔明][警告] pnpm install 退出码 " + $LASTEXITCODE + "，可能仍有残留，见 " + $backupDir) }
}
$target = Join-Path $DshHome 'plugins\kongming'
if (Test-Path $target) { Remove-Item -LiteralPath $target -Recurse -Force }
if ($PurgeData -and (Test-Path $dataDir)) { Remove-Item -LiteralPath $dataDir -Recurse -Force }
Write-Host "[孔明] 已卸载。请重启 DSH 生效。备份: $backupDir"
exit 0
