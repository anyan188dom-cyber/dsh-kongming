#requires -Version 5.1
<#
 孔明 · 自更新（v0.7.0）
 用法：
   powershell -ExecutionPolicy Bypass -File scripts\selfupdate.ps1
   powershell -ExecutionPolicy Bypass -File scripts\selfupdate.ps1 -NoRestart
   powershell -ExecutionPolicy Bypass -File scripts\selfupdate.ps1 -DryRun

 做什么：从 GitHub 下载指定仓库分支的源码 zip → 解压到临时目录 → 用里面的 install.ps1 覆盖安装。
 不静默替换正在运行的文件；安装完成后重启 DSH 才生效。不碰 ~/.dsh/kongming 数据。
#>
param(
  [string]$Repo = 'anyan188dom-cyber/dsh-kongming',
  [string]$Branch = 'main',
  [switch]$NoRestart,
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$url = "https://github.com/$Repo/archive/refs/heads/$Branch.zip"
Write-Host "[孔明][自更新] 仓库: $Repo  分支: $Branch"
Write-Host "[孔明][自更新] 下载: $url"
if ($DryRun) { Write-Host '[孔明][自更新] DryRun：仅打印，不下载、不安装'; exit 0 }
$tmp = Join-Path $env:TEMP ("kongming-update-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp -Force | Out-Null
try {
  $zip = Join-Path $tmp 'src.zip'
  Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing -TimeoutSec 120
  Write-Host ("[孔明][自更新] 已下载 " + [math]::Round((Get-Item $zip).Length / 1KB, 1) + " KB")
  Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force
  $src = Get-ChildItem -LiteralPath $tmp -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'scripts\install.ps1') } | Select-Object -First 1
  if (-not $src) { throw '下载的压缩包中没有找到 scripts\install.ps1，已中止' }
  $installer = Join-Path $src.FullName 'scripts\install.ps1'
  $args = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $installer)
  if (-not $NoRestart) { $args += '-Restart' }
  Write-Host ("[孔明][自更新] 新版本: " + ((Get-Content (Join-Path $src.FullName 'package.json') -Raw | ConvertFrom-Json).version))
  & powershell @args
  exit $LASTEXITCODE
} catch {
  Write-Host ("[孔明][自更新][失败] " + $_.Exception.Message)
  exit 1
} finally {
  try { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue } catch { }
}
