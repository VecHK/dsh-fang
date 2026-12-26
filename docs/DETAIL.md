# Fang

Fang turns a conversation into a small, inspectable belief state.

## What it adds

- **Fang 模式** appears in the agent-preset list. It has no tools, no task planner and no seeded personality.
- A **Fang** entry in the left sidebar opens the state page: owner and initialization, the fixed goal function, beliefs in four areas, the eight-element worldview snapshot, need hypotheses, emergent habits, open threads, and per-turn traces.
- Each Fang session asks you to initialize the owner once (name, how to address you, a local passphrase). Later sessions start locked: unlock with the passphrase or continue as a guest. Guests get no owner ledger and no owner goal.
- Every owner turn runs a hidden appraisal before the reply. The appraisal updates beliefs, a need hypothesis, an intent and a standards-based self-audit. Only the reply is shown. After the reply, what Fang just said becomes a self-belief; a slow review gradually grows habits from its own repeated choices.
- **Import / export** is full-snapshot only. Snapshots are readable JSON; the owner credential, session locks and in-flight state are never exported. An imported snapshot is validated, previewed, applied atomically, and a single undo is kept.

## Storage

State lives in the `fang` storage domain. The global value is the validated `FangStateV1` document; the `auth` table holds the local owner credential and the `backup` table holds the last pre-import state. None of this is sent to the model except the compact runtime context for the current owner turn.

## Limitations

- v0 is for one owner on one local DSH profile.
- Import merges nothing; it replaces all Fang data. Owner credentials stay local.
- There is no per-record edit UI. Export, edit the JSON, and import it back for debugging.
- There is no remote-sharing authorization layer in v0.
