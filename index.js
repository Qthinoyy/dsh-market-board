/**
 * @ouyangqiusheng/dsh-market-board — 上架看板（Host 侧）
 *
 * 只读：从 npm registry、GitHub API 与本机审计历史汇总每个插件的上架状态，
 * 由 `GET api/market-board.data` 与 `market_board` 工具暴露同一份数据。
 *
 * 不写任何东西、不需要额外账号：公开仓库用匿名 GitHub API（可选 token 提额度），
 * npm 走公共 registry，审计历史读 `%DSH_HOME%/plugin-audit/history.jsonl`。
 */
import z from '@deepseek-ai/schemastery'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import * as tls from 'node:tls'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

export const name = 'market-board'
export const inject = ['connection', 'tools']

const VERSION = '0.3.0'
const ROUTE = 'market-board'
const ROUTES = { data: `/api/${ROUTE}.data` }
/**
 * 把操作系统证书库并入默认 CA（Node 22.15+/24 提供）。
 *
 * 企业代理 / 中间证书环境下，Node 自带 CA 链校验会失败
 * （UNABLE_TO_VERIFY_LEAF_SIGNATURE），旧做法是每次失败都回退到
 * `node --use-system-ca` 子进程 —— 每次约 1.5s，一行 4~5 个请求就是 20 多秒。
 * 进程内装好系统 CA 后，普通 fetch 直接能过，子进程只作为最后兜底。
 */
try {
  if (typeof tls.getCACertificates === 'function' && typeof tls.setDefaultCACertificates === 'function') {
    const system = tls.getCACertificates('system')
    const builtin = tls.getCACertificates('default')
    if (Array.isArray(system) && system.length) {
      const merged = [...(Array.isArray(builtin) ? builtin : []), ...system]
      tls.setDefaultCACertificates(merged)
    }
  }
} catch {
  /* 老版本 Node 没有这个 API：保持原来的子进程回退路径 */
}

const CACHE_MS = 60_000
const HTTP_HELPER = fileURLToPath(new URL('./lib/http.mjs', import.meta.url))

/** 旧版默认追踪白名单（保留作兼容展示 / 兼容断言；仅显式传入非空 config.tracked 时启用）。 */
const DEFAULT_TRACKED = [
  {
    key: 'edge',
    name: '@ouyangqiusheng/dsh-browser-control-edge',
    repo: 'Qthinoyy/dsh-browser-control-edge',
    pr: 22678,
  },
  {
    key: 'foreman',
    name: 'dsh-heixin-baogongtou',
    repo: 'Qthinoyy/dsh-heixin-baogongtou',
    pr: 22383,
  },
  {
    key: 'disk-cleaner',
    name: '@ouyangqiusheng/dsh-disk-cleaner',
    repo: 'Qthinoyy/dsh-disk-cleaner',
    pr: null,
  },
  {
    key: 'revive',
    name: '@ouyangqiusheng/dsh-revive',
    repo: 'Qthinoyy/dsh-revive',
    pr: null,
  },
]

export const DEFAULTS = {
  tracked: DEFAULT_TRACKED,
  owner: 'Qthinoyy',
  githubToken: '',
  cacheSeconds: 180,
  auditHistory: '',
}

/** 只有标记 editable 的字段会出现在 DSH「设置 → 插件」界面里 */
const editable = (schema) => schema.extra('volatile', true)

/** 可配置项：owner 默认 Qthinoyy；token 留空即匿名降级（60 次/小时），缓存秒数留空按 180 秒。 */
export const Config = z.object({
  owner: editable(z.string().loose()),
  githubToken: editable(z.string().loose()),
  cacheSeconds: editable(z.number().loose()),
}).loose()

const jsonResponse = (status, payload) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })

const log = (message) => {
  try {
    // eslint-disable-next-line no-console
    console.warn(`[market-board] ${message}`)
  } catch {
    /* ignore */
  }
}

const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0)
/** editable 字段在新宿主里可能以「活引用」回传（带 get()），取值前先拆包。 */
const valueOf = (field) => (typeof field?.get === 'function' ? field.get() : field)

function dshHome() {
  const home = process.env.DSH_HOME && String(process.env.DSH_HOME).trim()
  return home ? String(home) : join(homedir(), '.dsh')
}

function historyPath(config = {}) {
  if (config.auditHistory) return String(config.auditHistory)
  return join(dshHome(), 'plugin-audit', 'history.jsonl')
}

/** 读取本机审计历史（只读；文件不存在返回空数组）。 */
function readAuditHistory(config = {}) {
  const file = historyPath(config)
  if (!existsSync(file)) return { file, records: [] }
  try {
    const text = readFileSync(file, 'utf8')
    const records = []
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        const record = JSON.parse(trimmed)
        if (record && typeof record === 'object' && record.at) records.push(record)
      } catch {
        /* 单行损坏跳过 */
      }
    }
    return { file, records }
  } catch (error) {
    return { file, records: [], error: String((error && error.message) || error) }
  }
}

/**
 * 发一次 GET，返回 { ok, status, json }。
 * Node 证书校验失败时回退到 `node --use-system-ca` 子进程。
 */
const REQUEST_TIMEOUT_MS = 20_000

async function httpJson(url, headers = {}) {
  const init = { method: 'GET', headers: { 'User-Agent': 'dsh-market-board', ...headers } }
  // 部分网络下单个请求会一直挂着：没有超时的话整块看板会永远「刷新中」。
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    init.signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  }
  try {
    const res = await fetch(url, init)
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      json = null
    }
    return { ok: res.ok, status: res.status, json, text }
  } catch (error) {
    const reason = String((error && error.cause && (error.cause.code || error.cause.message)) || (error && error.message) || '')
    if (!/CERT|SSL|VERIFY|UNABLE_TO|self.signed|issuer/i.test(reason)) {
      return { ok: false, status: 0, error: String((error && error.message) || error) }
    }
    try {
      const payload = JSON.stringify({ url, method: 'GET', headers: init.headers })
      const out = execFileSync(process.execPath, ['--use-system-ca', HTTP_HELPER, payload], {
        encoding: 'utf8',
        timeout: 30000,
        windowsHide: true,
        maxBuffer: 32 * 1024 * 1024,
      })
      const parsed = JSON.parse(String(out || '{}'))
      if (parsed.error) return { ok: false, status: 0, error: `证书回退失败：${parsed.error}` }
      let json = null
      try {
        json = parsed.body ? JSON.parse(parsed.body) : null
      } catch {
        json = null
      }
      return { ok: parsed.status >= 200 && parsed.status < 300, status: parsed.status, json, text: parsed.body }
    } catch (fallbackError) {
      return { ok: false, status: 0, error: String((fallbackError && fallbackError.message) || fallbackError) }
    }
  }
}

function ghHeaders(token) {
  const headers = { Accept: 'application/vnd.github+json' }
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

/**
 * 市场侧：条目是否已收录进上游仓库、详情页是否已上线。
 *
 * 不下载 plugins.json（22 MB，一小时一次刷新不现实），改问两个小请求：
 *  1. raw 上的条目文件 —— 存在即代表「已并入上游 main」，这是权威来源；
 *  2. 站点详情页 —— 存在即代表「已发布到官网」。
 * 两者都小（几 KB / HTML 头部），可放进 60 秒缓存里。
 */
async function fetchMarket(repo, upstream) {
  if (!repo) return null
  const [owner, name] = String(repo).split('/')
  if (!owner || !name) return null
  const bareRepo = `${owner}/${name}`
  const entryUrl = `https://raw.githubusercontent.com/${upstream}/main/data/plugins/${owner}__${name}.yml`
  const pageUrl = `https://awesome-dsh-plugin.com/p/${bareRepo}/`

  const [entryRes, pageRes] = await Promise.all([
    httpJson(entryUrl),
    httpJson(pageUrl),
  ])

  const entryOk = entryRes.ok && typeof entryRes.text === 'string' && entryRes.text.length > 0
  let category = ''
  let declaredTarball = ''
  if (entryOk) {
    const cat = entryRes.text.match(/^category:\s*(.+)$/m)
    if (cat) category = cat[1].trim().replace(/^["']|["']$/g, '')
    const tar = entryRes.text.match(/^tarball:\s*(.+)$/m)
    if (tar) declaredTarball = tar[1].trim().replace(/^["']|["']$/g, '')
  }

  return {
    ok: true,
    entry: entryOk,
    entryUrl,
    page: pageUrl,
    pageOk: pageRes.ok && pageRes.status === 200,
    category,
    tarball: declaredTarball,
    // 一句人话结论，客户端不必再推
    label: entryOk && pageRes.ok ? '已收录' : entryOk ? '已并入·站点未上线' : '未收录',
  }
}

/** npm 下载量（last-week）。404 说明这个包还没被统计到，按 0 处理。 */
async function fetchDownloads(packageName) {
  if (!packageName) return null
  const res = await httpJson(`https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(packageName)}`)
  if (!res.ok || !res.json) {
    if (res.status === 404) return { ok: true, week: 0, start: '', end: '' }
    return { ok: false, status: res.status, error: res.error || 'unavailable' }
  }
  return {
    ok: true,
    week: num(res.json.downloads),
    start: res.json.start || '',
    end: res.json.end || '',
  }
}

/** npm 侧：最新版本与 engines.dsh（顺带拿 7 天下载量）。 */
async function fetchNpm(packageName) {
  if (!packageName) return null
  const [res, downloads] = await Promise.all([
    httpJson(`https://registry.npmjs.org/${encodeURIComponent(packageName)}`),
    fetchDownloads(packageName),
  ])
  if (!res.ok || !res.json) return { ok: false, status: res.status, error: res.error || 'unavailable' }
  const latest = res.json['dist-tags'] && res.json['dist-tags'].latest
  const version = latest ? res.json.versions && res.json.versions[latest] : null
  return {
    ok: true,
    latest: latest || '',
    engines: (version && version.engines && version.engines.dsh) || '',
    publishedAt: (res.json.time && latest && res.json.time[latest]) || '',
    versions: Object.keys(res.json.versions || {}).length,
    downloads,
  }
}

/** 市场目录：npm 包 dsh-plugin-catalog 的 plugins.json（约 7MB，进程内缓存 10 分钟）。 */
const CATALOG_META_URL = 'https://registry.npmjs.org/dsh-plugin-catalog/latest'
const CATALOG_TTL_MS = 10 * 60_000
const CATALOG_TARBALL_TIMEOUT_MS = 45_000
/** 国内镜像同版本 tarball；与 npmjs 并发竞速，谁先回谁算数。 */
const CATALOG_MIRROR_URL = (version) => `https://registry.npmmirror.com/dsh-plugin-catalog/-/dsh-plugin-catalog-${version}.tgz`
const CATALOG_META_MIRROR_URL = 'https://registry.npmmirror.com/dsh-plugin-catalog/latest'
let catalogCache = null
let catalogInflight = null

const NUL = String.fromCharCode(0)

/** 从仓库 URL 里取 owner/repo（容忍末尾斜杠、.git、查询串、子路径）。 */
function repoFromUrl(url) {
  const text = String(url || '').trim()
  if (!text) return ''
  const clean = (part) => {
    let value = String(part || '').split('?')[0].split('#')[0]
    if (value.toLowerCase().endsWith('.git')) value = value.slice(0, -4)
    return value
  }
  try {
    const parsed = new URL(text)
    const parts = parsed.pathname.split('/').filter(Boolean)
    if (parts.length >= 2) return `${clean(parts[0])}/${clean(parts[1])}`
  } catch {
    /* 不是完整 URL：再按 github.com/owner/repo 提取 */
  }
  const marker = 'github.com/'
  const at = text.toLowerCase().indexOf(marker)
  if (at >= 0) {
    const parts = text.slice(at + marker.length).split('/').filter(Boolean)
    if (parts.length >= 2) return `${clean(parts[0])}/${clean(parts[1])}`
  }
  return ''
}

/** 从市场目录 plugins 数组里按 owner 过滤（trim + 大小写不敏感）。 */
export function selectOwnerPlugins(plugins, owner) {
  if (!Array.isArray(plugins)) return []
  const wanted = String(owner || '').trim().toLowerCase()
  if (!wanted) return []
  return plugins.filter((plugin) => {
    if (!plugin || typeof plugin !== 'object') return false
    return String(plugin.owner || '').trim().toLowerCase() === wanted
  })
}

/**
 * 手写最小 tar 解析：从 gzip 的 tarball 里取出 package/plugins.json 并解析。
 * 只认普通文件（typeflag '0' 或 NUL）；GNU longname / PAX 条目按 size 跳过即可。
 */
export function parseCatalogTar(buf) {
  try {
    if (buf == null) throw new Error('输入为空')
    let tar
    try {
      tar = gunzipSync(Buffer.isBuffer(buf) ? buf : Buffer.from(buf))
    } catch (error) {
      throw new Error(`解压 gzip 失败（${String((error && error.message) || error)}）`)
    }
    let offset = 0
    let payload = null
    while (offset + 512 <= tar.length) {
      const header = tar.subarray(offset, offset + 512)
      if (header.every((byte) => byte === 0)) break
      const rawName = header.subarray(0, 100).toString('utf8')
      const name = rawName.split(NUL)[0].replace(/^\.\//, '')
      const sizeText = header.subarray(124, 136).toString('ascii').split(NUL)[0].trim()
      const size = parseInt(sizeText || '0', 8)
      if (!Number.isFinite(size) || size < 0) throw new Error(`tar 头 size 非法（${name || '未知条目'}）`)
      const typeflag = String.fromCharCode(header[156] || 0)
      const dataStart = offset + 512
      if (name === 'package/plugins.json' && (typeflag === '0' || typeflag === NUL)) {
        if (dataStart + size > tar.length) throw new Error('package/plugins.json 数据被截断')
        payload = tar.subarray(dataStart, dataStart + size)
        break
      }
      offset = dataStart + Math.ceil(size / 512) * 512
    }
    if (!payload) throw new Error('未找到 package/plugins.json')
    try {
      return JSON.parse(payload.toString('utf8'))
    } catch (error) {
      throw new Error(`plugins.json 不是合法 JSON（${String((error && error.message) || error)}）`)
    }
  } catch (error) {
    const message = String((error && error.message) || error)
    if (message.startsWith('catalog tarball 解析失败：')) throw error
    throw new Error(`catalog tarball 解析失败：${message}`)
  }
}

/** 市场目录条目 → 旧 tracked 行的骨架（纯映射，供 owner 模式复用与单测）。 */
export function catalogEntryToTracked(entry) {
  const source = entry && typeof entry === 'object' ? entry : {}
  return {
    key: source.name ?? '',
    name: source.npm || source.name || '',
    repo: repoFromUrl(source.url),
    pr: null,
    catalog: {
      version: source.version || '',
      stars: source.stars,
      downloads: source.downloads,
      category: source.category || '',
      page: source.page || '',
      added: source.added || '',
      description: source.description || null,
    },
  }
}

/** 取市场目录 plugins.json：registry 元数据 → dist.tarball → 解 tar，成功后在进程内缓存 10 分钟。 */
async function fetchCatalog() {
  if (catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.data
  if (catalogInflight) return catalogInflight
  catalogInflight = (async () => {
    const fail = (message) => {
      throw new Error(`读取市场目录失败：${message}`)
    }
    let meta = await httpJson(CATALOG_META_URL, { Accept: 'application/json' })
    if (!meta || !meta.ok || !meta.json) meta = await httpJson(CATALOG_META_MIRROR_URL, { Accept: 'application/json' })
    if (!meta || !meta.ok || !meta.json) {
      fail(`目录元数据不可用（${meta && meta.status ? `HTTP ${meta.status}` : (meta && meta.error) || '无响应'}）`)
    }
    const tarball = meta.json && meta.json.dist && meta.json.dist.tarball
    if (!tarball || typeof tarball !== 'string') fail('目录元数据缺少 dist.tarball')
    // 7.7MB 的 tarball：npmjs 直连实测 ~17s、偶发超 30s；npmmirror ~1.5s。
    // 两个源并发竞速，第一个成功解析的直接采用，其余 abort。
    const version = String((meta.json && meta.json.version) || '').trim()
    const candidates = []
    if (version) candidates.push(CATALOG_MIRROR_URL(version))
    candidates.push(tarball)
    const ctrls = candidates.map(() => new AbortController())
    const timers = ctrls.map((ctrl) => setTimeout(() => { try { ctrl.abort() } catch {} }, CATALOG_TARBALL_TIMEOUT_MS))
    const attempts = candidates.map(async (url, i) => {
      let res
      try {
        res = await fetch(url, { headers: { 'User-Agent': 'dsh-market-board' }, signal: ctrls[i].signal })
      } catch (error) {
        const reason = error && (error.name === 'AbortError' || error.name === 'TimeoutError')
          ? `超时 ${CATALOG_TARBALL_TIMEOUT_MS / 1000} 秒`
          : String((error && error.message) || error)
        throw new Error(`${reason}（${url}）`)
      }
      if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : '无响应'}（${url}）`)
      const buf = Buffer.from(await res.arrayBuffer())
      return parseCatalogTar(buf)
    })
    let data
    try {
      data = await Promise.any(attempts)
    } catch (error) {
      const reasons = (error && error.errors ? error.errors : [error]).map((e) => String((e && e.message) || e))
      fail(`下载/解析目录 tarball 失败（${reasons.join('；')}）`)
    } finally {
      for (const t of timers) clearTimeout(t)
      for (const c of ctrls) { try { c.abort() } catch {} }
    }
    if (!data || typeof data !== 'object' || !Array.isArray(data.plugins)) {
      fail('目录 plugins.json 缺少 plugins 数组')
    }
    catalogCache = { at: Date.now(), data }
    return data
  })().finally(() => {
    catalogInflight = null
  })
  return catalogInflight
}

/** 从 403 响应里读出 GitHub 配额的恢复时间，给客户端一个能等的提示。 */
function rateLimitNote(res) {
  if (!res || res.status !== 403) return ''
  const reset = res.json && (res.json.documentation_url ? 0 : 0) // 占位：GitHub 的 reset 在 headers 里
  void reset
  return 'GitHub 匿名接口配额已耗尽（60 次/小时），请配置 githubToken 或稍后重试'
}

/** GitHub 仓库侧：存在性、创建时间、topics。 */
async function fetchRepo(repo, token) {
  if (!repo) return null
  const res = await httpJson(`https://api.github.com/repos/${repo}`, ghHeaders(token))
  if (!res.ok || !res.json) return { ok: false, status: res.status, error: rateLimitNote(res) || res.error || 'unavailable' }
  return {
    ok: true,
    createdAt: res.json.created_at || '',
    pushedAt: res.json.pushed_at || '',
    topics: Array.isArray(res.json.topics) ? res.json.topics : [],
    description: res.json.description || '',
    stars: num(res.json.stargazers_count),
    forks: num(res.json.forks_count),
  }
}

const GATE = 'Submission gate'
const CHECK = 'check'

/** GitHub PR 侧：状态 + 两个 check 的结论。 */
async function fetchPull(upstream, number, token) {
  if (!number) return null
  const headers = ghHeaders(token)
  const pr = await httpJson(`https://api.github.com/repos/${upstream}/pulls/${number}`, headers)
  if (!pr.ok || !pr.json) return { ok: false, status: pr.status, error: rateLimitNote(pr) || pr.error || 'unavailable' }
  const head = pr.json.head && pr.json.head.sha ? String(pr.json.head.sha) : ''
  const result = {
    ok: true,
    number,
    url: pr.json.html_url || '',
    state: pr.json.state || '',
    merged: pr.json.merged === true,
    mergedAt: pr.json.merged_at || '',
    mergeable: pr.json.mergeable,
    head,
    updatedAt: pr.json.updated_at || '',
    checks: {},
  }
  // 已合并的 PR 不需要再查 check-runs：结论已是历史，省一个请求的配额
  if (head && result.merged !== true) {
    const runs = await httpJson(`https://api.github.com/repos/${upstream}/commits/${head}/check-runs`, headers)
    if (runs.ok && runs.json && Array.isArray(runs.json.check_runs)) {
      for (const run of runs.json.check_runs) {
        const name = String(run.name || '')
        if (name === GATE || name === CHECK) {
          result.checks[name] = {
            status: run.status || '',
            conclusion: run.conclusion || '',
            startedAt: run.started_at || '',
            completedAt: run.completed_at || '',
          }
        }
      }
    }
  }
  return result
}

const allSuccess = (pull) => {
  if (!pull || !pull.ok) return false
  const gate = pull.checks[GATE]
  const check = pull.checks[CHECK]
  return !!gate && !!check && gate.conclusion === 'success' && check.conclusion === 'success'
}

const anyRunning = (pull) => {
  if (!pull || !pull.ok) return false
  return Object.values(pull.checks).some((item) => item.status === 'in_progress' || item.status === 'queued')
}

const anyFailed = (pull) => {
  if (!pull || !pull.ok) return false
  return Object.values(pull.checks).some((item) => item.conclusion === 'failure' || item.conclusion === 'timed_out')
}

/** 上架阶段（单一真相源，Client 只做展示）。 */
export function stageOf(entry) {
  const pull = entry.pull
  const market = entry.market
  // owner 模式：市场目录里已有条目、又没有 PR 可查时，直接算「已上架」。
  if (!entry.pr && market && market.ok && market.entry) return { id: 'listed', label: '已上架' }
  if (!entry.pr) return { id: 'not-submitted', label: '未提 PR' }
  if (!pull || !pull.ok) return { id: 'unavailable', label: 'PR 不可达' }
  if (pull.merged) return { id: 'merged', label: '已合并' }
  if (pull.state === 'closed') return { id: 'closed', label: '已关闭' }
  if (allSuccess(pull)) return { id: 'green', label: '双绿·等合并' }
  if (anyFailed(pull)) return { id: 'failed', label: 'CI 失败' }
  if (anyRunning(pull)) return { id: 'running', label: 'CI 进行中' }
  return { id: 'pending', label: '等待 CI' }
}

/** 把一条审计记录压成行里的 audit 摘要（旧 tracked 模式与新 owner 模式共用）。 */
function auditSummary(record) {
  if (!record) return null
  return {
    at: record.at,
    version: record.version || '',
    passed: num(record.passed),
    total: num(record.total),
    verdict: record.verdict === true,
    blockers: num(record.blockers),
    warns: num(record.warns),
  }
}

async function collect(config = {}, ownerArg = '') {
  const startedAt = Date.now()
  // 依次取：插件配置 → 环境变量。建议配一个「只读、无 scope」的专用 token，
  // 它只用于把匿名 60 次/小时的配额提到 5000，不具备任何写权限。
  const token = String(
    valueOf(config.githubToken) || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '',
  ).trim()
  const hasToken = token.length > 0
  const upstream = 'awesome-dsh-plugin/awesome-dsh-plugin'
  // 兼容旧白名单：只有非空的 config.tracked 才走 tracked 模式；否则按 owner 读市场目录。
  const tracked = Array.isArray(config.tracked) && config.tracked.length ? config.tracked : null
  const history = readAuditHistory(config)
  const effectiveOwner = String(ownerArg || valueOf(config.owner) || 'Qthinoyy').trim() || 'Qthinoyy'

  if (tracked) {
    const rows = await Promise.all(
      tracked.map(async (item) => {
        const [npm, repo, pull, market] = await Promise.all([
          fetchNpm(item.name),
          fetchRepo(item.repo, token),
          fetchPull(upstream, item.pr, token),
          fetchMarket(item.repo, upstream),
        ])
        const audit = [...history.records].reverse().find((record) => record.key === item.name || record.name === item.name) || null
        const entry = {
          key: item.key || item.name,
          name: item.name,
          repo: item.repo || '',
          pr: item.pr || null,
          npm,
          repoInfo: repo,
          pull,
          market,
          audit: auditSummary(audit),
        }
        entry.stage = stageOf(entry)
        return entry
      }),
    )

    return {
      ok: true,
      version: VERSION,
      generatedAt: new Date(startedAt).toISOString(),
      durationMs: Date.now() - startedAt,
      upstream,
      degraded: !hasToken, // 没配 token 就是降级模式
      credential: { configured: hasToken }, // 客户端据此显示提示条
      auditHistory: { file: history.file, records: history.records.length, error: history.error || '' },
      rows,
      owner: effectiveOwner,
      mode: 'tracked',
      catalogVersion: '',
      catalogUpdated: '',
    }
  }

  let catalog
  try {
    catalog = await fetchCatalog()
  } catch (error) {
    const message = String((error && error.message) || error)
    throw new Error(message.startsWith('读取市场目录失败：') ? message : `读取市场目录失败：${message}`)
  }
  const selected = selectOwnerPlugins(catalog.plugins, effectiveOwner)
  const rows = await Promise.all(
    selected.map(async (source) => {
      const mapped = catalogEntryToTracked(source)
      // 审计历史可能记的是 npm 包名，也可能记的是目录条目名：两个候选都查。
      const candidates = [
        ...new Set([source.npm || source.name, source.name].map((value) => (value == null ? '' : String(value).trim())).filter(Boolean)),
      ]
      const audit = [...history.records].reverse().find((record) => candidates.some((name) => record.key === name || record.name === name)) || null
      const npmName = source.npm && String(source.npm).trim() ? String(source.npm).trim() : ''
      const npm = npmName
        ? await fetchNpm(npmName)
        : { ok: true, latest: source.version || '', engines: '', downloads: { ok: true, week: source.downloads ?? 0 } }
      const entry = {
        key: mapped.key,
        name: mapped.name,
        repo: mapped.repo,
        pr: null,
        npm,
        repoInfo: { ok: true, stars: source.stars ?? 0, topics: [] },
        pull: null,
        market: {
          ok: true,
          entry: true,
          page: source.page || '',
          pageOk: null,
          category: source.category || '',
          label: '已收录',
        },
        catalog: mapped.catalog,
        audit: auditSummary(audit),
      }
      entry.stage = stageOf(entry)
      return entry
    }),
  )

  return {
    ok: true,
    version: VERSION,
    generatedAt: new Date(startedAt).toISOString(),
    durationMs: Date.now() - startedAt,
    upstream,
    degraded: !hasToken, // 没配 token 就是降级模式
    credential: { configured: hasToken }, // 客户端据此显示提示条
    auditHistory: { file: history.file, records: history.records.length, error: history.error || '' },
    rows,
    owner: effectiveOwner,
    mode: 'catalog',
    catalogVersion: catalog.version || catalog.name || catalog.updated || '',
    catalogUpdated: catalog.updated ?? '',
  }
}

function formatText(snapshot) {
  const lines = ['上架看板', `生成：${snapshot.generatedAt}（${snapshot.durationMs} ms）`, '']
  const head = ['插件', '版本', '下载7d', 'Stars', 'engines', '审计', '市场', 'PR', '阶段']
  const rows = snapshot.rows.map((row) => [
    row.key,
    (row.npm && row.npm.latest) || '—',
    row.npm && row.npm.downloads && row.npm.downloads.ok ? String(row.npm.downloads.week) : '—',
    row.repoInfo && row.repoInfo.ok ? String(row.repoInfo.stars) : '—',
    row.npm && row.npm.engines ? (row.npm.engines.length > 26 ? `${row.npm.engines.slice(0, 24)}…` : row.npm.engines) : '—',
    row.audit ? `${row.audit.passed}/${row.audit.total}${row.audit.verdict ? ' ✅' : ' ❌'}` : '—',
    row.market && row.market.ok ? (row.market.entry ? `✓ ${row.market.category || '已收录'}` : '未收录') : '—',
    row.pr ? `#${row.pr}` : '—',
    row.stage ? row.stage.label : '—',
  ])
  const widths = head.map((cell, index) => Math.max(...[cell, ...rows.map((line) => line[index])].map((text) => [...String(text)].length)))
  const paint = (cells) => cells.map((cell, index) => String(cell).padEnd(widths[index])).join('  ')
  lines.push(paint(head))
  lines.push(widths.map((width) => '-'.repeat(width)).join('  '))
  for (const row of rows) lines.push(paint(row))
  lines.push('')
  lines.push(`审计历史：${snapshot.auditHistory.file}（${snapshot.auditHistory.records} 条）`)
  lines.push('只读看板：数据来自 npm registry、GitHub API 与本机审计历史，不写入任何仓库。')
  return lines.join('\n')
}

export function apply(ctx, config = {}) {
  const provided = config && typeof config === 'object' ? config : {}
  const cfg = { ...DEFAULTS, ...provided }
  // 兼容旧版：DEFAULTS.tracked 仍保留（旧配置 / 兼容断言会读），但只有调用方
  // 显式传入非空 tracked 才走旧白名单；不写 tracked 时默认按 owner 读市场目录。
  if (!(Array.isArray(provided.tracked) && provided.tracked.length)) cfg.tracked = []
  // 缓存按 owner 区分（key = 小写 owner）；显式 tracked 模式单独用 'tracked'。
  const caches = new Map()
  // 预取市场目录（约 7.7MB）：插件加载后就在后台开始拉，首个页面请求不用干等下载。
  if (!(Array.isArray(cfg.tracked) && cfg.tracked.length)) {
    try { fetchCatalog().catch(() => {}) } catch {}
  }

  const snapshot = async (force = false, ownerArg = '') => {
    // 匿名 GitHub 配额只有 60 次/小时，一轮采集要 6~10 次请求：
    // 没配 token 时把缓存至少拉到 30 分钟，否则几分钟就把配额耗光。
    const hasTokenNow =
      String(valueOf(cfg.githubToken) || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim().length > 0
    const baseTtl = Math.max(10, Math.min(600, num(valueOf(cfg.cacheSeconds)) || 60)) * 1000
    const ttl = hasTokenNow ? baseTtl : Math.max(baseTtl, 30 * 60_000)
    const requestedOwner = String(ownerArg || '').trim()
    const effectiveOwner = String(requestedOwner || valueOf(cfg.owner) || 'Qthinoyy').trim() || 'Qthinoyy'
    const trackedMode = Array.isArray(cfg.tracked) && cfg.tracked.length > 0
    const cacheKey = trackedMode ? 'tracked' : effectiveOwner.toLowerCase()
    const cached = caches.get(cacheKey)
    if (!force && cached && Date.now() - cached.at < (cached.ttl || ttl)) return cached.value
    try {
      const value = await collect(cfg, requestedOwner)
      caches.set(cacheKey, { at: Date.now(), value })
      return value
    } catch (error) {
      log(`采集失败：${String((error && error.message) || error)}`)
      const failed = {
        ok: false,
        error: String((error && error.message) || error),
        rows: [],
        generatedAt: new Date().toISOString(),
        owner: effectiveOwner,
        mode: trackedMode ? 'tracked' : 'catalog',
      }
      // 失败也缓存 10 秒：连续点刷新不该每次都把整轮采集重跑一遍
      caches.set(cacheKey, { at: Date.now(), value: failed, ttl: 10_000 })
      return failed
    }
  }

  const route = (path, methods, handler) => () =>
    ctx.connection.fetch.register({ path, methods, requestBody: 'buffered', fetch: handler })

  ctx.effect(
    route(ROUTES.data, ['GET'], async (request) => {
      try {
        const url = new URL(String((request && request.url) || ''), 'http://localhost')
        const force = url.searchParams.get('refresh') === '1'
        const owner = url.searchParams.get('owner') || ''
        return jsonResponse(200, await snapshot(force, owner))
      } catch (error) {
        return jsonResponse(500, { ok: false, error: String((error && error.message) || error) })
      }
    }),
  )

  ctx.effect(
    ctx.tools.register({
      name: 'market_board',
      description:
        '上架看板（只读）：汇总各插件仓库的 npm 版本与 engines、最近一次审计结果、是否已被市场收录（上游条目 + 官网详情页）、PR 的 check 与 Submission gate 结论、当前上架阶段。数据来自 npm registry、GitHub API、上游条目文件与官网，以及本机审计历史，不写任何仓库。',
      parameters: {
        type: 'object',
        properties: {
          refresh: { type: 'boolean', description: 'true 时跳过 60 秒缓存，强制重新拉取' },
          format: { type: 'string', enum: ['text', 'json'], description: 'text（默认）给人看；json 给程序用' },
        },
        additionalProperties: false,
      },
      output: {
        schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
        render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
      },
      isConcurrencySafe: () => true,
      async execute(args = {}) {
        const data = await snapshot(args.refresh === true)
        if (args.format === 'json') return { text: JSON.stringify(data, null, 2) }
        if (!data.ok) return { text: `采集失败：${data.error}` }
        return { text: formatText(data) }
      },
    }),
  )

  log(`market-board ${VERSION} ready（${ROUTES.data}）`)
}
