// A seller on Cloudflare Workers, for cloudflare.test.ts. The person comes from the query to keep the test small.
import { Gate } from '../src/index.ts';
import { DurableObjectStore } from '../src/stores/cloudflare.ts';
import type { UseCounters } from '../src/stores/cloudflare.ts';
export { UseCounter } from '../src/stores/cloudflare.ts';

export default {
  async fetch(req: Request, env: { USES: UseCounters }): Promise<Response> {
    const url = new URL(req.url);
    const gate = new Gate({
      verifier: { verify: async () => { throw new Error('not used'); } },
      store: new DurableObjectStore(env.USES), salt: 'test-salt-16-characters', free: 50, windowSeconds: 86400,
    });
    const person = BigInt(url.searchParams.get('person')!);
    if (url.pathname === '/used') return Response.json(await gate.used('audit', person));
    const decision = await gate.count('audit', person);
    if (decision.kind !== 'free') return Response.json(decision, { status: 402 });
    if (url.pathname === '/fails') await decision.giveBack();
    return Response.json({ left: decision.left });
  },
};
