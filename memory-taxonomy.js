// Controlled vocabulary for the episodic memory index. The classifier may
// choose labels from these lists only; code and UI share this single source.

export const MEMORY_TAXONOMY_VERSION = 'm1'

export const MEMORY_KINDS = [
  { id: 'daily', label: '日常' },
  { id: 'self_disclosure', label: '自述' },
  { id: 'agreement', label: '约定' },
  { id: 'disagreement', label: '分歧' },
  { id: 'correction', label: '纠正' },
  { id: 'request_decision', label: '请求/决定' },
  { id: 'shared_experience', label: '共同经历' },
  { id: 'other', label: '其他' },
]

export const MEMORY_TOPICS = [
  { id: 'self', label: '自我' },
  { id: 'relationship', label: '关系' },
  { id: 'work_study', label: '工作/学习' },
  { id: 'family', label: '家庭' },
  { id: 'health', label: '健康' },
  { id: 'money', label: '金钱' },
  { id: 'future', label: '未来' },
  { id: 'interest', label: '兴趣' },
  { id: 'other', label: '其他' },
]

export const MEMORY_KIND_IDS = MEMORY_KINDS.map((kind) => kind.id)
export const MEMORY_TOPIC_IDS = MEMORY_TOPICS.map((topic) => topic.id)

const KIND_LABEL = Object.fromEntries(MEMORY_KINDS.map((kind) => [kind.id, kind.label]))
const TOPIC_LABEL = Object.fromEntries(MEMORY_TOPICS.map((topic) => [topic.id, topic.label]))

export function memoryKindLabel(id) {
  return KIND_LABEL[id] ?? id
}

export function memoryTopicLabel(id) {
  return TOPIC_LABEL[id] ?? id
}

/** "Remember this" style requests are checked against the actual user text. */
const REMEMBER_RE = /(记住|别忘|记下来|你要记得|不要忘记)/

export function isExplicitRemember(text) {
  return typeof text === 'string' && REMEMBER_RE.test(text)
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeForCueCheck(text) {
  return text.replace(/\s+/g, ' ').trim()
}

/**
 * Validate a classifier reply against the fixed vocabulary and the source it
 * claims to describe. Invalid hard fields make the reply unusable; an invalid
 * topic or a cue absent from the source is simply dropped.
 */
export function normalizeMemoryClassification(raw, sourceText) {
  const errors = []
  const warnings = []
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['分类结果需要是对象'], warnings }
  }
  const kind = cleanText(raw.kind)
  if (!MEMORY_KIND_IDS.includes(kind)) errors.push(`kind 不在词表中：${kind || '空'}`)
  const importance = Number.isInteger(raw.importance) ? raw.importance : Number(raw.importance)
  if (!Number.isInteger(importance) || importance < 1 || importance > 5) {
    errors.push('importance 必须是 1–5 的整数')
  }
  if (errors.length > 0) return { ok: false, errors, warnings }

  const topics = []
  if (Array.isArray(raw.topics)) {
    for (const topic of raw.topics) {
      if (typeof topic !== 'string') continue
      if (!MEMORY_TOPIC_IDS.includes(topic)) {
        warnings.push(`丢弃未知 topic：${topic.slice(0, 40)}`)
        continue
      }
      if (!topics.includes(topic)) topics.push(topic)
      if (topics.length >= 2) break
    }
  } else if (raw.topics !== undefined) {
    warnings.push('topics 不是数组，已忽略')
  }
  if (topics.length === 0) topics.push('other')

  const source = normalizeForCueCheck(typeof sourceText === 'string' ? sourceText : '')
  const cues = []
  if (Array.isArray(raw.cues)) {
    for (const cue of raw.cues) {
      if (typeof cue !== 'string') continue
      const value = cue.trim()
      if (value.length < 2 || value.length > 24 || /[\r\n]/.test(value)) {
        warnings.push('丢弃长度不合法的 cue')
        continue
      }
      if (!source.includes(normalizeForCueCheck(value))) {
        warnings.push(`丢弃原文中没有的 cue：${value.slice(0, 40)}`)
        continue
      }
      if (!cues.includes(value)) cues.push(value)
      if (cues.length >= 6) break
    }
  } else if (raw.cues !== undefined) {
    warnings.push('cues 不是数组，已忽略')
  }

  const why = cleanText(raw.why).slice(0, 240)
  return {
    ok: true,
    warnings,
    value: { kind, topics, cues, importance, why },
  }
}

/** The fallback row still gives time/content lookup a chance if classification failed. */
export function fallbackMemoryClassification(sourceText = '') {
  const cues = []
  if (typeof sourceText === 'string' && sourceText.trim().length > 0) {
    try {
      const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })
      for (const part of segmenter.segment(sourceText)) {
        const word = part.segment.trim()
        if (!part.isWordLike || word.length < 2 || word.length > 24) continue
        if (cues.includes(word)) continue
        cues.push(word)
        if (cues.length >= 6) break
      }
    } catch {}
  }
  return { kind: 'other', topics: ['other'], cues, importance: 1, why: '' }
}

/** How an index row is displayed to the speaking model and in the UI. */
export function memoryDisplayKinds(ids) {
  return (Array.isArray(ids) ? ids : []).map(memoryKindLabel).join(' / ')
}

export function memoryDisplayTopics(ids) {
  return (Array.isArray(ids) ? ids : []).map(memoryTopicLabel).join(' / ')
}
