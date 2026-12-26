import test from 'node:test'
import assert from 'node:assert/strict'
import { FangStore, createCredential, verifyCredential } from '../store.js'
import { freshState } from '../schema.js'

function table(initial) {
  const map = new Map(initial ? [['owner', initial]] : [])
  return {
    get: (key) => map.get(key),
    put: async (key, value) => { map.set(key, value) },
    delete: async (key) => map.delete(key),
  }
}

function fakeDomain() {
  let global = freshState()
  global.installId = ''
  const auth = table()
  const backup = table()
  return {
    global: { get: () => global, set: async (value) => { global = value } },
    table: (name) => (name === 'auth' ? auth : backup),
  }
}

test('store seeds, serializes revisions and notifies', async () => {
  const store = new FangStore()
  await store.start(fakeDomain())
  assert.equal(store.loaded, true)
  assert.equal(store.state.revision, 0)
  assert.ok(store.state.installId)
  let calls = 0
  store.subscribe(() => calls += 1)
  const [first, second] = await Promise.all([
    store.enqueue((draft) => { draft.beliefs.push({ id: 'b1', area: 'self', text: '一', confidence: 50, inertia: 2, status: 'active', evidence: [], updatedAt: new Date().toISOString() }) }),
    store.enqueue((draft) => { draft.beliefs.push({ id: 'b2', area: 'self', text: '二', confidence: 50, inertia: 2, status: 'active', evidence: [], updatedAt: new Date().toISOString() }) }),
  ])
  assert.equal(first.revision, 1)
  assert.equal(second.revision, 2)
  assert.equal(store.state.beliefs.length, 2)
  assert.equal(calls, 2)
})

test('credential hash verifies only the right passphrase', async () => {
  const credential = await createCredential('正确的口令')
  assert.equal(await verifyCredential(credential, '正确的口令'), true)
  assert.equal(await verifyCredential(credential, '错的口令'), false)
})
