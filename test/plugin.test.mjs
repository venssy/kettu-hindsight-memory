import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

/** @type {any} */
const handlers = {}
globalThis.kettu = {
  on(name, fn) {
    handlers[name] = fn
  },
  async call() {
    throw new Error('kettu mock not installed')
  },
}
const plugin = require('../plugin/sh.kettu/main.js')
const t = plugin.__test

function json(data, status = 200) {
  return { status, headers: {}, body: JSON.stringify(data) }
}

function mockKettu({ settings = {}, secret = '', fetchImpl } = {}) {
  const calls = []
  const kettu = {
    handlers,
    calls,
    on(name, fn) {
      handlers[name] = fn
    },
    async call(name, ...args) {
      calls.push({ name, args })
      if (name === 'settings.get') return settings[args[0]]
      if (name === 'settings.secret') return secret === '' ? null : secret
      if (name === 'network.fetch') return fetchImpl(args[0], args[1])
      if (name === 'views.refresh') return null
      throw new Error(`unexpected call ${name}`)
    },
  }
  globalThis.kettu = kettu
  return kettu
}

function baseSettings(extra = {}) {
  return { serverUrl: 'http://hs:8888', bankPrefix: 'kettu', ...extra }
}

function activeDoc(over = {}) {
  return {
    id: 'd1',
    bank_id: 'kettu-global',
    original_text: '发布约定：每周五发布\n第二行',
    created_at: '2026-12-24T01:00:00Z',
    updated_at: '2026-12-24T02:00:00Z',
    tags: ['kettu', 'kettu:active'],
    document_metadata: { kettu_title: '发布约定', kettu_description: '周五发布', kettu_agentId: 'a1' },
    ...over,
  }
}

test('scopeToBank 稳定且隔离 project/bot', () => {
  const p = { layer: 'project', projectKey: 'My Project', projectName: 'My Project' }
  const b1 = t.scopeToBank(p, 'kettu')
  const b2 = t.scopeToBank({ ...p }, 'kettu')
  assert.equal(b1, b2)
  assert.match(b1, /^kettu-project-my-project-[0-9a-f]{8}$/)
  assert.notEqual(b1, t.scopeToBank({ layer: 'project', projectKey: 'Other' }, 'kettu'))
  assert.equal(t.scopeToBank({ layer: 'global' }, 'x'), 'x-global')
  assert.match(t.scopeToBank({ layer: 'bot', botId: 'Bot A' }, 'x'), /^x-bot-bot-a-[0-9a-f]{8}$/)
  assert.throws(() => t.scopeToBank({ layer: 'project' }, 'x'), /作用域/)
})

test('docToEntry 映射字段、截断与来源', () => {
  const entry = t.docToEntry(activeDoc(), true)
  assert.equal(entry.id, 'd1')
  assert.equal(entry.title, '发布约定')
  assert.equal(entry.description, '周五发布')
  assert.equal(entry.body, '发布约定：每周五发布\n第二行')
  assert.equal(entry.readOnly, true)
  assert.equal(entry.source.agentId, 'a1')
  assert.equal(entry.createdAt, Date.parse('2026-12-24T01:00:00Z'))
  const long = t.docToEntry(activeDoc({ original_text: 'x'.repeat(9000), document_metadata: {} }), true)
  assert.equal(long.body.length, 8000)
  assert.equal(long.title.length, 80)
})

test('getStatus 汇总三层 bank 计数', async () => {
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async (url) => {
      if (url.endsWith('/version')) return json({ api_version: '1.4.1' })
      return json({
        banks: [
          { bank_id: 'kettu-global', fact_count: 2 },
          { bank_id: 'kettu-project-a', fact_count: 3 },
          { bank_id: 'kettu-project-b', fact_count: 4 },
          { bank_id: 'kettu-bot-x', fact_count: 1 },
          { bank_id: 'other', fact_count: 99 },
        ],
      })
    },
  })
  const status = await t.getStatus()
  assert.equal(status.healthy, true)
  assert.deepEqual(status.counts, { global: 2, project: 7, bot: 1 })
  assert.match(status.summary, /1\.4\.1/)
  assert.match(status.summary, /10 个记忆单元/)
})

test('list 无 query 使用活跃标签与分页', async () => {
  const mock = mockKettu({
    settings: baseSettings(),
    fetchImpl: async (url) => {
      assert.match(url, /\/documents\?/)
      assert.match(url, /tags=kettu%3Aactive/)
      assert.match(url, /tags_match=all_strict/)
      assert.match(url, /limit=5/)
      assert.match(url, /offset=10/)
      return json({ items: [activeDoc()], total: 12 })
    },
  })
  const result = await t.list({ scope: { layer: 'global' }, offset: 10, limit: 5 })
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].body, '')
  assert.equal(result.hasMore, true)
  assert.equal(result.total, 12)
  assert.ok(mock.calls.some((c) => c.name === 'network.fetch'))
})

test('list 有 query 走 recall 并按 document 去重', async () => {
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async (url) => {
      if (url.includes('/memories/recall')) {
        return json({ results: [{ document_id: 'd1' }, { document_id: 'd1' }, { document_id: 'd2' }] })
      }
      if (url.includes('/documents/d1')) return json(activeDoc())
      if (url.includes('/documents/d2')) return json(activeDoc({ id: 'd2', document_metadata: { kettu_title: '第二条' } }))
      throw new Error(`unexpected ${url}`)
    },
  })
  const result = await t.list({ scope: { layer: 'global' }, offset: 0, limit: 10, query: '发布' })
  assert.equal(result.mode, 'semantic')
  assert.deepEqual(result.items.map((x) => x.id), ['d1', 'd2'])
})

test('get 对回收站返回 null', async () => {
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async () =>
      json(activeDoc({ tags: ['kettu', 'kettu:trash'] })),
  })
  const entry = await t.get({ scope: { layer: 'global' }, id: 'd1' })
  assert.equal(entry, null)
})

test('getSessionContext 失败时 fail-open', async () => {
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async () => {
      throw new Error('timeout')
    },
  })
  const ctx = await t.getSessionContext({ scope: { layer: 'global' }, maxBytes: 1000 })
  assert.deepEqual(ctx, { kind: 'entries', entries: [] })
})

test('home 视图按项目作用域取数并生成行', async () => {
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async (url) => {
      assert.match(url, /kettu-project-/)
      return json({ items: [activeDoc()], total: 1 })
    },
  })
  const data = await t.homeData({}, {
    project: { projectKey: 'Demo', projectName: 'Demo' },
  })
  assert.deepEqual(data.scope, ['项目 · Demo'])
  const listBlock = data.blocks.find((b) => b.type === 'list')
  assert.equal(listBlock.rows[0].id, 'd1')
  assert.match(listBlock.rows[0].actions[0].open.params.bank, /^kettu-project-/)
})

test('view.action search 打开带 q 的 home', async () => {
  const mock = mockKettu({ settings: baseSettings(), fetchImpl: async () => json({}) })
  assert.equal(typeof mock.handlers['view.action'], 'function')
  const out = await mock.handlers['view.action']({ action: 'search', values: { q: '  发布  ' } })
  assert.deepEqual(out, { open: { view: 'home', params: { q: '发布' } } })
})

test('401 映射为 auth_failed', async () => {
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async () => ({ status: 401, headers: {}, body: '{}' }),
  })
  await assert.rejects(
    () => t.get({ scope: { layer: 'global' }, id: 'd1' }),
    (err) => err instanceof t.HsError && err.code === 'auth_failed',
  )
})

test('detailData 支持长 project bank，且拒绝非本前缀 bank', async () => {
  const prefix = 'a'.repeat(32)
  const projectKey = 'b'.repeat(30)
  const bank = t.scopeToBank({ layer: 'project', projectKey }, prefix)
  assert.ok(bank.length > 64)
  mockKettu({
    settings: { serverUrl: 'http://hs:8888', bankPrefix: prefix },
    fetchImpl: async (url) => {
      assert.ok(url.includes(encodeURIComponent(bank)))
      return json(activeDoc({ id: 'd1' }))
    },
  })
  const data = await t.detailData({ bank, id: 'd1' })
  assert.equal(data.title, '发布约定')
  assert.equal(data.fields[0].value, bank)
})

test('detailData 拒绝其他 bank', async () => {
  let called = false
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async () => {
      called = true
      return json(activeDoc())
    },
  })
  const data = await t.detailData({ bank: 'other-global', id: 'd1' })
  assert.equal(data.title, '记忆不存在')
  assert.equal(called, false)
})

test('heading 与 scope 不超过 Kettu 上限', async () => {
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async () => json({ items: [], total: 0 }),
  })
  const data = await t.homeData({ q: 'x'.repeat(200) }, {
    project: { projectKey: 'k', projectName: 'p'.repeat(200) },
  })
  const heading = data.blocks.find((b) => b.type === 'heading')
  assert.equal(heading.text.length, 200)
  assert.equal(data.scope[0].length, 80)
})

test('utf8Len 按 UTF-8 字节计数', () => {
  assert.equal(t.utf8Len('a中'), 4)
  assert.equal(t.utf8Len('😀'), 4)
})

test('只读写入返回 read_only', () => {
  const out = t.readOnly()
  assert.equal(out.ok, false)
  assert.equal(out.code, 'read_only')
})
