import test from 'node:test'
import assert from 'node:assert/strict'
import { openMemoryStore } from '../memory-store.js'
import {
  isExplicitRemember,
  normalizeMemoryClassification,
  fallbackMemoryClassification,
} from '../memory-taxonomy.js'
import {
  buildMemoryContext,
  buildMemoryQueryInput,
  MEMORY_CLASSIFY_SYSTEM_PROMPT,
  MEMORY_QUERY_SYSTEM_PROMPT,
  memoryQueryProgramFormatNote,
} from '../memory-prompts.js'
import {
  APPRAISAL_SYSTEM_PROMPT,
  HABIT_REVIEW_SYSTEM_PROMPT,
  PERSONA_TEXT,
} from '../prompts.js'
import {
  extractQueryProgram,
  fallbackRecall,
  localDayWindow,
  makeMemoryBindings,
  normalizeSelectedIds,
  resolveDayWindow,
} from '../memory-recall.js'

function seed(store, overrides = {}) {
  const occurredAt = overrides.occurredAt ?? Date.now()
  return store.insertEpisode({
    id: overrides.id ?? 'm_test',
    occurredAt,
    sessionId: overrides.sessionId ?? 's1',
    turnId: overrides.turnId ?? '1',
    kind: overrides.kind ?? 'self_disclosure',
    topics: overrides.topics ?? ['self'],
    cues: overrides.cues ?? ['跟不上'],
    importance: overrides.importance ?? 2,
    importanceReason: overrides.importanceReason ?? '',
    classifierVersion: 'test',
    createdAt: Date.now(),
  }, overrides.detail ?? null)
}

test('memory taxonomy: fixed vocabulary, valid cues, importance', () => {
  const source = '我最近总觉得自己跟不上别人。\n不要急，先把那句话放下。'
  const good = normalizeMemoryClassification({
    kind: 'self_disclosure',
    topics: ['self', 'nonsense', 'relationship'],
    cues: ['跟不上', '不存在', '别人'],
    importance: 4,
    why: '第一次说起这件事',
  }, source)
  assert.equal(good.ok, true)
  assert.deepEqual(good.value.topics, ['self', 'relationship'])
  assert.deepEqual(good.value.cues, ['跟不上', '别人'])
  assert.equal(good.value.importance, 4)
  assert.ok(good.warnings.some((line) => line.includes('nonsense')))
  assert.ok(good.warnings.some((line) => line.includes('不存在')))

  const badKind = normalizeMemoryClassification({ kind: 'made_up', importance: 2 }, source)
  assert.equal(badKind.ok, false)
  const badImportance = normalizeMemoryClassification({ kind: 'other', importance: 9 }, source)
  assert.equal(badImportance.ok, false)
  assert.deepEqual(fallbackMemoryClassification(), {
    kind: 'other', topics: ['other'], cues: [], importance: 1, why: '',
  })
  assert.equal(isExplicitRemember('请记住这件事'), true)
  assert.equal(isExplicitRemember('我不太确定'), false)
})

test('prompts call the user 主人 instead of the older Ta wording', () => {
  const talkingPrompts = [
    PERSONA_TEXT,
    APPRAISAL_SYSTEM_PROMPT,
    MEMORY_CLASSIFY_SYSTEM_PROMPT,
    MEMORY_QUERY_SYSTEM_PROMPT,
  ]
  for (const prompt of [...talkingPrompts, HABIT_REVIEW_SYSTEM_PROMPT]) {
    assert.doesNotMatch(prompt, /\bTa\b/)
  }
  for (const prompt of talkingPrompts) {
    assert.match(prompt, /主人/)
  }
})

test('memory store: insert, dedupe, filters, Chinese FTS, details and logs', () => {
  const store = openMemoryStore(':memory:')
  const now = Date.now()
  const first = seed(store, {
    id: 'm_one',
    occurredAt: now - 1000,
    cues: ['跟不上', '别人'],
    detail: { userText: '我觉得跟不上别人', assistantText: '那是哪件事？', whyImportant: '重要', createdAt: now },
  })
  assert.equal(first.inserted, true)
  const again = seed(store, { id: 'm_two', occurredAt: now - 1000, cues: ['跟不上', '别人'] })
  assert.equal(again.inserted, false)
  assert.equal(again.id, 'm_one')

  seed(store, {
    id: 'm_three',
    occurredAt: now - 2000,
    sessionId: 's2',
    turnId: '2',
    kind: 'agreement',
    topics: ['relationship'],
    cues: ['约定'],
  })
  assert.equal(store.stats().total, 2)
  assert.equal(store.stats().details, 1)
  assert.deepEqual(store.searchText('跟不上').map((row) => row.id), ['m_one'])
  assert.deepEqual(store.searchText(['约定']).map((row) => row.id), ['m_three'])
  assert.deepEqual(store.listEpisodes({ kinds: ['agreement'] }).map((row) => row.id), ['m_three'])
  assert.deepEqual(store.listEpisodes({ topics: ['relationship'] }).map((row) => row.id), ['m_three'])
  assert.deepEqual(store.listEpisodes({ minImportance: 3 }).map((row) => row.id), [])
  assert.deepEqual(store.listEpisodes({ fromMs: now - 1500, toMs: now }).map((row) => row.id), ['m_one'])
  assert.equal(store.getDetail('m_one').userText, '我觉得跟不上别人')
  assert.equal(store.getDetail('m_three'), null)
  assert.equal(store.episodesByIds(['m_one', 'missing']).length, 1)

  for (let i = 0; i < 205; i += 1) {
    store.logRecall({
      at: now + i,
      sessionId: 's1',
      turnId: String(i),
      question: `问题${i}`,
      mode: 'ptc',
      program: 'return { ids: [] }',
      attempts: [{ name: 'search', count: 0 }],
      hitIds: [],
      durationMs: 1,
    })
  }
  assert.equal(store.stats().recalls, 200)
  assert.equal(store.recentRecalls(1)[0].question, '问题204')
  store.clearAll()
  assert.equal(store.stats().total, 0)
  assert.equal(store.stats().recalls, 0)
  store.close()
})

test('memory store: persists across reopen', async (t) => {
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fang-mem-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'test.sqlite')
  let store = openMemoryStore(file)
  seed(store, { id: 'm_persist', cues: ['持续'] })
  store.close()
  store = openMemoryStore(file)
  assert.deepEqual(store.searchText('持续').map((row) => row.id), ['m_persist'])
  store.close()
})

test('memory time windows respect local days and do not silently replace missing dates', () => {
  const noon = new Date(2026, 11, 26, 12, 0, 0).getTime()
  const yesterday = resolveDayWindow('昨天', noon)
  assert.equal(yesterday.date, '2026-12-25')
  const insideYesterday = new Date(2026, 11, 25, 12, 0, 0).getTime()
  assert.ok(yesterday.from <= insideYesterday && insideYesterday < yesterday.to)
  assert.deepEqual(resolveDayWindow('2026-12-25', noon), yesterday)
  assert.equal(resolveDayWindow('2026-02-31', noon), null)
  assert.equal(resolveDayWindow('不是日期', noon), null)
  assert.equal(localDayWindow(noon).date, '2026-12-26')
})

test('memory recall: PTC ids normalize, queries are fenced cleanly, fallback respects dates/content', () => {
  assert.deepEqual(normalizeSelectedIds({ ids: ['a', 'a', 3, '', 'b'] }), ['a', 'b'])
  assert.deepEqual(normalizeSelectedIds(['x', 'y']), ['x', 'y'])
  assert.equal(normalizeSelectedIds({ nope: true }).length, 0)
  assert.equal(extractQueryProgram('```js\nreturn { ids: [] }\n```'), 'return { ids: [] }')
  assert.equal(extractQueryProgram('return { ids: [] }'), 'return { ids: [] }')

  const store = openMemoryStore(':memory:')
  const noon = new Date(2026, 11, 26, 12, 0, 0).getTime()
  seed(store, { id: 'm_yesterday', occurredAt: noon - 24 * 3600 * 1000, cues: ['太空', '想去'] })
  const dayHit = fallbackRecall(store, '我昨天说了什么？', noon)
  assert.deepEqual(dayHit.ids, ['m_yesterday'])
  assert.match(dayHit.attempts[0].name, /^fallback-day/)
  const textHit = fallbackRecall(store, '你还记得太空吗？', noon + 3 * 24 * 3600 * 1000)
  assert.deepEqual(textHit.ids, ['m_yesterday'])
  assert.match(textHit.attempts[0].name, /^fallback-text/)
  assert.deepEqual(fallbackRecall(store, '昨天完全没有这件事', noon + 4 * 24 * 3600 * 1000).ids, [])
  store.close()
})

test('memory query bindings are read-only and expose resolvable hits', async () => {
  const store = openMemoryStore(':memory:')
  const noon = new Date(2026, 11, 26, 12, 0, 0).getTime()
  seed(store, {
    id: 'm_bind',
    occurredAt: noon,
    cues: ['跟不上', '别人'],
    importance: 4,
    detail: { userText: '我最近总觉得自己跟不上别人', assistantText: '那是哪件事？', whyImportant: '重要', createdAt: noon },
  })
  const calls = []
  const memory = makeMemoryBindings(store, noon, (call) => calls.push(call))
  const window = await memory.day('今天')
  assert.equal(window.date, '2026-12-26')
  const rows = await memory.search({ from: window.from, to: window.to, limit: 4 })
  assert.equal(rows[0].id, 'm_bind')
  assert.equal(rows[0].date, '2026-12-26')
  assert.equal(rows[0].hasDetail, true)
  assert.equal((await memory.search({ text: ['跟不上'] }))[0].id, 'm_bind')
  assert.equal((await memory.search({ topics: ['self'] }))[0].id, 'm_bind')
  assert.equal((await memory.detail('m_bind')).userText, '我最近总觉得自己跟不上别人')
  assert.equal((await memory.detail('missing')), null)
  assert.equal((await memory.stats()).total, 1)
  assert.ok(calls.length >= 5)
  store.close()
})

test('memory context is a bounded directory, with an explicit no-hit guard', () => {
  const hit = {
    occurredAt: new Date(2026, 11, 26, 19, 0, 0).getTime(),
    kind: 'self_disclosure',
    topics: ['self'],
    cues: ['跟不上', '别人'],
    importance: 4,
    importanceReason: '第一次坦白',
    detail: { userText: '我最近总觉得自己跟不上别人', assistantText: '那是哪件事？' },
  }
  const context = buildMemoryContext([hit])
  assert.match(context, /2026-12-26/)
  assert.match(context, /自述/)
  assert.match(context, /原话|原文摘录/)
  assert.match(context, /我最近总觉得自己跟不上别人/)
  assert.match(buildMemoryContext([]), /没有命中任何经历索引/)
  const input = JSON.parse(buildMemoryQueryInput({
    question: '昨天说了什么', now: hit.occurredAt, timeZone: 'Asia/Shanghai', localDate: '2026-12-26',
  }))
  assert.equal(input.today, '2026-12-26')
  assert.equal(input.question, '昨天说了什么')
  assert.match(memoryQueryProgramFormatNote('function-body'), /return \{ ids/)
  assert.match(memoryQueryProgramFormatNote('scoped-repl'), /不要使用顶层 return/)
  assert.doesNotMatch(memoryQueryProgramFormatNote('scoped-repl'), /最后用 `return/)
})
