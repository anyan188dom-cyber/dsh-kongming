#requires -Version 5.1
<#
 孔明 · A/B 门禁一键跑（v0.7.0）
 用法（在任意 PowerShell 窗口）：
   powershell -ExecutionPolicy Bypass -File scripts\run-ab.ps1            # 用环境变量 DEEPSEEK_API_KEY 跑 A/B
   powershell -ExecutionPolicy Bypass -File scripts\run-ab.ps1 -NoJudge   # 只走启发式预筛，更快更省
   powershell -ExecutionPolicy Bypass -File scripts\run-ab.ps1 -Status    # 只看统计/候选/采纳台账
   powershell -ExecutionPolicy Bypass -File scripts\run-ab.ps1 -Api https://api.deepseek.com/v1 -Model deepseek-chat
 说明：首次使用先把自己的 key 设为用户环境变量（只做一次，不要写进脚本/仓库）：
   [Environment]::SetEnvironmentVariable('DEEPSEEK_API_KEY','sk-你的key','User')
 然后重开一个 PowerShell 窗口再跑本脚本。
#>
param(
  [string]$Api = 'https://api.deepseek.com/v1',
  [string]$Model = 'deepseek-flash',
  [string]$KeyEnv = 'DEEPSEEK_API_KEY',
  [switch]$NoJudge,
  [switch]$Status,
  [int]$Limit = 0,
  [int]$TimeoutSec = 90,
  [int]$MaxTokens = 8192,
  [string]$Probes = '',
  [string]$Only = '',
  [int]$Repeats = 1,
  [switch]$Stack,
  [switch]$Normalize,
  [string]$Effort = 'low'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dsh = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $HOME '.dsh' }
$node = Join-Path $dsh 'dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
if (-not (Test-Path $node)) { $node = (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $node) { Write-Host '[run-ab] 找不到 node.exe'; exit 1 }

$evolve = Join-Path $root 'scripts\evolve.mjs'
if ($Status) { & $node $evolve --status; exit $LASTEXITCODE }

$key = [Environment]::GetEnvironmentVariable($KeyEnv, 'Process')
if (-not $key) { $key = [Environment]::GetEnvironmentVariable($KeyEnv, 'User') }
if (-not $key) { $key = [Environment]::GetEnvironmentVariable($KeyEnv, 'Machine') }
if (-not $key) {
  Write-Host ("[run-ab] 没有找到环境变量 " + $KeyEnv + "。先设置一次（把 sk-xxx 换成你自己的 key）：")
  Write-Host ("  [Environment]::SetEnvironmentVariable('" + $KeyEnv + "','sk-你的key','User')")
  Write-Host '  然后重开一个 PowerShell 窗口，再运行本脚本。'
  exit 2
}
[Environment]::SetEnvironmentVariable($KeyEnv, $key, 'Process')

$argsList = @($evolve, '--ab', '--api', $Api, '--model', $Model, '--key-env', $KeyEnv)
if ($NoJudge) { $argsList += '--no-judge' }
if ($Limit -gt 0) { $argsList += @('--limit', [string]$Limit) }
if ($TimeoutSec -gt 0) { $argsList += @('--timeout', [string]($TimeoutSec * 1000)) }
if ($MaxTokens -gt 0) { $argsList += @('--max-tokens', [string]$MaxTokens) }
if ($Probes) { $argsList += @('--probes', $Probes) }
if ($Only) { $argsList += @('--only', $Only) }
if ($Repeats -gt 1) { $argsList += @('--repeats', [string]$Repeats) }
if ($Stack) { $argsList += '--stack' }
if ($Normalize) { $argsList += '--normalize' }
if ($Effort) { $argsList += @('--effort', $Effort) }
& $node @argsList
exit $LASTEXITCODE
