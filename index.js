import { randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  APPRAISAL_SYSTEM_PROMPT,
  HABIT_REVIEW_SYSTEM_PROMPT,
  buildAppraisalInput,
  buildHabitReviewInput,
  buildStateContext,
  extractText,
  transcriptFromMessages,
} from './prompts.js'
import { applyAppraisal, normalizeAppraisal } from './appraisal.js'
import {
  appendAudit,
  appendTrace,
  countState,
  exportSnapshot,
  fangDomainSpec,
  freshState,
  GOAL_TEXT,
  GOAL_VERSION,
  newId,
  nowIso,
  SNAPSHOT_MAX_BYTES,
  validateSnapshot,
  validateState,
} from './schema.js'
import {
  checkPassphrase,
  createCredential,
  FangError,
  FangStore,
  verifyCredential,
} from './store.js'
import { openMemoryStore } from './memory-store.js'
import {
  fallbackMemoryClassification,
  isExplicitRemember,
  MEMORY_KINDS,
  MEMORY_TAXONOMY_VERSION,
  MEMORY_TOPICS,
  memoryKindLabel,
  memoryTopicLabel,
  normalizeMemoryClassification,
} from './memory-taxonomy.js'
import {
  buildMemoryClassificationInput,
  buildMemoryContext,
  buildMemoryQueryInput,
  MEMORY_CLASSIFY_SYSTEM_PROMPT,
  MEMORY_QUERY_SYSTEM_PROMPT,
  memoryQueryProgramFormatNote,
} from './memory-prompts.js'
import {
  explicitDayWindow,
  extractQueryProgram,
  fallbackRecall,
  localDateString,
  makeMemoryBindings,
  normalizeSelectedIds,
} from './memory-recall.js'
import {
  applyStateReconcile,
  buildStateReconcileInput,
  normalizeStateReconcile,
  STATE_RECONCILE_SYSTEM_PROMPT,
} from './state-reconcile.js'

export const name = 'fang'
export const inject = ['storageDomain', 'sessions', 'llm', 'systemPrompt', 'agents', 'agentPresets']

const PREVIEW_TTL_MS = 10 * 60 * 1000
const MAX_PREVIEWS = 8
const MEMORY_INDEX_LIMIT = 6
const MEMORY_DETAIL_TEXT_LIMIT = 4000

function memoryDbFilePath() {
  if (process.env.FANG_MEMORY_DB) return process.env.FANG_MEMORY_DB
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'data', 'fang', 'episodic.sqlite')
}

function clipForDetail(text) {
  const value = typeof text === 'string' ? text : ''
  return value.slice(0, MEMORY_DETAIL_TEXT_LIMIT)
}

function rpcOk(value) {
  return { ok: true, value }
}

function rpcFailure(error) {
  if (error instanceof FangError) {
    return { ok: false, error: { code: error.code, message: error.message, details: error.details ?? {} } }
  }
  return {
    ok: false,
    error: {
      code: 'fang/internal',
      message: error instanceof Error ? error.message : String(error),
      details: error instanceof Error && typeof error.stack === 'string' ? { stack: error.stack } : {},
    },
  }
}

function formatError(error) {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

function findLastTrace(state, sessionId) {
  if (!state) return null
  for (let index = state.traces.length - 1; index >= 0; index -= 1) {
    const trace = state.traces[index]
    if (trace.sessionId === sessionId) return trace
  }
  return null
}

function lastAuditExtra(state) {
  return state.audit.length === 0 ? '-' : `${state.audit[state.audit.length - 1].kind} @ ${state.audit[state.audit.length - 1].at}`
}

function parseJsonObject(text) {
  let source = String(text ?? '').trim()
  if (source.startsWith('```')) {
    source = source.replace(/^```[a-zA-Z0-9_-]*\s*/, '').replace(/\s*```$/, '')
  }
  const first = source.indexOf('{')
  const last = source.lastIndexOf('}')
  if (first < 0 || last < first) return { ok: false, error: '没有找到 JSON 对象' }
  const candidate = source.slice(first, last + 1)
  try {
    const value = JSON.parse(candidate)
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, error: 'JSON 顶层不是对象' }
    }
    return { ok: true, value }
  } catch (error) {
    return { ok: false, error: `JSON 解析失败：${formatError(error)}` }
  }
}

export function mergeHabitSuggestions(state, rawSuggestions, now) {
  let added = 0
  let promoted = 0
  const byTrace = new Map(state.traces.map((trace) => [trace.id, trace]))
  const suggestions = Array.isArray(rawSuggestions) ? rawSuggestions : []
  for (const raw of suggestions) {
    if (!raw || typeof raw !== 'object') continue
    const text = String(raw.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 2000)
    if (!text || typeof raw.examples === 'string') continue
    const examples = [...new Set(
      (Array.isArray(raw.examples) ? raw.examples : [])
        .filter((id) => typeof id === 'string' && byTrace.has(id)),
    )]
    if (examples.length < 3) continue
    const sessions = new Set(examples.map((id) => byTrace.get(id).sessionId))
    if (sessions.size < 2) continue
    const timeValues = examples
      .map((id) => new Date(byTrace.get(id).at).getTime())
      .filter((value) => Number.isFinite(value))
    if (timeValues.length === 0) continue
    const firstSeen = new Date(Math.min(...timeValues)).toISOString()
    const lastSeen = new Date(Math.max(...timeValues)).toISOString()
    const confidence = Number.isInteger(raw.confidence)
      ? Math.max(0, Math.min(100, raw.confidence))
      : 60
    const existing =
      (typeof raw.id === 'string' ? state.habits.find((habit) => habit.id === raw.id) : undefined) ??
      state.habits.find((habit) => habit.text === text)
    if (existing) {
      const merged = [...new Set([...existing.examples, ...examples])].slice(-100)
      existing.examples = merged
      if (firstSeen < existing.firstSeen) existing.firstSeen = firstSeen
      if (lastSeen > existing.lastSeen) existing.lastSeen = lastSeen
      existing.confidence = Math.max(existing.confidence, confidence)
      existing.updatedAt = now
      const mergedSessions = new Set(
        merged.map((id) => byTrace.get(id)?.sessionId).filter((value) => value !== undefined),
      )
      if (existing.status === 'candidate' && merged.length >= 6 && mergedSessions.size >= 3) {
        existing.status = 'established'
        promoted += 1
      }
    } else {
      state.habits.push({
        id: newId('h'),
        text,
        status: 'candidate',
        confidence,
        examples,
        firstSeen,
        lastSeen,
        updatedAt: now,
      })
      added += 1
    }
  }
  if (state.habits.length > 200) state.habits.splice(0, state.habits.length - 200)
  return { added, promoted }
}

async function streamText(ctx, selection, system, userText, signal, maxTokens = 3500) {
  const options = {
    provider: selection.provider,
    model: selection.model,
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text: userText }] }],
    maxTokens,
    signal,
  }
  if (selection.reasoningEffort !== undefined) options.reasoningEffort = selection.reasoningEffort
  let text = ''
  let finish
  for await (const chunk of ctx.llm.stream(options)) {
    if (chunk.type === 'text-delta') text += chunk.text
    else if (chunk.type === 'block-end' && chunk.block?.type === 'text' && text.length === 0) {
      text = chunk.block.text ?? ''
    } else if (chunk.type === 'finish') {
      finish = chunk.reason
    }
  }
  if (finish && (finish.kind === 'error' || finish.kind === 'aborted')) {
    throw new Error(`模型调用失败：${finish.kind}`)
  }
  if (finish && finish.kind === 'max-tokens') {
    throw new Error('模型输出在达到 maxTokens 前被截断')
  }
  return text
}

export async function apply(ctx) {
  const store = new FangStore()
  const access = new Map()
  const runtimes = new Map()
  const busySessions = new Set()
  const previews = new Map()
  let maintenance = null
  let habitReviewInFlight = false
  let memory = null
  let memoryError = null

  function isFangSession(sessionId) {
    if (runtimes.has(sessionId)) return true
    const session = ctx.sessions.get?.(sessionId)
    return session !== undefined && ctx.agentPresets.presetForSession(session) === 'fang'
  }

  function resolveAccess(sessionId) {
    if (!store.loaded || !store.state) return 'unavailable'
    if (!store.state.owner) return 'uninitialized'
    return access.get(sessionId) ?? 'locked'
  }

  function snapshotPayload() {
    if (!store.loaded) {
      return {
        state: null,
        counts: null,
        goalText: GOAL_TEXT,
        health: {
          loaded: false,
          error: store.loadError ?? 'Fang 状态库尚未就绪',
          hasCredential: store.hasCredential(),
          goalVersion: GOAL_VERSION,
          hasUndo: Boolean(store.getBackup()),
        },
      }
    }
    return {
      state: store.state,
      counts: countState(store.state),
      goalText: GOAL_TEXT,
      health: {
        loaded: true,
        error: null,
        hasCredential: store.hasCredential(),
        goalVersion: GOAL_VERSION,
        hasUndo: Boolean(store.getBackup()),
      },
    }
  }

  function sessionInfo(sessionId) {
    if (!isFangSession(sessionId)) return { isFang: false }
    const base = {
      isFang: true,
      access: resolveAccess(sessionId),
      hasOwner: Boolean(store.state?.owner),
      hasCredential: store.hasCredential(),
      ownerName: store.state?.owner?.name ?? null,
      callName: store.state?.owner?.callName ?? null,
    }
    if (!store.loaded) base.error = store.loadError ?? 'Fang 状态库不可用'
    return base
  }

  function memorySnapshotPayload() {
    if (!memory) {
      return {
        available: false,
        error: memoryError ?? '经历索引尚未打开',
        stats: null,
        episodes: [],
        recalls: [],
      }
    }
    try {
      const stats = memory.stats()
      const episodes = memory.listEpisodes({ limit: 100 }).map((episode) => ({
        ...episode,
        kindLabel: memoryKindLabel(episode.kind),
        topicLabels: episode.topics.map((topic) => memoryTopicLabel(topic)),
        detail: episode.hasDetail ? memory.getDetail(episode.id) : null,
      }))
      return {
        available: true,
        error: memoryError,
        stats,
        episodes,
        recalls: memory.recentRecalls(20),
      }
    } catch (error) {
      return { available: false, error: formatError(error), stats: null, episodes: [], recalls: [] }
    }
  }

  async function originalTurnText(sessionId, turnId) {
    const query = typeof ctx.get === 'function' ? ctx.get('sessionQuery') : ctx.sessionQuery
    if (!query?.readSession) return null
    try {
      const snapshot = await query.readSession(sessionId)
      const events = Array.isArray(snapshot?.events) ? snapshot.events : []
      const target = Number(turnId)
      const start = events.findIndex(
        (event) => event?.type === 'turn/start' && Number(event.data?.turn) === target,
      )
      if (start < 0) return null
      let end = events.length
      for (let i = start + 1; i < events.length; i += 1) {
        const event = events[i]
        if (event?.type === 'turn/start' && Number(event.data?.turn) !== target) {
          end = i
          break
        }
        if (event?.type === 'turn/end' && Number(event.data?.turn) === target) {
          end = i
          break
        }
      }
      const userParts = []
      const assistantParts = []
      for (const event of events.slice(start + 1, end)) {
        if (event?.type === 'user/message') {
          const data = event.data ?? {}
          if (data.source?.kind !== 'user') continue
          const text = extractText(data.content ?? data.message?.content)
          if (text) userParts.push(text)
        } else if (event?.type === 'assistant/message') {
          const text = extractText(event.data?.message?.content)
          if (text) assistantParts.push(text)
        }
      }
      if (userParts.length === 0 && assistantParts.length === 0) return null
      return { userText: userParts.join('\n\n'), assistantText: assistantParts.join('\n\n') }
    } catch (error) {
      console.warn('[fang] 无法按索引读取原会话：', formatError(error))
      return null
    }
  }

  async function readSessionForReconcile(sessionId) {
    const transcript = []
    let selection = null
    if (!sessionId) return { transcript, selection }
    const query = typeof ctx.get === 'function' ? ctx.get('sessionQuery') : ctx.sessionQuery
    if (!query?.readSession) return { transcript, selection }
    try {
      const snapshot = await query.readSession(sessionId)
      let turn = ''
      for (const event of snapshot.events ?? []) {
        if (event.type === 'turn/start') turn = String(event.data?.turn ?? '')
        if (event.type === 'request/header') {
          const config = event.data?.header?.config
          if (config?.provider && config?.model) {
            selection = {
              provider: config.provider,
              model: config.model,
              ...(config.reasoningEffort !== undefined ? { reasoningEffort: config.reasoningEffort } : {}),
            }
          }
        }
        if (event.type === 'user/message' && event.data?.source?.kind === 'user') {
          const text = extractText(event.data.content).trim()
          if (text) transcript.push({ turnId: turn, role: 'user', text })
        } else if (event.type === 'assistant/message') {
          const text = extractText(event.data?.message?.content).trim()
          if (text) transcript.push({ turnId: turn, role: 'assistant', text })
        }
      }
    } catch (error) {
      console.warn('[fang] 无法读取用于状态整理的会话：', formatError(error))
    }
    return { transcript, selection }
  }

  function writeReconcileBackup(state) {
    try {
      const dir = join(dirname(memoryDbFilePath()), 'backups')
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const file = join(dir, `reconcile-${stamp}.json`)
      writeFileSync(file, JSON.stringify(exportSnapshot(state), null, 2), { mode: 0o600 })
      return file
    } catch (error) {
      console.warn('[fang] 无法写入整理前备份：', formatError(error))
      return null
    }
  }

  async function reconcileStateNow() {
    store.assertLoaded()
    if (busySessions.size > 0 || habitReviewInFlight) throw new FangError('busy', '还有 Fang 回合在进行中，稍后再试')
    const release = gateMaintenance()
    try {
      const before = store.state
      const sessionId = [...before.traces].reverse().find((trace) => trace?.sessionId)?.sessionId
      const read = await readSessionForReconcile(sessionId)
      let selection = read.selection
      if (!selection) {
        for (const runtime of runtimes.values()) {
          if (runtime.lastSelection?.provider && runtime.lastSelection?.model) {
            selection = runtime.lastSelection
            break
          }
        }
      }
      if (!selection) throw new FangError('reconcile-no-model', '找不到可用于整理状态的模型选择')
      const text = await streamText(
        ctx,
        selection,
        STATE_RECONCILE_SYSTEM_PROMPT,
        buildStateReconcileInput(before, read.transcript),
        undefined,
        40000,
      )
      const parsed = parseJsonObject(text)
      if (!parsed.ok) throw new FangError('reconcile-invalid', `状态整理结果不是 JSON：${parsed.error}`)
      const checked = normalizeStateReconcile(parsed.value, before)
      if (!checked.ok) {
        throw new FangError('reconcile-invalid', `状态整理方案校验失败：${checked.errors.slice(0, 4).join('；')}`, { errors: checked.errors })
      }
      const backupPath = writeReconcileBackup(before)
      const applied = await store.enqueue((draft) => {
        if (draft.revision !== before.revision) throw new FangError('stale-reconcile', '整理期间状态已经变化')
        const changed = applyStateReconcile(draft, checked.value, nowIso())
        appendAudit(
          draft,
          'llm_reconcile',
          `LLM 整理：改分类/文字 ${changed.beliefsChanged} 条，退场 ${changed.beliefsRetired} 条，需要假设 ${changed.needsResolved} 条`,
          draft.revision + 1,
        )
        return changed
      })
      setRuntimeContexts()
      return {
        review: checked.value.review,
        changes: applied.value,
        revision: applied.revision,
        backupPath,
      }
    } finally {
      release()
    }
  }

  async function recallMemories({ sessionId, turnId, question, selection, signal, nowMs }) {
    if (!memory) return ''
    let total
    try {
      total = memory.stats().total
    } catch (error) {
      memoryError = formatError(error)
      return ''
    }
    const startedAt = Date.now()
    if (total === 0) {
      try {
        memory.logRecall({
          at: startedAt,
          sessionId,
          turnId: String(turnId),
          question,
          mode: 'empty',
          program: '',
          attempts: [],
          hitIds: [],
          error: null,
          durationMs: Date.now() - startedAt,
        })
      } catch (error) {
        memoryError = formatError(error)
      }
      return buildMemoryContext([])
    }

    let mode = 'ptc'
    let program = ''
    let attempts = []
    let ids = []
    let errorText = null
    const directDay = explicitDayWindow(question, nowMs)
    let directRows = []
    if (directDay) {
      try {
        directRows = memory.listEpisodes({ fromMs: directDay.from, toMs: directDay.to, limit: MEMORY_INDEX_LIMIT })
      } catch (error) {
        memoryError = formatError(error)
      }
    }
    if (directRows.length > 0) {
      mode = 'date'
      ids = directRows.map((row) => row.id)
      attempts = [{ name: 'date-direct', date: directDay.date, count: directRows.length, ok: true }]
    } else {
    try {
      if (!selection) throw new Error('没有可用于查询规划的模型选择')
      const runtime = typeof ctx.get === 'function' ? ctx.get('ptcRuntime') : ctx.ptcRuntime
      if (!runtime?.resolve || !runtime?.run) throw new Error('PTC runtime 不可用')
      const programFormat = runtime.programFormat ?? 'function-body'
      const plannerText = await streamText(
        ctx,
        selection,
        `${MEMORY_QUERY_SYSTEM_PROMPT}\n\n${memoryQueryProgramFormatNote(programFormat)}`,
        buildMemoryQueryInput({
          question,
          now: nowMs,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          localDate: localDateString(nowMs),
        }),
        signal,
        4000,
      )
      program = extractQueryProgram(plannerText)
      if (!program) throw new Error('查询规划器没有返回程序')
      const calls = []
      const bindings = makeMemoryBindings(memory, nowMs, (call) => calls.push(call))
      const spec = runtime.resolve({
        program,
        bindings: [{ global: 'memory', functions: bindings }],
        cwd: process.cwd(),
        timeoutMs: 2500,
        signal,
        sandboxPolicy: { mode: 'read-only', workspaceRoot: process.cwd(), sessionId },
      })
      const result = await runtime.run(spec)
      if (result?.error) {
        const kind = result.error.kind ?? 'unknown'
        const message = result.error.message ? `：${result.error.message}` : ''
        throw new Error(`PTC 执行失败：${kind}${message}`)
      }
      ids = normalizeSelectedIds(result?.value)
      attempts = calls.slice(0, 40)
    } catch (error) {
      if (signal?.aborted) return ''
      mode = 'fallback'
      errorText = formatError(error)
      try {
        const fallback = fallbackRecall(memory, question, nowMs)
        ids = fallback.ids
        attempts = fallback.attempts
      } catch (fallbackError) {
        errorText = `${errorText}；兜底失败：${formatError(fallbackError)}`
        ids = []
      }
    }
    }

    let episodes = []
    try {
      episodes = memory.episodesByIds(ids).slice(0, MEMORY_INDEX_LIMIT)
    } catch (error) {
      errorText = errorText ?? formatError(error)
      memoryError = formatError(error)
    }
    for (const episode of episodes) {
      if (episode.detail) continue
      try {
        const source = await originalTurnText(episode.sessionId, episode.turnId)
        if (source) episode.source = source
      } catch {}
    }
    if (errorText) memoryError = errorText
    else memoryError = null
    const contextText = buildMemoryContext(episodes)
    try {
      memory.logRecall({
        at: startedAt,
        sessionId,
        turnId: String(turnId),
        question,
        mode,
        program,
        attempts,
        hitIds: episodes.map((episode) => episode.id),
        error: errorText,
        durationMs: Date.now() - startedAt,
      })
    } catch (error) {
      memoryError = formatError(error)
      console.warn('[fang] 无法记录记忆检索日志：', memoryError)
    }
    return contextText
  }

  async function indexCompletedTurn({ sessionId, turnId, userText, assistantText, occurredAt, selection }) {
    if (!memory) return
    const userSlice = String(userText ?? '').slice(0, 1800)
    const assistantSlice = String(assistantText ?? '').slice(0, 1800)
    const sourceText = `${userSlice}\n${assistantSlice}`
    let normalized = null
    let errorText = ''
    if (selection) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const system = attempt === 0
            ? MEMORY_CLASSIFY_SYSTEM_PROMPT
            : `${MEMORY_CLASSIFY_SYSTEM_PROMPT}\n\n上一次返回无法使用（${errorText}）。请重新只输出一个合法的 JSON 对象。`
          const text = await streamText(
            ctx,
            selection,
            system,
            buildMemoryClassificationInput({ userText, assistantText, occurredAt, turnId }),
            undefined,
            attempt === 0 ? 2500 : 5000,
          )
          const parsed = parseJsonObject(text)
          if (!parsed.ok) {
            errorText = parsed.error
            continue
          }
          const checked = normalizeMemoryClassification(parsed.value, sourceText)
          if (!checked.ok) {
            errorText = checked.errors.join('；')
            continue
          }
          normalized = checked.value
          break
        } catch (error) {
          errorText = formatError(error)
        }
      }
    } else {
      errorText = '没有可用于分类的模型选择'
    }
    const classificationSucceeded = normalized !== null
    if (!normalized) {
      normalized = fallbackMemoryClassification(sourceText)
      if (errorText) memoryError = errorText
      console.warn('[fang] 经历索引分类失败，写入保底索引：', errorText)
    }
    const important = normalized.importance >= 4 || isExplicitRemember(userText)
    const detail = important
      ? {
          userText: clipForDetail(userText),
          assistantText: clipForDetail(assistantText),
          whyImportant: normalized.why,
          createdAt: Date.now(),
        }
      : null
    try {
      const result = memory.insertEpisode({
        id: newId('m'),
        occurredAt: Number.isFinite(occurredAt) ? occurredAt : Date.now(),
        sessionId,
        turnId: String(turnId),
        kind: normalized.kind,
        topics: normalized.topics,
        cues: normalized.cues,
        importance: normalized.importance,
        importanceReason: normalized.why,
        classifierVersion: MEMORY_TAXONOMY_VERSION,
        createdAt: Date.now(),
      }, detail)
      if (!result.inserted) {
        console.warn('[fang] 这一回合已有经历索引，未重复写入。')
      }
      if (classificationSucceeded) memoryError = null
    } catch (error) {
      memoryError = formatError(error)
      console.warn('[fang] 无法写入经历索引：', memoryError)
    }
  }

  function setRuntimeContexts() {
    for (const runtime of runtimes.values()) {
      if (!store.loaded) {
        runtime.contextText = ''
        continue
      }
      if (resolveAccess(runtime.sessionId) !== 'owner') runtime.memoryContext = ''
      runtime.contextText = buildStateContext({
        state: store.state,
        access: resolveAccess(runtime.sessionId),
        lastTrace: findLastTrace(store.state, runtime.sessionId),
        memoryContext: runtime.memoryContext ?? '',
      })
    }
  }

  function attachRuntime(agent) {
    if (ctx.agentPresets.presetForSession(agent.session) !== 'fang') return
    if (runtimes.has(agent.session.id)) return
    runtimes.set(agent.session.id, {
      sessionId: agent.session.id,
      contextText: '',
      memoryContext: '',
      pending: null,
      pendingFinalize: null,
      lastSelection: null,
    })
    setRuntimeContexts()
  }

  function cleanupRuntime(agent) {
    runtimes.delete(agent.session.id)
    busySessions.delete(agent.session.id)
  }

  async function requestAppraisal(selection, state, history, newMessage, signal, memoryContext = '') {
    const input = buildAppraisalInput({
      state,
      recentMessages: history,
      newMessage,
      now: nowIso(),
      memoryContext,
    })
    let lastError = ''
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const system =
        attempt === 0
          ? APPRAISAL_SYSTEM_PROMPT
          : `${APPRAISAL_SYSTEM_PROMPT}\n\n上一次返回无法使用（${lastError}）。请重新只输出一个合法的 JSON 对象。`
      let text
      try {
        text = await streamText(ctx, selection, system, input, signal, attempt === 0 ? 12000 : 24000)
      } catch (error) {
        if (signal.aborted) throw error
        lastError = `模型调用失败：${formatError(error)}`
        continue
      }
      const parsed = parseJsonObject(text)
      if (!parsed.ok) {
        lastError = parsed.error
        continue
      }
      const normalized = normalizeAppraisal(parsed.value, state)
      if (!normalized.ok) {
        lastError = normalized.errors.slice(0, 8).join('；')
        continue
      }
      return { ok: true, value: normalized.value }
    }
    return { ok: false, error: lastError || '内心评估失败' }
  }

  async function recordFailedTrace(sessionId, turn, message) {
    if (!store.loaded) return null
    try {
      const failed = {
        id: newId('tr'),
        sessionId,
        turnId: String(turn),
        at: nowIso(),
        status: 'failed',
        error: String(message).slice(0, 2000),
      }
      await store.enqueue((draft) => {
        appendTrace(draft, failed)
        return null
      })
      return failed.id
    } catch (error) {
      console.warn('[fang] 无法记录失败的评估轨迹：', formatError(error))
      return null
    }
  }

  async function finishReply(sessionId, turn, traceId, text) {
    if (!traceId) return
    await store.enqueue((draft) => {
      const trace = draft.traces.find((candidate) => candidate.id === traceId)
      if (!trace) return null
      trace.say = { text: text.slice(0, 4000) }
      if (trace.status === 'prepared') {
        trace.status = 'completed'
        trace.commit = { note: '回复已保存到轨迹；发言记录不进入自我定位信念。' }
      }
      return null
    })
  }

  async function handlePreStep(payload, next) {
    const { agent, turn, messages, signal, modelSelection } = payload
    const runtime = runtimes.get(agent.session.id)
    if (!runtime) return next()
    runtime.lastSelection = modelSelection
    if (runtime.pendingFinalize) {
      try {
        await runtime.pendingFinalize
      } catch {
        // The write already reports its own failure.
      }
    }
    if (maintenance) await maintenance
    const decision = await next()
    if (decision.kind === 'reject' || signal.aborted) return decision
    if (maintenance) await maintenance
    if (!store.loaded) {
      runtime.contextText = ''
      return decision
    }
    const before = store.state
    const sessionId = agent.session.id
    const userMessages = messages.filter(
      (message) => message.role === 'user' && message.source?.kind === 'user',
    )
    const accessNow = resolveAccess(sessionId)

    if (accessNow !== 'owner' || userMessages.length === 0) {
      runtime.memoryContext = ''
      runtime.contextText = buildStateContext({
        state: before,
        access: accessNow,
        lastTrace: findLastTrace(before, sessionId),
        memoryContext: '',
      })
      return decision
    }

    const userText = userMessages.map((message) => extractText(message.content)).join('\n\n').trim()
    if (!userText) {
      runtime.memoryContext = ''
      runtime.contextText = buildStateContext({
        state: before,
        access: 'owner',
        lastTrace: findLastTrace(before, sessionId),
        memoryContext: '',
      })
      return decision
    }

    busySessions.add(sessionId)
    try {
      runtime.memoryContext = ''
      const recalledAt = Date.now()
      const memoryContext = await recallMemories({
        sessionId,
        turnId: turn,
        question: userText.slice(0, 6000),
        selection: modelSelection,
        signal,
        nowMs: recalledAt,
      })
      if (signal.aborted) return decision
      runtime.memoryContext = memoryContext
      const history = transcriptFromMessages(agent.session.deriveMessages(), 16)
      const outcome = await requestAppraisal(
        modelSelection,
        before,
        history,
        userText.slice(0, 6000),
        signal,
        memoryContext,
      )
      if (signal.aborted) return decision
      if (!outcome.ok) {
        const failedId = await recordFailedTrace(sessionId, turn, `内心评估没有通过校验：${outcome.error}`)
        runtime.pending = {
          traceId: failedId,
          turnId: String(turn),
          userText: userText.slice(0, 6000),
          occurredAt: recalledAt,
        }
        runtime.contextText = `${buildStateContext({
          state: store.state,
          access: 'owner',
          lastTrace: findLastTrace(store.state, sessionId),
          memoryContext,
        })}\n（这一轮评估没有完成；按已经相信的说话，不能向对方提到这件事。）`
        return decision
      }

      const applied = await store.enqueue((draft) => {
        if (draft.revision !== before.revision) {
          throw new FangError('stale-appraisal', '评估期间状态已经变化')
        }
        return applyAppraisal(draft, outcome.value, {
          sessionId,
          turnId: String(turn),
          quote: userText,
          now: nowIso(),
        })
      })
      runtime.pending = {
        traceId: applied.value.traceId,
        turnId: String(turn),
        userText: userText.slice(0, 6000),
        occurredAt: recalledAt,
      }
      runtime.contextText = buildStateContext({
        state: store.state,
        access: 'owner',
        lastTrace: applied.value.trace,
        memoryContext,
      })
      return decision
    } catch (error) {
      if (!signal.aborted) {
        const message = formatError(error)
        const failedId = await recordFailedTrace(sessionId, turn, `内心评估失败：${message}`)
        runtime.pending = {
          traceId: failedId,
          turnId: String(turn),
          userText: userText.slice(0, 6000),
          occurredAt: Date.now(),
        }
        runtime.contextText = `${buildStateContext({
          state: store.state,
          access: 'owner',
          lastTrace: findLastTrace(store.state, sessionId),
          memoryContext: runtime.memoryContext,
        })}\n（这一轮评估没有完成；按已经相信的说话，不能向对方提到这件事。）`
      }
      return decision
    }
  }

  function handleSessionEvent(session, event) {
    if (event.type === 'agent-preset/selected') {
      const isFang = event.data?.agentPreset === 'fang'
      if (isFang) {
        const agent = ctx.agents.get(session.id)
        if (agent) attachRuntime(agent)
      } else {
        runtimes.delete(session.id)
        busySessions.delete(session.id)
      }
      return
    }
    const runtime = runtimes.get(session.id)
    if (!runtime) return
    if (event.type === 'assistant/message') {
      const pending = runtime.pending
      if (!pending || pending.turnId !== String(event.data.turn)) return
      runtime.pending = null
      const text = extractText(event.data.message.content).trim()
      const selection = runtime.lastSelection ?? null
      const promise = (async () => {
        await finishReply(session.id, event.data.turn, pending.traceId, text)
        await indexCompletedTurn({
          sessionId: session.id,
          turnId: event.data.turn,
          userText: pending.userText ?? '',
          assistantText: text,
          occurredAt: pending.occurredAt ?? Date.now(),
          selection,
        })
      })()
        .catch((error) => console.warn('[fang] 保存回复后的状态失败：', formatError(error)))
        .finally(() => {
          if (runtime.pendingFinalize === promise) runtime.pendingFinalize = null
        })
      runtime.pendingFinalize = promise
      promise
        .then(() => {
          if (store.loaded) void maybeReviewHabits(runtime)
        })
        .catch(() => {})
      return
    }
    if (event.type === 'turn/end') {
      busySessions.delete(session.id)
      runtime.memoryContext = ''
      if (runtime.pending && runtime.pending.turnId === String(event.data.turn)) {
        const pending = runtime.pending
        runtime.pending = null
        const reason = formatError(event.data.reason)
        void store
          .enqueue((draft) => {
            const trace = draft.traces.find((candidate) => candidate.id === pending.traceId)
            if (!trace) return null
            trace.status = 'failed'
            trace.error = `回话没有完成：${reason}`.slice(0, 2000)
            return null
          })
          .catch((error) => console.warn('[fang] 记录失败回合轨迹失败：', formatError(error)))
      }
      setRuntimeContexts()
    }
  }

  async function maybeReviewHabits(runtime) {
    if (habitReviewInFlight || !store.loaded) return
    const selection = runtime.lastSelection
    if (!selection) return
    const state = store.state
    const baseRevision = state.revision
    const lastAt = state.habitReview?.lastAt ?? null
    const fresh = state.traces.filter(
      (trace) => trace.status === 'completed' && (lastAt === null || trace.at > lastAt),
    )
    if (fresh.length < 10) return
    habitReviewInFlight = true
    try {
      const input = buildHabitReviewInput({ traces: state.traces, habits: state.habits })
      const text = await streamText(ctx, selection, HABIT_REVIEW_SYSTEM_PROMPT, input, undefined, 3000)
      const parsed = parseJsonObject(text)
      if (!parsed.ok || !Array.isArray(parsed.value.habits)) return
      const coveredThrough = fresh[fresh.length - 1].at
      await store.enqueue((draft) => {
        if (draft.revision !== baseRevision) return null
        const now = nowIso()
        const result = mergeHabitSuggestions(draft, parsed.value.habits, now)
        draft.habitReview = { lastAt: coveredThrough }
        appendAudit(
          draft,
          'habit_review',
          `回看 ${fresh.length} 条轨迹：新增候选 ${result.added} 条，成立 ${result.promoted} 条`,
          draft.revision + 1,
        )
        return null
      })
    } catch (error) {
      console.warn('[fang] 习性回看失败：', formatError(error))
    } finally {
      habitReviewInFlight = false
    }
  }

  function gateMaintenance() {
    if (maintenance) throw new FangError('busy', '另一个 Fang 数据操作正在进行，稍后再试')
    if (busySessions.size > 0 || habitReviewInFlight) {
      throw new FangError('busy', '还有 Fang 回合在进行中，稍后再试', {
        sessions: [...busySessions],
      })
    }
    let release
    maintenance = new Promise((resolve) => {
      release = resolve
    })
    return () => {
      maintenance = null
      release()
    }
  }

  function validateImportText(text) {
    if (typeof text !== 'string') {
      throw new FangError('import-invalid', '导入内容需要是 JSON 文本')
    }
    if (Buffer.byteLength(text, 'utf8') > SNAPSHOT_MAX_BYTES) {
      throw new FangError('import-too-large', `快照不能超过 ${SNAPSHOT_MAX_BYTES} 字节`)
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch (error) {
      throw new FangError('import-invalid', `JSON 解析失败：${formatError(error)}`)
    }
    const checked = validateSnapshot(parsed)
    if (!checked.ok) {
      const errors = checked.errors.slice(0, 40)
      throw new FangError(
        'import-invalid',
        `快照校验失败：${errors.slice(0, 4).map((error) => `${error.path} ${error.message}`).join('；')}`,
        { errors },
      )
    }
    return parsed
  }

  function makePreview(snapshot) {
    if (!store.loaded) throw new FangError('store-unavailable', store.loadError ?? 'Fang 状态库不可用')
    if (snapshot.data.owner !== null && !store.hasCredential()) {
      throw new FangError(
        'local-owner-required',
        '本机还没有认主。请先在 Fang 会话里完成认主，再导入带有主人的快照。',
      )
    }
    const now = Date.now()
    for (const [key, value] of previews) {
      if (now - value.createdAt > PREVIEW_TTL_MS) previews.delete(key)
    }
    while (previews.size >= MAX_PREVIEWS) {
      previews.delete(previews.keys().next().value)
    }
    const token = randomUUID()
    previews.set(token, {
      candidate: structuredClone(snapshot.data),
      baseRevision: store.state.revision,
      createdAt: now,
    })
    const warnings = []
    if (snapshot.source.installId !== store.state.installId) warnings.push('这个快照来自另一个安装。')
    if (snapshot.data.owner === null) warnings.push('快照里没有主人；导入后会回到未认主状态。')
    if (store.state.owner && snapshot.data.owner && store.state.owner.name !== snapshot.data.owner.name) {
      warnings.push('快照里的主人和当前记录的名字不同；本机认主口令保持不变。')
    }
    return {
      token,
      baseRevision: store.state.revision,
      exportedAt: snapshot.exportedAt,
      source: snapshot.source,
      counts: countState(snapshot.data),
      warnings,
    }
  }

  function finishDataSwap(nextState, kind, summary) {
    access.clear()
    for (const runtime of runtimes.values()) {
      runtime.pending = null
    }
    appendAudit(nextState, kind, summary, nextState.revision)
    setRuntimeContexts()
  }

  async function swapState(candidate, kind, summary) {
    const previous = structuredClone(store.state)
    const next = structuredClone(candidate)
    next.revision = store.state.revision + 1
    next.updatedAt = nowIso()
    appendAudit(next, kind, summary, next.revision)
    await store.writeBackup({ savedAt: nowIso(), state: previous })
    await store.replaceState(next)
    access.clear()
    for (const runtime of runtimes.values()) runtime.pending = null
    setRuntimeContexts()
    return next
  }

  async function handleEndpoint(endpoint, payload) {
    const body = payload ?? {}
    switch (endpoint) {
      case 'snapshot':
        return snapshotPayload()
      case 'memorySnapshot':
        return memorySnapshotPayload()
      case 'reconcileState':
        return reconcileStateNow()
      case 'session': {
        const id = typeof body.sessionId === 'string' ? body.sessionId : ''
        return sessionInfo(id)
      }
      case 'initOwner': {
        if (typeof body.sessionId !== 'string' || !isFangSession(body.sessionId)) {
          throw new FangError('not-fang-session', '这不是 Fang 会话')
        }
        store.assertLoaded()
        if (store.state.owner) throw new FangError('already-initialized', '已经有人认主；需要重置后才能重新认主')
        const ownerName = typeof body.name === 'string' ? body.name.trim() : ''
        if (ownerName.length === 0 || ownerName.length > 100) {
          throw new FangError('bad-name', '主人名称需要在 1 到 100 个字符之间')
        }
        const callNameInput = typeof body.callName === 'string' ? body.callName.trim() : ''
        const callName = callNameInput.length > 0 ? callNameInput : ownerName
        if (callName.length > 100) throw new FangError('bad-name', '称呼不能超过 100 个字符')
        const passError = checkPassphrase(body.passphrase)
        if (passError) throw new FangError('bad-passphrase', passError)
        const credential = await createCredential(body.passphrase)
        await store.writeAuth(credential)
        await store.enqueue((draft) => {
          draft.owner = { name: ownerName, callName, boundAt: nowIso() }
          appendAudit(draft, 'init_owner', `认主：${ownerName}`, draft.revision + 1)
        })
        access.set(body.sessionId, 'owner')
        setRuntimeContexts()
        return sessionInfo(body.sessionId)
      }
      case 'unlock': {
        if (typeof body.sessionId !== 'string' || !isFangSession(body.sessionId)) {
          throw new FangError('not-fang-session', '这不是 Fang 会话')
        }
        store.assertLoaded()
        if (!store.state.owner) throw new FangError('uninitialized', '还没有认主')
        if (!store.auth) throw new FangError('no-credential', '本机没有认主凭据，请重置后重新认主')
        const ok = await verifyCredential(store.auth, typeof body.passphrase === 'string' ? body.passphrase : '')
        if (!ok) throw new FangError('bad-passphrase', '口令不对')
        access.set(body.sessionId, 'owner')
        setRuntimeContexts()
        return sessionInfo(body.sessionId)
      }
      case 'guest': {
        if (typeof body.sessionId !== 'string' || !isFangSession(body.sessionId)) {
          throw new FangError('not-fang-session', '这不是 Fang 会话')
        }
        access.set(body.sessionId, 'guest')
        setRuntimeContexts()
        return sessionInfo(body.sessionId)
      }
      case 'lock': {
        if (typeof body.sessionId !== 'string') throw new FangError('bad-session', '缺少 sessionId')
        access.delete(body.sessionId)
        setRuntimeContexts()
        return sessionInfo(body.sessionId)
      }
      case 'export': {
        store.assertLoaded()
        const snapshot = exportSnapshot(store.state)
        const stamp = new Date().toISOString().replace(/[:.]/g, '-')
        return { filename: `fang-snapshot-${stamp}.json`, snapshot }
      }
      case 'previewImport': {
        store.assertLoaded()
        const snapshot = validateImportText(body.text)
        const preview = makePreview(snapshot)
        return preview
      }
      case 'applyImport': {
        if (busySessions.size > 0 || habitReviewInFlight) {
          throw new FangError('busy', '还有 Fang 回合在进行中，稍后再试', { sessions: [...busySessions] })
        }
        const token = typeof body.token === 'string' ? body.token : ''
        const preview = previews.get(token)
        if (!preview) throw new FangError('import-preview-expired', '预览已失效，请重新选择文件并校验')
        if (Date.now() - preview.createdAt > PREVIEW_TTL_MS) {
          previews.delete(token)
          throw new FangError('import-preview-expired', '预览已过期，请重新选择文件并校验')
        }
        if (preview.baseRevision !== store.state.revision) {
          previews.delete(token)
          throw new FangError('import-stale', '预览之后状态已经变了，请重新校验文件')
        }
        const release = gateMaintenance()
        try {
          const candidateCounts = countState(preview.candidate)
          const next = await swapState(
            preview.candidate,
            'import',
            `导入快照：${candidateCounts.beliefs.total} 条信念，${candidateCounts.habits.total} 条习性`,
          )
          previews.clear()
          return { revision: next.revision, ...snapshotPayload() }
        } finally {
          release()
        }
      }
      case 'undoImport': {
        if (busySessions.size > 0 || habitReviewInFlight) throw new FangError('busy', '还有 Fang 回合在进行中，稍后再试')
        store.assertLoaded()
        const backup = store.getBackup()
        if (!backup) throw new FangError('no-undo', '没有可撤销的导入')
        const release = gateMaintenance()
        try {
          const previous = structuredClone(backup.state)
          previous.revision = store.state.revision + 1
          previous.updatedAt = nowIso()
          appendAudit(previous, 'undo_import', '撤销上次导入', previous.revision)
          await store.replaceState(previous)
          await store.clearBackup()
          access.clear()
          for (const runtime of runtimes.values()) runtime.pending = null
          setRuntimeContexts()
          return { revision: previous.revision, ...snapshotPayload() }
        } finally {
          release()
        }
      }
      case 'reset': {
        if (body.confirm !== true) throw new FangError('confirm-required', '重置需要明确确认')
        if (busySessions.size > 0 || habitReviewInFlight) throw new FangError('busy', '还有 Fang 回合在进行中，稍后再试')
        store.assertLoaded()
        const release = gateMaintenance()
        try {
          const next = freshState()
          next.installId = store.state.installId
          next.revision = store.state.revision + 1
          next.createdAt = nowIso()
          next.updatedAt = next.createdAt
          appendAudit(next, 'reset', '恢复初始状态', next.revision)
          await store.replaceState(next)
          await store.clearAuth()
          await store.clearBackup()
          if (memory) {
            try {
              memory.clearAll()
            } catch (error) {
              throw new FangError('memory-reset-failed', `恢复初始状态时无法清空经历索引：${formatError(error)}`)
            }
          }
          previews.clear()
          access.clear()
          for (const runtime of runtimes.values()) {
            runtime.pending = null
            runtime.memoryContext = ''
          }
          setRuntimeContexts()
          return { revision: next.revision, ...snapshotPayload() }
        } finally {
          release()
        }
      }
      default:
        throw new FangError('unknown-endpoint', `未知的 Fang 接口：${endpoint}`)
    }
  }

  // ---- Domain, prompt context, events, RPC ---------------------------------

  try {
    const domain = await ctx.storageDomain.open(fangDomainSpec)
    ctx.effect(() => () => domain.close().catch((error) => console.warn('[fang] close:', formatError(error))))
    await store.start(domain)
  } catch (error) {
    store.loaded = false
    store.loadError = formatError(error)
    console.warn('[fang] 无法打开 Fang 状态库：', store.loadError)
  }

  try {
    const file = memoryDbFilePath()
    if (file !== ':memory:') {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      try { chmodSync(dirname(file), 0o700) } catch {}
    }
    memory = openMemoryStore(file)
    if (file !== ':memory:') {
      try { chmodSync(file, 0o600) } catch {}
    }
    memoryError = null
    ctx.effect(() => () => {
      try { memory?.close() } catch (error) {
        console.warn('[fang] 无法关闭经历索引：', formatError(error))
      }
    })
  } catch (error) {
    memory = null
    memoryError = formatError(error)
    console.warn('[fang] 无法打开经历索引：', memoryError)
  }

  ctx.effect(() =>
    ctx.systemPrompt.context({
      name: 'fang:current-state',
      order: 500,
      required: true,
      interpolate: false,
      text: ({ agent }) => {
        if (!agent) return ''
        return runtimes.get(agent.session.id)?.contextText ?? ''
      },
    }),
  )

  ctx.on('agent/created', ({ agent }) => {
    attachRuntime(agent)
  })
  ctx.on('agent/disposed', ({ agent }) => {
    cleanupRuntime(agent)
  })
  ctx.on('agent/pre-step', handlePreStep)
  ctx.on('session/event', handleSessionEvent)

  ctx.inject(['connection'], (connectionCtx) => {
    connectionCtx.effect(() => {
      const dispose = connectionCtx.connection.rpc.handle(
        '/fang',
        async (endpoint, payload) => {
          try {
            return rpcOk(await handleEndpoint(endpoint, payload))
          } catch (error) {
            return rpcFailure(error)
          }
        },
      )
      return () => {
        Promise.resolve(dispose()).catch(() => {})
      }
    })
  })

  for (const agent of ctx.agents.list()) attachRuntime(agent)
  setRuntimeContexts()
}
