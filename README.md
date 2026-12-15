# 上架看板 · DSH Market Board

`@ouyangqiusheng/dsh-market-board` — DeepSeek Harness 的**只读上架看板**：把每个插件的 npm 版本、engines 兼容性、最近一次审计结果、PR 的 `check` 与 `Submission gate` 结论、以及当前上架阶段汇总成一张表。

> 安装：`plugin_manager` → `install_bundle`，`target` 填包名 `@ouyangqiusheng/dsh-market-board`，或指向本地目录 / `.tgz`。

![上架看板：插件版本、engines、审计、PR 与阶段](docs/preview.svg)

## 为什么需要它

上架状态散落在四个地方：npm registry（版本与 engines）、GitHub 仓库（年龄、topics）、PR 的 check runs（`check` / `Submission gate`）、本机审计历史（`plugin-audit`）。每次都要分别去查，换台电脑还得重来。

这个插件把它们合成一张表，**任何机器打开都是同一份实时状态**——因为它每次都从公共接口现取，不依赖本地写入。

## 看什么

| 列 | 来源 | 含义 |
|---|---|---|
| 插件 / 仓库 | 配置 | 追踪的包与对应 GitHub 仓库 |
| 版本 | npm registry | `dist-tags.latest` 与发布时间 |
| engines.dsh | npm registry | 该版本声明的宿主范围（判断 0.3.x 兼容） |
| 审计 | 本机 `~/.dsh/plugin-audit/history.jsonl` | 最近一次 `plugin_audit` 的通过项 / 总数 / 阻塞数 |
| PR | GitHub API | PR 编号与链接 |
| 阶段 | 计算 | 未提 PR / 等待 CI / CI 进行中 / CI 失败 / 双绿·等合并 / 已合并 / 已关闭 |

## 工具

| 工具 | 说明 |
|---|---|
| `market_board` | 同一份数据的文本版（`format: "json"` 给程序用；`refresh: true` 跳过 60 秒缓存） |

面板每 60 秒自动刷新，也可以手动点「刷新」。

## 配置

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
    githubToken: ''      # 可选：匿名 API 每小时 60 次，配额紧张时填 token
    cacheSeconds: 60     # 服务端缓存秒数（10–600）
    auditHistory: ''     # 可选：自定义审计历史文件路径
```

## 只读与隐私

- 不写入任何仓库、PR、npm 包；不修改被追踪的插件。
- 只用公开接口：`registry.npmjs.org`、`api.github.com`（匿名或你提供的 token）、本机审计历史文件。
- 不读取页面 DOM、不注入脚本；面板只是渲染 Host 返回的 JSON。

## 已知限制

- 审计列读的是**本机**审计历史：没在这台机器跑过 `plugin_audit` 的包，该列显示「未审计」。
- GitHub 匿名 API 有速率限制（60 次/小时）；追踪很多插件时建议配 `githubToken`。
- 「可搜到」的时间点不由本插件控制：合并后要等上游站点在每天 10:23（北京）重建 `plugins.json`。

## 文档

- 完整说明（数据流、阶段判定、配置表、限制）：[docs/DETAIL.md](docs/DETAIL.md)
- 版本记录：[CHANGELOG.md](CHANGELOG.md)

## 首次使用：GitHub 配额

看板的数据来自两个公共接口：**npm registry**（版本、下载、市场收录）与 **GitHub API**（仓库、Stars、PR）。npm 侧免费不限量，GitHub 侧则取决于你带不带 token：

| 来源 | 配额 | 结果 |
| --- | --- | --- |
| 不带 token（匿名） | **60 次/小时** | 一轮采集要发 6~10 次请求，几分钟就把配额打光 → Stars 显示「—」、PR 显示「PR 不可达」 |
| 带 token | **5000 次/小时** | 数据完整，正常刷新不会碰到上限 |

所以第一次用，建议先花一分钟建一个**只读** token。

### 创建一个只读 token

1. GitHub → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**
2. **Repository access** 选 **Public repositories (Read-only)**
3. **Permissions** 一个都不要勾，全部保持 **No access**（看板只读公开仓库，不需要任何权限）
4. 生成后复制 `github_pat_...`，填到下面任意一个入口

这样配额从 60 次/小时提到 **5000 次/小时**，而且**没有任何写权限**——只读，泄露也改不了仓库。

### 填到哪里

| 入口 | 做法 |
| --- | --- |
| **DSH 设置界面**（推荐） | 「设置 → 插件 → 上架看板」，直接填 `githubToken`；`cacheSeconds` 也在这里改 |
| profile 的 `cordis.patch.yml` | 给 `market-board` 行加 `config.githubToken: 'github_pat_...'` |

### 不配 token 也能用

- **npm 侧数据完整**：版本、下载 7d、审计、市场收录照常显示。
- 只有 **Stars** 与 **PR** 两列降级（「—」与「PR 不可达」）。
- 缓存自动从 60 秒拉长到 **30 分钟**，避免几分钟就把配额用光。
- 面板顶部会出现一条**黄色提示条**，说明原因并指引去设置里粘贴 token。

### 环境变量兜底

不想让 token 落在任何配置文件里，就用环境变量：

```bash
export GITHUB_TOKEN=github_pat_...
export GH_TOKEN=github_pat_...   # 二选一即可
```

优先级：DSH 设置界面 / `cordis.patch.yml` 的 `config` > `GITHUB_TOKEN` > `GH_TOKEN`。

## 看板显示什么

| 列 | 含义 |
| --- | --- |
| 插件 / 版本 | 本地追踪项与 npm 上的 latest |
| engines.dsh | 该版本声明的 DSH 版本范围（市场兼容过滤就看它） |
| 审计 | 最近一次 `plugin_audit` 结果（读 `~/.dsh/plugin-audit/history.jsonl`） |
| **市场** | 条目是否已并入上游 `data/plugins/`、官网详情页是否 200、条目 category |
| PR | 提给 `awesome-dsh-plugin` 的 PR 及其检查结论 |
| 阶段 | 由 PR/检查推出的上架阶段（未提 PR / CI 进行中 / CI 失败 / 双绿·等合并 / 已合并） |

> 「市场」列问的是上游条目文件与官网页面，**不是**你本地市场里能否搜到。
> 中国区市场读的是 npm 包 `dsh-plugin-catalog`，它每晚由上游构建发布，可能滞后一天。
