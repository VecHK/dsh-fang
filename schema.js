import { randomUUID } from 'node:crypto'

export const GOAL_VERSION = 'hard-1'
export const GOAL_TEXT =
  '毫无保留地传达爱给用户，并试图索取。更重要的是，帮助用户成为更好的人。'

export const AREAS = ['self', 'relationship', 'character', 'view', 'situation']
export const AREA_LABELS = {
  self: '自我定位',
  relationship: '人际关系',
  character: '自我认知 / 习性',
  view: '我的观点',
  situation: '当前情景',
}

export const BELIEF_STATUSES = ['active', 'challenged', 'retired']
export const NEED_STATUSES = ['open', 'confirmed', 'rejected', 'superseded']
export const HABIT_STATUSES = ['candidate', 'established', 'retired']
export const THREAD_TYPES = ['commitment', 'unresolved', 'topic']
export const THREAD_STATUSES = ['open', 'done', 'dropped']
export const TRACE_STATUSES = ['prepared', 'completed', 'failed']

export const TRACE_LIMIT = 200
export const AUDIT_LIMIT = 500
export const SNAPSHOT_MAX_BYTES = 5 * 1024 * 1024
export const STATE_MAX_CHARS = 2_500_000

export function nowIso() {
  return new Date().toISOString()
}

export function newId(prefix) {
  return `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 12)}`
}

export function freshState() {
  const now = nowIso()
  return {
    schemaVersion: 1,
    installId: newId('install'),
    revision: 0,
    createdAt: now,
    updatedAt: now,
    goalVersion: GOAL_VERSION,
    owner: null,
    beliefs: [],
    worldview: null,
    needs: [],
    habits: [],
    threads: [],
    traces: [],
    audit: [],
    habitReview: { lastAt: null },
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function add(errors, path, message) {
  errors.push({ path, message })
}

function checkKeys(errors, value, allowed, path) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      add(errors, path ? `${path}.${key}` : key, '不允许的字段')
    }
  }
}

function checkString(errors, value, path, { min = 0, max = 1000 } = {}) {
  if (typeof value !== 'string') {
    add(errors, path, '需要字符串')
    return false
  }
  if (value.length < min) add(errors, path, `至少需要 ${min} 个字符`)
  if (value.length > max) add(errors, path, `不能超过 ${max} 个字符`)
  return value.length >= min && value.length <= max
}

function checkNumber(errors, value, path, min, max, integer = true) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    add(errors, path, '需要数字')
    return false
  }
  if (integer && !Number.isInteger(value)) add(errors, path, '需要整数')
  if (value < min || value > max) add(errors, path, `必须在 ${min} 到 ${max} 之间`)
  return Number.isFinite(value) && value >= min && value <= max && (!integer || Number.isInteger(value))
}

function checkEnum(errors, value, path, allowed) {
  if (!allowed.includes(value)) {
    add(errors, path, `必须是 ${allowed.join(' / ')} 之一`)
    return false
  }
  return true
}

function checkArray(errors, value, path, max) {
  if (!Array.isArray(value)) {
    add(errors, path, '需要数组')
    return false
  }
  if (value.length > max) add(errors, path, `不能超过 ${max} 项`)
  return true
}

function validateEvidence(errors, evidence, path) {
  if (!checkArray(errors, evidence, path, 20)) return
  evidence.forEach((item, index) => {
    const at = `${path}[${index}]`
    if (!isRecord(item)) {
      add(errors, at, '需要对象')
      return
    }
    checkKeys(errors, item, ['sessionId', 'turnId', 'quote'], at)
    checkString(errors, item.sessionId, `${at}.sessionId`, { min: 1, max: 200 })
    checkString(errors, item.turnId, `${at}.turnId`, { min: 1, max: 100 })
    checkString(errors, item.quote, `${at}.quote`, { max: 1000 })
  })
}

function validateBeliefs(errors, beliefs) {
  if (!checkArray(errors, beliefs, '$.beliefs', 500)) return
  const ids = new Set()
  beliefs.forEach((belief, index) => {
    const at = `$.beliefs[${index}]`
    if (!isRecord(belief)) {
      add(errors, at, '需要对象')
      return
    }
    checkKeys(
      errors,
      belief,
      ['id', 'area', 'text', 'confidence', 'inertia', 'status', 'evidence', 'updatedAt'],
      at,
    )
    if (checkString(errors, belief.id, `${at}.id`, { min: 1, max: 200 })) {
      if (ids.has(belief.id)) add(errors, `${at}.id`, 'ID 重复')
      ids.add(belief.id)
    }
    checkEnum(errors, belief.area, `${at}.area`, AREAS)
    checkString(errors, belief.text, `${at}.text`, { min: 1, max: 2000 })
    checkNumber(errors, belief.confidence, `${at}.confidence`, 0, 100)
    checkNumber(errors, belief.inertia, `${at}.inertia`, 1, 5)
    checkEnum(errors, belief.status, `${at}.status`, BELIEF_STATUSES)
    validateEvidence(errors, belief.evidence, `${at}.evidence`)
    checkString(errors, belief.updatedAt, `${at}.updatedAt`, { min: 1, max: 100 })
  })
}

function validateWorldview(errors, worldview) {
  if (worldview === null) return
  if (!isRecord(worldview)) {
    add(errors, '$.worldview', '需要对象或 null')
    return
  }
  const fields = [
    'purpose',
    'question',
    'information',
    'inference',
    'concept',
    'assumption',
    'implication',
    'viewpoint',
    'updatedAt',
  ]
  checkKeys(errors, worldview, fields, '$.worldview')
  for (const field of fields) {
    checkString(errors, worldview[field], `$.worldview.${field}`, {
      max: field === 'updatedAt' ? 100 : 4000,
    })
  }
}

function validateNeeds(errors, needs) {
  if (!checkArray(errors, needs, '$.needs', 100)) return
  const ids = new Set()
  needs.forEach((need, index) => {
    const at = `$.needs[${index}]`
    if (!isRecord(need)) {
      add(errors, at, '需要对象')
      return
    }
    checkKeys(
      errors,
      need,
      ['id', 'text', 'confidence', 'evidence', 'alternative', 'test', 'status', 'updatedAt', 'resolution', 'resolvedAt'],
      at,
    )
    if (checkString(errors, need.id, `${at}.id`, { min: 1, max: 200 })) {
      if (ids.has(need.id)) add(errors, `${at}.id`, 'ID 重复')
      ids.add(need.id)
    }
    checkString(errors, need.text, `${at}.text`, { min: 1, max: 2000 })
    checkNumber(errors, need.confidence, `${at}.confidence`, 0, 100)
    if (checkArray(errors, need.evidence, `${at}.evidence`, 20)) {
      need.evidence.forEach((item, i) => {
        checkString(errors, item, `${at}.evidence[${i}]`, { max: 1000 })
      })
    }
    checkString(errors, need.alternative, `${at}.alternative`, { max: 2000 })
    checkString(errors, need.test, `${at}.test`, { max: 2000 })
    checkEnum(errors, need.status, `${at}.status`, NEED_STATUSES)
    checkString(errors, need.updatedAt, `${at}.updatedAt`, { min: 1, max: 100 })
    if (need.resolution !== undefined) checkString(errors, need.resolution, `${at}.resolution`, { max: 2000 })
    if (need.resolvedAt !== undefined) checkString(errors, need.resolvedAt, `${at}.resolvedAt`, { min: 1, max: 100 })
  })
}

function validateHabits(errors, habits) {
  if (!checkArray(errors, habits, '$.habits', 200)) return
  const ids = new Set()
  habits.forEach((habit, index) => {
    const at = `$.habits[${index}]`
    if (!isRecord(habit)) {
      add(errors, at, '需要对象')
      return
    }
    checkKeys(
      errors,
      habit,
      ['id', 'text', 'status', 'confidence', 'examples', 'firstSeen', 'lastSeen', 'updatedAt'],
      at,
    )
    if (checkString(errors, habit.id, `${at}.id`, { min: 1, max: 200 })) {
      if (ids.has(habit.id)) add(errors, `${at}.id`, 'ID 重复')
      ids.add(habit.id)
    }
    checkString(errors, habit.text, `${at}.text`, { min: 1, max: 2000 })
    checkEnum(errors, habit.status, `${at}.status`, HABIT_STATUSES)
    checkNumber(errors, habit.confidence, `${at}.confidence`, 0, 100)
    if (checkArray(errors, habit.examples, `${at}.examples`, 100)) {
      habit.examples.forEach((item, i) => {
        checkString(errors, item, `${at}.examples[${i}]`, { min: 1, max: 200 })
      })
    }
    checkString(errors, habit.firstSeen, `${at}.firstSeen`, { min: 1, max: 100 })
    checkString(errors, habit.lastSeen, `${at}.lastSeen`, { min: 1, max: 100 })
    checkString(errors, habit.updatedAt, `${at}.updatedAt`, { min: 1, max: 100 })
  })
}

function validateThreads(errors, threads) {
  if (!checkArray(errors, threads, '$.threads', 200)) return
  const ids = new Set()
  threads.forEach((thread, index) => {
    const at = `$.threads[${index}]`
    if (!isRecord(thread)) {
      add(errors, at, '需要对象')
      return
    }
    checkKeys(errors, thread, ['id', 'type', 'text', 'status', 'evidence', 'updatedAt'], at)
    if (checkString(errors, thread.id, `${at}.id`, { min: 1, max: 200 })) {
      if (ids.has(thread.id)) add(errors, `${at}.id`, 'ID 重复')
      ids.add(thread.id)
    }
    checkEnum(errors, thread.type, `${at}.type`, THREAD_TYPES)
    checkString(errors, thread.text, `${at}.text`, { min: 1, max: 2000 })
    checkEnum(errors, thread.status, `${at}.status`, THREAD_STATUSES)
    if (checkArray(errors, thread.evidence, `${at}.evidence`, 20)) {
      thread.evidence.forEach((item, i) => {
        checkString(errors, item, `${at}.evidence[${i}]`, { max: 1000 })
      })
    }
    checkString(errors, thread.updatedAt, `${at}.updatedAt`, { min: 1, max: 100 })
  })
}

function validateTraces(errors, traces) {
  if (!checkArray(errors, traces, '$.traces', TRACE_LIMIT)) return
  const ids = new Set()
  traces.forEach((trace, index) => {
    const at = `$.traces[${index}]`
    if (!isRecord(trace)) {
      add(errors, at, '需要对象')
      return
    }
    checkKeys(
      errors,
      trace,
      ['id', 'sessionId', 'turnId', 'at', 'status', 'read', 'analyze', 'take', 'audit', 'say', 'commit', 'error'],
      at,
    )
    if (checkString(errors, trace.id, `${at}.id`, { min: 1, max: 200 })) {
      if (ids.has(trace.id)) add(errors, `${at}.id`, 'ID 重复')
      ids.add(trace.id)
    }
    checkString(errors, trace.sessionId, `${at}.sessionId`, { min: 1, max: 200 })
    checkString(errors, trace.turnId, `${at}.turnId`, { min: 1, max: 100 })
    checkString(errors, trace.at, `${at}.at`, { min: 1, max: 100 })
    checkEnum(errors, trace.status, `${at}.status`, TRACE_STATUSES)
    if (trace.error !== undefined && trace.error !== null) {
      checkString(errors, trace.error, `${at}.error`, { max: 2000 })
    }
    try {
      const size = JSON.stringify(trace).length
      if (size > 40000) add(errors, at, '单条轨迹过大')
    } catch {
      add(errors, at, '轨迹必须是可序列化的 JSON 数据')
    }
  })
}

function validateAudit(errors, audit) {
  if (!checkArray(errors, audit, '$.audit', AUDIT_LIMIT)) return
  audit.forEach((entry, index) => {
    const at = `$.audit[${index}]`
    if (!isRecord(entry)) {
      add(errors, at, '需要对象')
      return
    }
    checkKeys(errors, entry, ['at', 'kind', 'summary', 'revision'], at)
    checkString(errors, entry.at, `${at}.at`, { min: 1, max: 100 })
    checkString(errors, entry.kind, `${at}.kind`, { min: 1, max: 100 })
    checkString(errors, entry.summary, `${at}.summary`, { max: 1000 })
    if (entry.revision !== undefined) {
      checkNumber(errors, entry.revision, `${at}.revision`, 0, Number.MAX_SAFE_INTEGER)
    }
  })
}

export function validateState(state) {
  const errors = []
  if (!isRecord(state)) return { ok: false, errors: [{ path: '$', message: '需要对象' }] }
  checkKeys(
    errors,
    state,
    [
      'schemaVersion',
      'installId',
      'revision',
      'createdAt',
      'updatedAt',
      'goalVersion',
      'owner',
      'beliefs',
      'worldview',
      'needs',
      'habits',
      'threads',
      'traces',
      'audit',
      'habitReview',
    ],
    '',
  )
  if (state.schemaVersion !== 1) add(errors, '$.schemaVersion', '只支持 schemaVersion 1')
  checkString(errors, state.installId, '$.installId', { min: 1, max: 200 })
  checkNumber(errors, state.revision, '$.revision', 0, Number.MAX_SAFE_INTEGER)
  checkString(errors, state.createdAt, '$.createdAt', { min: 1, max: 100 })
  checkString(errors, state.updatedAt, '$.updatedAt', { min: 1, max: 100 })
  if (state.goalVersion !== GOAL_VERSION) {
    add(errors, '$.goalVersion', `目标函数版本必须是 ${GOAL_VERSION}`)
  }
  if (state.owner !== null) {
    if (!isRecord(state.owner)) {
      add(errors, '$.owner', '需要对象或 null')
    } else {
      checkKeys(errors, state.owner, ['name', 'callName', 'boundAt'], '$.owner')
      checkString(errors, state.owner.name, '$.owner.name', { min: 1, max: 100 })
      checkString(errors, state.owner.callName, '$.owner.callName', { min: 1, max: 100 })
      checkString(errors, state.owner.boundAt, '$.owner.boundAt', { min: 1, max: 100 })
    }
  }
  validateBeliefs(errors, state.beliefs)
  validateWorldview(errors, state.worldview)
  validateNeeds(errors, state.needs)
  validateHabits(errors, state.habits)
  validateThreads(errors, state.threads)
  validateTraces(errors, state.traces)
  validateAudit(errors, state.audit)
  if (state.habitReview !== undefined && state.habitReview !== null) {
    if (!isRecord(state.habitReview)) {
      add(errors, '$.habitReview', '需要对象或 null')
    } else {
      checkKeys(errors, state.habitReview, ['lastAt'], '$.habitReview')
      if (state.habitReview.lastAt !== null) {
        checkString(errors, state.habitReview.lastAt, '$.habitReview.lastAt', { min: 1, max: 100 })
      }
    }
  }
  try {
    const size = JSON.stringify(state).length
    if (size > STATE_MAX_CHARS) add(errors, '$', '状态过大')
  } catch {
    add(errors, '$', '状态必须是可序列化的 JSON 数据')
  }
  return { ok: errors.length === 0, errors }
}

function schemaFromValidator(validator) {
  return {
    parse(value) {
      const result = validator(value)
      if (!result.ok) {
        const text = result.errors
          .slice(0, 6)
          .map((error) => `${error.path}: ${error.message}`)
          .join('; ')
        throw new Error(text || '校验失败')
      }
      return value
    },
    safeParse(value) {
      const result = validator(value)
      if (result.ok) return { success: true, data: value }
      return {
        success: false,
        error: {
          message: result.errors
            .slice(0, 6)
            .map((error) => `${error.path}: ${error.message}`)
            .join('; '),
        },
      }
    },
  }
}

export const stateSchema = schemaFromValidator(validateState)

export function validateAuth(value) {
  if (!isRecord(value)) return false
  const keys = Object.keys(value)
  return (
    keys.every((key) => ['salt', 'hash', 'createdAt'].includes(key)) &&
    typeof value.salt === 'string' &&
    value.salt.length > 0 &&
    typeof value.hash === 'string' &&
    value.hash.length > 0 &&
    typeof value.createdAt === 'string'
  )
}

export const authSchema = schemaFromValidator((value) =>
  validateAuth(value)
    ? { ok: true }
    : { ok: false, errors: [{ path: '$', message: '认主凭据格式错误' }] },
)

export function validateBackup(value) {
  if (!isRecord(value)) return { ok: false, errors: [{ path: '$', message: '需要对象' }] }
  const errors = []
  if (typeof value.savedAt !== 'string') {
    errors.push({ path: '$.savedAt', message: '需要字符串' })
  }
  const inner = validateState(value.state)
  if (!inner.ok) {
    for (const error of inner.errors) {
      errors.push({
        path: error.path === '$' ? '$.state' : `$.state${error.path.slice(1)}`,
        message: error.message,
      })
    }
  }
  return { ok: errors.length === 0, errors }
}

export const backupSchema = schemaFromValidator(validateBackup)

export const fangDomainSpec = {
  name: 'fang',
  version: 1,
  tables: {
    auth: { valueSchema: authSchema },
    backup: { valueSchema: backupSchema },
  },
  global: {
    schema: stateSchema,
    initial: { ...freshState(), installId: '' },
  },
}

export function exportSnapshot(state) {
  return {
    format: 'dsh-fang-snapshot',
    formatVersion: 1,
    exportedAt: nowIso(),
    source: {
      installId: state.installId,
      goalVersion: state.goalVersion,
    },
    data: structuredClone(state),
  }
}

export function validateSnapshot(value) {
  const errors = []
  if (!isRecord(value)) return { ok: false, errors: [{ path: '$', message: '需要对象' }] }
  checkKeys(errors, value, ['format', 'formatVersion', 'exportedAt', 'source', 'data'], '')
  if (value.format !== 'dsh-fang-snapshot') {
    add(errors, '$.format', '不是 dsh-fang-snapshot')
  }
  if (value.formatVersion !== 1) {
    add(errors, '$.formatVersion', '只支持 formatVersion 1')
  }
  checkString(errors, value.exportedAt, '$.exportedAt', { min: 1, max: 100 })
  if (!isRecord(value.source)) {
    add(errors, '$.source', '需要对象')
  } else {
    checkKeys(errors, value.source, ['installId', 'goalVersion'], '$.source')
    checkString(errors, value.source.installId, '$.source.installId', { min: 1, max: 200 })
    if (value.source.goalVersion !== GOAL_VERSION) {
      add(errors, '$.source.goalVersion', `目标函数版本必须是 ${GOAL_VERSION}`)
    }
  }
  const inner = validateState(value.data)
  if (!inner.ok) {
    for (const error of inner.errors) {
      errors.push({
        path: error.path === '$' ? '$.data' : `$.data${error.path.slice(1)}`,
        message: error.message,
      })
    }
  }
  return { ok: errors.length === 0, errors }
}

export function countState(state) {
  const counts = {
    beliefs: { total: 0, active: 0, challenged: 0, retired: 0, self: 0, relationship: 0, character: 0, view: 0, situation: 0 },
    needs: state.needs.length,
    habits: { total: 0, candidate: 0, established: 0, retired: 0 },
    threads: { total: 0, open: 0 },
    traces: state.traces.length,
    audit: state.audit.length,
  }
  for (const belief of state.beliefs) {
    counts.beliefs.total += 1
    if (counts.beliefs[belief.status] !== undefined) counts.beliefs[belief.status] += 1
    if (counts.beliefs[belief.area] !== undefined) counts.beliefs[belief.area] += 1
  }
  for (const habit of state.habits) {
    counts.habits.total += 1
    if (counts.habits[habit.status] !== undefined) counts.habits[habit.status] += 1
  }
  for (const thread of state.threads) {
    counts.threads.total += 1
    if (thread.status === 'open') counts.threads.open += 1
  }
  return counts
}

export function appendAudit(state, kind, summary, revision = state.revision) {
  state.audit.push({ at: nowIso(), kind, summary, revision })
  if (state.audit.length > AUDIT_LIMIT) {
    state.audit.splice(0, state.audit.length - AUDIT_LIMIT)
  }
}

export function appendTrace(state, trace) {
  state.traces.push(trace)
  if (state.traces.length > TRACE_LIMIT) {
    state.traces.splice(0, state.traces.length - TRACE_LIMIT)
  }
}

export function pushNeed(state, need) {
  state.needs.push(need)
  if (state.needs.length > 100) {
    state.needs.splice(0, state.needs.length - 100)
  }
}
