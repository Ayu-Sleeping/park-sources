# 站点维护运行手册（接手版）

这份文档回答一件事：**你自己的项目要用这 101 个站点，怎么做到不靠人肉盯**。

核心结论先说：**你不需要维护"反爬代码"，你需要维护"一条流水线 + 一份归因报告"。**
站点脚本的日常改动中位数是 13 行；真正要动脑的不是"写对抗"，而是"判断这次失败该谁负责"。

---

## 1. 三种接手模式，先选一个

| 模式 | 适用 | 你要做的事 | 成本 |
| --- | --- | --- | --- |
| **A. 跟随上游**（推荐） | 你只想用站点，不想长期背维护 | 定时跑 `sync-upstream` 把上游改动拉进来，发布自己的索引 | 极低，几乎全自动 |
| **B. 自建分支** | 你要改站点规则（加站点、改解析、去站点） | fork 上游 → 在 `assets/sources/` 改 → 自己的 CI 发索引 | 中，改动量与上游一致 |
| **C. 纯镜像分发** | 你只对外提供站点仓库，不碰代码 | 定时同步 + 校验 + 发布到自己的静态托管/CDN | 低，但上游挂了你也挂 |

三种模式共用同一套工具，区别只在"是否允许本地改动"。

---

## 2. 四个工具，各管一段

| 工具 | 职责 | 关键性质 |
| --- | --- | --- |
| `ops/sync-upstream.mjs` | 检测上游站点库变化 → 只拉变化的脚本 → 调发布器对账 | **零子进程**（只用 fetch + import），任何环境可跑；版本纪律由发布器把关 |
| `ops/health-check.mjs` | 按插件协议对真实站点跑核心方法，出 JSON+MD 报告 | 支持 `--shard i/n` 多进程并行；**只记摘要**，不落原始响应 |
| `ops/diag.mjs` | 单站点诊断，打印 host 侧日志（code/host/transport/reason） | 定位"到底哪一步断了" |
| `ops/watch.ps1` | 串起上面三步的一键入口 | 任一步失败即停，不产出半成品索引 |

发布校验用的是上游原本的 `tools/publish_sources.mjs`（11 条门禁），**不要自己重写校验**——它是这套体系的权威。

---

## 3. 日常节奏（这就是"不用手动"的全部）

### 每天（无人值守，5 分钟）

```powershell
.\ops\watch.ps1                # 检测上游 → 有变化就同步 → 出三频道索引
```

CI 里就是 `.github/workflows/sources-ops.yml` 的 `drift` job：上游有变就自动开 issue，标题带日期。

### 上游有变化时（半自动，30–60 分钟）

```powershell
# 1) 同步（脚本会打印"下一步该验证哪些站点"）
node ops/sync-upstream.mjs --upstream https://github.com/OWNER/REPO

# 2) 只验证变动的站点（不是全量）
node ops/health-check.mjs --only jm,pica,nhentai --deep

# 3) 看报告，只处理"插件类"失败
#    ops/report/health-<ts>.md
```

### 每周（无人值守，分片跑）

```powershell
.\ops\watch.ps1 -Health        # 8 分片并行全量巡检
```

CI 里是 `sources-ops.yml` 的 `health` job（4 分片，60 分钟超时）。

### 发布（人工确认一次）

三频道索引产出在 `ops/report/index-{sources,metadata,reverse-search}.json`，
用你现有的静态托管/分支发布流程推上去即可。**索引发布 = 用户端拿到更新。**

---

## 4. 报告怎么读：先归因，再动手

巡检把失败分成两类，**这是省人力的关键**：

| 类别 | 错误码 | 处理 |
| --- | --- | --- |
| **环境类** | `NETWORK` `TIMEOUT` `BLOCKED` | 换网络/代理复测。**先不要改代码。** |
| **插件类** | `PARSE` `HTTP` `NOT_FOUND` `CONFIG` `UNSUPPORTED` | 才需要改解析（通常 2–20 行） |
| **预期类** | `CLOUDFLARE` `CONFIRM_REQUIRED` `LOGIN_REQUIRED` | Node 环境本来就过不去，属正常；要么交给 App 的浏览器框架，要么标记"需登录，不自动验证" |

实测（本机 51 站抽样，注意本机 DNS 被污染）：

```
错误码：BLOCKED 44 · NETWORK 14 · CLOUDFLARE 10 · PARSE 6 · TIMEOUT 6 · LOGIN_REQUIRED 4 · HTTP 2
全环境类失败 64 站 | 含插件类错误 22 站
```

也就是说：**一次全量巡检 100 多个站，真正需要你改代码的通常是个位数。**
剩下的是网络、验证码、登录——那不是"反爬没写好"，是环境。

### 典型误判（我实测踩到的）

`nhentai.net` 在本机解析出 `31.13.94.49`(A) 和 `2001::80f2:f075`(AAAA)，后者属保留段，
host 传输层要求**所有**解析地址都是公网单播 → 整体 `BLOCKED`。
**这不是插件 bug，是 DNS 污染。** 换干净 DNS 立刻恢复。

所以巡检报告里专门有 `envSuspect` 字段和"环境疑似"分组，就是为了拦住这种误改。

---

## 5. 真需要改代码时，改在哪（对照表）

| 症状 | 改什么 | 量 |
| --- | --- | --- |
| 封面/图片 403 | `imageHeaders.Referer` 换真实站点域 | 1 行 |
| 列表 0 条（PARSE） | `feed()` 的选择器/容器 class | 2–10 行 |
| 详情打不开 | `detail()` 字段选择器、ID 提取 | 5–15 行 |
| 第二页与第一页相同 | `page`/`cursor` 语义、`hasNext` | 3–15 行 |
| 视频 403 / 地址失效 | `videos()` 接口路径 + `media.origin` | 5–20 行 |
| 图片变密文 | `imageDecrypt` 的 key/iv | 2–6 行 |
| 站点换域名 | `domains`+`homepage`（吃瓜类走 `createDomainResolver`） | 1–3 行 |
| 原站整站改版 | 重写对应方法 | 60–150 行 |

改完必须：**脚本 `version` 与 `index.json` 同时 +1** → 再跑 `health-check --only <key> --deep` → 再跑发布器。
发布器会拒绝"同版本改内容"和"降版"，所以你不会忘。

---

## 6. 环境前置（不满足会大面积假失败）

1. **干净 DNS**：污染会把正常站点报成 `BLOCKED`。先 `Resolve-DnsName` 抽查。
2. **代理**：声明 `vpnHint: true` 的站点（ehentai、nhentai、jable…）需要出口。
   注意 host runner **不读系统代理环境变量**，要代理就在系统层或改 `tools/source-runner/network.mjs`。
3. **依赖**：`npm ci --prefix tools/source-runner`（linkedom / tough-cookie）。
4. **Node ≥ 20**（用到 `fetch`、`AbortSignal.timeout`）。

---

## 7. CI 落地（可直接抄）

`.github/workflows/sources-ops.yml`：

- `drift` job：每天 02:00 UTC 跑 `sync-upstream --report-only`，有变化就 `gh issue create`
- `health` job：手动触发，4 分片跑全量巡检，报告作为 artifact 上传

配合你自己的发布流水线：把 `ops/report/index-*.json` 推到你的索引分支即可。

---

## 8. 边界：什么不该自动化

- **不要**自动合并上游的 `assets/runtime/park_runtime.js`（影响全部站点，需人工看 diff；`sync-upstream` 默认不拉，要 `--with-runtime`）。
- **不要**自动发索引到线上（人工确认一次，避免上游一次坏提交打到所有用户）。
- **不要**为了"修好请求"关 TLS、放宽重定向、共享 Cookie。
- **不要**用真实账号去验证需要登录的站点；标记未验证即可。

---

## 9. 一句话

**每天的活是机器干的**：检测漂移、拉脚本、跑契约校验、跑巡检、出报告。
**人只在两件事上出手**：上游有变时确认一次发布；报告里出现 `PARSE / HTTP 4xx` 时改那几行选择器。

这就是"不用手动"的具体形态。