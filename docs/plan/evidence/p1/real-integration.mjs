import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const handlers = {}
globalThis.kettu = {
  on(name, fn) { handlers[name] = fn },
  async call(name, ...args) {
    if (name === 'settings.get') return args[0] === 'serverUrl' ? 'http://hindsight:8888' : args[0] === 'bankPrefix' ? 'p1test' : undefined
    if (name === 'settings.secret') return null
    if (name === 'views.refresh') return null
    if (name === 'network.fetch') {
      const [url, init] = args
      const res = await fetch(url, { method: init.method, headers: init.headers, body: init.body, signal: AbortSignal.timeout(init.timeoutMs || 20000) })
      return { status: res.status, headers: Object.fromEntries(res.headers), body: await res.text() }
    }
    throw new Error('unexpected ' + name)
  },
}
const api = require('/root/kettu-hindsight-memory/plugin/sh.kettu/main.js').__test
const scope = { layer: 'global' }
const list = await handlers['memory.list']({ scope, offset: 0, limit: 10 })
const search = await handlers['memory.list']({ scope, offset: 0, limit: 10, query: '发布' })
const first = await handlers['memory.get']({ scope, id: list.items[0].id })
const ctx = await handlers['memory.getSessionContext']({ scope, maxBytes: 4000 })
const home = await handlers['view.data']({ view: 'home', params: {}, context: {} })
const status = await handlers['memory.getStatus']()
console.log(JSON.stringify({
  list: { count: list.items.length, ids: list.items.map(x=>x.id), mode: list.mode, total: list.total },
  search: { count: search.items.length, ids: search.items.map(x=>x.id), mode: search.mode },
  get: { id: first.id, title: first.title, bodyLen: first.body.length },
  ctx: { count: ctx.entries.length, first: ctx.entries[0]?.title },
  home: { blocks: home.blocks.map(b=>b.type), rows: home.blocks.find(b=>b.type==='list')?.rows.length, scope: home.scope },
  status,
}, null, 2))
