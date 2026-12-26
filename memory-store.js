// SQLite-backed index for Fang's episodic memory. It deliberately stores only
// the directory information for ordinary turns; verbatim excerpts live in the
// optional detail table for important turns, and the DSH session log remains
// the source of truth.

import { DatabaseSync } from 'node:sqlite'

const MEMORY_SCHEMA_VERSION = '1'
const RECALL_LOG_LIMIT = 200
const QUERY_ROW_CAP = 200

function decodeEpisode(row) {
  if (!row) return null
  let topics = []
  let cues = []
  try { topics = JSON.parse(row.topics) } catch {}
  try { cues = JSON.parse(row.cues) } catch {}
  return {
    id: row.id,
    occurredAt: row.occurred_at,
    sessionId: row.session_id,
    turnId: row.turn_id,
    kind: row.kind,
    topics: Array.isArray(topics) ? topics : [],
    cues: Array.isArray(cues) ? cues : [],
    importance: row.importance,
    hasDetail: Boolean(row.has_detail),
    importanceReason: row.importance_reason ?? '',
    classifierVersion: row.classifier_version,
    createdAt: row.created_at,
  }
}

function decodeDetail(row) {
  if (!row) return null
  return {
    episodeId: row.episode_id,
    userText: row.user_text,
    assistantText: row.assistant_text,
    whyImportant: row.why_important ?? '',
    createdAt: row.created_at,
  }
}

function decodeRecall(row) {
  if (!row) return null
  let attempts = []
  let hitIds = []
  try { attempts = JSON.parse(row.attempts) } catch {}
  try { hitIds = JSON.parse(row.hit_ids) } catch {}
  return {
    id: row.id,
    at: row.at,
    sessionId: row.session_id,
    turnId: row.turn_id,
    question: row.question,
    mode: row.mode,
    program: row.program,
    attempts: Array.isArray(attempts) ? attempts : [],
    hitIds: Array.isArray(hitIds) ? hitIds : [],
    error: row.error ?? null,
    durationMs: row.duration_ms,
  }
}

function quotedFtsTerm(term) {
  return `"${term.replaceAll('"', '""')}"`
}

function clampLimit(limit) {
  const n = Number(limit)
  if (!Number.isFinite(n)) return 20
  return Math.max(1, Math.min(50, Math.trunc(n)))
}

/**
 * Open (and if needed create) the memory index database. Callers own the
 * returned store and must close it on plugin disposal.
 */
export function openMemoryStore(filePath) {
  const db = new DatabaseSync(filePath)
  let closed = false

  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('PRAGMA busy_timeout = 3000')

  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS episode_index (
      id TEXT PRIMARY KEY,
      occurred_at INTEGER NOT NULL,
      session_id TEXT NOT NULL,
      turn_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      topics TEXT NOT NULL,
      cues TEXT NOT NULL,
      importance INTEGER NOT NULL CHECK (importance >= 1 AND importance <= 5),
      has_detail INTEGER NOT NULL DEFAULT 0,
      importance_reason TEXT NOT NULL DEFAULT '',
      classifier_version TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE (session_id, turn_id)
    );
    CREATE INDEX IF NOT EXISTS episode_index_occurred_at
      ON episode_index (occurred_at DESC);
    CREATE INDEX IF NOT EXISTS episode_index_kind
      ON episode_index (kind);
    CREATE TABLE IF NOT EXISTS episode_detail (
      episode_id TEXT PRIMARY KEY REFERENCES episode_index(id) ON DELETE CASCADE,
      user_text TEXT NOT NULL,
      assistant_text TEXT NOT NULL,
      why_important TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS recall_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      session_id TEXT NOT NULL,
      turn_id TEXT NOT NULL,
      question TEXT NOT NULL,
      mode TEXT NOT NULL,
      program TEXT NOT NULL,
      attempts TEXT NOT NULL,
      hit_ids TEXT NOT NULL,
      error TEXT,
      duration_ms INTEGER NOT NULL
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS episode_fts USING fts5(
      episode_id UNINDEXED,
      cues,
      tokenize = 'trigram'
    );
  `)

  const version = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()
  if (!version) {
    db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(MEMORY_SCHEMA_VERSION)
  } else if (version.value !== MEMORY_SCHEMA_VERSION) {
    db.close()
    throw new Error(`Fang 记忆库的 schema 版本不受支持：${String(version.value)}`)
  }

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      db.exec('COMMIT')
      return value
    } catch (error) {
      try { db.exec('ROLLBACK') } catch {}
      throw error
    }
  }

  function insertEpisode(entry, detail = null) {
    if (closed) throw new Error('Fang 记忆库已关闭')
    return transaction(() => {
      const existing = db.prepare(
        'SELECT id, has_detail FROM episode_index WHERE session_id = ? AND turn_id = ?',
      ).get(entry.sessionId, entry.turnId)
      if (existing) {
        return { inserted: false, id: existing.id, hasDetail: Boolean(existing.has_detail) }
      }
      db.prepare(`
        INSERT INTO episode_index
          (id, occurred_at, session_id, turn_id, kind, topics, cues, importance,
           has_detail, importance_reason, classifier_version, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        entry.id,
        entry.occurredAt,
        entry.sessionId,
        entry.turnId,
        entry.kind,
        JSON.stringify(entry.topics ?? []),
        JSON.stringify(entry.cues ?? []),
        entry.importance,
        detail ? 1 : 0,
        entry.importanceReason ?? '',
        entry.classifierVersion,
        entry.createdAt,
      )
      db.prepare('INSERT INTO episode_fts (episode_id, cues) VALUES (?, ?)')
        .run(entry.id, (entry.cues ?? []).join(' '))
      if (detail) {
        db.prepare(`
          INSERT INTO episode_detail
            (episode_id, user_text, assistant_text, why_important, created_at)
          VALUES (?, ?, ?, ?, ?)
        `).run(
          entry.id,
          detail.userText,
          detail.assistantText,
          detail.whyImportant ?? entry.importanceReason ?? '',
          detail.createdAt ?? entry.createdAt,
        )
      }
      return { inserted: true, id: entry.id, hasDetail: Boolean(detail) }
    })
  }

  function attachDetail(episodeId, detail) {
    if (closed) throw new Error('Fang 记忆库已关闭')
    return transaction(() => {
      const index = db.prepare('SELECT id FROM episode_index WHERE id = ?').get(episodeId)
      if (!index) return false
      db.prepare(`
        INSERT INTO episode_detail
          (episode_id, user_text, assistant_text, why_important, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(episode_id) DO UPDATE SET
          user_text = excluded.user_text,
          assistant_text = excluded.assistant_text,
          why_important = excluded.why_important,
          created_at = excluded.created_at
      `).run(
        episodeId,
        detail.userText,
        detail.assistantText,
        detail.whyImportant ?? '',
        detail.createdAt ?? Date.now(),
      )
      db.prepare('UPDATE episode_index SET has_detail = 1 WHERE id = ?').run(episodeId)
      return true
    })
  }

  function listEpisodes(filters = {}) {
    const limit = clampLimit(filters.limit)
    const conditions = []
    const params = []
    if (Number.isFinite(filters.fromMs)) {
      conditions.push('occurred_at >= ?')
      params.push(filters.fromMs)
    }
    if (Number.isFinite(filters.toMs)) {
      conditions.push('occurred_at < ?')
      params.push(filters.toMs)
    }
    if (Array.isArray(filters.kinds) && filters.kinds.length > 0) {
      conditions.push(`kind IN (${filters.kinds.map(() => '?').join(',')})`)
      params.push(...filters.kinds)
    }
    if (Number.isFinite(filters.minImportance)) {
      conditions.push('importance >= ?')
      params.push(filters.minImportance)
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const wantedTopics = Array.isArray(filters.topics) && filters.topics.length > 0
      ? new Set(filters.topics)
      : null
    // Topic arrays are small. Fetch a bounded candidate set first, then filter
    // in JS so the query can use the normal index for time/kind/importance.
    const fetchLimit = wantedTopics ? QUERY_ROW_CAP : limit
    const rows = db.prepare(
      `SELECT * FROM episode_index ${where} ORDER BY occurred_at DESC, rowid DESC LIMIT ?`,
    ).all(...params, fetchLimit)
    const out = []
    for (const row of rows) {
      const episode = decodeEpisode(row)
      if (wantedTopics && !episode.topics.some((topic) => wantedTopics.has(topic))) continue
      out.push(episode)
      if (out.length >= limit) break
    }
    return out
  }

  function searchText(text, filters = {}) {
    const terms = (Array.isArray(text) ? text : [text])
      .filter((term) => typeof term === 'string')
      .map((term) => term.trim())
      .filter(Boolean)
    if (terms.length === 0) return []
    const longTerms = [...new Set(terms.filter((term) => [...term].length >= 3))]
    const shortTerms = [...new Set(terms.filter((term) => [...term].length < 3))]
    const matchedIds = new Set()
    if (longTerms.length > 0) {
      const match = longTerms.map(quotedFtsTerm).join(' OR ')
      const rows = db.prepare(`
        SELECT f.episode_id AS id
        FROM episode_fts AS f
        WHERE episode_fts MATCH ?
        LIMIT ?
      `).all(match, QUERY_ROW_CAP)
      for (const row of rows) matchedIds.add(row.id)
    }
    const candidates = listEpisodes({ ...filters, limit: Math.max(clampLimit(filters.limit), QUERY_ROW_CAP) })
    const out = []
    for (const episode of candidates) {
      const cueText = episode.cues.join(' ')
      const matched = matchedIds.has(episode.id)
        || shortTerms.some((term) => cueText.includes(term))
      if (matched) out.push(episode)
      if (out.length >= clampLimit(filters.limit)) break
    }
    return out
  }

  function getEpisode(id) {
    return decodeEpisode(db.prepare('SELECT * FROM episode_index WHERE id = ?').get(id))
  }

  function getDetail(id) {
    return decodeDetail(db.prepare('SELECT * FROM episode_detail WHERE episode_id = ?').get(id))
  }

  function episodesByIds(ids) {
    const result = []
    for (const id of ids) {
      const episode = getEpisode(id)
      if (!episode) continue
      result.push({ ...episode, detail: episode.hasDetail ? getDetail(id) : null })
    }
    return result
  }

  function stats() {
    const total = db.prepare('SELECT COUNT(*) AS n FROM episode_index').get().n
    const details = db.prepare('SELECT COUNT(*) AS n FROM episode_detail').get().n
    const range = db.prepare(
      'SELECT MIN(occurred_at) AS first, MAX(occurred_at) AS last FROM episode_index',
    ).get()
    const recalls = db.prepare('SELECT COUNT(*) AS n FROM recall_log').get().n
    return {
      total,
      details,
      recalls,
      firstOccurredAt: range.first ?? null,
      lastOccurredAt: range.last ?? null,
    }
  }

  function logRecall(record) {
    if (closed) return
    const attempts = Array.isArray(record.attempts) ? record.attempts : []
    db.prepare(`
      INSERT INTO recall_log
        (at, session_id, turn_id, question, mode, program, attempts, hit_ids, error, duration_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.at ?? Date.now(),
      record.sessionId ?? '',
      record.turnId ?? '',
      String(record.question ?? '').slice(0, 1000),
      record.mode ?? 'unknown',
      String(record.program ?? '').slice(0, 6000),
      JSON.stringify(attempts).slice(0, 4000),
      JSON.stringify(record.hitIds ?? []).slice(0, 2000),
      record.error ? String(record.error).slice(0, 1000) : null,
      Number(record.durationMs) || 0,
    )
    db.exec(`DELETE FROM recall_log WHERE id NOT IN (
      SELECT id FROM recall_log ORDER BY id DESC LIMIT ${RECALL_LOG_LIMIT}
    )`)
  }

  function recentRecalls(limit = 20) {
    const n = clampLimit(limit)
    return db.prepare('SELECT * FROM recall_log ORDER BY id DESC LIMIT ?').all(n).map(decodeRecall)
  }

  function clearAll() {
    if (closed) throw new Error('Fang 记忆库已关闭')
    transaction(() => {
      db.exec('DELETE FROM episode_fts')
      db.exec('DELETE FROM episode_detail')
      db.exec('DELETE FROM episode_index')
      db.exec('DELETE FROM recall_log')
    })
  }

  function close() {
    if (closed) return
    closed = true
    db.close()
  }

  return {
    insertEpisode,
    attachDetail,
    listEpisodes,
    searchText,
    getEpisode,
    getDetail,
    episodesByIds,
    stats,
    logRecall,
    recentRecalls,
    clearAll,
    close,
  }
}
