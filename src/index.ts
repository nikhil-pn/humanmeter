// Runs anywhere. `humanmeter/express` and `humanmeter/sqlite` are separate, so a Next.js app loads neither.
export { Gate } from './gate.ts';
export { perHumanFetch } from './web.ts';
export { MemoryStore } from './stores/memory.ts';
export { RedisStore } from './stores/redis.ts';
export type { RedisEval } from './stores/redis.ts';
export type { Decision, GateOptions, GateRequest, IdentityVerifier, PayReason, RefuseReason, Store } from './types.ts';
