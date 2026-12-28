import { createHash } from 'node:crypto';
import type { Decision, GateOptions, GateRequest } from './types.ts';

/** The SDK's RPC client retries for ever while the node is down, so `verify` alone could hang the request. */
function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** Decides whether a request is one of a person's free uses or has to pay. Never free when in doubt. */
export class Gate {
  #o: GateOptions;

  constructor(o: GateOptions) {
    if (!Number.isInteger(o.free) || o.free < 1) throw new Error('free must be a whole number, 1 or more');
    if (!Number.isInteger(o.windowSeconds) || o.windowSeconds < 0) throw new Error('windowSeconds must be 0 or more');
    if (o.salt.length < 16) throw new Error('salt must have at least 16 characters');
    this.#o = o;
  }

  /** The offer in words, for people and agents reading a 402. */
  get terms(): string {
    const { free, windowSeconds: w } = this.#o;
    const per = w === 0 ? '' : w === 86400 ? ' per day' : ` per ${w} seconds`;
    return `${free} free per person${per} with Self Agent ID`;
  }

  async decide(r: GateRequest): Promise<Decision> {
    // The stock x402 buyer resends its identity headers with the payment, and the SDK refuses a repeated signature.
    // A paid call does not need an identity, so x402 alone decides.
    if (r.header('payment-signature') || r.header('x-payment')) return { kind: 'pay', reason: 'payment-attached' };

    const signature = r.header('x-self-agent-signature');
    const timestamp = r.header('x-self-agent-timestamp');
    if (!signature || !timestamp) return { kind: 'pay', reason: 'no-identity' };

    const body = await r.body?.();
    let agent;
    try {
      const check = this.#o.verifier.verify({ signature, timestamp, method: r.method, url: r.url, body });
      agent = await within(this.#o.identityTimeoutMs ?? 5000, check);
    } catch {
      return { kind: 'pay', reason: 'identity-unavailable' };
    }
    // Person number 0 means "unknown". Counting it would put every such agent into one shared allowance.
    if (!agent.valid || agent.nullifier === 0n) return { kind: 'pay', reason: 'bad-identity' };

    const { free, windowSeconds, store, salt } = this.#o;
    const seconds = Math.floor((this.#o.now?.() ?? Date.now()) / 1000);
    const window = windowSeconds === 0 ? 0 : Math.floor(seconds / windowSeconds);
    const expiresAt = windowSeconds === 0 ? Number.MAX_SAFE_INTEGER : (window + 1) * windowSeconds;
    const key = createHash('sha256')
      .update(JSON.stringify([salt, r.action, windowSeconds, window, agent.nullifier.toString()]))
      .digest('hex');

    let used;
    try {
      used = await within(this.#o.storeTimeoutMs ?? 2000, store.take(key, free, expiresAt));
    } catch {
      return { kind: 'pay', reason: 'store-unavailable' };
    }
    if (used === null) return { kind: 'pay', reason: 'none-left' };
    return { kind: 'free', left: Math.max(0, free - used), giveBack: () => store.giveBack(key) };
  }
}
