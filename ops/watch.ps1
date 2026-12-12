#!/usr/bin/env pwsh
# 站点维护一键流水线（Windows）
#
#   .\ops\watch.ps1                       # 检测上游变化 → 有变化则同步 → 出索引
#   .\ops\watch.ps1 -Health                # 上面跑完再跑全量健康巡检（8 分片并行）
#   .\ops\watch.ps1 -Health -Only jm,pica  # 只巡检指定站点
#   .\ops\watch.ps1 -DryRun                # 只看上游差异，不落地
#
# 设计原则：任何一步失败就停，不产出半成品索引。

param(
  [switch]$Health,
  [switch]$DryRun,
  [string]$Upstream = 'https://github.com/twobirdsfly/Hentai-Park',
  [string]$Only = '',
  [int]$Shards = 8,
  [int]$Timeout = 20000
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
  Write-Host '== 1/3 上游漂移检测 ==' -ForegroundColor Cyan
  $syncArgs = @('ops/sync-upstream.mjs', '--upstream', $Upstream)
  if ($DryRun) { $syncArgs += '--dry-run' }
  & node @syncArgs
  $syncExit = $LASTEXITCODE
  if ($syncExit -eq 2) { throw '同步失败' }
  if ($syncExit -eq 0) { Write-Host '上游无变化，跳过同步。' -ForegroundColor DarkGray }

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
      Write-Host "分片失败数：$failed / $Shards" -ForegroundColor ($failed -gt 0 ? 'Yellow' : 'Green')
    }
    Write-Host '== 3/3 汇总 ==' -ForegroundColor Cyan
    Get-ChildItem ops/report/health-*.md | Sort-Object LastWriteTime | Select-Object -Last 1 |
      ForEach-Object { Write-Host "最新报告：$($_.FullName)" }
  } else {
    Write-Host '== 2/2 索引对账 ==' -ForegroundColor Cyan
    Get-ChildItem ops/report/index-*.json | ForEach-Object { Write-Host "  $($_.Name) $($_.Length) bytes" }
  }

  Write-Host '完成。' -ForegroundColor Green
} finally {
  Pop-Location
}