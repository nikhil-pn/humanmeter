/** What the gate says about one request. */
export type Decision =
  | { kind: 'free'; left: number; giveBack(): Promise<void> }
  | { kind: 'pay'; reason: PayReason }
  | { kind: 'refuse'; reason: RefuseReason };

export type PayReason =
  | 'payment-attached' // x402 checks it; the identity headers are not read
  | 'no-identity'
  | 'bad-identity' // wrong or repeated signature, no person behind the agent, proof expired
  | 'identity-unavailable' // the registry could not be read
  | 'store-unavailable' // the count could not be read
  | 'none-left';

/** Only with `peopleOnly`: no price is offered, because paying would not help. */
export type RefuseReason = 'no-identity' | 'bad-identity' | 'identity-unavailable';

/** The part of Self's SelfAgentVerifier the gate uses. */
export interface IdentityVerifier {
  verify(p: { signature: string; timestamp: string; method: string; url: string; body?: string }): Promise<{
    valid: boolean;
    nullifier: bigint;
    error?: string;
  }>;
}

export interface Store {
  /** Atomic. Returns the count after taking one, or null when `limit` is already used. */
  take(key: string, limit: number, expiresAt: number): Promise<number | null>;
  giveBack(key: string): Promise<void>;
  /** The count, without taking one. */
  used(key: string): Promise<number>;
}

export interface GateOptions {
  /** Build it with sybilLimit(10). With 0 the SDK never reads the person number (test/nullifier.test.ts). */
  verifier: IdentityVerifier;
  store: Store;
  /** Per seller, 16 characters or more. The store only sees salted hashes, never a person number. */
  salt: string;
  /** Free uses per person per window. May be 0 with `peopleOnly`. */
  free: number;
  /** 86400 = one UTC day, 0 = once and for all. */
  windowSeconds: number;
  /** Serve known people only, also when they pay. Without it, anybody who pays is served. */
  peopleOnly?: boolean;
  /** Give up on the registry after this long and ask for payment. Default 5000. */
  identityTimeoutMs?: number;
  /** Give up on the store after this long and ask for payment. Default 2000. */
  storeTimeoutMs?: number;
  /** Milliseconds, like Date.now. For tests. */
  now?: () => number;
}

export interface GateRequest {
  /** Name of the thing being counted. Routes that share a name share the count. */
  action: string;
  method: string;
  /** Path and query exactly as received, because that is what the agent signed. */
  url: string;
  header(name: string): string | undefined;
  /** The raw body, which the agent signed too. Only called when the identity is read. */
  body?(): string | Promise<string>;
}
