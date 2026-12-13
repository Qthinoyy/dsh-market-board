# 上架看板 · 实现说明

## 一、数据流

```
Browser（client.js 面板）
    │  GET api/market-board.data[?refresh=1]
    ▼
Host（index.js）
    ├── npm registry  https://registry.npmjs.org/<pkg>          → latest / engines.dsh / 发布时间
    ├── GitHub API    /repos/<owner>/<repo>                     → 创建时间 / topics
    ├── GitHub API    /repos/awesome-dsh-plugin/…/pulls/<n>      → state / merged / mergeable
    ├── GitHub API    /repos/…/commits/<head>/check-runs         → check 与 Submission gate 结论
    └── 本机文件      %DSH_HOME%/plugin-audit/history.jsonl      → 最近一次审计结果
```

所有请求都是 **GET**，不写入任何东西。Host 侧 60 秒内存缓存（`config.cacheSeconds`，10–600），`?refresh=1` 跳过。

## 二、阶段判定（`stageOf`）

按顺序短路，第一个命中即返回：

| 条件 | 阶段 id | 面板文案 |
|---|---|---|
| 配置里没有 `pr` | `not-submitted` | 未提 PR |
| PR 查询失败 | `unavailable` | PR 不可达 |
| `merged === true` | `merged` | 已合并 |
| `state === 'closed'` | `closed` | 已关闭 |
| `check` 与 `Submission gate` 都 `success` | `green` | 双绿·等合并 |
| 任一 check `failure` / `timed_out` | `failed` | CI 失败 |
| 任一 check `in_progress` / `queued` | `running` | CI 进行中 |
| 其它 | `pending` | 等待 CI |

「可搜到」不由本插件决定：合并后等上游 `build-site` 每天 10:23（北京）重建 `plugins.json`。

## 三、用法

1. 侧边栏点「上架看板」打开面板；
2. 每 60 秒自动刷新，也可以点右上角「刷新」立刻重拉（`?refresh=1` 跳缓存）；
3. 给 Agent 用同一个数据源：调用 `market_board` 工具，`format: "json"` 拿结构化结果，`refresh: true` 跳过缓存。

## 四、配置

在 profile 的 `cordis.patch.yml` 里给 `market-board` 行加 `config`：

```yaml
- id: market-board
  name: '@ouyangqiusheng/dsh-market-board'
  config:
    tracked:
      - key: edge
        name: '@ouyangqiusheng/dsh-browser-control-edge'
        repo: Qthinoyy/dsh-browser-control-edge
        pr: 22678
      - key: foreman
        name: dsh-heixin-baogongtou
        repo: Qthinoyy/dsh-heixin-baogongtou
        pr: 22383
    githubToken: ''      # 可选：匿名 API 每小时 60 次
    cacheSeconds: 60     # Host 缓存秒数（10–600）
    auditHistory: ''     # 可选：自定义审计历史文件路径
```

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `tracked` | 数组 | 内置 4 个插件 | 每项 `{ key, name, repo, pr }`；`pr: null` 表示还没提 PR |
| `githubToken` | 字符串 | 空 | 匿名 API 每小时 60 次，追踪很多插件时建议填 |
| `cacheSeconds` | 数字 | 60 | Host 内存缓存（10–600） |
| `auditHistory` | 字符串 | 空 | 覆盖审计历史文件路径 |

## 五、安全边界

- **只读**：不写入任何仓库、PR、npm 包；未修改被追踪的插件。
- **只走 GET**：只调用 `registry.npmjs.org`、`api.github.com` 与本机审计历史文件。
- **不碰页面**：不读取页面 DOM、不注入脚本、不模拟输入；面板只渲染 Host 返回的 JSON。
- **不收集数据**：不把任何状态发送到 GitHub/npm 以外的地方；没有遥测。
- 凭据只从 `config.githubToken` 读取，不落盘、不回显。

## 六、证书兜底

Node 自带的 CA 链在部分机器上不认企业代理的中间证书（`UNABLE_TO_VERIFY_LEAF_SIGNATURE`）。
`index.js` 捕获证书类错误后，用 `node --use-system-ca lib/http.mjs '<json>'` 子进程重发同一请求，
再解析回 `{ status, body }`。这样不要求用户改 `NODE_OPTIONS`。

## 七、已知限制

- 「审计」列读的是**本机**审计历史：没在这台机器跑过 `plugin_audit` 的包显示「未审计」。
- GitHub 匿名 API 有速率限制（60 次/小时），追踪很多插件时建议配 `githubToken`。
- 面板每次打开都会拉一次网络；离线环境下「审计」列可用，版本/PR 列显示不可达。
- 「可搜到」时间点不由本插件控制（见第二节末）。

## 八、与审计插件的关系

`@local/dsh-plugin-audit` 负责**产生**审计历史（`plugin_audit` 每次追加一行 JSONL），
本插件只**读取**它。两者解耦：没装审计插件时，「审计」列显示「未审计」，其余列照常。

## 九、验证状态

- `node --test`：7 组（阶段判定、默认配置、locale 完整性、白名单文件、只读性等）。
- 本机实测：`market_board` 工具返回 4 个插件的版本 / engines / 审计 / PR 状态；面板样式见 `docs/preview.svg`。
