import type { Store } from '../types.ts';

// A script runs as one step in Redis, so two servers can never both take the last use.
const TAKE = `local used = tonumber(redis.call('GET', KEYS[1]) or '0')
if used >= tonumber(ARGV[1]) then return -1 end
redis.call('INCR', KEYS[1])
if used == 0 and ARGV[2] ~= '' then redis.call('EXPIREAT', KEYS[1], ARGV[2]) end
return used + 1`;
const GIVE_BACK = `if tonumber(redis.call('GET', KEYS[1]) or '0') > 0 then redis.call('DECR', KEYS[1]) end
return 0`;

const USED = "return tonumber(redis.call('GET', KEYS[1]) or '0')";

/** Redis deletes a count this long after its window, so a clock that differs a little can't reset it early. */
const SLACK_SECONDS = 86_400;

/** Runs a Lua script in Redis. */
export type RedisEval = (script: string, keys: string[], args: string[]) => Promise<unknown>;

/**
 * Counts in Redis, for sellers that run on many machines or on none (Vercel, Workers). Bring your own client:
 *
 *   ioredis      new RedisStore((s, k, a) => redis.eval(s, k.length, ...k, ...a))
 *   node-redis   new RedisStore((s, k, a) => redis.eval(s, { keys: k, arguments: a }))
 *   Upstash      new RedisStore((s, k, a) => redis.eval(s, k, a))
 */
export class RedisStore implements Store {
  #eval: RedisEval;
  #prefix: string;

  constructor(run: RedisEval, prefix = 'humanmeter:') {
    this.#eval = run;
    this.#prefix = prefix;
  }

  async take(key: string, limit: number, expiresAt: number): Promise<number | null> {
    const deleteAt = expiresAt === Number.MAX_SAFE_INTEGER ? '' : String(expiresAt + SLACK_SECONDS);
    const used = Number(await this.#eval(TAKE, [this.#prefix + key], [String(limit), deleteAt]));
    // Never free when the answer makes no sense.
    return Number.isInteger(used) && used > 0 ? used : null;
  }

  async giveBack(key: string): Promise<void> {
    await this.#eval(GIVE_BACK, [this.#prefix + key], []);
  }

  async used(key: string): Promise<number> {
    return Number(await this.#eval(USED, [this.#prefix + key], []));
  }
}
