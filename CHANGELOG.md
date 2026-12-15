# 变更记录

## 0.1.5 — 2026-12-15

修「看板一直刷新不出来 / 一直停在『刷新中…』」。

- **服务端**：每个 HTTP 请求加 20 秒超时（`AbortSignal.timeout`）。此前某个网络请求挂住时，整轮采集会无限等待，
  接口不返回、面板就一直转。
- **服务端**：采集失败的结果也缓存 10 秒。此前失败不缓存，用户连点刷新会把整轮采集（含十几次网络请求）重跑一遍，越点越慢。
- **客户端**：请求加 45 秒超时，超时显示明确文案「请求超时（采集可能卡在网络请求上），稍后再试」，而不是永远转圈。
- 顺带：命中缓存时响应 0ms（实测），采集一轮约 4 秒。

## 0.1.4 — 2026-12-14

新增两列：**下载 7d** 与 **Stars**。

- `下载 7d` 走 npm 官方 `api.npmjs.org/downloads/point/last-week/<pkg>`（免费、不占 GitHub 配额）；
  该包还没被统计时返回 404，按 0 处理而不是报错。
- `Stars` 取 GitHub 仓库的 `stargazers_count`（原本已经在拉仓库信息，只是没展示）。
- 采集耗时基本不变（多一个小请求，仍约 2.8 秒）。

## 0.1.3 — 2026-12-14

元数据修正：`author` 补上 GitHub 主页（原来只有名字），`maintainers` 同步。npm 页面与审计都能看出维护者是谁。

## 0.1.2 — 2026-12-14

**采集快 10 倍**：27~29 秒 → **2.8 秒**。

- 启动时把操作系统证书库并入默认 CA（`tls.getCACertificates('system')` + `setDefaultCACertificates`，Node 22.15+/24 可用）。
  此前在「Node 自带 CA 校验失败」的机器上，每个 GitHub 请求都要回退到 `node --use-system-ca` 子进程（约 1.5 秒/次），
  一行 4~5 个请求 → 整块看板要等近半分钟。现在普通 fetch 直接能过，子进程只留作最后兜底。
- 无行为变化；老版本 Node 自动走回退路径。

## 0.1.1 — 2026-12-14

修一个影响所有用户的打包错误，并新增「市场收录」列。

- **修：\`lib/\` 没进 \`files\` 白名单**。`lib/http.mjs`（证书回退用的子进程助手）没被打进包，导致
  每台在「Node 自带 CA 校验失败」机器上（企业代理 / 中间证书，报 `UNABLE_TO_VERIFY_LEAF_SIGNATURE`）
  的所有 GitHub 请求都失败 —— 表现为 PR 列一律「PR 不可达」。npm 请求正常，所以只有 PR 列挂。
- **新增：市场收录列**。直接回答「别人能不能在市场找到我」：
  · 查上游条目文件 `data/plugins/<owner>__<repo>.yml` 是否存在（权威：已并入 main）
  · 查官网详情页 `awesome-dsh-plugin.com/p/<owner>/<repo>/` 是否 200
  · 顺带显示条目里的 `category`
  不下载 22 MB 的 plugins.json，两个小请求即可，能塞进 60 秒缓存。
- 工具文本输出同步加「市场」列。

## 0.1.0 — 2026-12-13

首个版本。

- **只读看板面板**：侧边栏「上架看板」+ `main` 槽面板，展示追踪插件的 npm 版本、`engines.dsh`、最近审计结果、PR 的 `check` / `Submission gate` 结论与上架阶段。
- **`market_board` 工具**：同一份数据的文本/JSON 版本，支持 `refresh: true` 跳过缓存。
- **数据采集**：npm registry + GitHub API（匿名或 token）+ 本机审计历史（`~/.dsh/plugin-audit/history.jsonl`），60 秒内存缓存。
- **证书兜底**：Node 自带 CA 链不认中间证书的机器（企业代理）会自动用 `node --use-system-ca` 子进程重发请求。
- **零写入**：不碰仓库、PR 与 npm 包。
