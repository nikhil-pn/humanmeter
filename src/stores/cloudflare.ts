import { DurableObject } from 'cloudflare:workers';
import type { Store } from '../types.ts';

/** A counter is deleted this long after its window, so a clock that differs a little can't reset it early. */
const SLACK_MS = 86_400_000;

/**
 * One counter per person, action and window. Export this class from your Worker and bind it as a Durable Object.
 * Nothing else runs in the object between its read and its write, so two requests can never both take the last use.
 */
export class UseCounter extends DurableObject {
  async take(limit: number, expiresAt: number): Promise<number | null> {
    const used = await this.used();
    if (used >= limit) return null;
    await this.ctx.storage.put('used', used + 1);
    if (used === 0 && expiresAt !== Number.MAX_SAFE_INTEGER) await this.ctx.storage.setAlarm(expiresAt * 1000 + SLACK_MS);
    return used + 1;
  }

  async giveBack(): Promise<void> {
    const used = await this.used();
    if (used > 0) await this.ctx.storage.put('used', used - 1);
  }

  async used(): Promise<number> {
    return (await this.ctx.storage.get<number>('used')) ?? 0;
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}

/** The Durable Object binding, as Cloudflare passes it in `env`. */
export interface UseCounters {
  idFromName(name: string): any;
  get(id: any): {
    take(limit: number, expiresAt: number): Promise<number | null>;
    giveBack(): Promise<void>;
    used(): Promise<number>;
  };
}

/**
 * Counts in Durable Objects, for sellers on Cloudflare Workers. Exact across all of Cloudflare, unlike a count in KV,
 * where two requests can read the same number.
 */
export class DurableObjectStore implements Store {
  #counters: UseCounters;

  constructor(counters: UseCounters) {
    this.#counters = counters;
  }

  async take(key: string, limit: number, expiresAt: number): Promise<number | null> {
    return this.#counter(key).take(limit, expiresAt);
  }

  async giveBack(key: string): Promise<void> {
    await this.#counter(key).giveBack();
  }

  async used(key: string): Promise<number> {
    return this.#counter(key).used();
  }

  #counter(key: string) {
    return this.#counters.get(this.#counters.idFromName(key));
  }
}
