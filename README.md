# park-sources

HentaiPark 协议（`apiVersion: 2`）的站点插件集合，自持维护：101 个站点脚本、版本清单、可发布的索引。

## 结构

| 路径 | 内容 |
| --- | --- |
| `assets/sources/` | 站点脚本 + `index.json`（唯一清单） |
| `assets/runtime/park_runtime.js` | 共享运行时（`API_VERSION = 2`），应用与 Node 共用 |
| `assets/public-contract.json` | 协议契约（`types` / `categories`） |
| `tools/publish_sources.mjs` | 发布器：清单与脚本对账、生成 SHA-256 与不可变地址 |
| `tools/build_*.mjs` | 生成式插件（图集 / 吃瓜 / 分类解析 / Telegram） |
| `tools/source-runner/` | 真请求运行器（`host.mjs` / `network.mjs`） |
| `ops/` | 漂移检测、健康巡检、单站诊断、索引发布 |
| `docs/` | 插件协议与站点清单 |

## 发布

```powershell
$env:PARK_RAW_BASE = 'https://raw.githubusercontent.com/<owner>/<repo>'
node ops/release.mjs
```

生成 `dist/sources/index.json`、`dist/metadata/index.json`、`dist/reverse-search/index.json`。
客户端读取的地址形如：

```
https://raw.githubusercontent.com/<owner>/<repo>/main/dist/sources/index.json
```

`dist/` 里每条记录包含 `url`（指向具体提交的脚本）与 `sha256`（脚本原文摘要），供客户端下载后校验。

## 规则

- 改脚本 → 脚本 `version` 与 `assets/sources/index.json` 的版本**同时 +1**，否则发布器拒绝。
- 不手改 `sha256` / `url` / 索引结构，一律由 `ops/release.mjs` 生成。
- 站点规则写在插件里；通用能力改 `park_runtime.js`（影响全部站点）。
- 不提交凭据、Cookie、抓包、原始日志与用户备份。

## 许可

站点脚本来自 HentaiPark（AGPL-3.0-only）的官方源，按其许可使用；再分发时保留许可证与第三方声明。