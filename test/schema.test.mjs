import test from 'node:test'
import assert from 'node:assert/strict'
import {
  countState,
  exportSnapshot,
  freshState,
  validateSnapshot,
  validateState,
} from '../schema.js'

test('fresh state is valid and empty', () => {
  const state = freshState()
  assert.equal(validateState(state).ok, true)
  const counts = countState(state)
  assert.equal(counts.beliefs.total, 0)
  assert.equal(counts.habits.total, 0)
  assert.equal(counts.traces, 0)
  assert.equal(state.owner, null)
})

test('state validation rejects bad confidence, unknown fields, and wrong goal version', () => {
  const state = freshState()
  state.beliefs.push({
    id: 'b1',
    area: 'self',
    text: '我此刻不太想解释。',
    confidence: 101,
    inertia: 3,
    status: 'active',
    evidence: [],
    updatedAt: new Date().toISOString(),
  })
  state.extra = true
  state.goalVersion = 'care-1'
  const result = validateState(state)
  assert.equal(result.ok, false)
  const paths = result.errors.map((error) => error.path).join('\n')
  assert.match(paths, /beliefs\[0\]\.confidence/)
  assert.match(paths, /extra/)
  assert.match(paths, /goalVersion/)
})

test('snapshot round-trip and strict envelope checks', () => {
  const snapshot = exportSnapshot(freshState())
  assert.equal(validateSnapshot(snapshot).ok, true)
  assert.equal(validateSnapshot({ ...snapshot, extra: 1 }).ok, false)
  assert.equal(validateSnapshot({ ...snapshot, formatVersion: 2 }).ok, false)
  const wrong = structuredClone(snapshot)
  wrong.source.goalVersion = 'care-1'
  assert.equal(validateSnapshot(wrong).ok, false)
  const wrongData = structuredClone(snapshot)
  wrongData.data.beliefs = [{ nope: true }]
  assert.equal(validateSnapshot(wrongData).ok, false)
})
