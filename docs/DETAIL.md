# Fang

Fang turns a conversation into a small, inspectable belief state.

## What it adds

- **Fang 模式** appears in the agent-preset list. It has no tools, no task planner and no seeded personality.
- A **Fang** entry in the left sidebar opens the state page: owner and initialization, the fixed goal function, beliefs in five areas (identity, relationship, self-knowledge/habits, views, situation), the eight-element worldview snapshot, need hypotheses, emergent habits, open threads, and per-turn traces.
- Each Fang session asks you to initialize the owner once (name, how to address you, a local passphrase). Later sessions start locked: unlock with the passphrase or continue as a guest. Guests get no owner ledger and no owner goal.
- Every owner turn runs a hidden appraisal before the reply. The appraisal updates beliefs, a need hypothesis, an intent and a standards-based self-audit. Only the reply is shown. A reply is saved in the trace where it belongs, **not** turned into a self-belief; a slow review gradually grows habits from Fang's own repeated choices. `self` is reserved for identity-level principles ("who I am / what I hold to / how I want to be"), while `view` holds positions on particular questions.
- The **数据** tab has a "整理状态（LLM）" action. It sends the current state and recent real dialogue to the configured model and applies only the model's validated reclassification/retirement/need-resolution proposal; the program never decides which belief belongs to which identity category. This was used once to migrate the existing state to the new categories.
- **Import / export** is full-snapshot only. Snapshots are readable JSON; the owner credential, session locks and in-flight state are never exported. An imported snapshot is validated, previewed, applied atomically, and a single undo is kept.
- An **episodic memory index** lives beside the semantic state. Every completed owner turn adds a light index row (time, session/turn pointer, fixed-vocabulary kind and topics, a few verbatim cues, importance). Only important turns (`importance >= 4` or an explicit "remember this" request) also store a verbatim excerpt. Ordinary turns stay pointers into the DSH session log. Before appraisal, a hidden planner synthesizes a read-only PTC query function; it checks a literal date first and then falls back to adjacent dates, cue full-text search and classification. Dates are always reported truthfully; an empty search never becomes invented memory. The **记忆** tab shows the index and recent recalls.

## Storage

State lives in the `fang` storage domain. The global value is the validated `FangStateV1` document; the `auth` table holds the local owner credential and the `backup` table holds the last pre-import state. None of this is sent to the model except the compact runtime context for the current owner turn.

The episodic memory index is a separate SQLite database at `<dsh home>/data/fang/episodic.sqlite`, using the built-in `node:sqlite` and an FTS5 `trigram` table for Chinese full-text lookup. It stores only index fields for ordinary turns; the optional detail table stores the exact excerpts of important turns. Source messages remain in the DSH session log. The index is device-local and intentionally not part of the existing Fang state snapshot; importing or undoing a state snapshot leaves it alone, while **reset** clears it. It does not backfill conversations from before this feature existed.

## Limitations

- v0 is for one owner on one local DSH profile.
- Import merges nothing; it replaces the whole state ledger. Owner credentials and the episodic memory index stay local and are not part of the snapshot.
- There is no per-record edit UI. Export, edit the JSON, and import it back for debugging.
- There is no remote-sharing authorization layer in v0.
- The memory index is an equivalence-class index, not a vector store: no embeddings, no automatic scene grouping and no decay in this version.
- Need hypotheses can now be confirmed, rejected or superseded. The reconciliation action saved a pre-change snapshot under `<dsh home>/data/fang/backups/`.
