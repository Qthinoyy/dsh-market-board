# 变更记录

## 0.3.1 — 2026-12-18

文档与说明同步到 owner 模式。

- `docs/DETAIL.md` 重写：数据流（owner / tracked 两种模式）、owner 过滤、catalog 双源竞速与缓存、阶段判定新增「已上架」、接口字段、配置表、限制、验证状态。
- `README.md` 修正：**owner 模式不发 GitHub 请求**（Stars 取自 catalog，PR 列为 `—`），因此不配 token 也能完整使用；token 只对 `tracked` 兼容模式有意义；`cacheSeconds` 默认 180。
- `locale/zh.json` / `locale/en.json` 的详情描述改写为新功能（按 owner 自动列出、owner 输入框、下载量 / Stars / 市场收录 / 已上架阶段）。
- `package.json` 的 `description` 同步。

## 0.3.0 — 2026-12-18

从「写死的追踪名单」改成「按 owner 从市场目录自动列出插件」。

- 数据源改为 npm 包 `dsh-plugin-catalog` 的 `plugins.json`：按 `owner` 过滤，默认 `Qthinoyy`，`owner=Qthinoyy` 实测 6 个插件。
- 界面顶部新增 **owner 输入框 + 确认按钮**：初始取上次输入（localStorage），没有则 `Qthinoyy`；输入为空沿用上一次；回车可提交。
- 新增 `owner` 配置项（默认 `Qthinoyy`），可在 DSH 设置里改。
- 阶段新增「已上架」（市场目录里有记录、但没查到 PR 时）；PR 列在 owner 模式下显示 `—`。
- 旧的 `tracked` 配置仍兼容：非空时走原来的白名单模式。

## 0.2.0 — 2026-12-15

首次使用体验：没配 token 也能用，配了更完整。

- **设置界面可填 token**：插件导出 Config schema，DSH「设置 → 插件 → 上架看板」里可直接填 `githubToken` / `cacheSeconds`，不用手动改 YAML。
- **自动降级**：未配置 token 时（匿名接口仅 60 次/小时，而一轮采集要 6~10 次请求），缓存自动拉长到 30 分钟，避免几分钟就把配额用光；客户端顶部显示黄色提示条说明原因并指引配置。
- npm 侧数据（版本 / 下载 7d / 审计 / 市场收录）在降级模式下仍然完整。
- 接口新增 `degraded` 与 `credential.configured` 两个字段，供客户端判断。
- 支持环境变量兜底：配置 > `GITHUB_TOKEN` > `GH_TOKEN`。

## 0.1.7 — 2026-12-15

凭据可以不落在配置文件里。

- `githubToken` 现在按 **配置 → `GITHUB_TOKEN` → `GH_TOKEN`** 的顺序取，因此可以完全不写 `cordis.patch.yml`，
  改用环境变量注入（适合不想在磁盘留明文的人）。
- 建议这个 token **不勾任何 scope**：只读公开仓库时，无 scope 的 token 同样享受 5000 次/小时，且没有任何写权限。
- 注意：插件包里不含任何凭据（`DEFAULTS.githubToken` 是空字符串），别人下载插件不会拿到你的 token。

## 0.1.6 — 2026-12-15

接着 0.1.5，专治 GitHub 配额被看板自己耗光的问题（匿名接口只有 **60 次/小时**，一轮采集要 10 来次）。

- **已合并的 PR 不再查 check-runs**：结论已是历史，省掉每行一个请求。
- **默认缓存 60s → 180s**：刷新间隔从 1 分钟一次降到 3 分钟一次，配额压力降 2/3。
- **限流不再显示成「PR 不可达」**：403 时给出人话「GitHub 匿名接口配额已耗尽（60 次/小时），请配置 githubToken 或稍后重试」。
- 配合在 profile 里配置 `githubToken`（5000 次/小时），看板就不会再随机缺数据。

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
