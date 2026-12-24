#requires -Version 5.1
<#
 孔明 (dsh-kongming) · Windows 10/11 安装 / 校验脚本
 用法：
   powershell -ExecutionPolicy Bypass -File scripts\install.ps1            # 安装（需先完全退出 DSH）
   powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -DryRun    # 预演，不写任何文件
   powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Verify    # 只校验当前安装
   powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Restart   # 安装后自动启动 DSH
 退出码：0 成功 / 1 失败 / 2 被门禁拦（DSH 正在运行）
#>
param(
  [string]$Profile = 'desktop',
  [string]$DshHome = '',
  [switch]$DryRun,
  [switch]$Verify,
  [switch]$Restart,
  [switch]$Force
)
$ErrorActionPreference = 'Stop'
$pluginSource = Split-Path -Parent $PSScriptRoot
if (-not $DshHome) {
  if ($env:DSH_HOME) { $DshHome = $env:DSH_HOME } else { $DshHome = Join-Path $HOME '.dsh' }
}
$profileDir = Join-Path $DshHome ("profiles\" + $Profile)
$pluginsRoot = Join-Path $DshHome 'plugins\kongming'
$targetDir = Join-Path $pluginsRoot 'dsh-kongming'
$dataDir = Join-Path $DshHome 'kongming'
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Write-Step($m) { Write-Host ("[孔明] " + $m) }
function Fail($m) { Write-Host ("[孔明][失败] " + $m); exit 1 }

if (-not (Test-Path (Join-Path $profileDir 'package.json'))) { Fail ("找不到 profile：" + $profileDir) }

$appExe = ''
foreach ($c in @((Join-Path $env:LOCALAPPDATA 'Programs\DSH\DeepSeek Harness.exe'), (Join-Path $env:ProgramFiles 'DSH\DeepSeek Harness.exe'))) {
  if (Test-Path $c) { $appExe = $c; break }
}
if (-not $appExe) { $appExe = Join-Path $DshHome '..\DeepSeek Harness.exe' }

$running = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like 'DeepSeek Harness*' -or $_.ProcessName -like 'dsh-desktop*' })

if ($Verify) {
  $ok = $true
  $pkgFile = Join-Path $profileDir 'package.json'
  $pkg = Get-Content -LiteralPath $pkgFile -Raw -Encoding UTF8 | ConvertFrom-Json
  $inBundles = @($pkg.dsh.profile.bundles) -contains 'dsh-kongming'
  $dep = $null
  if ($pkg.dependencies) { $dep = $pkg.dependencies.'dsh-kongming' }
  $installed = Test-Path (Join-Path $profileDir 'node_modules\dsh-kongming\package.json')
  Write-Step ("bundles 含 dsh-kongming: " + $inBundles)
  Write-Step ("dependencies 条目: " + $dep)
  Write-Step ("node_modules\dsh-kongming 已落地: " + $installed)
  Write-Step ("profile: " + $profileDir)
  Write-Step ("数据目录: " + $dataDir + "  存在=" + (Test-Path $dataDir))
  if ($running.Count -gt 0) { Write-Step ("DSH 进程在运行（pid: " + (($running | ForEach-Object { $_.Id }) -join ',') + "）") }
  if (-not ($inBundles -and $dep -and $installed)) { $ok = $false }
  if ($ok) { Write-Step '校验通过'; exit 0 } else { Write-Step '校验未通过'; exit 1 }
}

if (-not $DryRun -and $running.Count -gt 0 -and -not $Force) {
  Write-Host "[孔明][门禁] DSH 正在运行（pid: $(($running | ForEach-Object { $_.Id }) -join ', ')）。请完全退出后重跑；或加 -Restart（安装后自动启动）。"
  exit 2
}
if ($running.Count -gt 0 -and ($DryRun -or $Force)) {
  Write-Step ("注意：DSH 仍在运行（pid: " + (($running | ForEach-Object { $_.Id }) -join ',') + "）；本次不结束它。")
}

$pkgFile = Join-Path $profileDir 'package.json'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupDir = Join-Path $dataDir ("backup\" + $stamp)

if ($DryRun) {
  Write-Step "=== 预演（不写盘）==="
  Write-Step ("源目录: " + $pluginSource)
  Write-Step ("将复制到: " + $targetDir)
  Write-Step ("将备份: " + $backupDir)
  Write-Step "将向 profile\package.json 写入 dependencies['dsh-kongming'] 并加入 dsh.profile.bundles"
  Write-Step "将运行: node pnpm.cjs install --dir <profileDir>"
  Write-Step "完后请完全退出并重启 DSH，新开会话后侧边栏出现「孔明」。"
  exit 0
}

# 1) 备份
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
foreach ($f in 'package.json','cordis.patch.yml','pnpm-lock.yaml') {
  $src = Join-Path $profileDir $f
  if (Test-Path $src) { Copy-Item -LiteralPath $src -Destination (Join-Path $backupDir $f) -Force }
}
if (Test-Path $targetDir) { Copy-Item -LiteralPath $targetDir -Destination (Join-Path $backupDir 'plugin-old') -Recurse -Force }
Write-Step ("已备份到 " + $backupDir)

# 2) 复制插件（白名单运行时文件）
# 先删旧目录再复制，避免旧文件与新文件发生 hardlink 混用导致陈旧内容
if (Test-Path -LiteralPath $targetDir) { Remove-Item -LiteralPath $targetDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
foreach ($item in 'package.json','cordis.patch.yml','client.js','README.md','LICENSE','lib','assets','scripts','probes') {
  $src = Join-Path $pluginSource $item
  if (Test-Path $src) { Copy-Item -LiteralPath $src -Destination $targetDir -Recurse -Force }
}
if (-not (Test-Path (Join-Path $targetDir 'lib\index.js'))) { Fail '复制插件失败：缺少 lib\index.js' }
Write-Step ("插件已就位: " + $targetDir)

# 3) 更新 profile/package.json
$raw = Get-Content -LiteralPath $pkgFile -Raw -Encoding UTF8
$pkg = $raw | ConvertFrom-Json
if (-not $pkg.dsh) { $pkg | Add-Member -NotePropertyName dsh -NotePropertyValue ([pscustomobject]@{}) -Force }
if (-not $pkg.dsh.profile) { $pkg.dsh | Add-Member -NotePropertyName profile -NotePropertyValue ([pscustomobject]@{}) -Force }
$bundles = @()
if ($pkg.dsh.profile.bundles) { $bundles = @($pkg.dsh.profile.bundles) }
if ($bundles -notcontains 'dsh-kongming') { $bundles += 'dsh-kongming' }
$pkg.dsh.profile.bundles = $bundles
if (-not $pkg.dependencies) { $pkg | Add-Member -NotePropertyName dependencies -NotePropertyValue ([pscustomobject]@{}) -Force }
$rel = 'file:../../plugins/kongming/dsh-kongming'
if ($pkg.dependencies.PSObject.Properties.Name -contains 'dsh-kongming') { $pkg.dependencies.'dsh-kongming' = $rel }
else { $pkg.dependencies | Add-Member -NotePropertyName 'dsh-kongming' -NotePropertyValue $rel -Force }
[IO.File]::WriteAllText($pkgFile, ($pkg | ConvertTo-Json -Depth 20), $utf8)
Write-Step 'profile\package.json 已更新'

# 4) pnpm install（优先内置 pnpm / node）
$node = Join-Path $DshHome 'dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
$pnpm = Join-Path $DshHome 'dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.cjs'
if (-not (Test-Path $node)) { $node = (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $pnpm) { Fail '找不到 DSH 内置 pnpm（可先启动一次 DSH 再重试）' }
if (-not (Test-Path $node)) { Fail '找不到 node（DSH 运行时未安装？）' }
Write-Step 'pnpm install ...'
$log = Join-Path $backupDir 'pnpm-install.log'
& $node $pnpm install --dir $profileDir --registry https://registry.npmmirror.com *> $log
$code = $LASTEXITCODE
if ($code -ne 0) {
  Write-Host ("[孔明][失败] pnpm install 退出码 " + $code + "；日志: " + $log)
  Write-Host ("回滚可执行: powershell -ExecutionPolicy Bypass -File scripts\uninstall.ps1 -Profile " + $Profile)
  exit 1
}
Write-Step 'pnpm install 完成'

# 4b) pnpm 对同版本 file: 依赖可能跳过部分文件（或保留旧 hardlink），明确同步 node_modules 副本
$installedDir = Join-Path $profileDir 'node_modules\dsh-kongming'
if (Test-Path -LiteralPath $installedDir) {
  $installedItem = Get-Item -LiteralPath $installedDir -Force
  if ($installedItem.LinkType) {
    Write-Step 'node_modules\dsh-kongming 为链接（直接指向插件目录），跳过副本复制，由哈希回读验证'
  }
  else {
    Remove-Item -LiteralPath $installedDir -Recurse -Force
    New-Item -ItemType Directory -Force -Path $installedDir | Out-Null
    foreach ($item in 'package.json','cordis.patch.yml','client.js','README.md','LICENSE','lib','assets','scripts','probes') {
      $src = Join-Path $targetDir $item
      if (Test-Path $src) { Copy-Item -LiteralPath $src -Destination $installedDir -Recurse -Force }
    }
    Write-Step 'node_modules\dsh-kongming 已同步为插件目录副本'
  }
}
else {
  New-Item -ItemType Directory -Force -Path $installedDir | Out-Null
  foreach ($item in 'package.json','cordis.patch.yml','client.js','README.md','LICENSE','lib','assets','scripts','probes') {
    $src = Join-Path $targetDir $item
    if (Test-Path $src) { Copy-Item -LiteralPath $src -Destination $installedDir -Recurse -Force }
  }
  Write-Step 'node_modules\dsh-kongming 已建立为插件目录副本'
}

# 5) 回读校验
$pkg2 = Get-Content -LiteralPath $pkgFile -Raw -Encoding UTF8 | ConvertFrom-Json
$ok = (Test-Path (Join-Path $profileDir 'node_modules\dsh-kongming\lib\index.js')) -and (@($pkg2.dsh.profile.bundles) -contains 'dsh-kongming')
if (-not $ok) { Fail '回读校验失败：node_modules 或 bundles 未生效' }
$hashBad = @()
foreach ($item in 'package.json','cordis.patch.yml','client.js','README.md','LICENSE','lib','assets','scripts','probes') {
  $src = Join-Path $targetDir $item
  if (-not (Test-Path -LiteralPath $src)) { continue }
  if ((Get-Item -LiteralPath $src).PSIsContainer) {
    foreach ($f in @(Get-ChildItem -LiteralPath $src -Recurse -File)) {
      $rel = $f.FullName.Substring($targetDir.Length + 1)
      $dst = Join-Path $installedDir $rel
      if (-not (Test-Path -LiteralPath $dst)) { $hashBad += ($rel + ':missing') }
      elseif ((Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash) { $hashBad += $rel }
    }
  } else {
    $dst = Join-Path $installedDir $item
    if (-not (Test-Path -LiteralPath $dst)) { $hashBad += ($item + ':missing') }
    elseif ((Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash) { $hashBad += $item }
  }
}
if ($hashBad.Count -gt 0) { Fail ("回读哈希校验失败: " + ($hashBad -join ', ')) }
Write-Step '回读校验通过'

# 6) 可选重启
if ($Restart) {
  Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like 'DeepSeek Harness*' } | ForEach-Object { try { Stop-Process -Id $_.Id -Force } catch {} }
  Start-Sleep -Seconds 2
  if ($appExe -and (Test-Path $appExe)) { Start-Process -FilePath $appExe | Out-Null; Write-Step ("已重新启动: " + $appExe) } else { Write-Step '未找到 DSH 可执行文件，请手动启动' }
} else {
  Write-Step '请完全退出并重启 DSH → 新建会话 → 侧边栏出现「孔明」。'
}
Write-Step '安装完成'
exit 0
