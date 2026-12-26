import {
  appendTrace,
  AREAS,
  NEED_STATUSES,
  newId,
  nowIso,
  THREAD_TYPES,
} from './schema.js'

const AUDIT_KEYS = [
  'clarity',
  'accuracy',
  'precision',
  'relevance',
  'depth',
  'breadth',
  'logic',
  'significance',
  'fairness',
  'unresolved',
]

const WORLD_KEYS = [
  'purpose',
  'question',
  'information',
  'inference',
  'concept',
  'assumption',
  'implication',
  'viewpoint',
]

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function arr(value) {
  return Array.isArray(value) ? value : []
}

function isString(value, max = 4000) {
  return typeof value === 'string' && value.length <= max
}

function isConfidence(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100
}

function isInertia(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5
}

/**
 * Turn one model JSON object into a validated plan. This is deliberately
 * defensive: invalid ids or shapes become readable errors for one retry.
 */
export function normalizeAppraisal(raw, state) {
  const errors = []
  if (!isRecord(raw)) return { ok: false, errors: ['返回值不是 JSON 对象'] }

  const beliefIds = new Set(state.beliefs.map((belief) => belief.id))
  const threadIds = new Set(state.threads.map((thread) => thread.id))
  const needIds = new Set(state.needs.map((need) => need.id))
  const beliefChanges = isRecord(raw.beliefChanges) ? raw.beliefChanges : {}
  const threadChanges = isRecord(raw.threadChanges) ? raw.threadChanges : {}
  const needChanges = isRecord(raw.needChanges) ? raw.needChanges : {}

  const add = []
  for (const [index, item] of arr(beliefChanges.add).entries()) {
    const errorCount = errors.length
    if (!isRecord(item)) {
      errors.push(`beliefChanges.add[${index}] 不是对象`)
      continue
    }
    if (!AREAS.includes(item.area)) errors.push(`beliefChanges.add[${index}].area 无效`)
    if (!isString(item.text, 2000) || item.text.trim().length === 0) {
      errors.push(`beliefChanges.add[${index}].text 无效`)
    }
    if (!isConfidence(item.confidence)) errors.push(`beliefChanges.add[${index}].confidence 需要 0–100 整数`)
    if (!isInertia(item.inertia)) errors.push(`beliefChanges.add[${index}].inertia 需要 1–5 整数`)
    if (errors.length === errorCount) {
      add.push({
        area: item.area,
        text: item.text.trim(),
        confidence: item.confidence,
        inertia: item.inertia,
      })
    }
  }

  const update = []
  for (const [index, item] of arr(beliefChanges.update).entries()) {
    if (!isRecord(item) || !beliefIds.has(item.id)) {
      errors.push(`beliefChanges.update[${index}] 引用了不存在的信念 id`)
      continue
    }
    if (item.area !== undefined && !AREAS.includes(item.area)) {
      errors.push(`beliefChanges.update[${index}].area 无效`)
    }
    if (item.text !== undefined && (!isString(item.text, 2000) || item.text.trim().length === 0)) {
      errors.push(`beliefChanges.update[${index}].text 无效`)
    }
    if (item.confidence !== undefined && !isConfidence(item.confidence)) {
      errors.push(`beliefChanges.update[${index}].confidence 需要 0–100 整数`)
    }
    if (item.inertia !== undefined && !isInertia(item.inertia)) {
      errors.push(`beliefChanges.update[${index}].inertia 需要 1–5 整数`)
    }
    if (item.text === undefined && item.confidence === undefined && item.inertia === undefined) {
      errors.push(`beliefChanges.update[${index}] 没有任何改动`)
    }
    update.push({
      id: item.id,
      ...(item.area === undefined ? {} : { area: item.area }),
      ...(item.text === undefined ? {} : { text: item.text.trim() }),
      ...(item.confidence === undefined ? {} : { confidence: item.confidence }),
      ...(item.inertia === undefined ? {} : { inertia: item.inertia }),
      ...(typeof item.reason === 'string' ? { reason: item.reason.slice(0, 500) } : {}),
    })
  }

  const retire = []
  for (const [index, item] of arr(beliefChanges.retire).entries()) {
    if (!isRecord(item) || !beliefIds.has(item.id)) {
      errors.push(`beliefChanges.retire[${index}] 引用了不存在的信念 id`)
      continue
    }
    retire.push({ id: item.id, reason: isString(item.reason, 500) ? item.reason : '' })
  }

  const threadAdd = []
  for (const [index, item] of arr(threadChanges.add).entries()) {
    const errorCount = errors.length
    if (!isRecord(item)) {
      errors.push(`threadChanges.add[${index}] 不是对象`)
      continue
    }
    if (!THREAD_TYPES.includes(item.type)) errors.push(`threadChanges.add[${index}].type 无效`)
    if (!isString(item.text, 2000) || item.text.trim().length === 0) {
      errors.push(`threadChanges.add[${index}].text 无效`)
    }
    if (errors.length === errorCount) {
      threadAdd.push({ type: item.type, text: item.text.trim() })
    }
  }
  const threadResolve = []
  for (const [index, item] of arr(threadChanges.resolve).entries()) {
    if (!isRecord(item) || !threadIds.has(item.id)) {
      errors.push(`threadChanges.resolve[${index}] 引用了不存在的未结项 id`)
      continue
    }
    threadResolve.push({ id: item.id, reason: isString(item.reason, 500) ? item.reason : '' })
  }
  const threadDrop = []
  for (const [index, item] of arr(threadChanges.drop).entries()) {
    if (!isRecord(item) || !threadIds.has(item.id)) {
      errors.push(`threadChanges.drop[${index}] 引用了不存在的未结项 id`)
      continue
    }
    threadDrop.push({ id: item.id, reason: isString(item.reason, 500) ? item.reason : '' })
  }

  const needResolve = []
  const resolvedNeedIds = new Set()
  for (const [index, item] of arr(needChanges.resolve).entries()) {
    const before = errors.length
    if (!isRecord(item) || !needIds.has(item.id)) {
      errors.push(`needChanges.resolve[${index}] 引用了不存在的需要假设 id`)
      continue
    }
    if (!['confirmed', 'rejected', 'superseded'].includes(item.status)) {
      errors.push(`needChanges.resolve[${index}].status 无效`)
    }
    if (!isString(item.reason, 500) || item.reason.trim().length === 0) {
      errors.push(`needChanges.resolve[${index}].reason 无效`)
    }
    if (resolvedNeedIds.has(item.id)) {
      errors.push(`needChanges.resolve[${index}] 重复修改同一个需要假设`)
    }
    resolvedNeedIds.add(item.id)
    if (errors.length === before) {
      needResolve.push({ id: item.id, status: item.status, reason: item.reason.trim() })
    }
  }

  let worldview = null
  if (raw.worldview !== undefined && raw.worldview !== null) {
    if (!isRecord(raw.worldview)) {
      errors.push('worldview 需要对象')
    } else {
      worldview = {}
      for (const key of WORLD_KEYS) {
        const value = raw.worldview[key]
        if (value !== undefined && !isString(value, 4000)) errors.push(`worldview.${key} 无效`)
        worldview[key] = typeof value === 'string' ? value : ''
      }
    }
  }

  let need = null
  if (raw.need !== undefined && raw.need !== null) {
    if (!isRecord(raw.need)) {
      errors.push('need 需要对象或 null')
    } else {
      if (!isString(raw.need.text, 2000) || raw.need.text.trim().length === 0) {
        errors.push('need.text 无效')
      }
      if (!isConfidence(raw.need.confidence)) errors.push('need.confidence 需要 0–100 整数')
      const evidence = arr(raw.need.evidence).filter((item) => typeof item === 'string')
      for (const item of arr(raw.need.evidence)) {
        if (!isString(item, 1000)) errors.push('need.evidence 含无效条目')
      }
      if (raw.need.alternative !== undefined && !isString(raw.need.alternative, 2000)) {
        errors.push('need.alternative 无效')
      }
      if (raw.need.test !== undefined && !isString(raw.need.test, 2000)) {
        errors.push('need.test 无效')
      }
      need = {
        text: typeof raw.need.text === 'string' ? raw.need.text.trim() : '',
        confidence: raw.need.confidence,
        evidence: evidence.slice(0, 20),
        alternative: typeof raw.need.alternative === 'string' ? raw.need.alternative : '',
        test: typeof raw.need.test === 'string' ? raw.need.test : '',
      }
    }
  }

  const intent = isString(raw.intent, 1000) ? raw.intent.trim() : ''
  const avoid = isString(raw.avoid, 1000) ? raw.avoid.trim() : ''
  const audit = {}
  if (raw.audit !== undefined && raw.audit !== null && !isRecord(raw.audit)) {
    errors.push('audit 需要对象')
  }
  for (const key of AUDIT_KEYS) {
    const value = raw.audit && isRecord(raw.audit) ? raw.audit[key] : ''
    if (value !== undefined && !isString(value, 2000)) errors.push(`audit.${key} 无效`)
    audit[key] = typeof value === 'string' ? value : ''
  }

  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: {
      beliefs: { add, update, retire },
      threads: { add: threadAdd, resolve: threadResolve, drop: threadDrop },
      needResolve,
      worldview,
      need,
      intent,
      avoid,
      audit,
    },
  }
}

function addEvidence(target, evidence) {
  target.evidence.push(evidence)
  if (target.evidence.length > 20) {
    target.evidence.splice(0, target.evidence.length - 20)
  }
}

export function applyAppraisal(state, plan, { sessionId, turnId, quote, now = nowIso(), usage }) {
  const traceId = newId('tr')
  const read = {
    beliefChanges: { added: [], updated: [], retired: [] },
    threadChanges: { added: [], resolved: [], dropped: [] },
    needChanges: [],
  }
  const evidence = { sessionId, turnId: String(turnId), quote: (quote ?? '').slice(0, 1000) }

  for (const item of plan.beliefs.add) {
    const belief = {
      id: newId('b'),
      area: item.area,
      text: item.text,
      confidence: item.confidence,
      inertia: item.inertia,
      status: 'active',
      evidence: [evidence],
      updatedAt: now,
    }
    state.beliefs.push(belief)
    read.beliefChanges.added.push({
      id: belief.id,
      area: belief.area,
      text: belief.text,
      confidence: belief.confidence,
      inertia: belief.inertia,
    })
  }

  for (const item of plan.beliefs.update) {
    const belief = state.beliefs.find((candidate) => candidate.id === item.id)
    if (!belief) continue
    const before = {
      text: belief.text,
      confidence: belief.confidence,
      inertia: belief.inertia,
      area: belief.area,
    }
    if (item.area !== undefined) belief.area = item.area
    if (item.text !== undefined) belief.text = item.text
    if (item.confidence !== undefined) belief.confidence = item.confidence
    if (item.inertia !== undefined) belief.inertia = item.inertia
    belief.status = 'active'
    belief.updatedAt = now
    addEvidence(belief, evidence)
    read.beliefChanges.updated.push({ id: item.id, before, after: { ...before, ...item } })
  }

  for (const item of plan.beliefs.retire) {
    const belief = state.beliefs.find((candidate) => candidate.id === item.id)
    if (!belief) continue
    belief.status = 'retired'
    belief.updatedAt = now
    read.beliefChanges.retired.push({ id: belief.id, text: belief.text, reason: item.reason })
  }

  for (const item of plan.threads.add) {
    const thread = {
      id: newId('th'),
      type: item.type,
      text: item.text,
      status: 'open',
      evidence: [(quote ?? '').slice(0, 1000)],
      updatedAt: now,
    }
    state.threads.push(thread)
    read.threadChanges.added.push({ id: thread.id, type: thread.type, text: thread.text })
  }
  for (const item of plan.threads.resolve) {
    const thread = state.threads.find((candidate) => candidate.id === item.id)
    if (!thread) continue
    thread.status = 'done'
    thread.updatedAt = now
    read.threadChanges.resolved.push({ id: thread.id, text: thread.text, reason: item.reason })
  }
  for (const item of plan.threads.drop) {
    const thread = state.threads.find((candidate) => candidate.id === item.id)
    if (!thread) continue
    thread.status = 'dropped'
    thread.updatedAt = now
    read.threadChanges.dropped.push({ id: thread.id, text: thread.text, reason: item.reason })
  }

  for (const item of plan.needResolve ?? []) {
    const need = state.needs.find((candidate) => candidate.id === item.id)
    if (!need) continue
    need.status = item.status
    need.resolution = item.reason
    need.resolvedAt = now
    need.updatedAt = now
    read.needChanges.push({ id: need.id, status: need.status, reason: item.reason, text: need.text })
  }

  if (plan.worldview !== null) {
    state.worldview = { ...plan.worldview, updatedAt: now }
  }
  if (plan.need) {
    state.needs.push({
      id: newId('need'),
      text: plan.need.text,
      confidence: plan.need.confidence,
      evidence: plan.need.evidence,
      alternative: plan.need.alternative,
      test: plan.need.test,
      status: 'open',
      updatedAt: now,
    })
    if (state.needs.length > 100) state.needs.splice(0, state.needs.length - 100)
  }

  if (state.beliefs.length > 500) state.beliefs.splice(0, state.beliefs.length - 500)
  if (state.threads.length > 200) state.threads.splice(0, state.threads.length - 200)

  const trace = {
    id: traceId,
    sessionId,
    turnId: String(turnId),
    at: now,
    status: 'prepared',
    read,
    analyze: {
      worldview: state.worldview ? { ...state.worldview } : null,
      need: plan.need ? { ...plan.need } : null,
    },
    take: { intent: plan.intent, avoid: plan.avoid },
    audit: { ...plan.audit },
  }
  appendTrace(state, trace)
  return { traceId, trace }
}

export function findTrace(state, traceId) {
  return state.traces.find((trace) => trace.id === traceId)
}
