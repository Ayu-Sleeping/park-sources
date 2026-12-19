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
# Node 输出是 UTF-8；Windows PowerShell 5.1 控制台默认按系统代码页（GBK）解码会乱码，统一切到 UTF-8。
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
try { $OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
  Write-Host '== 1/3 上游漂移检测 ==' -ForegroundColor Cyan
  $syncArgs = @('ops/sync-upstream.mjs', '--upstream', $Upstream)
  if ($DryRun) { $syncArgs += '--dry-run' }
  & node @syncArgs
  $syncExit = $LASTEXITCODE
  # 退出码白名单：0=无变化/已同步；2=工具自报失败；
  # 1 只在 dry-run 下是“有变化未落地”——Node 未捕获异常（如网络 ECONNRESET）同样返回 1，必须区分，
  # 否则崩溃会被当成正常结果继续跑，把故障伪装成“上游无变化”。
  if ($syncExit -eq 2) { throw '同步失败（退出码 2）：见上方错误行' }
  if ($syncExit -ne 0) {
    if ($DryRun) {
      Write-Host '（dry-run）上游有变化，未落地。' -ForegroundColor Yellow
    } else {
      throw "同步异常终止（退出码 $syncExit）：默认模式不会返回 1，通常是 Node 崩溃（如网络被重置）。未落地任何改动。"
    }
  }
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
    Get-ChildItem ops/report/index-*.json | ForEach-Object { Write-Host "  $($_.Name) $($_.Length) bytes" }
  }

  Write-Host '完成。' -ForegroundColor Green
} finally {
  Pop-Location
}