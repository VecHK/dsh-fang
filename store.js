import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import {
  countState,
  freshState,
  nowIso,
  validateState,
} from './schema.js'

const scrypt = promisify(scryptCallback)
const SCRYPT_LENGTH = 64

export class FangError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'FangError'
    this.code = code
    this.details = details
  }
}

export class FangStore {
  constructor() {
    this.domain = undefined
    this.state = null
    this.auth = null
    this.loaded = false
    this.loadError = null
    this.listeners = new Set()
    this.tail = Promise.resolve()
  }

  async start(domain) {
    this.domain = domain
    try {
      const stored = domain.global.get()
      if (!stored || typeof stored !== 'object' || stored.installId === '') {
        const seeded = freshState()
        await domain.global.set(seeded)
        this.state = seeded
      } else {
        this.state = stored
      }
      if (this.state.habitReview === undefined) {
        this.state = { ...this.state, habitReview: { lastAt: null } }
      }
      this.auth = domain.table('auth').get('owner') ?? null
      this.loaded = true
      this.loadError = null
    } catch (error) {
      this.loaded = false
      this.loadError = error instanceof Error ? error.message : String(error)
      this.state = null
      this.auth = null
    }
  }

  fail(error) {
    this.loaded = false
    this.loadError = error instanceof Error ? error.message : String(error)
    this.notify()
  }

  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  notify() {
    for (const listener of [...this.listeners]) {
      try {
        listener()
      } catch {
        // A view listener must not be able to turn a committed write into a failure.
      }
    }
  }

  assertLoaded() {
    if (!this.loaded || this.state === null) {
      throw new FangError('store-unavailable', this.loadError ?? 'Fang 状态库尚未就绪')
    }
  }

  snapshot() {
    this.assertLoaded()
    return this.state
  }

  counts() {
    return this.state ? countState(this.state) : null
  }

  /**
   * Serialize one durable state transition. The transform sees a private
   * clone; state.revision and state.updatedAt are managed here.
   */
  enqueue(transform) {
    const run = this.tail.then(async () => {
      this.assertLoaded()
      const draft = structuredClone(this.state)
      const value = await transform(draft)
      draft.revision = this.state.revision + 1
      draft.updatedAt = nowIso()
      const checked = validateState(draft)
      if (!checked.ok) {
        const message = checked.errors
          .slice(0, 5)
          .map((error) => `${error.path}: ${error.message}`)
          .join('; ')
        throw new FangError('invalid-state', `写入前校验失败：${message}`, { errors: checked.errors })
      }
      await this.domain.global.set(draft)
      this.state = draft
      this.notify()
      return { value, revision: draft.revision }
    })
    this.tail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  /**
   * Swap the whole validated document (import / undo / reset). Serialized with
   * ordinary mutations; the caller is responsible for the new revision.
   */
  replaceState(nextState) {
    const run = this.tail.then(async () => {
      this.assertLoaded()
      const checked = validateState(nextState)
      if (!checked.ok) {
        const message = checked.errors
          .slice(0, 5)
          .map((error) => `${error.path}: ${error.message}`)
          .join('; ')
        throw new FangError('invalid-state', `替换前校验失败：${message}`, { errors: checked.errors })
      }
      await this.domain.global.set(nextState)
      this.state = nextState
      this.notify()
      return nextState
    })
    this.tail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async writeAuth(record) {
    this.assertLoaded()
    await this.domain.table('auth').put('owner', record)
    this.auth = record
  }

  async clearAuth() {
    this.assertLoaded()
    await this.domain.table('auth').delete('owner')
    this.auth = null
  }

  hasCredential() {
    return this.auth !== null
  }

  getBackup() {
    if (!this.loaded) return null
    return this.domain.table('backup').get('lastImport') ?? null
  }

  async writeBackup(value) {
    this.assertLoaded()
    await this.domain.table('backup').put('lastImport', value)
  }

  async clearBackup() {
    this.assertLoaded()
    await this.domain.table('backup').delete('lastImport')
  }
}

function derive(passphrase, salt) {
  return scrypt(passphrase, salt, SCRYPT_LENGTH).then((derived) => Buffer.from(derived))
}

export async function createCredential(passphrase) {
  const salt = randomBytes(16).toString('hex')
  const hash = (await derive(passphrase, salt)).toString('hex')
  return { salt, hash, createdAt: nowIso() }
}

export async function verifyCredential(credential, passphrase) {
  if (!credential || typeof credential.salt !== 'string' || typeof credential.hash !== 'string') {
    return false
  }
  try {
    const expected = Buffer.from(credential.hash, 'hex')
    const actual = await derive(passphrase, credential.salt)
    if (expected.length !== actual.length) return false
    return timingSafeEqual(expected, actual)
  } catch {
    return false
  }
}

export function checkPassphrase(passphrase) {
  if (typeof passphrase !== 'string') return '口令需要字符串'
  if (passphrase.length < 4) return '口令至少 4 个字符'
  if (passphrase.length > 200) return '口令不能超过 200 个字符'
  return null
}
