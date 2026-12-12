# 站点资产完全自有化 · 维护方案

> 目标：101 个站点在你手里，不依赖上游节奏，也不靠人肉盯。
> 现状：`park-sources/` 已建好并通过全部验收（见第 0 节）。

---

## 0. 仓库现状（已实测通过）

```
park-sources/
├─ assets/
│  ├─ sources/                101 个站点脚本 + index.json（唯一清单）
│  ├─ runtime/park_runtime.js 71 KB 共享运行时（API_VERSION = 2）
│  └─ public-contract.json    协议契约（types / categories）
├─ tools/
│  ├─ publish_sources.mjs     发布器（11 条门禁，唯一的"能不能发"判定者）
│  ├─ publish_common.mjs      版本比较 / SHA-256 / 不可变地址
│  ├─ build_*.mjs             4 个生成器（图集 / 吃瓜 / 分类解析 / Telegram）
│  └─ source-runner/          真请求运行器（host.mjs / network.mjs + 依赖）
├─ ops/
│  ├─ sync-upstream.mjs       上游漂移检测 + 同步 + 对账
│  ├─ health-check.mjs        全量/分片巡检，出归因报告
│  ├─ diag.mjs                单站诊断
│  ├─ watch.ps1               一键流水线
│  └─ backlog.md              初始待修工单（本次实测生成）
└─ docs/
   ├─ SOURCE_API.md           插件协议唯一说明（100 KB）
   └─ SITES.md                对外站点清单
```

验收结果：

| 项目 | 结果 |
| --- | --- |
| 清单站点数 | 101（apiVersion 2） |
| `sources` 频道 | 84 个通过 |
| `metadata` 频道 | 9 个通过 |
| `reverse-search` 频道 | 8 个通过 |
| 生成式插件与模板一致性 | 图集 / 吃瓜 / 分类解析 **全部一致** |
| 与上游对齐 | 上游 `7308e5c` = 本地，无差异 |

**这份副本已经是可发布状态**，不是残件。

---

## 1. 先讲清 SHA-256（你说的 "sah"）

你要维护的索引条目长这样（`assets/sources/index.json` 的源，发布后变成 `index-sources.json`）：

```json
{
  "key": "nhentai",
  "name": "nhentai",
  "version": "0.0.14",
  "description": "海量同人志，官方 API…",
  "category": "doujin",
  "url": "https://raw.githubusercontent.com/你的账号/你的仓库/<commit>/assets/sources/nhentai.js",
  "sha256": "「脚本 UTF-8 原文」的 64 位十六进制摘要",
  "apiVersion": 2,
  "minAppVersion": "0.10.5"
}
```

三个关键事实：

1. **`sha256` 不用你算**。`tools/publish_sources.mjs` 读脚本原文（不修剪空白、不转换换行）直接算，写进索引。
   你只要不手改索引、只跑发布器，就不会错。
2. **它是客户端的完整性校验**。客户端下载脚本后重算 SHA-256 比对，不一致就拒绝安装 —— 这是防止传输被篡改、以及"同版本号塞不同内容"的机制。
3. **`url` 必须指向不可变地址**。所以需要一个 git 仓库 + 具体 commit 号；`<commit>` 一旦定下，脚本内容就锁死了。
   这就是为什么"自己掌握"= 自己拥有 git 历史 + 自己的索引，而不是复制一份文件在本地。

> 一句话：**SHA-256 是发布器的产物，不是你的工作项。你的工作项只有两个：站点脚本、清单里的版本号。**

---

## 2. 自持发布链怎么搭

客户端（无论你是用 HentaiPark 本体，还是自己的客户端）只认一件事：**一个地址，返回 index.json**。

最省事的自持方案，三选一：

| 方案 | 做法 | 优点 | 注意 |
| --- | --- | --- | --- |
| **Git 分支（和上游一致）** | 三个孤儿分支 `sources` / `metadata` / `reverse-search`，每个只放一个 `index.json` | 与上游流程 100% 兼容，可直接复用 `sources-ops.yml` | 需要 git push 权限 |
| **静态托管** | 三个 json 放对象存储/CDN，固定 URL | 不依赖 git，走 CDN 快 | `url` 里的脚本地址仍需可公网访问 |
| **内网服务** | 自建 HTTP 服务吐索引 | 完全内网可控 | 客户端必须能访问；脚本也放内网 |

推荐第一条：**用你现有的 git 托管 + CI，行为和上游一模一样**，将来上游改流程你也能跟上。

发布链路：

```
改脚本 / 同步上游
      ↓
tools/publish_sources.mjs（11 条门禁；算 sha256；生成三频道索引）
      ↓
ops/index-{sources,metadata,reverse-search}.json
      ↓
推到你的 sources / metadata / reverse-search 分支（或上传 CDN）
      ↓
客户端启动检查 → 提示 → 用户确认 → 下载 + 校验 sha256 + 安装
```

**关键纪律**：客户端会校验 `apiVersion`、`version`、`sha256`、`minAppVersion`。所以你即使自持，也必须守同一套规则，否则客户端会拒绝更新（这是好事，等于免费拿到一套防呆）。

---

## 3. 你到底要"变更"什么（回答核心问题）

变化永远只有四类，对应四种动作：

| 类型 | 触发 | 你要改的东西 | 改动量 | 频率 |
| --- | --- | --- | --- | --- |
| **A. 跟随** | 上游改了脚本 | 什么都不改，跑 `sync-upstream` | 0 行 | 每天 |
| **B. 修解析** | 原站结构变了（`PARSE`） | `feed()` / `detail()` 里的选择器、字段路径 | 2–20 行 | 每月几次 |
| **C. 修配置** | 反爬策略变了（403/密文/验证） | `imageHeaders`、`imageDecrypt`、`network.confirmation`、`domains` | 1–15 行 | 每月几次 |
| **D. 增删站** | 你要加站 / 停站 | 新建 `<key>.js` + 登记 + 升版；或从清单移除 | 40–150 行 / 1 行 | 按需 |

**不需要你变更的**（由机器保证）：`sha256`、`url`、索引结构、频道划分、版本比较、撤回判定、i18n 抽取、媒体权限校验。

**真正需要长期盯的站点**（历史改动次数 Top，来自 git 实测）：

| 站点 | 改动次数 | 类型 | 盯防理由 |
| --- | --- | --- | --- |
| ehentai | 21 | comic | 反爬最凶，区服/令牌常变 |
| x（推特） | 16 | video | 登录态 + 接口常变 |
| pica | 14 | comic | 路由指纹 + 频道签名 |
| huangguo | 14 | video | 短剧站，结构常改 |
| jm | 13 | comic | 封面校验、域名 |
| cycg / ixxx | 13 | game / video | 登录解锁、来源校验 |
| missav / nhentai | 12 | jav / comic | HLS 线路、API 版本 |
| pixiv / av123 / drama91 / huangdou | 11 | 混合 | 分页与媒体地址 |

这 12 个站点贡献了大部分维护量。**其余 89 个基本是"设好就不用管"。**

---

## 4. 三阶段接管路线（30 天，别一上来全接）

### 阶段 0：建仓与验收（已完成，半天）

- [x] 干净仓库 `park-sources/`
- [x] 101 站 + 运行时 + 发布器 + 巡检工具
- [x] 三频道校验通过、模板一致、上游对齐
- [ ] 你补：`git init` → 首次 commit → 推到你的私有仓库（脚本里 `<commit>` 要用真实 sha）

### 阶段 1：纯跟随（第 1–2 周，几乎零工作）

目标：**先跑通管道，不改一行代码。**

- [ ] 配 CI：`.github/workflows/sources-ops.yml`（每日 drift + 手动 health）
- [ ] 每天让 `drift` job 开 issue，你只看不修
- [ ] 每周跑一次 `watch.ps1 -Health`，把报告归档
- [ ] 产出：一份稳定的 `ops/backlog.md`（初始工单已生成）

验收：连续 7 天，CI 绿、索引能生成、报告能读。

### 阶段 2：按工单修（第 3 周）

目标：**只修"插件类"失败，别的都不动。**

- [ ] 从 `ops/backlog.md` 挑 `PARSE` / `HTTP` 类（这是真坏的）
- [ ] 每个站点：改选择器 → 升版（脚本+清单同时 +1）→ `health-check --only <key> --deep` → 发布
- [ ] `CLOUDFLARE` / `LOGIN_REQUIRED` 类**标记为"需交互/需登录，不自动验证"**，不硬修

验收：backlog 里 `PARSE` 类清零或全部有结论。

### 阶段 3：脱钩（第 4 周起）

目标：**上游改不改，你都能发。**

- [ ] 把 `sync-upstream` 从"每天跑"降为"每周看一眼"
- [ ] 建立自己的发布节奏（比如每周五发一次索引）
- [ ] 关键站点（上面 12 个）自己做回归基线：记录"当前可用版本 + 可用证据"

验收：上游停更两周，你的站点仍然正常。

---

## 5. 版本纪律（自持版同样必须守）

| 规则 | 为什么 | 谁强制 |
| --- | --- | --- |
| 改脚本必须升版（脚本 + 清单同时 +1） | 客户端按版本判断"要不要更新" | 发布器拒绝"同版本不同内容" |
| 禁止降版 | 防止旧内容覆盖新内容 | 发布器对账旧索引 |
| `apiVersion` 三方一致（清单/脚本/运行时） | 协议不兼容会崩 | 发布器 |
| `minAppVersion` 与脚本一致 | 客户端据此判断"能不能装" | 发布器 |
| 媒体/图片权限必须声明合法 | 否则播放/加载才崩 | 发布器预检 `media` / `imageNetwork` |

**发布器是唯一权威**，不要手改索引。想确认当前离线可发：

```powershell
node tools/publish_sources.mjs --root . --commit <你的40位sha> --output ops/check.json
```

---

## 6. 自动化矩阵

| 频率 | 动作 | 命令 / CI | 失败含义 |
| --- | --- | --- | --- |
| 每天 | 上游漂移检测 | `ops/sync-upstream.mjs --report-only` | 上游有变 → 开 issue |
| 每天 | 有变则同步 + 对账 | `ops/sync-upstream.mjs` | 校验失败 → 上游这次提交有问题，先别发 |
| 每周 | 全量巡检（分片） | `.\ops\watch.ps1 -Health` | 见报告归因 |
| 变更后 | 单站深探测 | `ops/health-check.mjs --only <key> --deep` | 该站有问题 |
| 发布前 | 三频道校验 | `publish_sources.mjs` ×3 | 不许发 |
| 发布后 | 抽检 3 站 | `--only` 随机 3 个 | 发布链路坏了 |

---

## 7. 质量门（发不出去的四种情况）

1. 脚本注册的 `key/version/minAppVersion/category` 与清单不一致
2. `media` / `imageNetwork` 权限声明不合法（HTTPS 443、域名归属、请求头白名单）
3. 同版本号但脚本内容变了 / 版本号下降
4. 资料插件声明了 `detail`/`videos`/`subscription`（频道语义冲突）

---

## 8. 红线（自持不等于可以放松）

- 不为"修好请求"关 TLS、放宽跨域重定向、共享 Cookie
- 不在插件里按站点名写客户端特例（框架修通用，插件修站点）
- 不把真实账号 / Cookie / 会话写进仓库、日志、索引
- 不用真实账号验证 "需登录" 站点；标记未验证即可
- 不自动发布到线上（人工确认一次，防一次坏提交打到所有客户端）

---

## 9. 命令速查

```powershell
cd D:\0.自用\DSH工作区\站点开发\park-sources

# 验收 / 发布校验
node tools/publish_sources.mjs --root . --commit <40位sha> --channel sources        --output ops/index-sources.json
node tools/publish_sources.mjs --root . --commit <40位sha> --channel metadata       --output ops/index-metadata.json
node tools/publish_sources.mjs --root . --commit <40位sha> --channel reverse-search --output ops/index-reverse-search.json

# 模板一致性（改了模板必须重新生成）
node tools/build_gallery_sources.mjs --check
node tools/build_feed_sources.mjs    --check
node tools/build_catalog_sources.mjs --check

# 上游
node ops/sync-upstream.mjs --upstream https://github.com/twobirdsfly/Hentai-Park --dry-run
node ops/sync-upstream.mjs --upstream https://github.com/twobirdsfly/Hentai-Park

# 巡检
node ops/health-check.mjs --only nhentai,jm --deep
node ops/health-check.mjs --shard 1/8
node ops/diag.mjs --only nhentai
.\ops\watch.ps1 -Health
```

---

## 10. 一句话

**你掌握的是：101 个脚本 + 一个清单 + 一条发布链 + 一份归因报告。**
**你不掌握也不需要掌握的：SHA-256、索引结构、版本比较、频道划分。**
日常是机器在跑；人只在"上游有变"和"报告出现 PARSE/4xx"时出手，一次几行。