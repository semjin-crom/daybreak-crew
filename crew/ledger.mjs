import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export class Ledger {
  #db;

  constructor(path) {
    mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS effects (
        id INTEGER PRIMARY KEY,
        run_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        external_key TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('started', 'done', 'uncertain')),
        detail TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (run_id, kind, external_key)
      );
    `);
  }

  begin(runId, kind, key, detail = null) {
    const now = new Date().toISOString();
    this.#db.prepare(`
      INSERT INTO effects (run_id, kind, external_key, status, detail, created_at, updated_at)
      VALUES (?, ?, ?, 'started', ?, ?, ?)
      ON CONFLICT (run_id, kind, external_key) DO NOTHING
    `).run(runId, kind, key, detail, now, now);
    return this.get(runId, kind, key);
  }

  complete(id) {
    this.#db.prepare("UPDATE effects SET status = 'done', updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), id);
  }

  markUncertain(id, detail = null) {
    this.#db.prepare("UPDATE effects SET status = 'uncertain', detail = ?, updated_at = ? WHERE id = ?")
      .run(detail, new Date().toISOString(), id);
  }

  get(runId, kind, key) {
    return this.#db.prepare('SELECT * FROM effects WHERE run_id = ? AND kind = ? AND external_key = ?')
      .get(runId, kind, key);
  }

  list(runId) {
    return this.#db.prepare('SELECT * FROM effects WHERE run_id = ? ORDER BY id').all(runId);
  }

  counts(runId) {
    const kinds = new Map();
    const rows = this.#db.prepare(`
      SELECT kind, status, COUNT(*) AS count FROM effects WHERE run_id = ? GROUP BY kind, status
    `).all(runId);
    for (const { kind, status, count } of rows) {
      if (!kinds.has(kind)) kinds.set(kind, { started: 0, done: 0, uncertain: 0 });
      kinds.get(kind)[status] = count;
    }
    return Object.fromEntries(kinds);
  }

  close() {
    this.#db.close();
  }
}
