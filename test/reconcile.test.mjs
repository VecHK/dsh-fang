import test from 'node:test'
import assert from 'node:assert/strict'
import { applyAppraisal, normalizeAppraisal } from '../appraisal.js'
import { freshState, validateState } from '../schema.js'
import {
  applyStateReconcile,
  normalizeStateReconcile,
} from '../state-reconcile.js'

function stateWithBeliefs() {
  const state = freshState()
  state.beliefs.push(
    {
      id: 'b_said', area: 'self', text: '我刚才说过：……', confidence: 100, inertia: 3,
      status: 'active', evidence: [], updatedAt: new Date().toISOString(),
    },
    {
      id: 'b_view', area: 'self', text: '我认为这个论证不成立。', confidence: 70, inertia: 3,
      status: 'active', evidence: [], updatedAt: new Date().toISOString(),
    },
  )
  state.needs.push({
    id: 'need_old', text: '旧假设', confidence: 60, evidence: [], alternative: '', test: '',
    status: 'open', updatedAt: new Date().toISOString(),
  })
  return state
}

test('state reconciliation is validated and applied without touching quotes', () => {
  const state = stateWithBeliefs()
  const normalized = normalizeStateReconcile({
    review: '把发言记录退场，把议题判断移出自我定位。',
    beliefUpdates: [
      { id: 'b_view', area: 'view', reason: '这是对具体论证的判断，不是我是谁。' },
    ],
    beliefRetire: [
      { id: 'b_said', reason: '只是发言记录。' },
    ],
    needUpdates: [
      { id: 'need_old', status: 'superseded', resolution: '后续对话已给出新判断。' },
    ],
  }, state)
  assert.equal(normalized.ok, true)
  const counts = applyStateReconcile(state, normalized.value, new Date().toISOString())
  assert.deepEqual(counts, { beliefsChanged: 1, beliefsRetired: 1, needsResolved: 1 })
  assert.equal(state.beliefs.find((b) => b.id === 'b_view').area, 'view')
  assert.equal(state.beliefs.find((b) => b.id === 'b_said').status, 'retired')
  assert.equal(state.needs[0].status, 'superseded')
  assert.match(state.needs[0].resolution, /新判断/)
  assert.equal(validateState(state).ok, true)
})

test('state reconciliation rejects unknown ids, bad areas and conflicting updates', () => {
  const state = stateWithBeliefs()
  assert.equal(normalizeStateReconcile({ beliefUpdates: [{ id: 'missing', area: 'view', reason: 'x' }] }, state).ok, false)
  assert.equal(normalizeStateReconcile({ beliefUpdates: [{ id: 'b_view', area: 'not-an-area', reason: 'x' }] }, state).ok, false)
  assert.equal(normalizeStateReconcile({
    beliefUpdates: [{ id: 'b_view', area: 'view', reason: 'x' }],
    beliefRetire: [{ id: 'b_view', reason: 'y' }],
  }, state).ok, false)
  assert.equal(normalizeStateReconcile({
    needUpdates: [{ id: 'need_old', status: 'open', resolution: 'x' }],
  }, state).ok, false)
})

test('appraisal can close a need hypothesis with needChanges', () => {
  const state = stateWithBeliefs()
  const normalized = normalizeAppraisal({
    needChanges: {
      resolve: [{ id: 'need_old', status: 'superseded', reason: '新消息已经改变了问题。' }],
    },
  }, state)
  assert.equal(normalized.ok, true)
  applyAppraisal(state, normalized.value, {
    sessionId: 's1', turnId: '1', quote: '新消息', now: new Date().toISOString(),
  })
  assert.equal(state.needs[0].status, 'superseded')
  assert.match(state.needs[0].resolution, /新消息/)
  assert.equal(validateState(state).ok, true)
})

test('view is a valid belief area and requires the usual fields', () => {
  const state = freshState()
  const normalized = normalizeAppraisal({
    beliefChanges: {
      add: [{ area: 'view', text: '我认为这个论证不成立。', confidence: 70, inertia: 2 }],
    },
  }, state)
  assert.equal(normalized.ok, true)
  applyAppraisal(state, normalized.value, { sessionId: 's1', turnId: '1', quote: '原文' })
  assert.equal(state.beliefs[0].area, 'view')
  assert.equal(validateState(state).ok, true)
})
