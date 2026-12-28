import type { Store } from '../types.ts';

/** Counts in this process only: a restart forgets them. Atomic, because `take` never waits between read and write. */
export class MemoryStore implements Store {
  #uses = new Map<string, { used: number; expiresAt: number }>();

  async take(key: string, limit: number, expiresAt: number): Promise<number | null> {
    const row = this.#uses.get(key) ?? { used: 0, expiresAt };
    if (row.used >= limit) return null;
    row.used += 1;
    this.#uses.set(key, row);
    return row.used;
  }

  async giveBack(key: string): Promise<void> {
    const row = this.#uses.get(key);
    if (row && row.used > 0) row.used -= 1;
  }

  async used(key: string): Promise<number> {
    return this.#uses.get(key)?.used ?? 0;
  }

  /** Deletes counts whose window is over. Call it now and then, for example once an hour. */
  sweep(nowSeconds: number): void {
    for (const [key, row] of this.#uses) if (row.expiresAt <= nowSeconds) this.#uses.delete(key);
  }
}
