# 完整接手步骤（照做即可）

> 目标：101 个站点完全自有，日常不靠人肉。
> 仓库：`D:\0.自用\DSH工作区\站点开发\park-sources`（已建好、已验收、已 git init）
> 每条命令都能直接粘贴；方括号 `[ ]` 是需要你替换的值。

---

## 阶段 0 · 一次性准备（约 30 分钟）

### 0.1 环境检查

```powershell
node -v          # 需要 >= 20（用到 fetch / AbortSignal.timeout）
git --version
```

### 0.2 确认依赖在位

```powershell
cd D:\0.自用\DSH工作区\站点开发\park-sources
Test-Path tools\source-runner\node_modules\linkedom
Test-Path tools\source-runner\node_modules\tough-cookie
# 若 false：
npm ci --prefix tools/source-runner
```

### 0.3 建自己的仓库

```powershell
cd D:\0.自用\DSH工作区\站点开发\park-sources
git -c user.name=[你的名字] -c user.email=[你的邮箱] commit -m "init: 101 sources self-hosted from upstrem 7308e5c"
git remote add origin [你的仓库地址]
git push -u origin main
git rev-parse HEAD        # 记下这个 40 位 sha，后面发布要用
```

**验收**：`git rev-parse HEAD` 能返回 40 位十六进制；远端能看到 `assets/sources/` 101 个 js。

### 0.4 绑定你自己的脚本地址（关键，别漏）

脚本 `url` 必须指向你的仓库，否则客户端仍从别人那下载：

```powershell
$env:PARK_RAW_BASE = 'https://raw.githubusercontent.com/[你的账号]/[你的仓库]'
```

永久生效（当前用户）：

```powershell
[Environment]::SetEnvironmentVariable('PARK_RAW_BASE','https://raw.githubusercontent.com/[你的账号]/[你的仓库]','User')
```

如果你用 CDN/对象存储，基址就填 `https://cdn.example.com/park-sources`，
只要它按 `<base>/<commit>/assets/sources/<file>.js` 能取到脚本即可。

---

## 阶段 1 · 首次发布（约 15 分钟）

### 1.1 校验 + 生成索引

```powershell
cd D:\0.自用\DSH工作区\站点开发\park-sources
node ops/release.mjs --raw-base $env:PARK_RAW_BASE
```

期望输出：

```
✅ 已生成 101 个站点索引
   dist/sources/index.json        (84 个)
   dist/metadata/index.json       (9 个)
   dist/reverse-search/index.json (8 个)
```

### 1.2 提交并推送

```powershell
git add -A
git -c user.name=[你的名字] -c user.email=[你的邮箱] commit -m "release: 首次自持索引"
git push
```

### 1.3 验证索引可公网访问

浏览器打开（替换为你的地址）：

```
https://raw.githubusercontent.com/[账号]/[仓库]/main/dist/sources/index.json
```

应看到 JSON，且每条都有 `url`（指向你的仓库 + 某个 commit）和 `sha256`。

**验收**：三个频道的 `index.json` 都能打开且非空。

### 1.4 客户端接入

- **用 HentaiPark 本体**：`我的 → 站点 → 添加站点`，填
  `https://raw.githubusercontent.com/[账号]/[仓库]/main/dist/sources/index.json`
  （`metadata`、`reverse-search` 各加一次，共三条）
- **用你自己的项目**：`fetch` 这个 URL，按 `sources[]` 的 `key/version/url/sha256/minAppVersion` 下载校验。

**验收**：客户端能列出 101 个站点；随机打开 3 个站能出内容。

---

## 阶段 2 · 把日常变成自动化（约 1 小时，只做一次）

### 2.1 每日漂移检测（GitHub Actions）

把 `ops/sources-ops.yml` 拷到 `.github/workflows/`：

```powershell
New-Item -ItemType Directory -Force .github\workflows | Out-Null
Copy-Item ops\sources-ops.yml .github\workflows\sources-ops.yml
```

在仓库 `Settings → Variables` 加：

| 变量 | 值 |
| --- | --- |
| `SOURCES_UPSTREAM` | `https://github.com/twobirdsfly/Hentai-Park` |
| `PARK_RAW_BASE` | 你的 raw 基址 |

然后 `git add .github && git commit -m "ci: sources ops" && git push`。

**验收**：Actions 里手动跑一次 `drift`，日志显示"无站点变化"。

### 2.2 本地一键（Windows 计划任务，可选）

每周一次全量巡检：

```powershell
schtasks /create /tn "park-sources-health" /sc weekly /d SUN /st 03:00 ^
 /tr "powershell -ExecutionPolicy Bypass -File \"D:\0.自用\DSH工作区\站点开发\park-sources\ops\watch.ps1\" -Health"
```

> 若 `.ps1` 被执行策略拦，用等价命令：
> `node ops/health-check.mjs --shard 1/8` … `8/8`（8 个进程并行）

**验收**：`ops/report/` 下出现 `health-*.md`。

---

## 阶段 3 · 日常变更 SOP（真正的工作）

### A 类：上游改了（零代码）

```powershell
# 1) 看差异（不落地）
node ops/sync-upstream.mjs --upstream $env:SOURCES_UPSTREAM --dry-run

# 2) 同步 + 自动对账（脚本内部会跑三频道校验）
node ops/sync-upstream.mjs --upstream $env:SOURCES_UPSTREAM

# 3) 只验变动的站点（脚本最后一行会打印该验哪些）
node ops/health-check.mjs --only [改动站点,逗号分隔] --deep

# 4) 发布
node ops/release.mjs --raw-base $env:PARK_RAW_BASE
git add -A; git commit -m "sync: 上游 [日期]"; git push
```

**注意**：`sync-upstream` 默认**不**同步 `park_runtime.js`（它影响全部站点）。要同步必须显式：

```powershell
node ops/sync-upstream.mjs --upstream $env:SOURCES_UPSTREAM --with-runtime
```
同步后**必须**跑一次全量巡检再发布。

### B 类：站点解析失效（`PARSE`，真需要改代码）

```powershell
# 1) 定位到哪一步断了
node ops/diag.mjs --only [key]
#    看 code / message / host 日志；PARSE = 结构变了

# 2) 用真请求看现状（临时脚本，放被忽略的 test/）
node ops/health-check.mjs --only [key] --deep

# 3) 改 assets/sources/[key].js：
#    - 优先改选择器 / 字段路径，不动整体结构
#    - 同时把脚本里 version 与 assets/sources/index.json 的 version 各 +1

# 4) 复验
node ops/health-check.mjs --only [key] --deep

# 5) 发布
node ops/release.mjs --raw-base $env:PARK_RAW_BASE
git add -A; git commit -m "fix([key]): 修复 [症状]，0.0.x → 0.0.y"; git push
```

**验收**：该站 `feed / page2 / search / detail / cover` 全部 `ok:true`。

### C 类：反爬策略变了（403 / 密文 / 验证）

| 症状 | 改哪里 |
| --- | --- |
| 封面/图片 403 | `imageHeaders: { Referer: '<真实站点域>/' }` |
| 图片是密文 | `imageDecrypt: { type:'aes-cbc', key, iv }` |
| Cloudflare 拦截 | 先查 `network.mode`（`auto` 会回退浏览器）；必要时补 `network.confirmation` |
| 站点换域名 | `domains` + `homepage`；吃瓜类补 `Park.createDomainResolver` |

流程同 B 类第 3–5 步。

**红线**：不为"修好请求"关 TLS、放宽重定向、共享 Cookie —— 发布器会拒，改了也发不出去。

### D 类：加站 / 停站

**加站**

```powershell
# 1) 写 assets/sources/[newkey].js（参考同类插件；key 只能 [A-Za-z0-9_-]，文件名必须 <key>.js）
# 2) 在 assets/sources/index.json 登记：
#    key / name / version(0.0.1) / minAppVersion / type / category / file / description
# 3) 校验 + 验证 + 发布
node ops/release.mjs --raw-base $env:PARK_RAW_BASE
node ops/health-check.mjs --only [newkey] --deep
git add -A; git commit -m "feat([newkey]): 新增站点"; git push
```

注意：`category` 必须是 `public-contract.json` 里的合法值；`feed` 类必须 `article` + 有 `detail`；资料插件必须 `metadataOnly` 且不得有 `detail`/`videos`。

**停站**

```powershell
# 1) 从 assets/sources/index.json 删掉该条
# 2) 删 assets/sources/[key].js（或留着不登记也可以，客户端只认清单）
# 3) 发布
node ops/release.mjs --raw-base $env:PARK_RAW_BASE
git add -A; git commit -m "chore: 下线 [key]"; git push
```

---

## 阶段 4 · 回滚（出问题时）

**场景 1：刚发的索引有问题**

```powershell
git log --oneline -5              # 找到上一个好的 release 提交
git revert [坏提交] --no-edit     # 或 reset --hard [好的提交] 后重发
node ops/release.mjs --raw-base $env:PARK_RAW_BASE
git add -A; git commit -m "revert: 回滚到 [sha]"; git push
```

**关键**：客户端按 `version` 单调递增判断更新。**回滚索引时必须确保版本号不低于已发布的值**，否则老客户端会拒绝（这是发布器的降版保护，不能绕过）。

正确做法：**修好脚本 + 版本再 +1**，而不是把版本改回去。

**场景 2：单个站点坏了，想先摘掉**

```powershell
# 从 index.json 移除该条 → release → push
# 客户端把"官方清单里消失"识别为撤回，会清理该站插件
```

**场景 3：运行时（park_runtime.js）升级后大范围异常**

```powershell
git checkout [上一个好的提交] -- assets/runtime/park_runtime.js
node ops/health-check.mjs --shard 1/4   # 全量复验
node ops/release.mjs --raw-base $env:PARK_RAW_BASE
```

---

## 阶段 5 · 验收清单（每个阶段都要过）

| 阶段 | 验收标准 |
| --- | --- |
| 0 准备 | `git rev-parse HEAD` 有值；远端有 101 个 js；`PARK_RAW_BASE` 指向你自己 |
| 1 首发布 | 三个 `index.json` 公网可开；客户端列出 101 站；任选 3 站能出内容 |
| 2 自动化 | `drift` job 跑通；`ops/report/` 有报告；每周巡检有产物 |
| 3 变更 | 改过的站 `--deep` 全绿；版本号严格递增；发布后客户端收到更新 |
| 4 回滚 | 能 revert 一次并重新发布成功 |
| 5 脱钩 | 上游停更 2 周，你的站点仍正常 |

---

## 阶段 6 · 现状与下一步（你的待办）

已实测的初始工单（`ops/backlog.md`，样本 53 站）：

| 分类 | 数量 | 站点 |
| --- | --- | --- |
| **待修（要改代码）** | 5 | `asmrhoney`(search/PARSE) · `book18`(feed/PARSE) · `chub`(detail/HTTP) · `jm`(search/PARSE) · `xhamster`(search/PARSE) |
| 预期（交客户端） | 7 | `kungal` `literotica` `literotica_audio` `lushstories` `pixibb`(CLOUDFLARE) · `pica` `x`(LOGIN_REQUIRED) |
| 环境（换网复测） | 33 | 只报 `BLOCKED/NETWORK/TIMEOUT` |
| 已验证正常 | 8 | 见 backlog 第 4 节 |

**建议顺序**：
1. 先做阶段 0–2（半天），把管道跑起来
2. 再按 `backlog.md` 第 1 节修那 5 个（每个 2–20 行）
3. 最后把 33 个环境疑似的换网复测一遍，去重后再定责

---

## 一页速查

```powershell
cd D:\0.自用\DSH工作区\站点开发\park-sources
$env:PARK_RAW_BASE = 'https://raw.githubusercontent.com/[你]/[仓库]'

# 校验 + 出索引
node ops/release.mjs --raw-base $env:PARK_RAW_BASE

# 看上游
node ops/sync-upstream.mjs --upstream https://github.com/twobirdsfly/Hentai-Park --dry-run

# 同步执行
node ops/sync-upstream.mjs --upstream https://github.com/twobirdsfly/Hentai-Park

# 巡检
node ops/health-check.mjs --only jm,pica --deep
node ops/health-check.mjs --shard 1/8

# 诊断单站
node ops/diag.mjs --only jm

# 工单
node ops/make-backlog.mjs

# 发布
git add -A; git commit -m "..."; git push
```