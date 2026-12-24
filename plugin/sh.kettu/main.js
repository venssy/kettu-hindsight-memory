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
const TRASH_REASON = 'kettu-trash'

const TIMEOUT_STATUS = 4000
const TIMEOUT_CONTEXT = 1200
const TIMEOUT_LIST = 4000
const TIMEOUT_RECALL = 3500
const TIMEOUT_GET = 4000
const TIMEOUT_WRITE = 5000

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
    readOnly: false,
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
async function readDocumentAny(bank, id) {
  return await hs(`/v1/default/banks/${encodeURIComponent(bank)}/documents/${encodeURIComponent(id)}`, {
    timeoutMs: TIMEOUT_GET,
    allow404: true,
  })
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
  let data
  try {
    data = await hs(`/v1/default/banks/${encodeURIComponent(bank)}/documents?${query}`, {
      timeoutMs: TIMEOUT_LIST,
    })
  } catch (error) {
    // bank 尚未创建（首次读取）视为空
    if (error instanceof HsError && error.code === 'not_found') return { items: [], total: 0, hasMore: false }
    throw error
  }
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

let contextCache = { key: '', at: 0, data: null }

/** @param {any} payload */
async function getSessionContext(payload) {
  try {
    const prefix = await bankPrefix()
    const bank = scopeToBank(payload?.scope, prefix)
    const maxBytes = Number.isFinite(payload?.maxBytes) ? payload.maxBytes : 16000
    const cacheKey = `${bank}\0${maxBytes}`
    if (contextCache.key === cacheKey && Date.now() - contextCache.at < 5000) return contextCache.data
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
    const out = { kind: 'entries', entries, total: entries.length }
    contextCache = { key: cacheKey, at: Date.now(), data: out }
    return out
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

// ---------------------------------------------------------------------------
// 写入与回收站
// ---------------------------------------------------------------------------

const ensuredBanks = new Set()

function newId() {
  return `kettu-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** 视图动作可显式传 bank；否则按 scope 计算。 */
async function bankForPayload(payload) {
  const prefix = await bankPrefix()
  const explicit = clip(payload?.bank, 200)
  if (explicit !== '' && isOwnBank(explicit, prefix)) return explicit
  return scopeToBank(payload?.scope, prefix)
}

/** @param {any} scope */
function bankNameOf(scope) {
  if (scope?.layer === 'project') return `Kettu · ${scope.projectName || scope.projectKey || '项目'}`
  if (scope?.layer === 'bot') return `Kettu · ${scope.botName || scope.botId || 'Bot'}`
  return 'Kettu · 全局'
}

/** 首次写入时建 bank，并设置 chunks 抽取模式；已存在则尊重原配置。 */
async function ensureBank(bank, name) {
  if (ensuredBanks.has(bank)) return
  const config = await hs(`/v1/default/banks/${encodeURIComponent(bank)}/config`, {
    timeoutMs: TIMEOUT_WRITE,
    allow404: true,
  })
  if (config === null) {
    await hs(`/v1/default/banks/${encodeURIComponent(bank)}`, {
      method: 'PUT',
      body: { name },
      timeoutMs: TIMEOUT_WRITE,
    })
    await hs(`/v1/default/banks/${encodeURIComponent(bank)}/config`, {
      method: 'PATCH',
      body: { updates: { retain_extraction_mode: 'chunks' } },
      timeoutMs: TIMEOUT_WRITE,
    })
  }
  ensuredBanks.add(bank)
}

/** @param {any} draft */
function validateDraft(draft) {
  const title = typeof draft?.title === 'string' ? draft.title.trim() : ''
  const description = typeof draft?.description === 'string' ? draft.description.trim() : ''
  const body = typeof draft?.body === 'string' ? draft.body : ''
  if (title === '') throw new HsError('invalid_params', '标题不能为空')
  if (title.length > MAX_TITLE) throw new HsError('invalid_params', `标题不能超过 ${MAX_TITLE} 字`)
  if (description.length > MAX_DESC) throw new HsError('invalid_params', `描述不能超过 ${MAX_DESC} 字`)
  if (body.trim() === '') throw new HsError('invalid_params', '正文不能为空')
  if (body.length > MAX_BODY) throw new HsError('invalid_params', `正文不能超过 ${MAX_BODY} 字`)
  return { title, description, body }
}

/** @param {string} title @param {string} description @param {any} source */
function metadataOf(title, description, source) {
  /** @type {Record<string, string>} */
  const meta = { kettu_title: title, kettu_description: description }
  if (typeof source?.agentId === 'string' && source.agentId !== '') {
    meta.kettu_agentId = clip(source.agentId, 200)
  }
  if (typeof source?.sessionId === 'string' && source.sessionId !== '') {
    meta.kettu_sessionId = clip(source.sessionId, 200)
  }
  return meta
}

async function retainDocument(bank, id, draft, tags, source) {
  await hs(`/v1/default/banks/${encodeURIComponent(bank)}/memories`, {
    method: 'POST',
    body: {
      async: false,
      items: [
        {
          content: draft.body,
          document_id: id,
          context: 'Kettu 记忆',
          metadata: metadataOf(draft.title, draft.description, source),
          tags,
          update_mode: 'replace',
        },
      ],
    },
    timeoutMs: TIMEOUT_WRITE,
  })
}

/** @param {any} payload */
async function createEntry(payload) {
  const bank = await bankForPayload(payload)
  const draft = validateDraft(payload?.draft)
  await ensureBank(bank, bankNameOf(payload?.scope))
  const id = newId()
  await retainDocument(bank, id, draft, [MARK_TAG, ACTIVE_TAG], payload?.source)
  const doc = await readDocument(bank, id)
  if (doc === null) throw new HsError('invalid_response', 'Hindsight 没有返回刚写入的记忆')
  return { ok: true, entry: docToEntry(doc, true) }
}

/** @param {any} payload */
async function updateEntry(payload) {
  const bank = await bankForPayload(payload)
  const id = typeof payload?.id === 'string' ? payload.id : ''
  if (id === '') throw new HsError('invalid_params', '缺少记忆 id')
  const existing = await readDocument(bank, id)
  if (existing === null) throw new HsError('not_found', '这条记忆不存在或已在回收站')
  const draft = validateDraft(payload?.draft)
  const tags = (Array.isArray(existing.tags) ? existing.tags : [])
    .filter((tag) => typeof tag === 'string' && tag !== TRASH_TAG)
  if (!tags.includes(MARK_TAG)) tags.push(MARK_TAG)
  if (!tags.includes(ACTIVE_TAG)) tags.push(ACTIVE_TAG)
  await retainDocument(bank, id, draft, tags, payload?.source)
  const doc = await readDocument(bank, id)
  if (doc === null) throw new HsError('invalid_response', 'Hindsight 没有返回更新后的记忆')
  return { ok: true, entry: docToEntry(doc, true) }
}

/** 分页列出某文档的 memory units；`state` 可选 valid/invalidated。 */
async function listUnits(bank, documentId, state) {
  /** @type {any[]} */
  const units = []
  let offset = 0
  while (offset < 5000) {
    const query = queryString([
      ['document_id', documentId],
      ['state', state || ''],
      ['limit', 1000],
      ['offset', offset],
    ])
    const data = await hs(
      `/v1/default/banks/${encodeURIComponent(bank)}/memories/list?${query}`,
      { timeoutMs: TIMEOUT_WRITE },
    )
    const items = Array.isArray(data?.items) ? data.items : []
    for (const item of items) {
      if (typeof item?.id === 'string') {
        units.push({ id: item.id, reason: item.invalidation_reason, state: item.state })
      }
    }
    if (items.length < 1000) break
    offset += items.length
  }
  return units
}

async function invalidateUnits(bank, ids) {
  for (let start = 0; start < ids.length; start += 1000) {
    const chunk = ids.slice(start, start + 1000)
    if (chunk.length === 0) continue
    await hs(`/v1/default/banks/${encodeURIComponent(bank)}/memories/invalidate`, {
      method: 'POST',
      body: { memory_ids: chunk, reason: TRASH_REASON },
      timeoutMs: TIMEOUT_WRITE,
    })
  }
}

async function revalidateUnits(bank, ids) {
  for (const id of ids) {
    try {
      await hs(`/v1/default/banks/${encodeURIComponent(bank)}/memories/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { state: 'valid' },
        timeoutMs: TIMEOUT_WRITE,
      })
    } catch {
      // 回滚尽力而为
    }
  }
}

/** @param {any} payload */
async function trashEntry(payload) {
  const bank = await bankForPayload(payload)
  const id = typeof payload?.id === 'string' ? payload.id : ''
  if (id === '') throw new HsError('invalid_params', '缺少记忆 id')
  const doc = await readDocumentAny(bank, id)
  if (doc === null) return { ok: true, deleted: false }
  if (!isActiveDoc(doc)) return { ok: true, deleted: true }
  const units = await listUnits(bank, id, null)
  const ids = units.map((unit) => unit.id)
  try {
    await invalidateUnits(bank, ids)
    await hs(`/v1/default/banks/${encodeURIComponent(bank)}/documents/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { remove_tags: [ACTIVE_TAG], add_tags: [TRASH_TAG] },
      timeoutMs: TIMEOUT_WRITE,
    })
  } catch (error) {
    await revalidateUnits(bank, ids)
    throw new HsError('failed', `移入回收站失败：${messageOf(error)}`)
  }
  return { ok: true, deleted: true }
}

/** @param {any} payload */
async function restoreEntry(payload) {
  const bank = await bankForPayload(payload)
  const id = typeof payload?.id === 'string' ? payload.id : ''
  if (id === '') throw new HsError('invalid_params', '缺少记忆 id')
  const doc = await readDocumentAny(bank, id)
  if (doc === null) throw new HsError('not_found', '这条记忆不存在')
  const tags = Array.isArray(doc.tags) ? doc.tags : []
  if (!tags.includes(TRASH_TAG)) return { ok: true, restored: false }
  const units = await listUnits(bank, id, 'invalidated')
  const ids = units.filter((unit) => unit.reason === TRASH_REASON).map((unit) => unit.id)
  await revalidateUnits(bank, ids)
  await hs(`/v1/default/banks/${encodeURIComponent(bank)}/documents/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: { remove_tags: [TRASH_TAG], add_tags: [ACTIVE_TAG] },
    timeoutMs: TIMEOUT_WRITE,
  })
  return { ok: true, restored: true }
}

/** @param {any} payload */
async function purgeEntry(payload) {
  const bank = await bankForPayload(payload)
  const id = typeof payload?.id === 'string' ? payload.id : ''
  if (id === '') throw new HsError('invalid_params', '缺少记忆 id')
  const result = await hs(
    `/v1/default/banks/${encodeURIComponent(bank)}/documents/${encodeURIComponent(id)}`,
    { method: 'DELETE', timeoutMs: TIMEOUT_WRITE, allow404: true },
  )
  return { ok: true, purged: result !== null }
}

/** @param {string} bank @param {{ limit: number, offset: number }} opts */
async function listTrashDocuments(bank, opts) {
  const query = queryString([
    ['tags', TRASH_TAG],
    ['tags_match', 'all_strict'],
    ['time_field', 'updated_at'],
    ['limit', opts.limit],
    ['offset', opts.offset],
  ])
  let data
  try {
    data = await hs(`/v1/default/banks/${encodeURIComponent(bank)}/documents?${query}`, {
      timeoutMs: TIMEOUT_LIST,
    })
  } catch (error) {
    if (error instanceof HsError && error.code === 'not_found') return { items: [], total: 0, hasMore: false }
    throw error
  }
  const items = Array.isArray(data?.items) ? data.items : []
  const total = Number.isFinite(data?.total) ? data.total : items.length
  return { items, total, hasMore: opts.offset + items.length < total }
}

// ---------------------------------------------------------------------------
// 插槽：全局搜索、消息存入、总览卡
// ---------------------------------------------------------------------------

async function storageGet(key) {
  try {
    return await kettu.call('storage.get', key)
  } catch {
    return null
  }
}

async function storageSet(key, value) {
  try {
    await kettu.call('storage.set', key, value)
  } catch {
    // storage 不可用时只影响草稿
  }
}

async function storageDelete(key) {
  try {
    await kettu.call('storage.delete', key)
  } catch {
    // ignore
  }
}

/** @param {string} bank @param {string} prefix */
function layerOfBank(bank, prefix) {
  if (bank === `${prefix}-global`) return '全局'
  if (bank.startsWith(`${prefix}-project-`)) return '项目'
  if (bank.startsWith(`${prefix}-bot-`)) return 'Bot'
  return '记忆'
}

function shortRef(bank, id) {
  return `${hash8(bank + '\0' + id)}${hash8(id + '\0' + bank)}`
}

/** 全局搜索：对所有本插件 bank 做子串检索，合并后按更新时间倒序。 */
async function searchAcrossBanks(query) {
  const prefix = await bankPrefix()
  const banksData = await hs(`/v1/default/banks?${queryString([['limit', 100]])}`, {
    timeoutMs: TIMEOUT_STATUS,
  })
  const banks = (Array.isArray(banksData?.banks) ? banksData.banks : [])
    .map((bank) => bank?.bank_id)
    .filter((id) => typeof id === 'string' && isOwnBank(id, prefix))
  const rows = await Promise.all(
    banks.map(async (bank) => {
      try {
        const data = await hs(
          `/v1/default/banks/${encodeURIComponent(bank)}/documents?` +
            queryString([
              ['tags', ACTIVE_TAG],
              ['tags_match', 'all_strict'],
              ['q', query],
              ['time_field', 'updated_at'],
              ['limit', 5],
            ]),
          { timeoutMs: 2000 },
        )
        return (Array.isArray(data?.items) ? data.items : [])
          .filter(isActiveDoc)
          .map((doc) => ({ bank, doc }))
      } catch {
        return []
      }
    }),
  )
  return rows
    .flat()
    .sort((a, b) => isoToMs(b.doc.updated_at) - isoToMs(a.doc.updated_at))
    .slice(0, 20)
}

async function slotSearch(request) {
  if (request?.id !== 'memory-search') return undefined
  const query = typeof request.query === 'string' ? request.query.trim().slice(0, 200) : ''
  if (query === '') return []
  const prefix = await bankPrefix()
  const found = await searchAcrossBanks(query)
  return found.map(({ bank, doc }) => {
    const entry = docToEntry(doc, false)
    return {
      id: shortRef(bank, entry.id),
      title: entry.title,
      subtitle: clip(`[${layerOfBank(bank, prefix)}] ${entry.description}`, 300),
      icon: 'file',
      open: { view: 'memory-detail', params: { bank, id: entry.id } },
    }
  })
}

function draftFromText(text) {
  const body = clip(text, MAX_BODY)
  return {
    title: clip(firstLine(text) || '消息存入', MAX_TITLE),
    description: clip(text.replace(/\s+/g, ' '), MAX_DESC),
    body,
  }
}

async function slotRun(request) {
  if (!request || request.id !== 'save-to-memory') return undefined
  const text = typeof request.text === 'string' ? request.text.trim() : ''
  if (text === '') return { error: '没有可保存的文字内容' }
  const id = newId()
  const draft = draftFromText(text)
  await storageSet(`draft:${id}`, draft)
  return { open: { view: 'save-memory', params: { draft: id } } }
}

/** @param {any} params */
async function saveMemoryData(params) {
  const draftId = clip(params?.draft, 64)
  const draft = (draftId !== '' && (await storageGet(`draft:${draftId}`))) || {}
  return {
    fields: [
      { type: 'text', key: 'title', label: '标题', value: clip(draft.title, MAX_TITLE), required: true, maxLength: MAX_TITLE },
      { type: 'text', key: 'description', label: '描述', value: clip(draft.description, MAX_DESC), maxLength: MAX_DESC },
      { type: 'text', key: 'body', label: '正文', value: clip(draft.body, MAX_BODY), required: true, maxLength: MAX_BODY, lines: 12 },
    ],
    submit: { id: 'save-draft', label: '保存', primary: true },
    actions: [{ id: 'cancel', label: '取消', open: { view: 'home' } }],
  }
}

async function overviewCardData() {
  const status = await getStatus()
  const counts = status.counts || { global: 0, project: 0, bot: 0 }
  /** @type {any[]} */
  const blocks = [
    {
      type: 'heading',
      level: 1,
      text: 'Hindsight 记忆',
      description: status.summary || '',
      icon: 'database',
    },
  ]
  if (!status.healthy) {
    blocks.push({ type: 'notice', tone: 'danger', title: 'Hindsight 未连接', text: status.summary || '检查插件设置' })
  } else {
    blocks.push({
      type: 'stats',
      items: [
        { label: '全局', value: counts.global || 0, icon: 'database' },
        { label: '项目', value: counts.project || 0, icon: 'folder' },
        { label: 'Bot', value: counts.bot || 0, icon: 'bot' },
      ],
    })
  }
  blocks.push({ type: 'buttons', actions: [{ id: 'open-home', label: '打开记忆', icon: 'database', open: { view: 'home' } }] })
  return { blocks, refreshSeconds: 60 }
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
      {
        id: 'edit',
        label: '编辑',
        icon: 'edit',
        open: { view: 'memory-edit', params: { bank, id: entry.id } },
      },
      {
        id: 'trash',
        label: '删除',
        icon: 'trash',
        destructive: true,
        confirm: '把这条记忆移入回收站？',
      },
    ],
  }
}

/** @param {'home' | 'trash'} current */
function tabsBlock(current) {
  return {
    type: 'buttons',
    actions: [
      { id: 'tab-home', label: '记忆', icon: 'database', open: { view: 'home' }, primary: current === 'home' },
      { id: 'tab-trash', label: '回收站', icon: 'trash', open: { view: 'trash' }, primary: current === 'trash' },
      { id: 'new', label: '新建', icon: 'plus' },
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
    tabsBlock('home'),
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
  const trash = params?.trash === '1'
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
    doc = trash ? await readDocumentAny(bank, id) : await readDocument(bank, id)
  } catch (err) {
    return { title: '读不到这条记忆', body: messageOf(err) }
  }
  if (doc === null) {
    return { title: '记忆不存在', body: '这条记忆可能已删除或进入回收站。' }
  }
  if (trash && !(Array.isArray(doc.tags) && doc.tags.includes(TRASH_TAG))) {
    return { title: '记忆不在回收站', body: '这条记忆可能已恢复或永久删除。' }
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
  if (trash) badges.push({ text: '回收站', tone: 'warning' })
  if (badges.length > 0) out.badges = badges
  if (trash) {
    out.actions = [
      { id: 'restore', label: '恢复', icon: 'refresh', primary: true },
      { id: 'purge', label: '永久清除', icon: 'trash', destructive: true, confirm: '永久删除这条记忆？此操作不可恢复。' },
    ]
  } else {
    out.actions = [
      { id: 'edit', label: '编辑', icon: 'edit', open: { view: 'memory-edit', params: { bank, id } } },
      { id: 'trash', label: '删除', icon: 'trash', destructive: true, confirm: '把这条记忆移入回收站？' },
    ]
  }
  return out
}

/** @param {any} params @param {any} context */
async function trashData(params, context) {
  const prefix = await bankPrefix()
  const scope = viewScope(context)
  const bank = scopeToBank(scope, prefix)
  const offset = Number.isSafeInteger(Number(params?.offset)) && Number(params.offset) > 0 ? Number(params.offset) : 0
  /** @type {any[]} */
  let rows = []
  let error = ''
  let total = 0
  let hasMore = false
  try {
    const result = await listTrashDocuments(bank, { limit: 50, offset })
    total = result.total
    hasMore = result.hasMore
    rows = result.items.map((doc) => {
      const entry = docToEntry(doc, false)
      return {
        id: entry.id,
        title: entry.title,
        subtitle: entry.description,
        icon: 'trash',
        end: formatTime(entry.updatedAt),
        badges: [{ text: '回收站', tone: 'warning' }],
        actions: [
          {
            id: 'open',
            label: '查看',
            open: { view: 'memory-detail', params: { bank, id: entry.id, trash: '1' } },
          },
          { id: 'restore', label: '恢复', icon: 'refresh', primary: true },
          {
            id: 'purge',
            label: '永久清除',
            icon: 'trash',
            destructive: true,
            confirm: '永久删除这条记忆？此操作不可恢复。',
          },
        ],
      }
    })
  } catch (err) {
    error = messageOf(err)
  }
  /** @type {any[]} */
  const blocks = [
    tabsBlock('trash'),
    {
      type: 'heading',
      level: 1,
      text: '回收站',
      description: `${scopeLabel(scope)} · ${total} 条`,
      icon: 'trash',
    },
  ]
  if (error !== '') blocks.push({ type: 'notice', tone: 'danger', title: '读取失败', text: error })
  if (rows.length > 0) blocks.push({ type: 'list', rows })
  else if (error === '') {
    blocks.push({ type: 'empty', title: '回收站是空的', description: '删除的记忆会先放到这里，可恢复或永久清除。' })
  }
  /** @type {any[]} */
  const actions = [{ id: 'refresh', label: '刷新', icon: 'refresh' }]
  if (offset > 0) {
    actions.push({ id: 'prev', label: '上一页', icon: 'chevron-left', open: { view: 'trash', params: { offset: Math.max(0, offset - 50) } } })
  }
  if (hasMore) {
    actions.push({ id: 'next', label: '下一页', icon: 'chevron-right', open: { view: 'trash', params: { offset: offset + 50 } } })
  }
  blocks.push({ type: 'buttons', actions })
  return { blocks, scope: [clip(scopeLabel(scope), 80)] }
}

/** @param {any} params */
async function editData(params) {
  const prefix = await bankPrefix()
  const bank = clip(params?.bank, 200)
  if (bank === '' || !isOwnBank(bank, prefix)) {
    throw new HsError('invalid_params', '记忆作用域无效')
  }
  const id = clip(params?.id, 128)
  /** @type {any} */
  let entry = { title: '', description: '', body: '' }
  if (id !== '') {
    const doc = await readDocument(bank, id)
    if (doc === null) throw new HsError('not_found', '这条记忆不存在或已在回收站')
    entry = docToEntry(doc, true)
  }
  return {
    fields: [
      { type: 'text', key: 'title', label: '标题', value: entry.title, required: true, maxLength: MAX_TITLE },
      { type: 'text', key: 'description', label: '描述', value: entry.description, maxLength: MAX_DESC },
      { type: 'text', key: 'body', label: '正文', value: entry.body, required: true, maxLength: MAX_BODY, lines: 12 },
    ],
    submit: { id: 'save', label: '保存', primary: true },
    actions: [{ id: 'cancel', label: '取消', open: { view: 'home' } }],
    scope: [bank],
  }
}

// ---------------------------------------------------------------------------
// 事件接线
// ---------------------------------------------------------------------------

kettu.on('memory.getStatus', getStatus)
kettu.on('memory.getSessionContext', getSessionContext)
kettu.on('memory.list', list)
kettu.on('memory.get', get)
async function writeHook(fn, payload) {
  try {
    return await fn(payload)
  } catch (error) {
    return { ok: false, code: codeOf(error), message: messageOf(error) }
  }
}

kettu.on('memory.create', (payload) => writeHook(createEntry, payload))
kettu.on('memory.update', (payload) => writeHook(updateEntry, payload))
kettu.on('memory.delete', (payload) => writeHook(trashEntry, payload))

kettu.on('view.data', async ({ view, params, context }) => {
  if (view === 'home') return homeData(params, context)
  if (view === 'trash') return trashData(params, context)
  if (view === 'memory-edit') return editData(params)
  if (view === 'save-memory') return saveMemoryData(params)
  if (view === 'overview-card') return overviewCardData()
  if (view === 'memory-detail') return detailData(params)
  return undefined
})

kettu.on('slot.search', slotSearch)
kettu.on('slot.run', slotRun)

function formText(values, key) {
  const value = values?.[key]
  return typeof value === 'string' ? value : ''
}

kettu.on('view.action', async ({ action, values, params, context, row }) => {
  try {
    if (action === 'search') {
      const q = clip(values?.q, 200).trim()
      return { open: { view: 'home', params: q === '' ? {} : { q } } }
    }
    if (action === 'refresh') {
      await kettu.call('views.refresh')
      return undefined
    }
    if (action === 'new') {
      const prefix = await bankPrefix()
      const bank = scopeToBank(viewScope(context), prefix)
      return { open: { view: 'memory-edit', params: { bank } } }
    }
    if (action === 'cancel') return { open: { view: 'home' } }
    if (action === 'save-draft') {
      const scope = viewScope(context)
      const prefix = await bankPrefix()
      const bank = scopeToBank(scope, prefix)
      const draft = {
        title: formText(values, 'title'),
        description: formText(values, 'description'),
        body: formText(values, 'body'),
      }
      const result = await createEntry({
        scope,
        bank,
        draft,
        source: { agentId: null, sessionId: context?.session?.id || null },
      })
      if (!result.ok) return { error: result.message }
      if (params?.draft) await storageDelete(`draft:${clip(params.draft, 64)}`)
      await kettu.call('views.refresh')
      return { open: { view: 'memory-detail', params: { bank, id: result.entry.id } } }
    }
    if (action === 'save') {
      const scope = viewScope(context)
      const bank = await bankForPayload(params)
      const draft = {
        title: formText(values, 'title'),
        description: formText(values, 'description'),
        body: formText(values, 'body'),
      }
      const source = { agentId: null, sessionId: context?.session?.id || null }
      const id = clip(params?.id, 128)
      const result =
        id === ''
          ? await createEntry({ scope, bank, draft, source })
          : await updateEntry({ scope, bank, id, draft, source })
      if (!result.ok) return { error: result.message }
      await kettu.call('views.refresh')
      return { open: { view: 'memory-detail', params: { bank, id: result.entry.id } } }
    }
    if (action === 'trash') {
      const id = clip(row || params?.id, 128)
      await trashEntry({ scope: viewScope(context), bank: params?.bank, id })
      await kettu.call('views.refresh')
      return { notice: '已移入回收站' }
    }
    if (action === 'restore') {
      const id = clip(row || params?.id, 128)
      await restoreEntry({ scope: viewScope(context), bank: params?.bank, id })
      await kettu.call('views.refresh')
      return { notice: '已恢复' }
    }
    if (action === 'purge') {
      const id = clip(row || params?.id, 128)
      await purgeEntry({ scope: viewScope(context), bank: params?.bank, id })
      await kettu.call('views.refresh')
      return { notice: '已永久清除' }
    }
    return { error: `没有这个动作 ${action}` }
  } catch (error) {
    return { error: messageOf(error) }
  }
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
    createEntry,
    updateEntry,
    trashEntry,
    restoreEntry,
    purgeEntry,
    listUnits,
    homeData,
    detailData,
    trashData,
    editData,
    saveMemoryData,
    overviewCardData,
    slotSearch,
    slotRun,
  },
}
