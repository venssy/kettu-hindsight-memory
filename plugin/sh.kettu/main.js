// @ts-check
// Hindsight 记忆插件：Kettu memoryBackend（只读）+ 侧边栏浏览/搜索/详情。
// 沙盒里只有全局 kettu；上半是纯函数与取数，下半是事件接线。

const DEFAULT_PREFIX = 'kettu'
const ACTIVE_TAG = 'kettu:active'
const TRASH_TAG = 'kettu:trash'
const MARK_TAG = 'kettu'
const LIST_LIMIT = 100
const CONTEXT_ENTRIES = 8
const SEMANTIC_DOCS = 10
const MAX_TITLE = 80
const MAX_DESC = 200
const MAX_BODY = 8000
const DETAIL_BODY = 20000

const TIMEOUT_STATUS = 4000
const TIMEOUT_CONTEXT = 1200
const TIMEOUT_LIST = 4000
const TIMEOUT_RECALL = 3500
const TIMEOUT_GET = 4000

class HsError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

// ---------------------------------------------------------------------------
// 纯函数
// ---------------------------------------------------------------------------

/** @param {unknown} value @param {number} max */
function clip(value, max) {
  const text = typeof value === 'string' ? value : ''
  return text.length > max ? text.slice(0, max) : text
}

/** UTF-8 字节数；沙盒里没有 Buffer/TextEncoder。 */
function utf8Len(value) {
  const text = typeof value === 'string' ? value : ''
  let bytes = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) || 0
    bytes += code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4
  }
  return bytes
}

/** @param {unknown} value */
function firstLine(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  const line = text.split(/\r?\n/).find((part) => part.trim() !== '') || ''
  return line.trim()
}

/** @param {unknown} value */
function isoToMs(value) {
  if (typeof value !== 'string' || value === '') return 0
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : 0
}

/** @param {number} ms */
function formatTime(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return ''
  const d = new Date(ms)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** @param {unknown} value */
function slugOf(value) {
  const text = typeof value === 'string' ? value : ''
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
  return slug === '' ? 'x' : slug
}

/** cyrb53 的前 32 位，十六进制 8 位；用于 project/bot bank 去重。 */
function hash8(value) {
  const text = typeof value === 'string' ? value : ''
  let h1 = 0xdeadbeef ^ text.length
  let h2 = 0x41c6ce57 ^ text.length
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  return (h1 >>> 0).toString(16).padStart(8, '0')
}

/** @param {any} scope @param {string} prefix */
function scopeToBank(scope, prefix) {
  if (!scope || typeof scope !== 'object' || typeof scope.layer !== 'string') {
    throw new HsError('invalid_params', '缺少记忆作用域')
  }
  if (scope.layer === 'global') return `${prefix}-global`
  if (scope.layer === 'project' && typeof scope.projectKey === 'string' && scope.projectKey !== '') {
    return `${prefix}-project-${slugOf(scope.projectKey)}-${hash8(scope.projectKey)}`
  }
  if (scope.layer === 'bot' && typeof scope.botId === 'string' && scope.botId !== '') {
    return `${prefix}-bot-${slugOf(scope.botId)}-${hash8(scope.botId)}`
  }
  throw new HsError('invalid_params', '记忆作用域不完整')
}

/** @param {any} scope */
function scopeLabel(scope) {
  if (!scope || scope.layer === 'global') return '全局'
  if (scope.layer === 'project') return `项目 · ${scope.projectName || scope.projectKey || ''}`
  if (scope.layer === 'bot') return `机器人 · ${scope.botName || scope.botId || ''}`
  return '记忆'
}

/** @param {string} bank @param {string} prefix */
function isOwnBank(bank, prefix) {
  return (
    bank === `${prefix}-global` ||
    bank.startsWith(`${prefix}-project-`) ||
    bank.startsWith(`${prefix}-bot-`)
  )
}

/** @param {any} doc */
function isActiveDoc(doc) {
  const tags = Array.isArray(doc?.tags) ? doc.tags : []
  return tags.includes(ACTIVE_TAG) && !tags.includes(TRASH_TAG)
}

/** @param {any} doc @param {boolean} withBody */
function docToEntry(doc, withBody) {
  const meta = doc?.document_metadata && typeof doc.document_metadata === 'object' ? doc.document_metadata : {}
  const text = typeof doc?.original_text === 'string' ? doc.original_text : ''
  const title = clip(meta.kettu_title || firstLine(text) || '未命名记忆', MAX_TITLE)
  const description = clip(meta.kettu_description || clip(text.replace(/\s+/g, ' '), MAX_DESC), MAX_DESC)
  /** @type {any} */
  const entry = {
    id: String(doc?.id || ''),
    title,
    description,
    body: withBody ? clip(text, MAX_BODY) : '',
    createdAt: isoToMs(doc?.created_at),
    updatedAt: isoToMs(doc?.updated_at),
    readOnly: true,
  }
  if (meta.kettu_agentId || meta.kettu_sessionId) {
    entry.source = {
      agentId: typeof meta.kettu_agentId === 'string' ? meta.kettu_agentId : null,
      sessionId: typeof meta.kettu_sessionId === 'string' ? meta.kettu_sessionId : null,
    }
  }
  return entry
}

/** @param {Array<[string, unknown]>} pairs */
function queryString(pairs) {
  return pairs
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&')
}

/** @param {unknown} error */
function messageOf(error) {
  return error instanceof Error && error.message !== '' ? error.message : 'Hindsight 请求失败'
}

/** @param {unknown} error */
function codeOf(error) {
  return error instanceof HsError ? error.code : 'failed'
}

// ---------------------------------------------------------------------------
// 设置与 HTTP
// ---------------------------------------------------------------------------

async function serverUrl() {
  const raw = await kettu.call('settings.get', 'serverUrl')
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (value === '') throw new HsError('needs_setup', '请先在插件设置里填写 Hindsight 地址')
  if (!/^https?:\/\/\S+$/i.test(value)) throw new HsError('needs_setup', 'Hindsight 地址不是有效的 http(s) URL')
  return value.replace(/\/+$/, '')
}

async function apiToken() {
  const raw = await kettu.call('settings.secret', 'apiToken')
  return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : ''
}

async function bankPrefix() {
  const raw = await kettu.call('settings.get', 'bankPrefix')
  const value = typeof raw === 'string' && raw.trim() !== '' ? raw.trim().toLowerCase() : DEFAULT_PREFIX
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(value)) {
    throw new HsError('needs_setup', 'bank 前缀只能包含小写字母、数字和连字符')
  }
  return value
}

/**
 * 调 Hindsight HTTP API，返回解析后的 JSON。
 * @param {string} path
 * @param {{ method?: string, body?: unknown, timeoutMs?: number, allow404?: boolean }} [options]
 */
async function hs(path, options = {}) {
  const base = await serverUrl()
  const token = await apiToken()
  /** @type {Record<string, string>} */
  const headers = { accept: 'application/json' }
  if (token !== '') headers.authorization = `Bearer ${token}`
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  /** @type {any} */
  const init = {
    method: options.method || 'GET',
    headers,
    timeoutMs: options.timeoutMs || TIMEOUT_LIST,
  }
  if (options.body !== undefined) init.body = JSON.stringify(options.body)

  let response
  try {
    response = await kettu.call('network.fetch', base + path, init)
  } catch (error) {
    const reason = messageOf(error)
    if (/network\.custom|may reach|configured URL/i.test(reason)) {
      throw new HsError('needs_setup', '请先在插件设置里保存 Hindsight 地址')
    }
    if (/timeout|timed out|abort/i.test(reason)) throw new HsError('timeout', 'Hindsight 响应超时')
    if (/larger than \d+ KB/i.test(reason)) throw new HsError('invalid_response', 'Hindsight 响应超过读取上限')
    throw new HsError('failed', '连不上 Hindsight，检查地址和网络后重试')
  }

  if (response.status === 404 && options.allow404 === true) return null
  if (response.status === 401 || response.status === 403) {
    throw new HsError('auth_failed', 'Hindsight 认证失败，请检查 API 令牌')
  }
  if (response.status === 404) throw new HsError('not_found', 'Hindsight 上没有这条内容')
  if (response.status === 409) throw new HsError('duplicate', 'Hindsight 上已有相同记录')
  if (response.status === 429) throw new HsError('rate_limited', 'Hindsight 限流，稍后再试')
  if (response.status < 200 || response.status >= 300) {
    throw new HsError('failed', `Hindsight 返回 HTTP ${response.status}，稍后再试`)
  }
  try {
    return JSON.parse(response.body)
  } catch {
    throw new HsError('invalid_response', 'Hindsight 返回的内容看不懂')
  }
}

/** @param {string} bank @param {string} id */
async function readDocument(bank, id) {
  const doc = await hs(`/v1/default/banks/${encodeURIComponent(bank)}/documents/${encodeURIComponent(id)}`, {
    timeoutMs: TIMEOUT_GET,
    allow404: true,
  })
  if (!doc || !isActiveDoc(doc)) return null
  return doc
}

/** @param {string} bank @param {{ limit: number, offset: number, q?: string }} opts */
async function listDocuments(bank, opts) {
  const query = queryString([
    ['tags', ACTIVE_TAG],
    ['tags_match', 'all_strict'],
    ['time_field', 'updated_at'],
    ['limit', opts.limit],
    ['offset', opts.offset],
    ['q', opts.q || ''],
  ])
  const data = await hs(`/v1/default/banks/${encodeURIComponent(bank)}/documents?${query}`, {
    timeoutMs: TIMEOUT_LIST,
  })
  const items = Array.isArray(data?.items) ? data.items.filter(isActiveDoc) : []
  const total = Number.isFinite(data?.total) ? data.total : items.length
  return { items, total, hasMore: opts.offset + items.length < total }
}

/**
 * 语义检索：recall → 按 document_id 去重 → 取文档。
 * @param {string} bank @param {string} query @param {number} limit
 */
async function semanticList(bank, query, limit) {
  const recall = await hs(`/v1/default/banks/${encodeURIComponent(bank)}/memories/recall`, {
    method: 'POST',
    body: { query, budget: 'low', max_tokens: 2048, tags: [ACTIVE_TAG], tags_match: 'all_strict' },
    timeoutMs: TIMEOUT_RECALL,
  })
  const results = Array.isArray(recall?.results) ? recall.results : []
  /** @type {string[]} */
  const ids = []
  for (const item of results) {
    const id = typeof item?.document_id === 'string' ? item.document_id : ''
    if (id !== '' && !ids.includes(id)) ids.push(id)
    if (ids.length >= Math.min(limit, SEMANTIC_DOCS)) break
  }
  const docs = await Promise.all(ids.map((id) => readDocument(bank, id).catch(() => null)))
  const items = docs.filter((doc) => doc !== null).map((doc) => docToEntry(doc, false))
  return { items, hasMore: false, total: items.length, mode: 'semantic' }
}

// ---------------------------------------------------------------------------
// memory.* hooks
// ---------------------------------------------------------------------------

async function getStatus() {
  try {
    const [version, banks] = await Promise.all([
      hs('/version', { timeoutMs: TIMEOUT_STATUS }),
      hs('/v1/default/banks?' + queryString([['limit', 100]]), { timeoutMs: TIMEOUT_STATUS }),
    ])
    const prefix = await bankPrefix()
    /** @type {{ global: number, project: number, bot: number }} */
    const counts = { global: 0, project: 0, bot: 0 }
    const list = Array.isArray(banks?.banks) ? banks.banks : []
    for (const bank of list) {
      const id = typeof bank?.bank_id === 'string' ? bank.bank_id : ''
      const count = Number.isFinite(bank?.fact_count) ? bank.fact_count : 0
      if (id === `${prefix}-global`) counts.global += count
      else if (id.startsWith(`${prefix}-project-`)) counts.project += count
      else if (id.startsWith(`${prefix}-bot-`)) counts.bot += count
    }
    const total = counts.global + counts.project + counts.bot
    return {
      healthy: true,
      summary: `Hindsight ${version?.api_version || version?.version || ''} · ${total} 个记忆单元`,
      counts,
    }
  } catch (error) {
    return { healthy: false, summary: messageOf(error) }
  }
}

/** @param {any} payload */
async function getSessionContext(payload) {
  try {
    const prefix = await bankPrefix()
    const bank = scopeToBank(payload?.scope, prefix)
    const data = await hs(
      `/v1/default/banks/${encodeURIComponent(bank)}/documents?` +
        queryString([
          ['tags', ACTIVE_TAG],
          ['tags_match', 'all_strict'],
          ['time_field', 'updated_at'],
          ['limit', CONTEXT_ENTRIES],
        ]),
      { timeoutMs: TIMEOUT_CONTEXT },
    )
    const maxBytes = Number.isFinite(payload?.maxBytes) ? payload.maxBytes : 16000
    /** @type {any[]} */
    const entries = []
    let used = 0
    for (const doc of Array.isArray(data?.items) ? data.items : []) {
      if (!isActiveDoc(doc)) continue
      const entry = docToEntry(doc, false)
      const size = utf8Len(entry.title) + utf8Len(entry.description)
      if (used + size > maxBytes) break
      used += size
      entries.push({
        id: entry.id,
        title: entry.title,
        description: entry.description,
        updatedAt: entry.updatedAt,
      })
    }
    return { kind: 'entries', entries, total: entries.length }
  } catch {
    return { kind: 'entries', entries: [] }
  }
}

/** @param {any} payload */
async function list(payload) {
  const prefix = await bankPrefix()
  const bank = scopeToBank(payload?.scope, prefix)
  const offset = Number.isSafeInteger(payload?.offset) && payload.offset >= 0 ? payload.offset : 0
  const limit = Math.min(
    Number.isSafeInteger(payload?.limit) && payload.limit > 0 ? payload.limit : 20,
    LIST_LIMIT,
  )
  const query = typeof payload?.query === 'string' ? payload.query.trim().slice(0, 200) : ''
  if (query !== '') {
    try {
      return await semanticList(bank, query, limit)
    } catch {
      // recall 不可用时退回关键字扫描
    }
  }
  const result = await listDocuments(bank, { limit, offset, q: query })
  return {
    items: result.items.map((doc) => docToEntry(doc, false)),
    hasMore: result.hasMore,
    total: result.total,
    // 语义检索失败时这里就是关键字回退（mode 保留 keyword）
    mode: 'keyword',
  }
}

/** @param {any} payload */
async function get(payload) {
  const prefix = await bankPrefix()
  const bank = scopeToBank(payload?.scope, prefix)
  const id = typeof payload?.id === 'string' ? payload.id : ''
  if (id === '') throw new HsError('invalid_params', '缺少记忆 id')
  const doc = await readDocument(bank, id)
  return doc === null ? null : docToEntry(doc, true)
}

function readOnly() {
  return { ok: false, code: 'read_only', message: '当前版本只读；写入与回收站将在后续版本提供' }
}

// ---------------------------------------------------------------------------
// 视图
// ---------------------------------------------------------------------------

/** @param {any} context */
function viewScope(context) {
  const project = context && context.project
  if (project && typeof project.projectKey === 'string' && project.projectKey !== '') {
    return {
      layer: 'project',
      projectKey: project.projectKey,
      projectName: project.projectName || project.projectKey,
    }
  }
  return { layer: 'global' }
}

/** @param {any} entry @param {string} bank */
function rowOf(entry, bank) {
  return {
    id: entry.id,
    title: entry.title,
    subtitle: entry.description,
    icon: 'file',
    end: formatTime(entry.updatedAt),
    actions: [
      {
        id: 'open',
        label: '打开',
        open: { view: 'memory-detail', params: { bank, id: entry.id } },
      },
    ],
  }
}

/** @param {any} params @param {any} context */
async function homeData(params, context) {
  const prefix = await bankPrefix()
  const scope = viewScope(context)
  const bank = scopeToBank(scope, prefix)
  const query = clip(params?.q, 200).trim()
  /** @type {any[]} */
  let rows = []
  let error = ''
  try {
    const result = await list({ scope, query, offset: 0, limit: 20 })
    rows = result.items.map((entry) => rowOf(entry, bank))
  } catch (err) {
    error = messageOf(err)
  }
  /** @type {any[]} */
  const blocks = [
    {
      type: 'heading',
      level: 1,
      text: query === '' ? 'Hindsight 记忆' : clip(`搜索：${query}`, 200),
      description: scopeLabel(scope),
      icon: 'database',
    },
    {
      type: 'form',
      fields: [
        {
          type: 'text',
          key: 'q',
          label: '搜索记忆',
          placeholder: '例如：发布约定',
          required: false,
          maxLength: 200,
          value: query,
        },
      ],
      submit: { id: 'search', label: '搜索' },
    },
  ]
  if (error !== '') blocks.push({ type: 'notice', tone: 'danger', title: '读取失败', text: error })
  if (rows.length > 0) {
    blocks.push({ type: 'list', rows })
  } else if (error === '') {
    blocks.push({
      type: 'empty',
      title: query === '' ? '这个作用域还没有记忆' : '没找到相关记忆',
      description: query === '' ? '在 Hindsight 里写入后，这里会显示最近更新的条目。' : '换个关键词试试。',
    })
  }
  blocks.push({
    type: 'buttons',
    actions: [{ id: 'refresh', label: '刷新', icon: 'refresh' }],
  })
  return { blocks, scope: [clip(scopeLabel(scope), 80)] }
}

/** @param {any} params */
async function detailData(params) {
  const bank = clip(params?.bank, 200)
  const id = clip(params?.id, 128)
  if (bank === '' || id === '') {
    return { title: '记忆不存在', body: '这条记录已过期，请从列表重新打开。' }
  }
  const prefix = await bankPrefix()
  if (!isOwnBank(bank, prefix)) {
    return { title: '记忆不存在', body: '这条记录不属于当前 Hindsight 前缀。' }
  }
  let doc
  try {
    doc = await readDocument(bank, id)
  } catch (err) {
    return { title: '读不到这条记忆', body: messageOf(err) }
  }
  if (doc === null) {
    return { title: '记忆不存在', body: '这条记忆可能已删除或进入回收站。' }
  }
  const entry = docToEntry(doc, true)
  const meta = doc.document_metadata || {}
  /** @type {any[]} */
  const fields = [
    { label: '范围', value: bank, mono: true },
    { label: '创建', value: formatTime(entry.createdAt) },
    { label: '更新', value: formatTime(entry.updatedAt) },
  ]
  if (entry.source?.agentId) fields.push({ label: 'Agent', value: clip(entry.source.agentId, 500) })
  if (entry.source?.sessionId) fields.push({ label: '会话', value: clip(entry.source.sessionId, 500) })
  if (Array.isArray(doc.tags) && doc.tags.length > 0) {
    fields.push({ label: '标签', value: clip(doc.tags.join(', '), 500) })
  }
  /** @type {any} */
  const out = {
    title: entry.title,
    subtitle: entry.description,
    icon: 'file',
    fields,
    body: clip(entry.body, DETAIL_BODY),
  }
  const badges = []
  if (meta.kettu_title) badges.push({ text: 'Hindsight', tone: 'info' })
  if (badges.length > 0) out.badges = badges
  return out
}

// ---------------------------------------------------------------------------
// 事件接线
// ---------------------------------------------------------------------------

kettu.on('memory.getStatus', getStatus)
kettu.on('memory.getSessionContext', getSessionContext)
kettu.on('memory.list', list)
kettu.on('memory.get', get)
kettu.on('memory.create', async () => readOnly())
kettu.on('memory.update', async () => readOnly())
kettu.on('memory.delete', async () => ({ ok: false, code: 'read_only', message: readOnly().message }))

kettu.on('view.data', async ({ view, params, context }) => {
  if (view === 'home') return homeData(params, context)
  if (view === 'memory-detail') return detailData(params)
  return undefined
})

kettu.on('view.action', async ({ action, values }) => {
  if (action === 'search') {
    const q = clip(values?.q, 200).trim()
    return { open: { view: 'home', params: q === '' ? {} : { q } } }
  }
  if (action === 'refresh') {
    await kettu.call('views.refresh', { view: 'home' })
    return undefined
  }
  return { error: `没有这个动作 ${action}` }
})

kettu.on('settings.changed', async () => {
  try {
    await kettu.call('views.refresh')
  } catch {
    // 设置变更时视图可能不在屏幕上
  }
})

// ---------------------------------------------------------------------------
// 测试导出（Kettu 忽略额外导出）
// ---------------------------------------------------------------------------

module.exports = {
  __test: {
    HsError,
    clip,
    firstLine,
    isoToMs,
    utf8Len,
    formatTime,
    slugOf,
    hash8,
    scopeToBank,
    scopeLabel,
    isOwnBank,
    isActiveDoc,
    docToEntry,
    queryString,
    getStatus,
    getSessionContext,
    list,
    get,
    homeData,
    detailData,
    readOnly,
  },
}
