#!/usr/bin/env pwsh
# 站点维护一键流水线（Windows）
#
#   .\ops\watch.ps1                       # 检测上游变化 → 有变化则同步 → 出索引
#   .\ops\watch.ps1 -Health                # 上面跑完再跑全量健康巡检（8 分片并行）
#   .\ops\watch.ps1 -Health -Only jm,pica  # 只巡检指定站点
#   .\ops\watch.ps1 -DryRun                # 只看上游差异，不落地
#   .\ops\watch.ps1 -HostRuntime <path>    # 顺带对比宿主运行时（如 Jvine 的 park_runtime.js）
#
# 设计原则：任何一步失败就停，不产出半成品索引。

param(
  [switch]$Health,
  [switch]$DryRun,
  [string]$Upstream = 'https://github.com/twobirdsfly/Hentai-Park',
  [string]$Only = '',
  [string]$HostRuntime = '',
  [int]$Shards = 8,
  [int]$Timeout = 20000
)

$ErrorActionPreference = 'Stop'
# Node 输出是 UTF-8；Windows PowerShell 5.1 控制台默认按系统代码页（GBK）解码会乱码，统一切到 UTF-8。
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
try { $OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
  Write-Host '== 1/3 上游漂移检测 ==' -ForegroundColor Cyan
  $syncArgs = @('ops/sync-upstream.mjs', '--upstream', $Upstream)
  if ($DryRun) { $syncArgs += '--dry-run' }
  if ($HostRuntime) { $syncArgs += @('--host-runtime', $HostRuntime) }
  & node @syncArgs
  $syncExit = $LASTEXITCODE
  # 退出码：0=无差异/已同步（默认模式下仅有运行时/协议漂移也返回 0，只告警）；
  # 1 只在 dry-run/report-only 下是“有差异未落地”；2=工具自报失败（未捕获异常由脚本统一转成 2）。
  if ($syncExit -eq 2) { throw '同步失败（退出码 2）：见上方错误行' }
  if ($syncExit -ne 0) {
    if ($DryRun -and $syncExit -eq 1) {
      Write-Host '（dry-run）上游有站点或运行时/协议差异，未落地。' -ForegroundColor Yellow
    } else {
      throw "同步异常终止（退出码 $syncExit）：见上方输出。未落地任何改动。"
    }
  }

  if ($Health) {
    Write-Host "== 2/3 健康巡检（$Shards 分片）==" -ForegroundColor Cyan
    if ($Only) {
      & node ops/health-check.mjs --only $Only --timeout $Timeout --deep
    } else {
      $jobs = @()
      for ($i = 1; $i -le $Shards; $i++) {
        $jobs += Start-Process -FilePath 'node' `
          -ArgumentList @('ops/health-check.mjs', '--shard', "$i/$Shards", '--timeout', "$Timeout") `
          -NoNewWindow -PassThru
      }
      $jobs | Wait-Process
      $failed = ($jobs | Where-Object { $_.ExitCode -ne 0 }).Count
      # 不用三元运算符（? :）：那是 PowerShell 7 语法，Windows PowerShell 5.1 会直接解析失败。
      $color = if ($failed -gt 0) { 'Yellow' } else { 'Green' }
      Write-Host "分片失败数：$failed / $Shards" -ForegroundColor $color
      if ($failed -gt 0) {
        Write-Host '注：health-check 分片内有不可用站点（含 Cloudflare / 需代理类预期失败）时退出码就是 1，' -ForegroundColor DarkGray
        Write-Host '    不等于巡检跑坏了；是否要改代码看报告里的归因（只有插件类才需要）。' -ForegroundColor DarkGray
      }
    }
    Write-Host '== 3/3 汇总 ==' -ForegroundColor Cyan
    Get-ChildItem ops/report/health-*.md | Sort-Object LastWriteTime | Select-Object -Last 1 |
      ForEach-Object { Write-Host "最新报告：$($_.FullName)" }
  } else {
    Write-Host '== 2/2 索引对账 ==' -ForegroundColor Cyan
    foreach ($name in @('index-sources.json', 'index-metadata.json')) {
      $p = Join-Path 'ops/report' $name
      if (Test-Path $p) { Write-Host ("  {0} {1} bytes" -f $name, (Get-Item $p).Length) }
    }
  }

  Write-Host '完成。' -ForegroundColor Green
} finally {
  Pop-Location
}