import test from 'node:test'
import assert from 'node:assert/strict'
import { applyAppraisal, normalizeAppraisal } from '../appraisal.js'
import { freshState, validateState } from '../schema.js'

function sample(raw) {
  return {
    beliefChanges: { add: [], update: [], retire: [] },
    threadChanges: { add: [], resolve: [], drop: [] },
    worldview: {
      purpose: '想证明自己配得上想要的生活',
      question: '为什么我没有',
      information: '他知道自己数学只到初中',
      inference: '没有分数就没有资格',
      concept: '成功就是去太空',
      assumption: '努力是多余的',
      implication: '继续抱怨可以避免面对代价',
      viewpoint: '领取 UBI 的地球年轻人',
    },
    need: {
      text: '先承认自己有一件想要的事，并面对它的价钱',
      confidence: 66,
      evidence: ['他反复提到别人的轨道环与月球城市'],
      alternative: '他可能只是今天累了',
      test: '问他愿不愿意为这件事付出一个具体代价',
    },
    intent: '把代价摆到他面前，不替他决定',
    avoid: '不要替他说“你应该努力”',
    audit: {
      clarity: '一句话',
      accuracy: '证据有限',
      precision: '需要具体数字',
      relevance: '相关',
      depth: '看到了想要与代价的距离',
      breadth: '留下了另一种解释',
      logic: '前提到结论一致',
      significance: '触及核心',
      fairness: '没有为了证明自己而偏袒',
      unresolved: '他是不是真的想去太空',
    },
    ...raw,
  }
}

test('normalize and apply an appraisal', () => {
  const state = freshState()
  const normalized = normalizeAppraisal(
    sample({
      beliefChanges: {
        add: [{ area: 'situation', text: '他刚说的话像是在试探我。', confidence: 70, inertia: 2 }],
        update: [],
        retire: [],
      },
      threadChanges: { add: [{ type: 'unresolved', text: '他到底想不想去太空' }], resolve: [], drop: [] },
    }),
    state,
  )
  assert.equal(normalized.ok, true)
  const applied = applyAppraisal(state, normalized.value, {
    sessionId: 's1',
    turnId: '1',
    quote: '你羡慕外太空吗',
    now: new Date().toISOString(),
  })
  assert.equal(validateState(state).ok, true)
  assert.equal(state.beliefs.length, 1)
  assert.equal(state.beliefs[0].area, 'situation')
  assert.equal(state.needs.length, 1)
  assert.equal(state.threads.length, 1)
  assert.equal(state.traces.length, 1)
  assert.equal(state.traces[0].id, applied.traceId)
  assert.equal(state.traces[0].status, 'prepared')
})

test('updates and retires use real ids and invalid ids produce retryable errors', () => {
  const state = freshState()
  const first = normalizeAppraisal(
    sample({
      beliefChanges: {
        add: [{ area: 'self', text: '我本来打算说完这句就结束。', confidence: 55, inertia: 3 }],
      },
    }),
    state,
  )
  assert.equal(first.ok, true)
  applyAppraisal(state, first.value, { sessionId: 's', turnId: '1', quote: '', now: new Date().toISOString() })
  const id = state.beliefs[0].id

  const bad = normalizeAppraisal(
    sample({ beliefChanges: { add: [], update: [{ id: 'b_doesnotexist', text: 'x', confidence: 2 }], retire: [] } }),
    state,
  )
  assert.equal(bad.ok, false)
  assert.match(bad.errors.join('\n'), /不存在的信念 id/)

  const second = normalizeAppraisal(
    sample({
      beliefChanges: {
        add: [],
        update: [{ id, text: '我说完那句之后有点后悔。', confidence: 80, inertia: 4 }],
        retire: [{ id: 'b_none', reason: 'x' }],
      },
    }),
    state,
  )
  assert.equal(second.ok, false)

  const good = normalizeAppraisal(
    sample({
      beliefChanges: {
        update: [{ id, text: '我说完那句之后有点后悔。', confidence: 80, inertia: 4 }],
      },
    }),
    state,
  )
  assert.equal(good.ok, true)
  applyAppraisal(state, good.value, { sessionId: 's', turnId: '2', quote: '', now: new Date().toISOString() })
  assert.equal(state.beliefs[0].text, '我说完那句之后有点后悔。')
  assert.equal(state.beliefs[0].confidence, 80)
  assert.equal(validateState(state).ok, true)
})

test('a previous invalid add entry does not suppress later valid additions', () => {
  const state = freshState()
  const result = normalizeAppraisal(
    sample({
      beliefChanges: {
        add: [
          { area: 'nonsense', text: 'x', confidence: 50, inertia: 2 },
          { area: 'situation', text: '他这句话是在试我。', confidence: 60, inertia: 2 },
        ],
      },
    }),
    state,
  )
  assert.equal(result.ok, false)
})
