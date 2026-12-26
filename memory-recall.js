// Time helpers, read-only PTC bindings, and the deterministic fallback used when
// the synthesized memory query cannot run.

import { MEMORY_KIND_IDS, MEMORY_TOPIC_IDS } from './memory-taxonomy.js'

const DAY_OFFSETS = {
  今天: 0,
  昨天: -1,
  前天: -2,
  大前天: -3,
  明天: 1,
  后天: 2,
}

const STOP_WORDS = new Set([
  '我们', '你们', '他们', '她们', '自己', '什么', '怎么', '如何', '这个', '那个', '这些', '那些',
  '一个', '一些', '可以', '因为', '所以', '但是', '还是', '已经', '没有', '不是', '就是',
  '如果', '那么', '然后', '现在', '今天', '昨天', '前天', '明天', '时候', '知道', '记得',
  '记不记得', '说过', '刚才', '一下', '请问', '是不是', '有没有', '为什么',
])

function pad(n) {
  return String(n).padStart(2, '0')
}

export function localDateString(ms) {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function localDayWindow(ms) {
  const d = new Date(ms)
  const from = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const to = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
  return { date: localDateString(from), from, to }
}

/**
 * Resolve a day phrase in the host's local timezone. Returns null when the
 * phrase is not a supported date; callers must not silently substitute a day.
 */
export function resolveDayWindow(phrase, nowMs = Date.now()) {
  if (typeof phrase !== 'string' && phrase !== undefined && phrase !== null) return null
  let value = String(phrase ?? '今天').trim().replace(/^[“”"'‘’]|[“”"'‘’]$/g, '')
  if (value === '') value = '今天'
  const offset = DAY_OFFSETS[value]
  if (offset !== undefined) {
    const base = new Date(nowMs)
    const from = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset).getTime()
    const to = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset + 1).getTime()
    return { date: localDateString(from), from, to }
  }
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const d = new Date(year, month - 1, day)
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null
  const from = d.getTime()
  const to = new Date(year, month - 1, day + 1).getTime()
  return { date: localDateString(from), from, to }
}

export function explicitDayWindow(question, nowMs = Date.now()) {
  const text = typeof question === 'string' ? question : ''
  for (const phrase of ['大前天', '昨天', '前天', '今天', '明天', '后天']) {
    if (text.includes(phrase)) return resolveDayWindow(phrase, nowMs)
  }
  return null
}

function numericTime(value) {
  if (Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const n = Number(value)
    if (Number.isFinite(n)) return n
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function asArray(value) {
  if (Array.isArray(value)) return value
  if (value === undefined || value === null || value === '') return []
  return [value]
}

function publicHit(hit) {
  return {
    id: hit.id,
    occurredAt: hit.occurredAt,
    date: localDateString(hit.occurredAt),
    kind: hit.kind,
    topics: hit.topics,
    cues: hit.cues,
    importance: hit.importance,
    hasDetail: hit.hasDetail,
  }
}

function searchFilters(options) {
  const filters = {}
  const from = numericTime(options.from)
  const to = numericTime(options.to)
  if (from !== undefined) filters.fromMs = from
  if (to !== undefined) filters.toMs = to
  const kinds = asArray(options.kind ?? options.kinds).filter((kind) => MEMORY_KIND_IDS.includes(kind))
  if (kinds.length > 0) filters.kinds = kinds
  const topics = asArray(options.topics).filter((topic) => MEMORY_TOPIC_IDS.includes(topic))
  if (topics.length > 0) filters.topics = topics
  const importance = numericTime(options.minImportance)
  if (Number.isFinite(importance)) filters.minImportance = importance
  filters.limit = options.limit
  return filters
}

/**
 * Read-only functions exposed to the PTC query program. `record` receives a
 * lightweight trace of each call, never any write capability.
 */
export function makeMemoryBindings(store, nowMs = Date.now(), record = () => {}) {
  function log(name, args, result) {
    try {
      record({
        name,
        args: typeof args === 'string' ? args.slice(0, 200) : args,
        count: Array.isArray(result) ? result.length : undefined,
        ok: true,
      })
    } catch {}
  }
  return {
    async day(phrase) {
      const window = resolveDayWindow(phrase, nowMs)
      log('day', String(phrase ?? '今天').slice(0, 80), [window])
      return window
    },
    async search(options = {}) {
      const filters = searchFilters(options ?? {})
      const text = options?.text
      const rows = text !== undefined && text !== null && text !== ''
        ? store.searchText(text, filters)
        : store.listEpisodes(filters)
      const result = rows.map(publicHit)
      log('search', {
        text: Array.isArray(text) ? text.slice(0, 6) : (typeof text === 'string' ? text.slice(0, 200) : null),
        from: filters.fromMs ?? null,
        to: filters.toMs ?? null,
        kinds: filters.kinds ?? null,
        topics: filters.topics ?? null,
        minImportance: filters.minImportance ?? null,
        limit: filters.limit ?? null,
      }, result)
      return result
    },
    async detail(id) {
      const detail = store.getDetail(String(id ?? ''))
      log('detail', String(id ?? '').slice(0, 100), [detail].filter(Boolean))
      return detail
        ? {
            userText: detail.userText,
            assistantText: detail.assistantText,
            whyImportant: detail.whyImportant,
          }
        : null
    },
    async stats() {
      const result = store.stats()
      log('stats', '', [result])
      return result
    },
  }
}

export function extractQueryProgram(text) {
  if (typeof text !== 'string') return ''
  const fenced = /```(?:js|javascript|ts|typescript)?\s*([\s\S]*?)```/i.exec(text)
  return (fenced ? fenced[1] : text).trim()
}

export function normalizeSelectedIds(value) {
  let raw
  if (Array.isArray(value)) raw = value
  else if (value && typeof value === 'object' && Array.isArray(value.ids)) raw = value.ids
  else raw = []
  const ids = []
  for (const candidate of raw) {
    if (typeof candidate !== 'string') continue
    const id = candidate.trim()
    if (id.length === 0 || id.length > 100 || ids.includes(id)) continue
    ids.push(id)
    if (ids.length >= 6) break
  }
  return ids
}

function wordsFromQuestion(question) {
  if (typeof question !== 'string' || question.trim().length === 0) return []
  try {
    const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })
    const out = []
    for (const part of segmenter.segment(question)) {
      const word = part.segment.trim()
      if (!part.isWordLike || word.length < 2 || word.length > 24) continue
      if (STOP_WORDS.has(word) || out.includes(word)) continue
      out.push(word)
      if (out.length >= 6) break
    }
    return out
  } catch {
    return []
  }
}

/**
 * Last-resort recall when no synthesized query could run: respect an explicit
 * day, then literal content search, then give up. Never fabricates an id.
 */
export function fallbackRecall(store, question, nowMs = Date.now()) {
  const text = typeof question === 'string' ? question : ''
  const timeWindow = explicitDayWindow(text, nowMs)
  if (timeWindow) {
    const dayHits = store.listEpisodes({ fromMs: timeWindow.from, toMs: timeWindow.to, limit: 6 })
    if (dayHits.length > 0) return { ids: dayHits.map((hit) => hit.id), attempts: [{ name: 'fallback-day', date: timeWindow.date, count: dayHits.length }] }
  }
  const words = wordsFromQuestion(text)
  if (words.length > 0) {
    const hits = store.searchText(words, { limit: 6 })
    if (hits.length > 0) {
      return {
        ids: hits.map((hit) => hit.id),
        attempts: [{ name: 'fallback-text', terms: words, count: hits.length }],
      }
    }
  }
  return {
    ids: [],
    attempts: timeWindow
      ? [{ name: 'fallback-day', date: timeWindow.date, count: 0 }]
      : [{ name: 'fallback-text', terms: words, count: 0 }],
  }
}

export function isDayWindowOption(value) {
  return Boolean(value && Number.isFinite(value.from) && Number.isFinite(value.to))
}
