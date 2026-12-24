import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const handlers = {}
const settings = { serverUrl: 'http://hindsight:8888', bankPrefix: 'kettu' }
globalThis.kettu = {
  on(name, fn) { handlers[name] = fn },
  async call(name, ...args) {
    if (name === 'settings.get') return settings[args[0]]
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
const plugin = require('/root/kettu-hindsight-memory/plugin/sh.kettu/main.js')
const api = plugin.__test
const list = await fetch('http://hindsight:8888/v1/default/banks/kettu-test-p0/documents?tags=kettu%3Aactive&tags_match=all_strict&limit=1').then(r => r.json())
const id = list.items[0].id
const detail = await api.detailData({ bank: 'kettu-test-p0', id })
const status = await api.getStatus()
const ctx = handlers['memory.getSessionContext'] ? await handlers['memory.getSessionContext']({ scope: { layer: 'global' }, maxBytes: 4000 }) : null
console.log(JSON.stringify({ id, detail: { title: detail.title, fields: detail.fields, bodyLen: (detail.body||'').length }, status, ctx }, null, 2))
