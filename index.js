/**
 * @ouyangqiusheng/dsh-market-board — 上架看板（Host 侧）
 *
 * 只读：从 npm registry、GitHub API 与本机审计历史汇总每个插件的上架状态，
 * 由 `GET api/market-board.data` 与 `market_board` 工具暴露同一份数据。
 *
 * 不写任何东西、不需要额外账号：公开仓库用匿名 GitHub API（可选 token 提额度），
 * npm 走公共 registry，审计历史读 `%DSH_HOME%/plugin-audit/history.jsonl`。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'market-board'
export const inject = ['connection', 'tools']

const VERSION = '0.1.0'
const ROUTE = 'market-board'
const ROUTES = { data: `/api/${ROUTE}.data` }
const CACHE_MS = 60_000
const HTTP_HELPER = fileURLToPath(new URL('./lib/http.mjs', import.meta.url))

/** 默认追踪的插件（可在 config.tracked 覆盖）。 */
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
  githubToken: '',
  cacheSeconds: 60,
  auditHistory: '',
}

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
async function httpJson(url, headers = {}) {
  const init = { method: 'GET', headers: { 'User-Agent': 'dsh-market-board', ...headers } }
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

/** npm 侧：最新版本与 engines.dsh。 */
async function fetchNpm(packageName) {
  if (!packageName) return null
  const res = await httpJson(`https://registry.npmjs.org/${encodeURIComponent(packageName)}`)
  if (!res.ok || !res.json) return { ok: false, status: res.status, error: res.error || 'unavailable' }
  const latest = res.json['dist-tags'] && res.json['dist-tags'].latest
  const version = latest ? res.json.versions && res.json.versions[latest] : null
  return {
    ok: true,
    latest: latest || '',
    engines: (version && version.engines && version.engines.dsh) || '',
    publishedAt: (res.json.time && latest && res.json.time[latest]) || '',
    versions: Object.keys(res.json.versions || {}).length,
  }
}

/** GitHub 仓库侧：存在性、创建时间、topics。 */
async function fetchRepo(repo, token) {
  if (!repo) return null
  const res = await httpJson(`https://api.github.com/repos/${repo}`, ghHeaders(token))
  if (!res.ok || !res.json) return { ok: false, status: res.status, error: res.error || 'unavailable' }
  return {
    ok: true,
    createdAt: res.json.created_at || '',
    pushedAt: res.json.pushed_at || '',
    topics: Array.isArray(res.json.topics) ? res.json.topics : [],
    description: res.json.description || '',
  }
}

const GATE = 'Submission gate'
const CHECK = 'check'

/** GitHub PR 侧：状态 + 两个 check 的结论。 */
async function fetchPull(upstream, number, token) {
  if (!number) return null
  const headers = ghHeaders(token)
  const pr = await httpJson(`https://api.github.com/repos/${upstream}/pulls/${number}`, headers)
  if (!pr.ok || !pr.json) return { ok: false, status: pr.status, error: pr.error || 'unavailable' }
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
  if (head) {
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
  if (!entry.pr) return { id: 'not-submitted', label: '未提 PR' }
  if (!pull || !pull.ok) return { id: 'unavailable', label: 'PR 不可达' }
  if (pull.merged) return { id: 'merged', label: '已合并' }
  if (pull.state === 'closed') return { id: 'closed', label: '已关闭' }
  if (allSuccess(pull)) return { id: 'green', label: '双绿·等合并' }
  if (anyFailed(pull)) return { id: 'failed', label: 'CI 失败' }
  if (anyRunning(pull)) return { id: 'running', label: 'CI 进行中' }
  return { id: 'pending', label: '等待 CI' }
}

async function collect(config = {}) {
  const startedAt = Date.now()
  const token = String(config.githubToken || '').trim()
  const upstream = 'awesome-dsh-plugin/awesome-dsh-plugin'
  const tracked = Array.isArray(config.tracked) && config.tracked.length ? config.tracked : DEFAULT_TRACKED
  const history = readAuditHistory(config)

  const rows = await Promise.all(
    tracked.map(async (item) => {
      const [npm, repo, pull] = await Promise.all([
        fetchNpm(item.name),
        fetchRepo(item.repo, token),
        fetchPull(upstream, item.pr, token),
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
        audit: audit
          ? {
              at: audit.at,
              version: audit.version || '',
              passed: num(audit.passed),
              total: num(audit.total),
              verdict: audit.verdict === true,
              blockers: num(audit.blockers),
              warns: num(audit.warns),
            }
          : null,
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
    auditHistory: { file: history.file, records: history.records.length, error: history.error || '' },
    rows,
  }
}

function formatText(snapshot) {
  const lines = ['上架看板', `生成：${snapshot.generatedAt}（${snapshot.durationMs} ms）`, '']
  const head = ['插件', '版本', 'engines', '审计', 'PR', '阶段']
  const rows = snapshot.rows.map((row) => [
    row.key,
    (row.npm && row.npm.latest) || '—',
    row.npm && row.npm.engines ? (row.npm.engines.length > 26 ? `${row.npm.engines.slice(0, 24)}…` : row.npm.engines) : '—',
    row.audit ? `${row.audit.passed}/${row.audit.total}${row.audit.verdict ? ' ✅' : ' ❌'}` : '—',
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
  const cfg = { ...DEFAULTS, ...(config && typeof config === 'object' ? config : {}) }
  let cache = null

  const snapshot = async (force = false) => {
    const ttl = Math.max(10, Math.min(600, num(cfg.cacheSeconds) || 60)) * 1000
    if (!force && cache && Date.now() - cache.at < ttl) return cache.value
    try {
      const value = await collect(cfg)
      cache = { at: Date.now(), value }
      return value
    } catch (error) {
      log(`采集失败：${String((error && error.message) || error)}`)
      return { ok: false, error: String((error && error.message) || error), rows: [], generatedAt: new Date().toISOString() }
    }
  }

  const route = (path, methods, handler) => () =>
    ctx.connection.fetch.register({ path, methods, requestBody: 'buffered', fetch: handler })

  ctx.effect(
    route(ROUTES.data, ['GET'], async (request) => {
      try {
        const url = new URL(String((request && request.url) || ''), 'http://localhost')
        const force = url.searchParams.get('refresh') === '1'
        return jsonResponse(200, await snapshot(force))
      } catch (error) {
        return jsonResponse(500, { ok: false, error: String((error && error.message) || error) })
      }
    }),
  )

  ctx.effect(
    ctx.tools.register({
      name: 'market_board',
      description:
        '上架看板（只读）：汇总各插件仓库的 npm 版本与 engines、最近一次审计结果、PR 的 check 与 Submission gate 结论、当前上架阶段。数据来自 npm registry、GitHub API 和本机审计历史，不写任何仓库。',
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
