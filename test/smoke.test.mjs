import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

import { DEFAULTS, stageOf } from '../index.js'

// 命名空间导入：降级用例既要用 apply()，也要断言「导出了 Config」
import * as mod from '../index.js'

const { apply } = mod

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

const pull = (over = {}) => ({
  ok: true,
  number: 1,
  url: 'https://example.invalid/pr/1',
  state: 'open',
  merged: false,
  checks: {
    check: { status: 'completed', conclusion: 'success' },
    'Submission gate': { status: 'completed', conclusion: 'success' },
  },
  ...over,
})

test('package.json 具备上架必需字段', () => {
  assert.equal(pkg.name, '@ouyangqiusheng/dsh-market-board')
  assert.equal(pkg.private, undefined, 'private 会阻止 npm 发布')
  assert.ok(pkg.dsh && pkg.dsh.bundle && pkg.dsh.bundle.patch)
  assert.ok(pkg.dsh.client && Array.isArray(pkg.dsh.client.inject))
  assert.ok(pkg.engines && pkg.engines.dsh, '缺少 engines.dsh')
  assert.ok(pkg.repository && pkg.repository.url.includes('github.com'))
})

test('patch 与 client 的包名一致', () => {
  assert.ok(patch.includes(pkg.name), 'cordis.patch.yml 的 name 与包名不一致')
  assert.ok(client.includes(pkg.name), 'client.js 的模块 id 与包名不一致')
})

test('files 白名单里的路径都存在', () => {
  const required = [
    'index.js', 'client.js', 'cordis.patch.yml', 'locale/en.json', 'locale/zh.json',
    'docs/DETAIL.md', 'docs/preview.svg', 'assets/icon-180.png', 'assets/screenshot-1.png',
    'screenshots.json', 'icon.svg', 'README.md', 'CHANGELOG.md', 'LICENSE', 'test/smoke.test.mjs',
  ]
  for (const rel of required) assert.ok(existsSync(new URL(`../${rel}`, import.meta.url)), `缺少 ${rel}`)
})

test('阶段判定覆盖所有分支', () => {
  assert.equal(stageOf({ pr: null }).id, 'not-submitted')
  assert.equal(stageOf({ pr: 1, pull: { ok: false } }).id, 'unavailable')
  assert.equal(stageOf({ pr: 1, pull: pull({ merged: true }) }).id, 'merged')
  assert.equal(stageOf({ pr: 1, pull: pull({ state: 'closed' }) }).id, 'closed')
  assert.equal(stageOf({ pr: 1, pull: pull() }).id, 'green')

  const failed = pull()
  failed.checks.check.conclusion = 'failure'
  assert.equal(stageOf({ pr: 1, pull: failed }).id, 'failed')

  const running = pull()
  running.checks.check.status = 'in_progress'
  running.checks.check.conclusion = ''
  assert.equal(stageOf({ pr: 1, pull: running }).id, 'running')

  const pending = pull()
  pending.checks = {}
  assert.equal(stageOf({ pr: 1, pull: pending }).id, 'pending')
})

test('默认追踪列表结构合法', () => {
  assert.ok(Array.isArray(DEFAULTS.tracked) && DEFAULTS.tracked.length > 0)
  for (const item of DEFAULTS.tracked) {
    assert.ok(item.key && item.name && item.repo, '每项需要 key / name / repo')
    assert.ok(item.pr === null || Number.isInteger(item.pr), 'pr 必须是 null 或整数')
  }
})

test('locale 提供中英标题与详情文档', () => {
  for (const lang of ['en', 'zh']) {
    const meta = JSON.parse(readFileSync(new URL(`../locale/${lang}.json`, import.meta.url), 'utf8')).meta
    assert.ok(meta.title && meta.title.trim())
    assert.ok(meta.description && meta.description.length > 60)
    assert.ok(existsSync(new URL(`../${meta.detail}`, import.meta.url)))
  }
})

test('只读：Host 不引入写文件/子进程写操作', () => {
  const host = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  for (const banned of ['writeFileSync', 'appendFileSync', 'mkdirSync', 'unlinkSync', 'git push', 'npm publish']) {
    assert.ok(!host.includes(banned), `Host 不应出现写操作：${banned}`)
  }
})

// ---------------------------------------------------------------------------
// 降级行为：没配 GitHub token 时应自动降级（客户端据此显示提示条）
// ---------------------------------------------------------------------------

/**
 * 追踪一个「空占位」条目：name / repo / pr 全为空。
 * collect() 里 fetchNpm / fetchRepo / fetchPull / fetchMarket 都会在发请求前
 * 直接返回 null，所以整轮采集一次网络请求都不发 —— 这些用例只验证降级标志，
 * 不依赖真实 npm / GitHub 响应，也不需要打桩 fetch。
 */
const OFFLINE_TRACKED = [{ key: 'probe', name: '', repo: '', pr: null }]

/** 伪造最小 Host ctx：只提供 apply() 真正用到的注册面（route / tools / effect）。 */
function fakeCtx() {
  const routes = new Map()
  const tools = new Map()
  return {
    routes,
    tools,
    effect: (target) => (typeof target === 'function' ? target() : target),
    connection: { fetch: { register: (entry) => routes.set(entry.path, entry) } },
    tools: { register: (tool) => tools.set(tool.name, tool) },
  }
}

/** 走一遍真实路由 GET api/market-board.data，返回解析后的 JSON。 */
async function requestBoard(config) {
  const ctx = fakeCtx()
  apply(ctx, config)
  const entry = ctx.routes.get('/api/market-board.data')
  assert.ok(entry && typeof entry.fetch === 'function', '未注册 api/market-board.data 路由')
  const res = await entry.fetch({ url: 'http://localhost/api/market-board.data', method: 'GET' })
  assert.equal(res.status, 200)
  return res.json()
}

const TOKEN_ENVS = ['GITHUB_TOKEN', 'GH_TOKEN']

/**
 * 临时接管 token 环境变量：先清空再按 patch 设置，用例结束（含断言失败）后
 * 逐一恢复原值（原来是 undefined 就删掉），避免污染同一进程里的其它用例。
 */
async function withTokenEnv(patch, fn) {
  const saved = TOKEN_ENVS.map((key) => [key, process.env[key]])
  try {
    for (const key of TOKEN_ENVS) delete process.env[key]
    for (const [key, value] of Object.entries(patch || {})) process.env[key] = value
    return await fn()
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

test('未配置 token → 降级：degraded 为 true 且 credential.configured 为 false', async () => {
  await withTokenEnv({}, async () => {
    const data = await requestBoard({ githubToken: '', tracked: OFFLINE_TRACKED })
    assert.equal(data.degraded, true, '没配 token 时应该是降级模式')
    assert.ok(data.credential && typeof data.credential === 'object', '缺少 credential 字段（Host 侧降级契约未实现）')
    assert.equal(data.credential.configured, false, '没配 token 时 credential.configured 应为 false')
    assert.ok(Array.isArray(data.rows), '降级不应改变 rows 的行结构')
    assert.equal(data.rows.length, OFFLINE_TRACKED.length)
    assert.ok(data.rows[0].key && data.rows[0].stage, '每行仍应带 key / stage')
  })
})

test('配置了 token → 不降级：degraded 为 false 且 credential.configured 为 true', async () => {
  // 假 token 即可：OFFLINE_TRACKED 不会发出任何请求，这里只验证标志位
  const data = await requestBoard({ githubToken: 'x'.repeat(20), tracked: OFFLINE_TRACKED })
  assert.equal(data.degraded, false, '配了 token 就不是降级模式')
  assert.ok(data.credential && typeof data.credential === 'object', '缺少 credential 字段（Host 侧降级契约未实现）')
  assert.equal(data.credential.configured, true, '配了 token 时 credential.configured 应为 true')
  assert.ok(Array.isArray(data.rows))
})

test('环境变量 GITHUB_TOKEN 也能生效：配置留空时不降级', async () => {
  const before = process.env.GITHUB_TOKEN
  await withTokenEnv({ GITHUB_TOKEN: 'y'.repeat(20) }, async () => {
    assert.equal(process.env.GITHUB_TOKEN, 'y'.repeat(20), '前置：环境变量应已设置')
    const data = await requestBoard({ githubToken: '', tracked: OFFLINE_TRACKED })
    assert.equal(data.degraded, false, '仅有环境变量 token 时也不该降级')
    assert.equal(data.credential.configured, true)
  })
  // 用例结束必须清理 GITHUB_TOKEN，避免污染其它用例
  assert.equal(process.env.GITHUB_TOKEN, before, '用例结束必须还原 / 删除 GITHUB_TOKEN')
})

test('导出 Config schema：能校验 githubToken 与 cacheSeconds', () => {
  assert.ok(mod.Config, '缺少 Config 导出')
  // schemastery 的 schema 本身可调用（typeof 'function'），zod 的 schema 是对象且带 .parse；
  // 拿不准具体实现，只要求「存在且是 schema」，校验方式二选一。
  assert.ok(
    typeof mod.Config === 'function' || typeof mod.Config === 'object',
    'Config 应是 schemastery schema（可调用）或 zod schema（对象 + parse）',
  )
  const validate = typeof mod.Config.parse === 'function'
    ? (value) => mod.Config.parse(value)
    : (value) => mod.Config(value)
  // DSH 会把标记为 volatile 的字段（token 这类敏感项）包成 `{ get() }` 访问器，
  // 普通字段则原样返回，这里两种形状都兼容。
  const unwrap = (value) => (value && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value)
  const parsed = validate({ githubToken: 'abc', cacheSeconds: 60 })
  assert.ok(parsed && typeof parsed === 'object', 'Config 校验后应返回对象')
  assert.equal(unwrap(parsed.githubToken), 'abc')
  assert.equal(unwrap(parsed.cacheSeconds), 60)
})
