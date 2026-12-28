import { DatabaseSync } from 'node:sqlite';
import type { StatementSync } from 'node:sqlite';
import type { Store } from '../types.ts';

/** Counts in one SQLite file. Survives a restart, and several processes on one machine can share it. */
export class SqliteStore implements Store {
  #db: DatabaseSync;
  #take: StatementSync;
  #giveBack: StatementSync;
  #sweep: StatementSync;
  #used: StatementSync;

  constructor(path: string) {
    this.#db = new DatabaseSync(path, { timeout: 5000 });
    // NORMAL waits for the disk now and then instead of at every count, so two busy processes don't lock each other
    // out. A power cut may lose the last few counts; a crash of the seller doesn't.
    this.#db.exec(`PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS uses (
        key TEXT PRIMARY KEY, used INTEGER NOT NULL, expires_at INTEGER NOT NULL
      ) STRICT;`);
    // One statement, so two processes can never both take the last use. No row back means the limit is reached.
    this.#take = this.#db.prepare(`INSERT INTO uses (key, used, expires_at) VALUES (?, 1, ?)
      ON CONFLICT (key) DO UPDATE SET used = uses.used + 1 WHERE uses.used < ? RETURNING used`);
    this.#giveBack = this.#db.prepare('UPDATE uses SET used = used - 1 WHERE key = ? AND used > 0');
    this.#used = this.#db.prepare('SELECT used FROM uses WHERE key = ?');
    this.#sweep = this.#db.prepare('DELETE FROM uses WHERE expires_at <= ?');
  }

  async take(key: string, limit: number, expiresAt: number): Promise<number | null> {
    const row = this.#take.get(key, expiresAt, limit);
    return row ? Number(row.used) : null;
  }

  async giveBack(key: string): Promise<void> {
    this.#giveBack.run(key);
  }

  async used(key: string): Promise<number> {
    return Number(this.#used.get(key)?.used ?? 0);
  }

  /** Deletes counts whose window is over. Call it now and then, for example once an hour. */
  sweep(nowSeconds: number): void {
    this.#sweep.run(nowSeconds);
  }

  close(): void {
    this.#db.close();
  }
}
