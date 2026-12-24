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
  const store = new Map()
  const kettu = {
    handlers,
    calls,
    store,
    on(name, fn) {
      handlers[name] = fn
    },
    async call(name, ...args) {
      calls.push({ name, args })
      if (name === 'settings.get') return settings[args[0]]
      if (name === 'settings.secret') return secret === '' ? null : secret
      if (name === 'network.fetch') return fetchImpl(args[0], args[1])
      if (name === 'views.refresh') return null
      if (name === 'storage.get') return store.has(args[0]) ? store.get(args[0]) : null
      if (name === 'storage.set') {
        store.set(args[0], args[1])
        return null
      }
      if (name === 'storage.delete') {
        store.delete(args[0])
        return null
      }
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
  assert.equal(entry.readOnly, false)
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

test('create 首次写入建 bank 并设置 chunks', async () => {
  const calls = []
  let retained = null
  mockKettu({
    settings: { serverUrl: 'http://hs:8888', bankPrefix: 't1' },
    fetchImpl: async (url, init = {}) => {
      const method = init.method || 'GET'
      calls.push(`${method} ${url}`)
      if (method === 'GET' && url.endsWith('/config')) return { status: 404, headers: {}, body: '{}' }
      if (method === 'PUT' && /\/banks\/t1-global$/.test(url)) return json({ bank_id: 't1-global' })
      if (method === 'PATCH' && url.endsWith('/config')) return json({})
      if (method === 'POST' && url.endsWith('/memories')) {
        const item = JSON.parse(init.body).items[0]
        retained = { id: item.document_id, content: item.content, metadata: item.metadata, tags: item.tags }
        return json({ success: true, items_count: 1, async: false })
      }
      if (method === 'GET' && url.includes('/documents/')) {
        const id = decodeURIComponent(url.split('/').pop())
        return json(activeDoc({ id, bank_id: 't1-global', original_text: retained.content, document_metadata: retained.metadata, tags: retained.tags }))
      }
      throw new Error(`unexpected ${method} ${url}`)
    },
  })
  const res = await t.createEntry({
    scope: { layer: 'global' },
    draft: { title: '新记忆', description: '描述', body: '正文' },
    source: { agentId: 'a1', sessionId: 's1' },
  })
  assert.equal(res.ok, true)
  assert.equal(res.entry.title, '新记忆')
  assert.equal(res.entry.body, '正文')
  assert.ok(calls.some((c) => c.startsWith('PUT ') && c.includes('/v1/default/banks/t1-global')))
  assert.ok(calls.some((c) => c.startsWith('PATCH ') && c.includes('/v1/default/banks/t1-global/config')))
  assert.ok(calls.some((c) => c.startsWith('POST ') && c.includes('/v1/default/banks/t1-global/memories')))
})

test('update 保留 id 与额外 tags', async () => {
  let retained = null
  mockKettu({
    settings: { serverUrl: 'http://hs:8888', bankPrefix: 't2' },
    fetchImpl: async (url, init = {}) => {
      const method = init.method || 'GET'
      if (method === 'GET' && url.includes('/documents/m1')) {
        return json(activeDoc({
          id: 'm1',
          bank_id: 't2-global',
          tags: retained ? retained.tags : ['kettu', 'kettu:active', 'layer:x'],
          original_text: retained ? retained.content : '旧正文',
          document_metadata: retained ? retained.metadata : { kettu_title: '旧标题' },
        }))
      }
      if (method === 'POST' && url.endsWith('/memories')) {
        const item = JSON.parse(init.body).items[0]
        retained = { tags: item.tags, content: item.content, metadata: item.metadata }
        return json({ success: true, items_count: 1, async: false })
      }
      throw new Error(`unexpected ${method} ${url}`)
    },
  })
  const res = await t.updateEntry({
    scope: { layer: 'global' },
    id: 'm1',
    draft: { title: '新标题', description: '新描述', body: '新正文' },
    source: { agentId: null, sessionId: 's1' },
  })
  assert.equal(res.ok, true)
  assert.equal(res.entry.id, 'm1')
  assert.equal(res.entry.title, '新标题')
  assert.equal(res.entry.body, '新正文')
  assert.ok(retained.tags.includes('layer:x'))
  assert.ok(retained.tags.includes('kettu:active'))
})

test('trash 批量失效并打回收站标签', async () => {
  const calls = []
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async (url, init = {}) => {
      const method = init.method || 'GET'
      calls.push(`${method} ${url}`)
      if (method === 'GET' && url.includes('/documents/d1')) return json(activeDoc())
      if (method === 'GET' && url.includes('/memories/list')) return json({ items: [{ id: 'u1' }, { id: 'u2' }], total: 2 })
      if (method === 'POST' && url.endsWith('/memories/invalidate')) return json({})
      if (method === 'PATCH' && url.includes('/documents/d1')) return json({ success: true })
      throw new Error(`unexpected ${method} ${url}`)
    },
  })
  const res = await t.trashEntry({ scope: { layer: 'global' }, id: 'd1' })
  assert.deepEqual(res, { ok: true, deleted: true })
  assert.ok(calls.some((c) => c.includes('/memories/invalidate')))
  assert.ok(calls.some((c) => c.includes('/documents/d1')))
})

test('restore 只恢复 kettu-trash 失效的 unit', async () => {
  const patched = []
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async (url, init = {}) => {
      const method = init.method || 'GET'
      if (method === 'GET' && url.includes('/documents/d1')) {
        return json(activeDoc({ tags: ['kettu', 'kettu:trash'] }))
      }
      if (method === 'GET' && url.includes('/memories/list')) {
        return json({
          items: [
            { id: 'u1', invalidation_reason: 'kettu-trash' },
            { id: 'u2', invalidation_reason: 'other' },
          ],
        })
      }
      if (method === 'PATCH' && url.includes('/memories/')) {
        patched.push(decodeURIComponent(url.split('/').pop()))
        return json({})
      }
      if (method === 'PATCH' && url.includes('/documents/d1')) return json({ success: true })
      throw new Error(`unexpected ${method} ${url}`)
    },
  })
  const res = await t.restoreEntry({ scope: { layer: 'global' }, id: 'd1' })
  assert.deepEqual(res, { ok: true, restored: true })
  assert.deepEqual(patched, ['u1'])
})

test('purge 删除 document', async () => {
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async (url, init = {}) => {
      assert.equal(init.method, 'DELETE')
      assert.match(url, /\/documents\/d1$/)
      return json({ success: true })
    },
  })
  const res = await t.purgeEntry({ scope: { layer: 'global' }, id: 'd1' })
  assert.deepEqual(res, { ok: true, purged: true })
})

test('create 校验标题与正文', async () => {
  let called = false
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async () => {
      called = true
      return json({})
    },
  })
  await assert.rejects(
    () => t.createEntry({ scope: { layer: 'global' }, draft: { title: '', body: '' } }),
    (err) => err instanceof t.HsError && err.code === 'invalid_params',
  )
  assert.equal(called, false)
})

test('trash 视图列出回收站条目', async () => {
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async (url) => {
      assert.match(url, /tags=kettu%3Atrash/)
      return json({ items: [activeDoc({ tags: ['kettu', 'kettu:trash'] })], total: 1 })
    },
  })
  const data = await t.trashData({}, {})
  const listBlock = data.blocks.find((b) => b.type === 'list')
  assert.equal(listBlock.rows.length, 1)
  assert.equal(listBlock.rows[0].badges[0].text, '回收站')
})


test('overview-card 显示三层计数', async () => {
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async (url) => {
      if (url.endsWith('/version')) return json({ api_version: '1.4.1' })
      return json({ banks: [{ bank_id: 'kettu-global', fact_count: 2 }, { bank_id: 'kettu-project-a', fact_count: 3 }] })
    },
  })
  const data = await t.overviewCardData()
  const stats = data.blocks.find((b) => b.type === 'stats')
  assert.deepEqual(stats.items.map((x) => x.value), [2, 3, 0])
  assert.equal(data.refreshSeconds, 60)
})

test('slot.search 跨 bank 返回可打开的结果', async () => {
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async (url) => {
      if (url.includes('/v1/default/banks?')) {
        return json({ banks: [{ bank_id: 'kettu-global' }, { bank_id: 'kettu-project-a' }, { bank_id: 'other' }] })
      }
      if (url.includes('kettu-global/documents')) return json({ items: [activeDoc({ id: 'g1' })], total: 1 })
      if (url.includes('kettu-project-a/documents')) {
        return json({ items: [activeDoc({ id: 'p1', document_metadata: { kettu_title: '项目记忆' } })], total: 1 })
      }
      throw new Error(`unexpected ${url}`)
    },
  })
  const rows = await t.slotSearch({ id: 'memory-search', query: '发布' })
  assert.equal(rows.length, 2)
  const project = rows.find((r) => r.open.params.bank === 'kettu-project-a')
  assert.equal(project.title, '项目记忆')
  assert.match(project.subtitle, /项目/)
  assert.ok(project.id.length <= 128)
})

test('slot.run 把消息文本存为草稿并打开表单', async () => {
  const mock = mockKettu({ settings: baseSettings(), fetchImpl: async () => json({}) })
  const out = await t.slotRun({ id: 'save-to-memory', text: '  第一行标题\n正文内容  ' })
  assert.match(out.open.view, /save-memory/)
  const draftId = out.open.params.draft
  const draft = mock.store.get(`draft:${draftId}`)
  assert.equal(draft.title, '第一行标题')
  assert.match(draft.body, /正文内容/)
  const form = await t.saveMemoryData({ draft: draftId })
  assert.equal(form.fields[0].value, '第一行标题')
  assert.equal(form.submit.id, 'save-draft')
})

test('回收站分页按钮', async () => {
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async () =>
      json({ items: Array.from({ length: 50 }, (_, i) => activeDoc({ id: `d${i}`, tags: ['kettu', 'kettu:trash'] })), total: 120 }),
  })
  const first = await t.trashData({}, {})
  const firstButtons = first.blocks.filter((b) => b.type === 'buttons').pop().actions.map((a) => a.id)
  assert.ok(firstButtons.includes('next'))
  assert.ok(!firstButtons.includes('prev'))
  const second = await t.trashData({ offset: '50' }, {})
  const secondButtons = second.blocks.filter((b) => b.type === 'buttons').pop().actions.map((a) => a.id)
  assert.ok(secondButtons.includes('prev'))
  assert.ok(secondButtons.includes('next'))
})


test('429 与超大响应映射', async () => {
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async () => ({ status: 429, headers: {}, body: '{}' }),
  })
  await assert.rejects(
    () => t.get({ scope: { layer: 'global' }, id: 'd1' }),
    (err) => err instanceof t.HsError && err.code === 'rate_limited',
  )
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async () => {
      throw new Error('response is larger than 256 KB')
    },
  })
  await assert.rejects(
    () => t.get({ scope: { layer: 'global' }, id: 'd1' }),
    (err) => err instanceof t.HsError && err.code === 'invalid_response',
  )
})

test('回收失败时回滚 unit', async () => {
  const revalidated = []
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async (url, init = {}) => {
      const method = init.method || 'GET'
      if (method === 'GET' && url.includes('/documents/d1')) return json(activeDoc())
      if (method === 'GET' && url.includes('/memories/list')) return json({ items: [{ id: 'u1' }, { id: 'u2' }] })
      if (method === 'POST' && url.includes('/memories/invalidate')) return json({})
      if (method === 'PATCH' && url.includes('/documents/d1')) throw new Error('patch failed')
      if (method === 'PATCH' && url.includes('/memories/')) {
        revalidated.push({ id: decodeURIComponent(url.split('/').pop()), body: JSON.parse(init.body) })
        return json({})
      }
      throw new Error(`unexpected ${method} ${url}`)
    },
  })
  await assert.rejects(
    () => t.trashEntry({ scope: { layer: 'global' }, id: 'd1' }),
    (err) => err instanceof t.HsError && err.code === 'failed',
  )
  assert.deepEqual(revalidated.map((x) => x.id), ['u1', 'u2'])
  assert.ok(revalidated.every((x) => x.body.state === 'valid'))
})

test('session context 缓存按 bank+maxBytes 分区', async () => {
  let calls = 0
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async () => {
      calls++
      return json({ items: [activeDoc()], total: 1 })
    },
  })
  const a = await t.getSessionContext({ scope: { layer: 'global' }, maxBytes: 1000 })
  const b = await t.getSessionContext({ scope: { layer: 'global' }, maxBytes: 1000 })
  assert.equal(a.entries.length, 1)
  assert.deepEqual(a, b)
  assert.equal(calls, 1)
  await t.getSessionContext({ scope: { layer: 'global' }, maxBytes: 2000 })
  assert.equal(calls, 2)
})


test('bank 尚未创建时列表为空', async () => {
  mockKettu({
    settings: baseSettings(),
    fetchImpl: async () => ({ status: 404, headers: {}, body: '{}' }),
  })
  const list = await t.list({ scope: { layer: 'global' }, offset: 0, limit: 10 })
  assert.deepEqual(list.items, [])
  assert.equal(list.total, 0)
  const trash = await t.trashData({}, {})
  const listBlock = trash.blocks.find((b) => b.type === 'list')
  assert.equal(listBlock, undefined)
})
