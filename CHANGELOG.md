# 变更记录

## 0.1.0 — 2026-12-13

首个版本。

- **只读看板面板**：侧边栏「上架看板」+ `main` 槽面板，展示追踪插件的 npm 版本、`engines.dsh`、最近审计结果、PR 的 `check` / `Submission gate` 结论与上架阶段。
- **`market_board` 工具**：同一份数据的文本/JSON 版本，支持 `refresh: true` 跳过缓存。
- **数据采集**：npm registry + GitHub API（匿名或 token）+ 本机审计历史（`~/.dsh/plugin-audit/history.jsonl`），60 秒内存缓存。
- **证书兜底**：Node 自带 CA 链不认中间证书的机器（企业代理）会自动用 `node --use-system-ca` 子进程重发请求。
- **零写入**：不碰仓库、PR 与 npm 包。
