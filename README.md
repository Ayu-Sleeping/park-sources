# park-sources · 自有站点资产库

HentaiPark 协议（`apiVersion: 2`）的站点插件集合，**自持维护**：101 个站点、自己的版本号、自己的发布索引。

维护方案见 [PLAN.md](PLAN.md)；日常操作见 [ops/README.md](ops/README.md)；当前待修见 [ops/backlog.md](ops/backlog.md)。

## 结构

| 路径 | 内容 |
| --- | --- |
| `assets/sources/` | 101 个站点脚本 + `index.json`（唯一清单） |
| `assets/runtime/park_runtime.js` | 共享运行时（`API_VERSION = 2`），应用与 Node 共用 |
| `assets/public-contract.json` | 协议契约（`types` / `categories`） |
| `tools/publish_sources.mjs` | 发布器：11 条门禁 + 生成 SHA-256 与不可变地址 |
| `tools/build_*.mjs` | 生成式插件（图集 / 吃瓜 / 分类解析 / Telegram） |
| `tools/source-runner/` | 真请求运行器（`host.mjs` / `network.mjs`） |
| `ops/` | 漂移检测、巡检、诊断、工单生成 |
| `docs/` | 插件协议、站点清单 |

## 三件事

```powershell
# 1) 校验当前是否可发布（离线，不碰站点）
node tools/publish_sources.mjs --root . --commit <40位sha> --channel sources --output ops/index-sources.json

# 2) 跟上游（默认只读，不落地）
node ops/sync-upstream.mjs --upstream https://github.com/twobirdsfly/Hentai-Park --dry-run

# 3) 巡检（真实请求）
node ops/health-check.mjs --only nhentai,jm --deep
```

## 规则

- 改脚本 → 脚本 `version` 与 `index.json` 版本**同时 +1**，否则发布器拒绝。
- 不手改 `sha256` / `url` / 索引结构；一律跑发布器生成。
- 站点规则只写在插件里；通用能力改 `park_runtime.js`（影响全部站点，需人工评审）。
- 不提交凭据、Cookie、抓包、原始日志、用户备份。

## 许可

站点脚本来自 HentaiPark（AGPL-3.0-only）的官方源，按其许可使用；二次分发请保留许可证与第三方声明。