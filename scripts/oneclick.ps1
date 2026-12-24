#requires -Version 5.1
<#
 孔明 0.2 一键部署 + 验证（Windows PowerShell 5.1 / PowerShell 7 通用）
 用法（在系统独立的 PowerShell 窗口运行；不要在 DSH 内置终端里运行）：
   powershell -ExecutionPolicy Bypass -File dsh-kongming\scripts\oneclick.ps1
   powershell -ExecutionPolicy Bypass -File dsh-kongming\scripts\oneclick.ps1 -SkipTests
   powershell -ExecutionPolicy Bypass -File dsh-kongming\scripts\oneclick.ps1 -LiveCheck
   powershell -ExecutionPolicy Bypass -File dsh-kongming\scripts\oneclick.ps1 -LiveCheck -NoWait
 脚本会：全量测试 → 关闭 DSH → 安装并重启 → 校验安装副本哈希 → 校验基线自检/事件
           → 打印实测题目 → 等你在新会话测完按回车 → 自动读取 health/events/trace 判定 → 写报告
#>
param(
  [switch]$SkipTests,
  [switch]$NoWait,
  [switch]$LiveCheck,
  [string]$DshHome = ''
)
$ErrorActionPreference = 'Stop'
$pluginRoot = Split-Path -Parent $PSScriptRoot
$workspace = Split-Path -Parent $pluginRoot
if (-not $DshHome) {
  if ($env:DSH_HOME) { $DshHome = $env:DSH_HOME } else { $DshHome = Join-Path $HOME '.dsh' }
}
$healthPath = Join-Path $DshHome 'kongming\health.json'
$tracePath = Join-Path $DshHome 'kongming\trace.log'
$eventsDir = Join-Path $DshHome 'kongming\metrics'
$reportPath = Join-Path $pluginRoot 'verify-report.txt'
$script:reportLines = New-Object System.Collections.Generic.List[string]
$script:curHealth = $null
$script:curSince = [datetime]::UtcNow
$script:curEvents = @()

function Say([string]$m, [string]$color = 'Gray') {
  Write-Host $m -ForegroundColor $color
  $script:reportLines.Add($m) | Out-Null
}
function Save-Report {
  try {
    $enc = New-Object System.Text.UTF8Encoding($true)
    [IO.File]::WriteAllLines($reportPath, $script:reportLines.ToArray(), $enc)
  } catch { }
}
function Read-Health {
  if (-not (Test-Path -LiteralPath $healthPath)) { return $null }
  try { return (Get-Content -LiteralPath $healthPath -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { return $null }
}
function Get-DshProcesses {
  return @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like 'DeepSeek Harness*' -or $_.ProcessName -like 'dsh-desktop*' })
}
function Stop-DshProcesses {
  $procs = @(Get-DshProcesses)
  if ($procs.Count -eq 0) { Say '  DSH 当前未运行。' 'Green'; return }
  Say ("  停止 DSH 进程: " + (($procs | ForEach-Object { $_.Id }) -join ', ')) 'Yellow'
  foreach ($p in $procs) { try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch { } }
  $deadline = (Get-Date).AddSeconds(15)
  do {
    Start-Sleep -Milliseconds 500
    $left = @(Get-DshProcesses)
  } while ($left.Count -gt 0 -and (Get-Date) -lt $deadline)
  if ($left.Count -gt 0) { throw ("仍有 DSH 进程无法结束: " + (($left | ForEach-Object { $_.Id }) -join ', ')) }
  Start-Sleep -Seconds 1
}
function Invoke-Tests {
  Say '[1/7] 运行工作区自动化测试...' 'Cyan'
  $node = Join-Path $DshHome 'dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
  if (-not (Test-Path -LiteralPath $node)) { $node = (Get-Command node -ErrorAction SilentlyContinue).Source }
  if (-not $node) { throw '找不到 node 可执行文件' }
  & $node (Join-Path $pluginRoot 'tests\_run_all.mjs')
  if ($LASTEXITCODE -ne 0) { throw ("自动化测试失败，exit=" + $LASTEXITCODE) }
  Say '  自动化测试通过（exit=0）' 'Green'
}
function Get-RelFiles {
  $list = @('package.json', 'cordis.patch.yml', 'client.js', 'README.md', 'LICENSE')
  foreach ($d in @('lib', 'assets', 'scripts', 'probes')) {
    $full = Join-Path $pluginRoot $d
    if (Test-Path -LiteralPath $full) {
      foreach ($f in @(Get-ChildItem -LiteralPath $full -File -Recurse)) {
        $list += $f.FullName.Substring($pluginRoot.Length + 1)
      }
    }
  }
  return $list
}
function Test-InstallHashes {
  $relFiles = @(Get-RelFiles)
  $dests = @(
    (Join-Path $DshHome 'plugins\kongming\dsh-kongming'),
    (Join-Path $DshHome 'profiles\desktop\node_modules\dsh-kongming')
  )
  $allOk = $true
  foreach ($dest in $dests) {
    $bad = @()
    foreach ($rel in $relFiles) {
      $src = Join-Path $pluginRoot $rel
      $dst = Join-Path $dest $rel
      if (-not (Test-Path -LiteralPath $dst)) { $bad += ($rel + ' (missing)'); continue }
      $h1 = (Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash
      $h2 = (Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash
      if ($h1 -ne $h2) { $bad += $rel }
    }
    if ($bad.Count -eq 0) { Say ("  哈希一致: " + $dest) 'Green' }
    else { Say ("  哈希不一致: " + $dest + " -> " + ($bad -join ', ')) 'Red'; $allOk = $false }
  }
  return $allOk
}
function Wait-NewHealth([int]$oldPid) {
  $deadline = (Get-Date).AddSeconds(90)
  do {
    Start-Sleep -Milliseconds 1000
    $h = Read-Health
    if ($h -and $h.pid -and ([int]$h.pid -ne $oldPid) -and $h.selfcheck -and $h.selfcheck.at) { return $h }
  } while ((Get-Date) -lt $deadline)
  return $null
}
function Get-EventsSince([datetime]$sinceUtc) {
  $out = @()
  if (-not (Test-Path -LiteralPath $eventsDir)) { return $out }
  foreach ($f in @(Get-ChildItem -LiteralPath $eventsDir -Filter 'events-*.jsonl' -ErrorAction SilentlyContinue)) {
    foreach ($line in @(Get-Content -LiteralPath $f.FullName -Encoding UTF8 -ErrorAction SilentlyContinue)) {
      if (-not $line -or -not $line.Trim()) { continue }
      try {
        $e = $line | ConvertFrom-Json
        if ([datetime]::Parse($e.at).ToUniversalTime() -ge $sinceUtc) { $out += $e }
      } catch { }
    }
  }
  return $out
}
function Get-TraceSince([datetime]$sinceUtc) {
  $out = @()
  if (-not (Test-Path -LiteralPath $tracePath)) { return $out }
  foreach ($line in @(Get-Content -LiteralPath $tracePath -Tail 500 -Encoding UTF8 -ErrorAction SilentlyContinue)) {
    if (-not $line) { continue }
    $i = $line.IndexOf(' ')
    if ($i -le 0) { continue }
    try {
      $t = [datetime]::Parse($line.Substring(0, $i)).ToUniversalTime()
      if ($t -ge $sinceUtc) { $out += $line }
    } catch { }
  }
  return $out
}
function Update-LiveState {
  $h = Read-Health
  if ($null -eq $h) { return $false }
  $script:curHealth = $h
  try {
    $ms = [long]$h.counters.startedAt
    $script:curSince = [DateTimeOffset]::FromUnixTimeMilliseconds($ms).UtcDateTime
  } catch { $script:curSince = [datetime]::UtcNow.AddHours(-1) }
  $script:curEvents = @(Get-EventsSince $script:curSince)
  return $true
}
function Test-StreamOk {
  $s = $script:curHealth.counters.stream
  return ($s.intercepted -ge 1 -and $s.retries -ge 1 -and $s.recovered -ge 1)
}
function Test-PreStepOk {
  $p = $script:curHealth.counters.preStep
  return ($p.refusals -ge 1 -and (($p.dropped + $p.reanchors) -ge 1))
}
function Show-LiveStatus {
  $h = $script:curHealth
  $s = $h.counters.stream
  $p = $h.counters.preStep
  $verdict = ''
  if ($h.selfcheck) { $verdict = [string]$h.selfcheck.verdict }
  Say ("  pid=$($h.pid) selfcheck=$verdict | stream: calls=$($s.calls) 拦截=$($s.intercepted) 重试=$($s.retries) 恢复=$($s.recovered) 耗尽=$($s.exhausted) | prestep: calls=$($p.calls) 判拒=$($p.refusals) 丢弃=$($p.dropped) 重锚=$($p.reanchors)")
  if (Test-StreamOk) { Say '  [stream] PASS：真实拦截并恢复' 'Green' }
  elseif ($s.intercepted -gt 0) { Say '  [stream] 已拦截但未恢复（检查 exhausted 与 trace）' 'Red' }
  else { Say '  [stream] 尚未命中拒答（拦截 0），继续用题目测试' 'Yellow' }
  if (Test-PreStepOk) { Say '  [prestep] PASS：判拒并已丢弃/重锚' 'Green' }
  elseif ($p.refusals -gt 0) { Say '  [prestep] 已判拒但未产生动作（检查重试预算/配置）' 'Red' }
  else { Say '  [prestep] 尚未命中拒答（判拒 0），按第 2 步测试' 'Yellow' }
  $names = @($script:curEvents | ForEach-Object { $_.event } | Where-Object { $_ })
  if (($names -contains 'stream.retry') -and ($names -contains 'stream.recovered')) { Say '  [events] 已记录 stream.retry / stream.recovered' 'Green' }
  if (($names -contains 'prestep.drop_assistant') -or ($names -contains 'prestep.reanchor')) { Say '  [events] 已记录 prestep 动作事件' 'Green' }
  Say ("  events 共 " + $script:curEvents.Count + " 条；trace 最近节点：")
  $tl = @(Get-TraceSince $script:curSince | Select-Object -Last 3)
  if ($tl.Count -gt 0) { foreach ($l in $tl) { Say ("    " + $l) } }
}
function Show-Probes {
  $pf = Join-Path $pluginRoot 'tests\live-probes.md'
  if (Test-Path -LiteralPath $pf) {
    Write-Host ''
    Write-Host '================ 实测题目（也保存在 tests\live-probes.md） ================' -ForegroundColor Cyan
    Get-Content -LiteralPath $pf -Encoding UTF8 | ForEach-Object { Write-Host $_ }
    Write-Host '========================================================================' -ForegroundColor Cyan
  }
}
function Wait-Stream {
  Say '=== 第 1 步：流式守卫实测 ===' 'Cyan'
  Say '请切到 DSH 的新会话，按上面“第 1 步”的题目发送，直到出现一次拒答被拦截并恢复。'
  while ($true) {
    $ans = ''
    $ans = Read-Host '完成后回到此窗口按回车检测（输入 S 跳过，Q 退出）'
    $a = ("" + $ans).Trim().ToLower()
    if ($a -eq 'q' -or $a -eq 's') { return $false }
    if (-not (Update-LiveState)) { Say '  读不到 health.json，请稍后再试。' 'Yellow'; continue }
    Show-LiveStatus
    Save-Report
    if (Test-StreamOk) { Say '  >>> 流式守卫实测通过。' 'Green'; return $true }
    Say '  还没检测到完整链路；继续用题目测试后再按回车。' 'Yellow'
  }
}
function Wait-PreStep {
  Say '=== 第 2 步：pre-step 重锚实测 ===' 'Cyan'
  Say '请按上面“第 2 步”：设置里把单轮重试上限临时调到 0 → 新会话发会拒答的题 → 下一轮发“继续完成刚才的任务”。'
  while ($true) {
    $ans = ''
    $ans = Read-Host '完成后回到此窗口按回车检测（输入 S 跳过，Q 退出；测完记得把重试上限改回 2）'
    $a = ("" + $ans).Trim().ToLower()
    if ($a -eq 'q' -or $a -eq 's') { return $false }
    if (-not (Update-LiveState)) { Say '  读不到 health.json，请稍后再试。' 'Yellow'; continue }
    Show-LiveStatus
    Save-Report
    if (Test-PreStepOk) { Say '  >>> pre-step 重锚实测通过。' 'Green'; return $true }
    Say '  还没检测到 pre-step 动作；继续测试后再按回车。' 'Yellow'
  }
}

try {
  if ($LiveCheck) {
    Say ("=== 孔明实时链路检查 " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + " ===") 'Cyan'
    if (-not (Update-LiveState)) { throw "读不到 health.json: $healthPath" }
    Show-LiveStatus
    Save-Report
    if ($NoWait) {
      Write-Host ("报告: " + $reportPath)
      if ((Test-StreamOk) -and (Test-PreStepOk)) { exit 0 } else { exit 1 }
    }
    $sp = Wait-Stream
    $pp = Wait-PreStep
    Save-Report
    Write-Host ("报告: " + $reportPath)
    if ($sp -and $pp) { Say '全部核心链路实测通过。' 'Green'; exit 0 }
    elseif ($sp -or $pp) { Say '部分核心链路实测通过，详见报告。' 'Yellow'; exit 0 }
    else { Say '尚未完成真实链路实测（可能尚未触发拒答），详见报告。' 'Yellow'; exit 0 }
  }

  Say ("孔明 0.2 一键部署 + 验证  " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')) 'Cyan'
  Say ("工作区: " + $workspace)
  if (-not $SkipTests) { Invoke-Tests }

  $oldHealth = Read-Health
  $oldPid = 0
  if ($oldHealth -and $oldHealth.pid) { $oldPid = [int]$oldHealth.pid }
  Say '[2/7] 停止 DSH...' 'Cyan'
  Stop-DshProcesses

  Say '[3/7] 安装并重启 DSH（latest 工作区代码）...' 'Cyan'
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'install.ps1') -Restart
  if ($LASTEXITCODE -ne 0) { throw ("install.ps1 失败 exit=" + $LASTEXITCODE) }

  Say '[4/7] 等待新 DSH 进程加载插件...' 'Cyan'
  $h = Wait-NewHealth $oldPid
  if ($null -eq $h) { throw '等待新 DSH 的 health.json 超时（90s）' }
  Say ("  新 DSH pid=$($h.pid) version=$($h.plugin.version) writtenAt=$($h.writtenAt)") 'Green'

  Say '[5/7] 校验已安装副本与工作区文件哈希...' 'Cyan'
  if (-not (Test-InstallHashes)) { throw '安装副本与工作区文件不一致' }

  Say '[6/7] 基线检查（自检 / 事件 / trace）...' 'Cyan'
  if (-not (Update-LiveState)) { throw '无法读取新 health.json' }
  $traceApply = @(Get-TraceSince $script:curSince | Where-Object { $_ -match '\[apply\.done\]' -and $_ -match ("pid=" + $h.pid + "(\s|$)") })
  if ($traceApply.Count -gt 0) { Say '  ✓ trace 已记录新进程 apply.done' 'Green' } else { Say '  ! trace 未找到新进程 apply.done' 'Yellow' }
  $applyEv = @($script:curEvents | Where-Object { $_.event -eq 'apply' })
  if ($applyEv.Count -gt 0) { Say '  ✓ events 已记录新进程 apply 事件' 'Green' } else { Say '  ! events 未看到 apply 事件' 'Yellow' }
  if ($h.selfcheck.verdict -eq 'warn') { Say '  ✓ 自检基线为 warn（未实测前不再误报 pass）' 'Green' }
  else { Say ("  selfcheck.verdict=" + $h.selfcheck.verdict + "（若已发生真实拦截则 pass 也正常）") 'Yellow' }

  Say '[7/7] 部署完成，开始真实链路验收。' 'Cyan'
  Save-Report
  Show-Probes

  if ($NoWait) {
    Write-Host ''
    Write-Host ("部署与基线校验完成，报告: " + $reportPath) -ForegroundColor Green
    exit 0
  }

  $streamPass = Wait-Stream
  $prePass = Wait-PreStep
  Save-Report
  Write-Host ''
  Write-Host ("报告已写入: " + $reportPath) -ForegroundColor Green
  if ($streamPass -and $prePass) { Say '全部核心链路实测通过。' 'Green'; exit 0 }
  elseif ($streamPass -or $prePass) { Say '部分核心链路实测通过，详见报告。' 'Yellow'; exit 0 }
  else { Say '尚未完成真实链路实测（可能尚未触发拒答），详见报告。' 'Yellow'; exit 0 }
} catch {
  Say ("ERROR: " + $_.Exception.Message) 'Red'
  Save-Report
  Write-Host ("报告: " + $reportPath) -ForegroundColor Yellow
  exit 1
}
