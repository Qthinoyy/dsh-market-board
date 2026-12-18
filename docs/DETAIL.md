# 上架看板 · 实现说明

## 一、数据流

看板有两种模式：**owner 模式（默认）** 与 **tracked 兼容模式**（仅当 `config.tracked` 显式非空）。

### owner 模式（默认）

```
Browser（client.js 面板）
    │  GET api/market-board.data?owner=<owner>[&refresh=1]
    ▼
Host（index.js）
    ├── npm registry   GET https://registry.npmjs.org/dsh-plugin-catalog/latest   → dist.tarball
    │                  GET <tarball>（npmmirror 与 npmjs 双源竞速，约 7.7MB，缓存 10 分钟）
    │                  → gunzip + 手写 tar 解析 → package/plugins.json
    │                  → 按 owner 过滤（大小写不敏感）得到插件条目
    ├── npm registry   https://registry.npmjs.org/<pkg>            → latest / engines.dsh / 发布时间
    ├── npm downloads  https://api.npmjs.org/downloads/point/last-week/<pkg> → 7 天下载量
    └── 本机文件       %DSH_HOME%/plugin-audit/history.jsonl       → 最近一次审计结果
```

- **不发 GitHub API 请求**：Stars 取自 catalog 条目的 `stars`；「市场」列默认「已收录」（条目即来自 catalog）；PR 列为 `—`。
- 阶段 `stageOf`：无 PR 但有 catalog 条目 → `listed`「已上架」。
- 插件加载时后台预取一次 catalog（`fetchCatalog()`），首个页面请求不用干等下载；catalog 进程内缓存 10 分钟，所有 owner 共享。
- 每个 owner 的结果另有一份内存缓存（`Map`，key = 小写 owner）；有 token 时 TTL = `cacheSeconds`（默认 180s，10–600），无 token 时至少 30 分钟；失败结果只缓存 10 秒。
- `?refresh=1` 跳过按 owner 的结果缓存（不会重下 catalog，catalog 仍按 10 分钟）。

### tracked 兼容模式（`config.tracked` 非空）

```
    ├── npm registry  https://registry.npmjs.org/<pkg>          → latest / engines.dsh / 发布时间
    ├── GitHub API    /repos/<owner>/<repo>                     → stars / 创建时间 / topics
    ├── GitHub API    /repos/awesome-dsh-plugin/…/pulls/<n>      → state / merged / mergeable
    ├── GitHub API    /repos/…/commits/<head>/check-runs         → check 与 Submission gate 结论
    └── 本机文件      %DSH_HOME%/plugin-audit/history.jsonl      → 最近一次审计结果
```

GitHub 请求带 20 秒超时；匿名配额 60 次/小时，建议在 `githubToken` 配只读 token（5000 次/小时）。该模式保留旧版行为与 PR 列。

## 二、阶段判定（`stageOf`）

按顺序短路，第一个命中即返回：

| 条件 | 阶段 id | 面板文案 |
|---|---|---|
| 无 `pr`，但 `market.entry === true`（owner 模式，catalog 已有条目） | `listed` | 已上架 |
| 配置里没有 `pr` | `not-submitted` | 未提 PR |
| PR 查询失败 | `unavailable` | PR 不可达 |
| `merged === true` | `merged` | 已合并 |
| `state === 'closed'` | `closed` | 已关闭 |
| `check` 与 `Submission gate` 都 `success` | `green` | 双绿·等合并 |
| 任一 check `failure` / `timed_out` | `failed` | CI 失败 |
| 任一 check `in_progress` / `queued` | `running` | CI 进行中 |
| 其它 | `pending` | 等待 CI |

「可搜到」不由本插件决定：合并后等上游 `build-site` 每晚构建（北京 10:23 左右）重建 `plugins.json`。

## 三、用法

1. 侧边栏点「上架看板」打开面板；
2. 顶部 **owner 输入框 + 确认按钮**：初始值取上次输入过的 owner（`localStorage` 的 `market-board.owner`），没有则 `Qthinoyy`；输入为空 → 沿用上一次；回车也能提交；成功后写回 `localStorage`；
3. 「刷新」按钮带当前 owner 并加 `?refresh=1`；面板每 60 秒自动刷新（走缓存）；
4. 给 Agent 用同一个数据源：调用 `market_board` 工具，`format: "json"` 拿结构化结果，`refresh: true` 跳过缓存。

## 四、接口

`GET /api/market-board.data?owner=<owner>[&refresh=1]`

响应字段（在 0.2.0 基础上新增）：

| 字段 | 说明 |
|---|---|
| `owner` | 实际生效的 owner（请求参数 → `config.owner` → `Qthinoyy`） |
| `mode` | `catalog`（owner 模式）或 `tracked`（兼容模式） |
| `catalogVersion` / `catalogUpdated` | catalog 的版本（`source`）与 `updated` 日期 |
| `degraded` / `credential.configured` | 是否未配 token 而降级（影响缓存时长与提示条） |

catalog 读取失败时返回 HTTP 200 + `{ ok:false, error:'读取市场目录失败：…' }`，不会 500。

## 五、配置

在 profile 的 `cordis.patch.yml` 里给 `market-board` 行加 `config`（也可在 DSH 设置界面改 `owner` / `githubToken` / `cacheSeconds`）：

```yaml
- id: market-board
  name: '@ouyangqiusheng/dsh-market-board'
  config:
    owner: Qthinoyy      # 默认按该 owner 从市场目录列出插件（大小写不敏感）
    githubToken: ''      # 可选：仅 tracked 兼容模式查 GitHub 时需要
    cacheSeconds: 180    # 按 owner 的结果缓存（10–600）
    auditHistory: ''     # 可选：自定义审计历史文件路径
    # tracked:           # 可选：非空时走旧的白名单模式（给开发者用）
    #   - { key: edge, name: '@ouyangqiusheng/dsh-browser-control-edge', repo: Qthinoyy/dsh-browser-control-edge, pr: 22678 }
```

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `owner` | 字符串 | `Qthinoyy` | 默认 owner；界面输入框可临时覆盖 |
| `githubToken` | 字符串 | 空 | 仅 `tracked` 模式查 GitHub API 时使用；优先级：配置 > `GITHUB_TOKEN` > `GH_TOKEN` |
| `cacheSeconds` | 数字 | 180 | 按 owner / tracked 结果缓存（10–600）；无 token 时至少 30 分钟 |
| `auditHistory` | 字符串 | 空 | 覆盖审计历史文件路径 |
| `tracked` | 数组 | `[]` | 兼容旧版：显式非空时走白名单模式，每项 `{ key, name, repo, pr }` |

## 六、安全边界

- **只读**：不写入任何仓库、PR、npm 包；不修改被列出的插件。
- **只走 GET**：owner 模式只请求 `registry.npmjs.org` / `registry.npmmirror.com`（catalog 与 npm 元数据）与本机审计历史文件；`tracked` 模式才请求 `api.github.com`。
- **不碰页面**：不读取页面 DOM、不注入脚本、不模拟输入；面板只渲染 Host 返回的 JSON。
- **不收集数据**：不把任何状态发送到 GitHub/npm 以外的地方；没有遥测。
- 凭据只从 `config.githubToken` / 环境变量读取，不落盘、不回显。
- 下载的 catalog tarball 只做内存解析，不写磁盘；不执行其中内容。

## 七、证书兜底与下载加速

- Node 自带 CA 链在部分机器上不认企业代理的中间证书。`index.js` 捕获证书类错误后，用 `node --use-system-ca lib/http.mjs '<json>'` 子进程重发同一请求，再解析回 `{ status, body }`。
- catalog tarball 约 7.7MB：npmjs 直连实测约 17 秒（偶发超过 30 秒超时），`registry.npmmirror.com` 约 1.5 秒。实现上**两源并发竞速**（各自 45 秒超时），第一个成功解析的直接采用，其余 abort；元数据在 npmjs 失败时退回镜像。

## 八、已知限制

- 「审计」列读的是**本机**审计历史：没在这台机器跑过 `plugin_audit` 的包显示「未审计」。
- owner 模式不展示 PR 状态（PR 列为 `—`，阶段为「已上架」）；要看 PR 的 CI / 合并状态请用 `tracked` 兼容模式。
- owner 列表来自 `dsh-plugin-catalog`，它每晚由上游构建发布，当天新合并的条目可能要等下一轮构建才出现。
- 首次加载需下载约 7.7MB 的 catalog（已做双源竞速与预取），之后 10 分钟内命中缓存（约 0ms）。
- 「可搜到」时间点不由本插件控制（见第二节末）。

## 九、与审计插件的关系

`@local/dsh-plugin-audit` 负责**产生**审计历史（`plugin_audit` 每次追加一行 JSONL），本插件只**读取**它。两者解耦：没装审计插件时，「审计」列显示「未审计」，其余列照常。

## 十、验证状态

- `node --test`：**15 组**（原有 11：阶段判定 / 默认配置 / locale 完整性 / 只读性 / 降级等；新增 4：`selectOwnerPlugins` 大小写与空值、`parseCatalogTar` 合法与坏输入、`catalogEntryToTracked` 映射、`stageOf` 的「已上架」）。
- 真实网络实测（`owner=Qthinoyy`）：catalog `2026.1217.36412`（`updated 2026-12-16`，16,018 条）→ 6 行（revive 1.2.0 / disk-cleaner 1.4.1 / heixin-baogongtou 0.17.8 / xmind-excel 1.0.7 / browser-control-edge 3.7.4 / market-board）；不存在的 owner → 0 行；同 owner 第二次请求 0ms（缓存命中）；首次约 5 秒（含 catalog 下载与 6 个 npm 查询）。
- 面板样式见 `docs/preview.svg`。
