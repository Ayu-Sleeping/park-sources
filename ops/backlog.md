# 站点维护工单（初始盘点）

> 由巡检报告自动生成 2026-12-12 · 样本 53 个站点
> **只处理第 1 节。** 第 2/3 节是环境与预期类，改代码没有意义。

## 1. 待修（插件类）· 5 个

| 站点 | 版本 | 错误码 | 失败步骤 | 处理 | 状态 |
| --- | --- | --- | --- | --- | --- |
| asmrhoney | 0.0.5 | PARSE | search | 改 feed/detail 的选择器或字段路径（2–20 行） | ☐ 待处理 |
| book18 | 0.0.12 | PARSE | feed | 改 feed/detail 的选择器或字段路径（2–20 行） | ☐ 待处理 |
| chub | 0.0.4 | HTTP | detail | 按 status 分流：401/403 改请求头或标记需登录；404 改 URL 模板/ID 规则 | ☐ 待处理 |
| jm | 0.0.14 | PARSE | feed | 改 feed/detail 的选择器或字段路径（2–20 行） | ☐ 待处理 |
| xhamster | 0.0.3 | PARSE | search | 改 feed/detail 的选择器或字段路径（2–20 行） | ☐ 待处理 |

## 2. 需交互 / 需登录（预期类）· 7 个

Node 环境过不去属正常，客户端有浏览器框架与账号体系。标记为"不自动验证"。

| 站点 | 版本 | 错误码 | 结论 |
| --- | --- | --- | --- |
| kungal | 0.0.11 | CLOUDFLARE | 交客户端处理 |
| literotica | 0.0.10 | CLOUDFLARE | 交客户端处理 |
| literotica_audio | 0.0.3 | CLOUDFLARE | 交客户端处理 |
| lushstories | 0.0.9 | CLOUDFLARE | 交客户端处理 |
| pica | 0.0.14 | LOGIN_REQUIRED | 交客户端处理 |
| pixibb | 0.0.7 | CLOUDFLARE | 交客户端处理 |
| x | 0.0.26 | LOGIN_REQUIRED | 交客户端处理 |

## 3. 环境疑似（先换网络复测）· 33 个

只在干净 DNS / 有代理的环境复测后才允许判定为站点故障。

站点：asmrmoon、av123、camwhoresbay_recording、catalog-dlsite、catalog-fc2、catalog-studios、cool18、cosplaytele、ehentai、eporner、eroasmr、fansly、feed51cg、gamcore、gelbooru、huangdou、iwara、jable、koreanbj_recording、metadata-javdb、myfans、nhentai、nudecosplay、rouvideo、rouvideo-drama、rule34video、shorties、stripchat_asia、swag_shortvideo、thumbzilla、tikporn、xlovecam、xvideos

## 4. 已验证正常 · 8 个

站点：anime_trace、catalog-toranoana、character_tavern、google_lens、iqdb、sinparty、wnacg、yandex

---

处理完一项就把 `☐` 改成 `☑`，并写一行结论（改了哪几行 / 验证证据 / 未验证范围）。
