import { refusal } from './gate.ts';
import type { Gate } from './gate.ts';

type Handler<R extends Request, C extends unknown[]> = (req: R, ...rest: C) => Response | Promise<Response>;

/**
 * The same gate for servers that speak web `Request` and `Response`: Next.js route handlers, Hono, Bun, Deno.
 * `free` answers one of the person's free uses. `paid` gets everything else, so it must ask for payment itself:
 * usually `free` wrapped in x402. `action` names the counter; routes that share a name share the count.
 */
export function perHumanFetch<R extends Request, C extends unknown[]>(
  gate: Gate,
  action: string,
  free: Handler<R, C>,
  paid: Handler<R, C>,
): (req: R, ...rest: C) => Promise<Response> {
  return async (req, ...rest) => {
    if (req.method === 'HEAD') return Response.json({ error: 'HEAD is not served' }, { status: 405, headers: { allow: 'GET, POST' } });

    const { pathname, search } = new URL(req.url);
    const decision = await gate.decide({
      action,
      method: req.method,
      url: pathname + search,
      header: (name) => req.headers.get(name) ?? undefined,
      body: () => (req.body ? req.clone().text() : ''),
    });

    if (decision.kind !== 'free') {
      const res = decision.kind === 'pay'
        ? await paid(req, ...rest)
        : Response.json({ error: decision.reason, terms: gate.terms }, { status: refusal(decision.reason) });
      return withHeaders(res, { 'x-free-terms': gate.terms, 'x-free-reason': decision.reason });
    }

    try {
      const res = await free(req, ...rest);
      if (res.status >= 500) await decision.giveBack().catch(() => {});
      return withHeaders(res, { 'x-free-left': String(decision.left) });
    } catch (e) {
      await decision.giveBack().catch(() => {});
      throw e;
    }
  };
}

/** A copy, because the headers of some responses (a fetched one, for example) cannot be changed. */
function withHeaders(res: Response, extra: Record<string, string>): Response {
  const headers = new Headers(res.headers);
  for (const [name, value] of Object.entries(extra)) headers.set(name, value);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
