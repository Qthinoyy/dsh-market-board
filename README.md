# 上架看板 · DSH Market Board

`@ouyangqiusheng/dsh-market-board` — DeepSeek Harness 的**只读上架看板**：把每个插件的 npm 版本、7 天下载量、GitHub Stars、engines 兼容性、最近一次审计结果、市场收录状态与上架阶段汇总成一张表。默认**按 owner 从市场目录 `dsh-plugin-catalog` 自动列出**该 owner 名下的插件，不用手写追踪名单；顶部输入框换个 owner 就能看别人的。初次打开默认看 `Qthinoyy`。

> 安装：`plugin_manager` → `install_bundle`，`target` 填包名 `@ouyangqiusheng/dsh-market-board`，或指向本地目录 / `.tgz`。

![上架看板：插件版本、engines、审计、PR 与阶段](docs/preview.svg)

## 为什么需要它

上架状态散落在几个地方：npm registry（版本与 engines）、GitHub 仓库（年龄、topics）、PR 的 check runs（`check` / `Submission gate`）、本机审计历史（`plugin-audit`），以及市场目录 `dsh-plugin-catalog`（谁已被收录）。每次都要分别去查，换台电脑还得重来。

这个插件把它们合成一张表，**任何机器打开都是同一份实时状态**——因为它每次都从公共接口现取，不依赖本地写入。

## 看什么

| 列 | 来源 | 含义 |
|---|---|---|
| 插件 / 仓库 | 市场目录 `dsh-plugin-catalog`（或配置） | 默认列出该 owner 名下的插件；`tracked` 兼容模式下取配置的白名单 |
| 版本 | npm registry | `dist-tags.latest` 与发布时间 |
| 下载 7d | npm downloads API | 最近 7 天下载量（尚未统计时按 0） |
| Stars | 市场目录 `dsh-plugin-catalog` | 目录里记录的 star 数；`tracked` 兼容模式才改从 GitHub API 取（匿名配额紧张时可能为 `—`） |
| engines.dsh | npm registry | 该版本声明的宿主范围（判断 0.3.x 兼容） |
| 审计 | 本机 `~/.dsh/plugin-audit/history.jsonl` | 最近一次 `plugin_audit` 的通过项 / 总数 / 阻塞数 |
| PR | GitHub API（仅 `tracked` 模式） | PR 编号与链接；owner 模式下不按 PR 查，显示 `—` |
| 阶段 | 计算 | 未提 PR / 已上架 / 等待 CI / CI 进行中 / CI 失败 / 双绿·等合并 / 已合并 / 已关闭 |

## 工具

| 工具 | 说明 |
|---|---|
| `market_board` | 同一份数据的文本版（`format: "json"` 给程序用；`refresh: true` 跳过缓存；默认 `cacheSeconds: 180`） |

面板每 60 秒自动刷新，也可以手动点「刷新」。

## 配置

`owner` 默认值 `Qthinoyy`，可在 DSH 设置界面（「设置 → 插件 → 上架看板」）里改，也可以在 profile 的 `cordis.patch.yml` 里给 `market-board` 行加 `config`：

```yaml
- id: market-board
  name: '@ouyangqiusheng/dsh-market-board'
  config:
    owner: Qthinoyy      # 默认按该 owner 从市场目录列出插件（大小写不敏感）
    githubToken: ''      # 可选：匿名 API 每小时 60 次，配额紧张时填 token
    cacheSeconds: 180    # 服务端缓存秒数（10–600，默认 180）
    auditHistory: ''     # 可选：自定义审计历史文件路径
    # 兼容旧版（给开发者用）：tracked 非空时走原来的白名单模式，不再按 owner 过滤
    tracked:
      - key: edge
        name: '@ouyangqiusheng/dsh-browser-control-edge'
        repo: Qthinoyy/dsh-browser-control-edge
        pr: 22678
      - key: foreman
        name: dsh-heixin-baogongtou
        repo: Qthinoyy/dsh-heixin-baogongtou
        pr: 22383
```

`tracked` 非空时走兼容的白名单模式（给开发者用）；不写 `tracked` 就是默认的 owner 模式。

## 只读与隐私

- 不写入任何仓库、PR、npm 包；不修改任何被列出的插件。
- 只用公开接口：`registry.npmjs.org` / `registry.npmmirror.com`（市场目录 `dsh-plugin-catalog` 的 tarball 双源竞速）、`registry.npmjs.org`（版本 / 下载量）、本机审计历史文件；**owner 模式不发任何 GitHub 请求**，只有 `tracked` 兼容模式才查 `api.github.com`。
- 不读取页面 DOM、不注入脚本；面板只是渲染 Host 返回的 JSON。

## 已知限制

- 审计列读的是**本机**审计历史：没在这台机器跑过 `plugin_audit` 的包，该列显示「未审计」。
- **owner 模式不调 GitHub API**（Stars 取自 catalog，PR 列为 `—`），所以不配 `githubToken` 也能完整使用；只有 `tracked` 兼容模式（按 PR / 仓库查询）才受匿名 60 次/小时限制，那时建议配 token。
- 「市场」列与 owner 列表都来自 `dsh-plugin-catalog`：它每晚由上游构建发布（北京 10:23 左右），当天新合并的条目可能要等下一轮构建才会出现在 owner 列表里。
- 「可搜到」的时间点不由本插件控制：合并后要等上游站点在每天 10:23（北京）重建 `plugins.json`。

## 文档

- 完整说明（数据流、阶段判定、配置表、限制）：[docs/DETAIL.md](docs/DETAIL.md)
- 版本记录：[CHANGELOG.md](CHANGELOG.md)

## 首次使用：GitHub 配额

**默认 owner 模式不需要 token**：它只请求 npm registry（版本 / 下载）与市场目录 `dsh-plugin-catalog`（owner 列表、Stars、市场收录），不发 GitHub API 请求。

下面这段只对 `tracked` 兼容模式（按 PR 查 `check` / `Submission gate`）有意义：该模式会用 GitHub API 查 PR 与仓库，匿名只有 60 次/小时。带 token 后：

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
| **DSH 设置界面**（推荐） | 「设置 → 插件 → 上架看板」，直接填 `githubToken`；`owner` 与 `cacheSeconds` 也在这里改 |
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

默认**按 owner 从市场目录 `dsh-plugin-catalog` 自动列出**该 owner 名下的插件（不用手写名单）；顶部输入框可换 owner。列表行继续显示：插件、npm 版本、下载 7d、Stars、engines.dsh、审计、市场、PR、阶段。

| 列 | 含义 |
| --- | --- |
| 插件 / 版本 | 市场目录里该 owner 名下的插件与 npm 上的 latest（`tracked` 模式下为配置的追踪项） |
| 下载 7d | npm 最近一周下载量（该包还没被统计时按 0） |
| Stars | GitHub 仓库的 star 数（匿名或 token 受配额影响） |
| engines.dsh | 该版本声明的 DSH 版本范围（市场兼容过滤就看它） |
| 审计 | 最近一次 `plugin_audit` 结果（读 `~/.dsh/plugin-audit/history.jsonl`） |
| **市场** | 条目是否已并入上游 `data/plugins/`、官网详情页是否 200、条目 category |
| PR | 提给 `awesome-dsh-plugin` 的 PR 及其检查结论；**owner 模式下不按 PR 查，显示 `—`** |
| 阶段 | 由 PR/检查与市场收录推出的上架阶段（未提 PR / 已上架 / CI 进行中 / CI 失败 / 双绿·等合并 / 已合并） |

> 「市场」列问的是上游条目文件与官网页面，**不是**你本地市场里能否搜到。
> owner 名单与「市场」信息都来自 npm 包 `dsh-plugin-catalog` 的 `plugins.json`（约 7MB，缓存 10 分钟）；中国区市场也读它，它每晚由上游构建发布，可能滞后一天。

## 按 owner 列出插件（owner 输入框）

- **数据源**：npm 包 **`dsh-plugin-catalog`** 的 `plugins.json` —— 看板拉 `registry.npmjs.org/dsh-plugin-catalog/latest` → `dist.tarball` → 解 tar → `package/plugins.json`。包约 7MB，服务端缓存 10 分钟。
- **过滤**：按 `owner` 过滤，大小写不敏感；例如 `owner=Qthinoyy` 实测 6 条（revive、disk-cleaner、heixin-baogongtou、xmind-excel、browser-control-edge、market-board）。
- **输入框**：面板顶部有 **owner 输入框 + 确认按钮**。初始值取上次输入过的 owner（保存在浏览器 `localStorage`），没有则用 `Qthinoyy`；输入为空时沿用上一次；按回车也能提交。
- **接口**：`GET /api/market-board.data?owner=<owner>`（加 `&refresh=1` 跳过缓存）。响应新增 `owner`（实际生效的 owner）与 `mode`（`catalog` 或 `tracked`）。
- **阶段**：owner 模式下 PR 列显示 `—`（不按 PR 查）；如果市场目录里已有条目、但没查到 PR，阶段显示 **已上架**。
- **兼容**：`config.tracked` 非空时仍走旧的 `tracked` 白名单模式（`mode: 'tracked'`），此时 PR 列照旧按配置查。
