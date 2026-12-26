import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'
import { freshState } from '../schema.js'

function makeDomain() {
  let global = { ...freshState(), installId: '' }
  const tables = { auth: new Map(), backup: new Map() }
  return {
    get current() { return global },
    global: {
      get: () => global,
      set: async (value) => { global = value },
    },
    table(name) {
      const map = tables[name]
      return {
        get: (key) => map.get(key),
        put: async (key, value) => { map.set(key, value) },
        delete: async (key) => map.delete(key),
      }
    },
  }
}

function userMessage(text) {
  return { role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }
}

const appraisal = {
  beliefChanges: {
    add: [{ area: 'situation', text: '他这句话是在试探我会不会松口。', confidence: 62, inertia: 2 }],
    update: [],
    retire: [],
  },
  threadChanges: { add: [{ type: 'topic', text: '他到底想不想去' }], resolve: [], drop: [] },
  worldview: {
    purpose: '想确认自己有没有被认真对待。',
    question: '你会不会否定我。',
    information: '他说话很小心。',
    inference: '他在观察我的反应。',
    concept: '试探',
    assumption: '先亮底牌会输。',
    implication: '如果一直绕，就聊不到真事。',
    viewpoint: '坐在对面的人。',
  },
  need: {
    text: '先被准确看见，而不是被顺着。',
    confidence: 55,
    evidence: ['他的用词前后不一致。'],
    alternative: '他可能只是随口一问。',
    test: '把一个具体判断说出口，看他愿不愿意纠正。',
  },
  intent: '不抢先安慰，先照他原话核一遍。',
  avoid: '不拿“我懂你”糊过去。',
  audit: {
    clarity: '清楚',
    accuracy: '证据少',
    precision: '需要再问一句',
    relevance: '相关',
    depth: '看到试探和自保',
    breadth: '有别的解释',
    logic: '前提到结论连得上',
    significance: '这是此刻的要害',
    fairness: '没有为了赢而偏',
    unresolved: '他的试探是在意，还是习惯？',
  },
}

async function waitFor(predicate, attempts = 200) {
  for (let i = 0; i < attempts; i += 1) {
    if (predicate()) return true
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  return predicate()
}

test('host apply: init, owner turn, trace, session lock, export/import, reset', async () => {
  const domain = makeDomain()
  const handlers = new Map()
  const contextProviders = []
  const sessions = new Map()
  const llmCalls = []
  const presetBySession = new Map()
  let rpc

  const ctx = {
    storageDomain: { open: async () => domain },
    sessions: { get: (id) => sessions.get(id), list: () => [] },
    agents: {
      list: () => [],
      get: (id) => {
        const found = sessions.get(id)
        return found ? { session: found } : undefined
      },
    },
    agentPresets: {
      presetForSession: (session) => presetBySession.get(session) ?? session?.header?.agentPreset ?? null,
    },
    llm: {
      async *stream(options) {
        llmCalls.push(options)
        yield { type: 'text-delta', index: 0, text: JSON.stringify(appraisal) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
    systemPrompt: {
      context(definition) {
        contextProviders.push(definition)
        return () => {}
      },
    },
    effect(fn) {
      const dispose = fn()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, [])
      handlers.get(name).push(fn)
      return () => {}
    },
    inject(names, callback) {
      callback({
        effect(fn) {
          const dispose = fn()
          return typeof dispose === 'function' ? dispose : () => {}
        },
        connection: {
          rpc: {
            handle(channel, handler) {
              assert.equal(channel, '/fang')
              rpc = async (endpoint, payload) => handler(endpoint, payload, new AbortController().signal, {})
              return async () => {}
            },
          },
        },
      })
    },
  }

  await apply(ctx)
  assert.ok(rpc, 'RPC handler registered')
  assert.equal(contextProviders.length, 1)

  let snap = await rpc('snapshot', {})
  assert.equal(snap.ok, true)
  assert.equal(snap.value.state.owner, null)
  assert.equal(snap.value.health.loaded, true)

  const session = { id: 'sess-a', header: { agentPreset: 'standard' }, deriveMessages: () => [] }
  sessions.set(session.id, session)
  const agent = { session }
  for (const handler of handlers.get('agent/created') ?? []) handler({ agent })

  // A new session starts with the default preset. Selecting Fang on the blank
  // session remounts its composition without creating another Agent and does
  // not rewrite the session header; the current preset projection decides.
  let info = await rpc('session', { sessionId: session.id })
  assert.equal(info.value.isFang, false)
  presetBySession.set(session, 'fang')
  for (const handler of handlers.get('session/event') ?? []) {
    handler(session, { type: 'agent-preset/selected', data: { agentPreset: 'fang' } })
  }

  info = await rpc('session', { sessionId: session.id })
  assert.equal(info.value.isFang, true)
  assert.equal(info.value.access, 'uninitialized')

  const init = await rpc('initOwner', {
    sessionId: session.id,
    name: '测试主人',
    callName: '阿主',
    passphrase: 'four',
  })
  assert.equal(init.ok, true)
  assert.equal(init.value.access, 'owner')
  assert.equal(domain.current.owner.name, '测试主人')
  assert.ok(domain.table('auth').get('owner'))

  const preStep = handlers.get('agent/pre-step')[0]
  const decision = await preStep(
    {
      agent,
      turn: 1,
      step: 1,
      messages: [userMessage('你是不是在敷衍我？')],
      signal: new AbortController().signal,
      modelSelection: { provider: 'p', model: 'm' },
    },
    async () => ({ kind: 'enter', messages: [userMessage('你是不是在敷衍我？')] }),
  )
  assert.equal(decision.kind, 'enter')
  assert.equal(llmCalls.length, 1)
  assert.equal(llmCalls[0].provider, 'p')
  assert.equal(llmCalls[0].model, 'm')
  assert.ok(llmCalls[0].system.includes('保罗'))

  snap = await rpc('snapshot', {})
  assert.equal(snap.value.state.beliefs.length, 1)
  assert.equal(snap.value.state.traces.length, 1)
  assert.equal(snap.value.state.traces[0].status, 'prepared')
  const contextualText = contextProviders[0].text({ agent })
  assert.match(contextualText, /说话者：主人/)
  assert.match(contextualText, /试探/)

  for (const handler of handlers.get('session/event') ?? []) {
    handler(session, {
      type: 'assistant/message',
      data: { turn: 1, message: { content: [{ type: 'text', text: '我没有敷衍你。你刚才那句话，让我在想该怎么答。' }] } },
    })
  }
  assert.equal(
    await waitFor(() => domain.current.traces[0]?.status === 'completed'),
    true,
    'trace becomes completed',
  )
  assert.equal(domain.current.traces[0].say.text.includes('没有敷衍'), true)
  assert.ok(domain.current.beliefs.some((belief) => belief.area === 'self' && belief.text.includes('我刚才说过')))

  for (const handler of handlers.get('session/event') ?? []) {
    handler(session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  }

  // A fresh session is locked and a wrong passphrase does not unlock it.
  const sessionB = { id: 'sess-b', header: { agentPreset: 'fang' }, deriveMessages: () => [] }
  sessions.set(sessionB.id, sessionB)
  for (const handler of handlers.get('agent/created') ?? []) handler({ agent: { session: sessionB } })
  info = await rpc('session', { sessionId: sessionB.id })
  assert.equal(info.value.access, 'locked')
  const wrong = await rpc('unlock', { sessionId: sessionB.id, passphrase: 'wrong' })
  assert.equal(wrong.ok, false)
  assert.equal(wrong.error.code, 'bad-passphrase')
  const right = await rpc('unlock', { sessionId: sessionB.id, passphrase: 'four' })
  assert.equal(right.ok, true)
  assert.equal(right.value.access, 'owner')

  const exportResult = await rpc('export', {})
  assert.equal(exportResult.ok, true)
  const snapshot = exportResult.value.snapshot
  assert.equal(snapshot.format, 'dsh-fang-snapshot')
  assert.ok(!JSON.stringify(snapshot).includes(domain.table('auth').get('owner').hash))

  const original = structuredClone(domain.current)
  const previewResult = await rpc('previewImport', { text: JSON.stringify(snapshot) })
  assert.equal(previewResult.ok, true)
  assert.ok(previewResult.value.token)
  const applied = await rpc('applyImport', { token: previewResult.value.token })
  assert.equal(applied.ok, true, JSON.stringify(applied))
  assert.equal(domain.current.beliefs.length, original.beliefs.length)
  assert.equal(domain.current.revision, original.revision + 1)
  const afterImportInfo = await rpc('session', { sessionId: session.id })
  assert.equal(afterImportInfo.value.access, 'locked')

  const badPreview = await rpc('previewImport', { text: '{"format":"nope"}' })
  assert.equal(badPreview.ok, false)
  assert.equal(badPreview.error.code, 'import-invalid')

  const undo = await rpc('undoImport', {})
  assert.equal(undo.ok, true)
  assert.equal(domain.current.beliefs.length, original.beliefs.length)

  const reset = await rpc('reset', { confirm: true })
  assert.equal(reset.ok, true)
  assert.equal(domain.current.owner, null)
  assert.equal(domain.table('auth').get('owner'), undefined)
})
