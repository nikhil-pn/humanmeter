// The part of Cloudflare's own types this package uses. Yours come from @cloudflare/workers-types or `wrangler types`.
declare module 'cloudflare:workers' {
  export abstract class DurableObject<Env = unknown> {
    constructor(ctx: unknown, env: Env);
    protected ctx: {
      storage: {
        get<T>(key: string): Promise<T | undefined>;
        put(key: string, value: unknown): Promise<void>;
        deleteAll(): Promise<void>;
        setAlarm(ms: number): Promise<void>;
      };
    };
    protected env: Env;
  }
}
