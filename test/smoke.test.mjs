import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

import { DEFAULTS, stageOf } from '../index.js'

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
