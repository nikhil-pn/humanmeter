import type { Decision, GateOptions, GateRequest, RefuseReason } from './types.ts';

/** The SDK's RPC client retries for ever while the node is down, so `verify` alone could hang the request. */
function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** A signature Self's SDK accepts is at most five minutes old. */
const SIGNATURE_LIFE_MS = 300_000;

/** Web Crypto, so the gate also runs where there is no Node: Cloudflare Workers, Deno, Bun. */
async function sha256(parts: unknown[]): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(parts)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The HTTP status for a refusal: 503 when we could not check, 403 when we did. */
export const refusal = (reason: RefuseReason): 403 | 503 => (reason === 'identity-unavailable' ? 503 : 403);

/** Decides whether a request is one of a person's free uses or has to pay. Never free when in doubt. */
export class Gate {
  #o: GateOptions;
  /** People-only: requests from known people that were asked to pay, and until when they may come back with a payment. */
  #asked = new Map<string, number>();

  constructor(o: GateOptions) {
    const least = o.peopleOnly ? 0 : 1;
    if (!Number.isInteger(o.free) || o.free < least) throw new Error(`free must be a whole number, ${least} or more`);
    if (!Number.isInteger(o.windowSeconds) || o.windowSeconds < 0) throw new Error('windowSeconds must be 0 or more');
    if (o.salt.length < 16) throw new Error('salt must have at least 16 characters');
    this.#o = o;
  }

  /** The offer in words, for people and agents reading a 402. */
  get terms(): string {
    const { free, windowSeconds: w, peopleOnly } = this.#o;
    if (free === 0) return 'only for people with Self Agent ID';
    const per = w === 0 ? '' : w === 86400 ? ' per day' : ` per ${w} seconds`;
    return `${free} free per person${per} with Self Agent ID${peopleOnly ? ', which every call needs' : ''}`;
  }

  async decide(r: GateRequest): Promise<Decision> {
    const { peopleOnly } = this.#o;
    const paying = Boolean(r.header('payment-signature') || r.header('x-payment'));
    // The stock x402 buyer resends its identity headers with the payment, and the SDK refuses a repeated signature.
    // Unless the seller wants people only, a paid call does not need an identity, so x402 alone decides.
    if (paying && !peopleOnly) return { kind: 'pay', reason: 'payment-attached' };

    const no = (reason: RefuseReason): Decision => ({ kind: peopleOnly ? 'refuse' : 'pay', reason });
    const signature = r.header('x-self-agent-signature');
    const timestamp = r.header('x-self-agent-timestamp');
    if (!signature || !timestamp) return no('no-identity');

    const body = await r.body?.();
    const request = await sha256([signature, timestamp, r.method, r.url, body ?? '']);
    if (paying && this.#cameBack(request)) return { kind: 'pay', reason: 'payment-attached' };

    let agent;
    try {
      const check = this.#o.verifier.verify({ signature, timestamp, method: r.method, url: r.url, body });
      agent = await within(this.#o.identityTimeoutMs ?? 5000, check);
    } catch {
      return no('identity-unavailable');
    }
    if (!agent.valid || agent.nullifier === 0n) return no('bad-identity');
    if (paying) return { kind: 'pay', reason: 'payment-attached' };

    const decision = await this.count(r.action, agent.nullifier);
    if (peopleOnly && decision.kind === 'pay') this.#asked.set(request, this.#now() + SIGNATURE_LIFE_MS);
    return decision;
  }

  /**
   * Only the count, for a seller that has already checked the agent with Self: takes one of the person's free uses.
   * `free` replaces the number from the options for this call, for example for another kind of customer.
   */
  async count(action: string, person: bigint, free = this.#o.free): Promise<Exclude<Decision, { kind: 'refuse' }>> {
    // Person number 0 means "unknown". Counting it would put every such agent into one shared allowance.
    if (person === 0n) return { kind: 'pay', reason: 'bad-identity' };
    const { store } = this.#o;
    const { key, expiresAt } = await this.#window(action, person);
    let used;
    try {
      used = free > 0 ? await within(this.#o.storeTimeoutMs ?? 2000, store.take(key, free, expiresAt)) : null;
    } catch {
      return { kind: 'pay', reason: 'store-unavailable' };
    }
    if (used === null) return { kind: 'pay', reason: 'none-left' };
    return { kind: 'free', left: Math.max(0, free - used), giveBack: () => store.giveBack(key) };
  }

  /** How many uses the person has taken in this window. Takes none. */
  async used(action: string, person: bigint): Promise<number> {
    return this.#o.store.used((await this.#window(action, person)).key);
  }

  #now(): number {
    return this.#o.now?.() ?? Date.now();
  }

  async #window(action: string, person: bigint): Promise<{ key: string; expiresAt: number }> {
    const { windowSeconds, salt } = this.#o;
    const window = windowSeconds === 0 ? 0 : Math.floor(this.#now() / 1000 / windowSeconds);
    return {
      key: await sha256([salt, action, windowSeconds, window, person.toString()]),
      expiresAt: windowSeconds === 0 ? Number.MAX_SAFE_INTEGER : (window + 1) * windowSeconds,
    };
  }

  /**
   * True once for a request we checked and asked to pay. The SDK would call its signature a replay, but that is how the
   * stock buyer pays. Kept in this process, like the SDK's own list, so on another machine the SDK simply checks it.
   */
  #cameBack(request: string): boolean {
    const now = this.#now();
    for (const [old, until] of this.#asked) {
      if (until > now) break; // oldest first
      this.#asked.delete(old);
    }
    return this.#asked.delete(request);
  }
}
