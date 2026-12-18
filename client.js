/**
 * dsh-market-board — 上架看板（动态客户端模块，单文件，无构建）
 *
 * 挂载：`main` 槽 keyed（key = 'market-board'）→ Panel；
 *      `sidebar.panellist` 槽 list（id = 'market-board'）→ PanelIcon。
 *
 * 数据：只读 `GET api/market-board.data?owner=<owner>`（`&refresh=1` 跳缓存）。
 * 语言：`ctx.locale.register('marketBoard', { zh, en })`，所有可见文字走字典。
 * 主题：只用 `--dsw-alias-*` token；类名全部 `mbd-` 前缀。
 */
window.__ModuleLoader__.load({
  id: '@ouyangqiusheng/dsh-market-board',

  factory(require) {
    'use strict'

    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    const PANEL_ID = 'market-board'
    const SLOT_MAIN = 'main'
    const SLOT_SIDEBAR_LIST = 'sidebar.panellist'
    const PANEL_ORDER = 43
    const NS = 'marketBoard'
    const ROUTE = 'market-board'
    const CACHE_BUST = 'api/' + ROUTE + '.data'
    const OWNER_STORAGE_KEY = 'market-board.owner'
    const DEFAULT_OWNER = 'Qthinoyy'

    const zh = {
      'panel.title': '上架看板',
      'panel.subtitle': '只读 · 版本 / 审计 / PR 状态',
      'panel.loading': '正在拉取状态…',
      'panel.timeout': '请求超时（采集可能卡在网络请求上），稍后再试',
      'panel.failed': '状态拉取失败',
      'panel.empty': '还没有追踪任何插件',
      'panel.emptyOwner': '该 owner 下没有已上架插件',
      'panel.refresh': '刷新',
      'panel.refreshing': '刷新中…',
      'panel.updated': '更新于 {time}',
      'panel.auto': '每 60 秒自动刷新',
      'owner.label': 'owner',
      'owner.confirm': '确认',
      'owner.current': 'owner: {owner}',
      'panel.degraded': '未配置 GitHub token：匿名接口只有 60 次/小时，Stars 与 PR 可能显示不全。',
      'panel.degradedHow': '在「设置 → 插件 → 上架看板」里粘贴一个只读 token（Public repositories 只读、不需要任何权限）即可恢复完整数据。',
      'panel.footer': '数据来自 npm registry、GitHub API 与本机审计历史；只读，不写入任何仓库。',
      'col.plugin': '插件',
      'col.version': '版本',
      'col.downloads': '下载 7d',
      'col.stars': 'Stars',
      'col.engines': 'engines.dsh',
      'col.audit': '审计',
      'col.market': '市场',
      'market.listed': '已收录',
      'market.missing': '未收录',
      'col.pr': 'PR',
      'col.stage': '阶段',
      'audit.none': '未审计',
      'audit.pass': '{passed}/{total} 通过',
      'audit.fail': '{passed}/{total}（阻塞 {blockers}）',
      'stage.not-submitted': '未提 PR',
      'stage.unavailable': 'PR 不可达',
      'stage.merged': '已合并',
      'stage.closed': '已关闭',
      'stage.green': '双绿·等合并',
      'stage.failed': 'CI 失败',
      'stage.running': 'CI 进行中',
      'stage.pending': '等待 CI',
      'stage.listed': '已上架',
      'detail.npm': 'npm 未发布',
      'detail.repo': '仓库创建于 {time}',
      'detail.history': '审计历史：{count} 条',
    }

    const en = {
      'panel.title': 'Market board',
      'panel.subtitle': 'Read-only · version / audit / PR status',
      'panel.loading': 'Loading status…',
      'panel.timeout': 'Request timed out (collection is probably stuck on a network call); try again shortly.',
      'panel.failed': 'Failed to load status',
      'panel.empty': 'No plugins tracked',
      'panel.emptyOwner': 'No listed plugins under this owner',
      'panel.refresh': 'Refresh',
      'panel.refreshing': 'Refreshing…',
      'panel.updated': 'Updated {time}',
      'panel.auto': 'Auto refresh every 60s',
      'owner.label': 'owner',
      'owner.confirm': 'Confirm',
      'owner.current': 'owner: {owner}',
      'panel.degraded': 'No GitHub token configured: the anonymous API allows 60 requests/hour, so Stars and PR status may be incomplete.',
      'panel.degradedHow': 'Paste a read-only token in Settings → Plugins → Market Board (public repositories, no permissions needed) to restore full data.',
      'panel.footer': 'Data comes from the npm registry, the GitHub API and local audit history. Read-only; nothing is written.',
      'col.plugin': 'Plugin',
      'col.version': 'Version',
      'col.downloads': 'Downloads 7d',
      'col.stars': 'Stars',
      'col.engines': 'engines.dsh',
      'col.audit': 'Audit',
      'col.market': 'Market',
      'market.listed': 'listed',
      'market.missing': 'not listed',
      'col.pr': 'PR',
      'col.stage': 'Stage',
      'audit.none': 'not audited',
      'audit.pass': '{passed}/{total} passed',
      'audit.fail': '{passed}/{total} ({blockers} blocking)',
      'stage.not-submitted': 'No PR yet',
      'stage.unavailable': 'PR unreachable',
      'stage.merged': 'Merged',
      'stage.closed': 'Closed',
      'stage.green': 'Green · awaiting merge',
      'stage.failed': 'CI failed',
      'stage.running': 'CI running',
      'stage.pending': 'Awaiting CI',
      'stage.listed': 'Listed',
      'detail.npm': 'not published',
      'detail.repo': 'Repo created {time}',
      'detail.history': 'Audit history: {count}',
    }

    const localeState = { active: 'zh', service: null }

    const detectLanguage = () => {
      try {
        const lang = String((window.navigator && window.navigator.language) || 'zh')
        return lang.toLowerCase().startsWith('en') ? 'en' : 'zh'
      } catch {
        return 'zh'
      }
    }

    const normalizeLocale = (value) => {
      const text = String(value || '').toLowerCase()
      if (text.startsWith('en')) return 'en'
      if (text.startsWith('zh')) return 'zh'
      return ''
    }

    const syncLocale = () => {
      try {
        if (localeState.service && typeof localeState.service.getSnapshot === 'function') {
          const snapshot = localeState.service.getSnapshot()
          const active = normalizeLocale(snapshot && snapshot.locale)
          if (active) localeState.active = active
        }
      } catch {
        /* 保持当前语言 */
      }
    }

    const dict = () => (localeState.active === 'en' ? en : zh)

    const t = (key, params) => {
      const table = dict()
      let text = table[key] !== undefined ? table[key] : zh[key] !== undefined ? zh[key] : key
      if (params) {
        for (const [name, value] of Object.entries(params)) text = text.split(`{${name}}`).join(String(value))
      }
      return text
    }

    const formatTime = (iso) => {
      if (!iso) return '—'
      try {
        const date = new Date(iso)
        if (Number.isNaN(date.getTime())) return String(iso)
        const pad = (n) => String(n).padStart(2, '0')
        return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
      } catch {
        return String(iso)
      }
    }

    const readStoredOwner = () => {
      try {
        const raw = window.localStorage && typeof window.localStorage.getItem === 'function'
          ? window.localStorage.getItem(OWNER_STORAGE_KEY)
          : null
        const value = String(raw == null ? '' : raw).trim()
        return value || DEFAULT_OWNER
      } catch {
        return DEFAULT_OWNER
      }
    }

    const writeStoredOwner = (owner) => {
      try {
        if (window.localStorage && typeof window.localStorage.setItem === 'function') {
          window.localStorage.setItem(OWNER_STORAGE_KEY, owner)
        }
      } catch {
        /* 存储不可用时忽略 */
      }
    }

    const buildBoardUrl = (owner, force) => {
      const query = `?owner=${encodeURIComponent(owner)}`
      return force ? `${CACHE_BUST}${query}&refresh=1` : `${CACHE_BUST}${query}`
    }

    const stageText = (stage) => {
      const id = (stage && stage.id) || 'pending'
      const key = `stage.${id}`
      const text = t(key)
      if (text !== key) return text
      return stage && stage.label ? String(stage.label) : text
    }

    const stageTone = (id) => {
      if (id === 'merged') return 'ok'
      if (id === 'green') return 'ok'
      if (id === 'listed') return 'ok'
      if (id === 'failed') return 'bad'
      if (id === 'running') return 'busy'
      if (id === 'closed') return 'bad'
      return 'muted'
    }

    const styles = {
      root: {
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        padding: '16px',
        height: '100%',
        minHeight: 0,
        color: 'var(--dsw-alias-text-primary, #e8eefc)',
        fontSize: '13px',
      },
      header: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '12px' },
      title: { margin: 0, fontSize: '15px', fontWeight: 600 },
      subtitle: { color: 'var(--dsw-alias-text-secondary, #93a4c4)', fontSize: '12px' },
      actions: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', justifyContent: 'flex-end' },
      ownerForm: { display: 'flex', alignItems: 'center', gap: '6px' },
      ownerLabel: { color: 'var(--dsw-alias-text-secondary, #93a4c4)', fontSize: '12px' },
      ownerInput: {
        width: '120px',
        border: '1px solid var(--dsw-alias-border-default, #2c3a55)',
        background: 'var(--dsw-alias-surface-default, #111a2b)',
        color: 'inherit',
        borderRadius: '8px',
        padding: '4px 8px',
        fontSize: '12px',
        outline: 'none',
      },
      button: {
        border: '1px solid var(--dsw-alias-border-default, #2c3a55)',
        background: 'var(--dsw-alias-surface-raised, #182238)',
        color: 'inherit',
        borderRadius: '8px',
        padding: '4px 10px',
        cursor: 'pointer',
        fontSize: '12px',
      },
      meta: { color: 'var(--dsw-alias-text-secondary, #93a4c4)', fontSize: '11px', display: 'flex', gap: '12px' },
      tableWrap: { overflow: 'auto', border: '1px solid var(--dsw-alias-border-default, #2c3a55)', borderRadius: '10px', minHeight: 0 },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: '12px' },
      th: {
        textAlign: 'left',
        padding: '8px 10px',
        position: 'sticky',
        top: 0,
        background: 'var(--dsw-alias-surface-raised, #182238)',
        borderBottom: '1px solid var(--dsw-alias-border-default, #2c3a55)',
        fontWeight: 600,
        whiteSpace: 'nowrap',
      },
      td: { padding: '8px 10px', borderBottom: '1px solid var(--dsw-alias-border-subtle, #1f2a40)', verticalAlign: 'top' },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '11px', color: 'var(--dsw-alias-text-secondary, #93a4c4)' },
      badge: { display: 'inline-block', padding: '1px 8px', borderRadius: '999px', fontSize: '11px', border: '1px solid currentColor' },
      footer: { color: 'var(--dsw-alias-text-secondary, #93a4c4)', fontSize: '11px', lineHeight: 1.5 },
      degraded: {
        padding: '8px 10px',
        marginBottom: 8,
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-state-warn-primary, #d9a129)',
        background: 'color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d9a129) 12%, transparent)',
        color: 'var(--dsw-alias-label-primary, #eee)',
        fontSize: 12,
        lineHeight: 1.5,
      },
      degradedSub: {
        marginTop: 2,
        color: 'var(--dsw-alias-label-secondary, #9aa4b2)',
        fontSize: 11,
      },
    }

    const badgeColor = (tone) => {
      if (tone === 'ok') return 'var(--dsw-alias-text-success, #58d68d)'
      if (tone === 'bad') return 'var(--dsw-alias-text-danger, #ff7b8a)'
      if (tone === 'busy') return 'var(--dsw-alias-text-warning, #f5c451)'
      return 'var(--dsw-alias-text-secondary, #93a4c4)'
    }

    function Panel() {
      const [state, setState] = useState({ status: 'loading', data: null, error: '' })
      const initialOwnerRef = useRef(null)
      if (initialOwnerRef.current === null) initialOwnerRef.current = readStoredOwner()
      const [ownerInput, setOwnerInput] = useState(initialOwnerRef.current)
      const [owner, setOwner] = useState(initialOwnerRef.current)
      const effectiveOwnerRef = useRef(initialOwnerRef.current)
      const requestSeqRef = useRef(0)
      const inFlightRef = useRef(false)
      const timer = useRef(null)

      const load = useCallback(async (force, nextOwner) => {
        const requested = String(nextOwner == null ? effectiveOwnerRef.current : nextOwner).trim()
          || effectiveOwnerRef.current
          || DEFAULT_OWNER
        const seq = ++requestSeqRef.current
        inFlightRef.current = true
        try {
          setState((prev) => ({ ...prev, status: prev.data ? 'refreshing' : 'loading', error: '' }))
          const transport = window.__DSH_TRANSPORT__
          const doFetch = transport && typeof transport.fetch === 'function' ? (route, init) => transport.fetch(route, init) : (route, init) => window.fetch(route, init)
          const controller = typeof AbortController === 'function' ? new AbortController() : null
          const guard = controller ? setTimeout(() => controller.abort(), 45_000) : null
          let response
          try {
            response = await doFetch(buildBoardUrl(requested, force), {
              method: 'GET',
              headers: { accept: 'application/json' },
              credentials: 'same-origin',
              ...(controller ? { signal: controller.signal } : {}),
            })
          } finally {
            if (guard) clearTimeout(guard)
          }
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          const data = await response.json()
          if (seq !== requestSeqRef.current) return false
          syncLocale()
          const effective = data && data.owner != null && String(data.owner).trim()
            ? String(data.owner).trim()
            : requested
          effectiveOwnerRef.current = effective
          writeStoredOwner(effective)
          setOwner(effective)
          setOwnerInput(effective)
          setState({ status: 'ready', data, error: '' })
          return true
        } catch (error) {
          if (seq !== requestSeqRef.current) return false
          const message = error && error.name === 'AbortError'
            ? t('panel.timeout')
            : String((error && error.message) || error)
          setState((prev) => ({ ...prev, status: 'failed', error: message }))
          return false
        } finally {
          if (seq === requestSeqRef.current) inFlightRef.current = false
        }
      }, [])

      useEffect(() => {
        load(false, initialOwnerRef.current)
        timer.current = setInterval(() => {
          if (inFlightRef.current) return
          load(false)
        }, 60000)
        return () => {
          if (timer.current) clearInterval(timer.current)
        }
      }, [load])

      const submitOwner = () => {
        const typed = String(ownerInput == null ? '' : ownerInput).trim()
        const nextOwner = typed || effectiveOwnerRef.current || DEFAULT_OWNER
        setOwnerInput(nextOwner)
        load(false, nextOwner)
      }

      const data = state.data
      const rows = (data && Array.isArray(data.rows) && data.rows) || []
      const busy = state.status === 'loading' || state.status === 'refreshing'
      const failed = state.status === 'failed'
      const knownOwner = (value) => {
        const text = value == null ? '' : String(value).trim()
        return text || ''
      }
      const shownOwner = knownOwner(data && data.owner) || knownOwner(owner) || effectiveOwnerRef.current || DEFAULT_OWNER

      return h(
        'div',
        { style: styles.root, 'data-panel': PANEL_ID },
        h(
          'div',
          { style: styles.header },
          h(
            'div',
            null,
            h('h2', { style: styles.title }, t('panel.title')),
            h('div', { style: styles.subtitle }, t('panel.subtitle')),
          ),
          h(
            'div',
            { style: styles.actions },
            h(
              'form',
              {
                style: styles.ownerForm,
                onSubmit: (event) => {
                  if (event && typeof event.preventDefault === 'function') event.preventDefault()
                  submitOwner()
                },
              },
              h('label', { htmlFor: 'mbd-owner-input', style: styles.ownerLabel }, t('owner.label')),
              h('input', {
                id: 'mbd-owner-input',
                type: 'text',
                value: ownerInput,
                placeholder: DEFAULT_OWNER,
                autoComplete: 'off',
                spellCheck: false,
                'aria-label': t('owner.label'),
                style: styles.ownerInput,
                onChange: (event) => setOwnerInput(event && event.target ? event.target.value : ''),
                onKeyDown: (event) => {
                  if (event && event.key === 'Enter') {
                    if (typeof event.preventDefault === 'function') event.preventDefault()
                    submitOwner()
                  }
                },
              }),
              h(
                'button',
                {
                  type: 'submit',
                  style: styles.button,
                  onClick: (event) => {
                    if (event && typeof event.preventDefault === 'function') event.preventDefault()
                    submitOwner()
                  },
                  disabled: busy,
                  'data-action': 'owner-confirm',
                },
                t('owner.confirm'),
              ),
            ),
            h(
              'button',
              {
                type: 'button',
                style: styles.button,
                onClick: () => load(true),
                disabled: busy,
              },
              state.status === 'refreshing' ? t('panel.refreshing') : t('panel.refresh'),
            ),
          ),
        ),
        h(
          'div',
          { style: styles.meta },
          h('span', null, data ? t('panel.updated', { time: formatTime(data.generatedAt) }) : t('panel.loading')),
          h('span', null, t('owner.current', { owner: shownOwner })),
          h('span', null, t('panel.auto')),
        ),
        failed
          ? h('div', { style: { ...styles.footer, color: badgeColor('bad') } }, `${t('panel.failed')}：${state.error}`)
          : null,
        data && data.degraded
          ? h(
              'div',
              { style: styles.degraded },
              h('div', { style: { fontWeight: 600 } }, t('panel.degraded')),
              h('div', { style: styles.degradedSub }, t('panel.degradedHow')),
            )
          : null,
        !rows.length && !busy && !failed
          ? h('div', { style: styles.footer }, t('panel.emptyOwner'))
          : !rows.length && failed
            ? null
            : h(
              'div',
              { style: styles.tableWrap },
              h(
                'table',
                { style: styles.table },
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    h('th', { style: styles.th }, t('col.plugin')),
                    h('th', { style: styles.th }, t('col.version')),
                    h('th', { style: styles.th }, t('col.downloads')),
                    h('th', { style: styles.th }, t('col.stars')),
                    h('th', { style: styles.th }, t('col.engines')),
                    h('th', { style: styles.th }, t('col.audit')),
                    h('th', { style: styles.th }, t('col.market')),
                    h('th', { style: styles.th }, t('col.pr')),
                    h('th', { style: styles.th }, t('col.stage')),
                  ),
                ),
                h(
                  'tbody',
                  null,
                  rows.map((row) =>
                    h(
                      'tr',
                      { key: row.key },
                      h(
                        'td',
                        { style: styles.td },
                        h('div', { style: { fontWeight: 600 } }, row.key),
                        h('div', { style: styles.mono }, row.repo || '—'),
                      ),
                      h(
                        'td',
                        { style: styles.td },
                        h('div', null, (row.npm && row.npm.latest) || '—'),
                        h('div', { style: styles.mono }, row.npm && row.npm.publishedAt ? formatTime(row.npm.publishedAt) : ''),
                      ),
                      h(
                        'td',
                        { style: styles.td },
                        row.npm && row.npm.downloads && row.npm.downloads.ok
                          ? h('span', { style: { fontWeight: 600 } }, String(row.npm.downloads.week))
                          : h('span', { style: styles.mono }, '—'),
                      ),
                      h(
                        'td',
                        { style: styles.td },
                        row.repoInfo && row.repoInfo.ok
                          ? h('span', null, '★ ' + String(row.repoInfo.stars))
                          : h('span', { style: styles.mono }, '—'),
                      ),
                      h('td', { style: { ...styles.td, ...styles.mono, maxWidth: '220px' } }, (row.npm && row.npm.engines) || '—'),
                      h(
                        'td',
                        { style: styles.td },
                        row.audit
                          ? h(
                              'span',
                              { style: { color: badgeColor(row.audit.verdict ? 'ok' : 'bad') } },
                              row.audit.verdict
                                ? t('audit.pass', { passed: row.audit.passed, total: row.audit.total })
                                : t('audit.fail', { passed: row.audit.passed, total: row.audit.total, blockers: row.audit.blockers }),
                            )
                          : h('span', { style: styles.mono }, t('audit.none')),
                      ),
                      h(
                        'td',
                        { style: styles.td },
                        row.market && row.market.ok
                          ? h(
                              'div',
                              null,
                              h(
                                'a',
                                {
                                  href: row.market.page,
                                  target: '_blank',
                                  rel: 'noreferrer',
                                  style: {
                                    color: row.market.entry ? badgeColor('ok') : 'var(--dsw-alias-label-secondary, #9aa4b2)',
                                    textDecoration: 'none',
                                    fontWeight: 600,
                                  },
                                },
                                row.market.entry ? '✓ ' + t('market.listed') : t('market.missing'),
                              ),
                              h('div', { style: styles.mono }, row.market.category ? row.market.category : ''),
                            )
                          : h('span', { style: styles.mono }, '—'),
                      ),
                      h(
                        'td',
                        { style: styles.td },
                        row.pr
                          ? h(
                              'a',
                              {
                                href: (row.pull && row.pull.url) || `https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/${row.pr}`,
                                target: '_blank',
                                rel: 'noreferrer',
                                style: { color: 'var(--dsw-alias-text-link, #7fb0ff)' },
                              },
                              `#${row.pr}`,
                            )
                          : h('span', { style: styles.mono }, '—'),
                      ),
                      h(
                        'td',
                        { style: styles.td },
                        h(
                          'span',
                          { style: { ...styles.badge, color: badgeColor(row.stage && stageTone(row.stage.id)) } },
                          stageText(row.stage),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
        h(
          'div',
          { style: styles.footer },
          t('panel.footer'),
          data && data.auditHistory ? ` · ${t('detail.history', { count: data.auditHistory.records })}` : '',
        ),
      )
    }

    function PanelIcon() {
      return h(
        'svg',
        { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 3, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M3 9h18', stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M7 13.5h5M7 16.5h8', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
        h('circle', { cx: 18, cy: 13.5, r: 1.6, fill: 'currentColor' }),
      )
    }

    function apply(ctx) {
      const disposers = []
      const track = (disposer) => {
        if (typeof disposer === 'function') disposers.push(disposer)
        return disposer
      }

      const slots = ctx && ctx.slots
      let locale
      try {
        locale = ctx && ctx.locale
      } catch {
        locale = undefined
      }

      if (!slots || typeof slots.inject !== 'function' || typeof slots.register !== 'function') {
        return () => {}
      }

      if (locale && typeof locale.register === 'function') {
        try {
          localeState.service = typeof locale.getSnapshot === 'function' ? locale : null
          syncLocale()
          const register = () => locale.register(NS, { zh, en })
          if (typeof ctx.effect === 'function') track(ctx.effect(register))
          else track(register())
        } catch {
          /* 用内置字典 */
        }
      }

      try {
        track(slots.inject(SLOT_MAIN, () => slots.register({ name: SLOT_MAIN, key: PANEL_ID }, Panel)))
      } catch {
        /* 主槽不可用 */
      }

      try {
        track(
          slots.inject(SLOT_SIDEBAR_LIST, () =>
            slots.register(
              {
                name: SLOT_SIDEBAR_LIST,
                id: PANEL_ID,
                order: PANEL_ORDER,
                label: () => {
                  syncLocale()
                  return t('panel.title')
                },
              },
              PanelIcon,
            ),
          ),
        )
      } catch {
        /* 侧边栏槽不可用 */
      }

      return () => {
        for (const dispose of disposers.splice(0)) {
          try {
            dispose()
          } catch {
            /* ignore */
          }
        }
      }
    }

    return {
      inject: ['slots', 'locale'],
      apply,
      __internals: {
        PANEL_ID,
        NS,
        ROUTE,
        TEXT: { zh, en },
        localeState,
        syncLocale,
        detectLanguage,
        normalizeLocale,
        stageTone,
        stageText,
        OWNER_STORAGE_KEY,
        DEFAULT_OWNER,
        readStoredOwner,
        writeStoredOwner,
        buildBoardUrl,
      },
    }
  },
})
