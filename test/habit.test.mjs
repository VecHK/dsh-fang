import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeHabitSuggestions } from '../index.js'
import { freshState } from '../schema.js'

test('a habit needs three examples across two sessions before becoming a candidate', () => {
  const state = freshState()
  state.traces = [
    { id: 't1', sessionId: 's1', at: '2026-01-01T00:00:01.000Z' },
    { id: 't2', sessionId: 's1', at: '2026-01-01T00:00:02.000Z' },
    { id: 't3', sessionId: 's2', at: '2026-01-01T00:00:03.000Z' },
    { id: 't4', sessionId: 's2', at: '2026-01-01T00:00:04.000Z' },
    { id: 't5', sessionId: 's3', at: '2026-01-01T00:00:05.000Z' },
    { id: 't6', sessionId: 's3', at: '2026-01-01T00:00:06.000Z' },
  ]
  const early = mergeHabitSuggestions(state, [
    { text: '我遇到不清楚的话会先问一句。', examples: ['t1', 't2'], confidence: 70 },
  ], new Date().toISOString())
  assert.equal(early.added, 0)
  const candidate = mergeHabitSuggestions(state, [
    { text: '我遇到不清楚的话会先问一句。', examples: ['t1', 't2', 't3'], confidence: 70 },
  ], new Date().toISOString())
  assert.equal(candidate.added, 1)
  assert.equal(state.habits[0].status, 'candidate')

  mergeHabitSuggestions(state, [
    { text: '我遇到不清楚的话会先问一句。', examples: ['t4', 't5', 't6'], confidence: 80 },
  ], new Date().toISOString())
  assert.equal(state.habits.length, 1)
  assert.equal(state.habits[0].status, 'established')
  assert.equal(state.habits[0].examples.length, 6)
})
