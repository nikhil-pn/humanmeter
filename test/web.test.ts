// The web adapter (Next.js, Hono, Bun, Deno) and POST in both adapters. Real Self verifier, real x402 library.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { privateKeyToAccount } from 'viem/accounts';
import { x402HTTPResourceServer, x402ResourceServer } from '@x402/core/server';
import type { HTTPRequestContext } from '@x402/core/server';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import { ExactEvmScheme as BuyerScheme } from '@x402/evm/exact/client';
import { paymentMiddleware } from '@x402/express';
import { wrapFetchWithPayment, x402Client } from '@x402/fetch';
import { fakeFacilitator } from './fakes.mjs';
import { newAgent, newPerson, PAY_TO, registry, sign, USDC, verifierWith } from './helpers.ts';
import { Gate, MemoryStore, perHumanFetch } from '../src/index.ts';
import { perHuman } from '../src/express.ts';

const closers: (() => void)[] = [() => registry.close()];
after(() => closers.forEach((close) => close()));

const URL_ = 'https://seller.example/api/thing';
const price = { scheme: 'exact', network: 'eip155:42220' as const, payTo: PAY_TO,
  price: { amount: '10000', asset: USDC, extra: { name: 'USDC', version: '2' } } };
const newGate = (free: number) => new Gate({
  verifier: verifierWith(10), store: new MemoryStore(), salt: 'test-salt-16-characters', free, windowSeconds: 86400,
});

type Handler = (req: Request) => Promise<Response>;

/** What `withX402` does for a route handler: ask for payment, run the handler, settle. */
async function behindX402(handler: Handler, facilitator = fakeFacilitator()): Promise<Handler> {
  const http = new x402HTTPResourceServer(
    new x402ResourceServer(facilitator as never).register('eip155:*', new ExactEvmScheme()), { accepts: [price] });
  await http.initialize();
  return async (req) => {
    const path = new URL(req.url).pathname;
    const context: HTTPRequestContext = { path, method: req.method, adapter: {
      getHeader: (n) => req.headers.get(n) ?? undefined, getMethod: () => req.method, getPath: () => path,
      getUrl: () => req.url, getAcceptHeader: () => '', getUserAgent: () => '',
    }, paymentHeader: req.headers.get('payment-signature') ?? undefined };
    const r = await http.processHTTPRequest(context);
    if (r.type === 'payment-error') return Response.json(r.response.body ?? {}, { status: r.response.status, headers: r.response.headers });
    if (r.type !== 'payment-verified') throw new Error('no price');
    const res = await handler(req);
    const settled = await http.processSettlement(r.paymentPayload, r.paymentRequirements, r.declaredExtensions, { request: context });
    return settled.success ? new Response(res.body, { status: res.status, headers: settled.headers }) : new Response(null, { status: 402 });
  };
}

async function route(free: number, handler: Handler = async () => Response.json({ ok: true })) {
  const facilitator = fakeFacilitator();
  return { facilitator, handle: perHumanFetch(newGate(free), 'thing', handler, await behindX402(handler, facilitator)) };
}
const ask = async (key: string, method = 'GET', body?: string, signedBody = body) =>
  new Request(URL_, { method, body, headers: await sign(key, URL_, method, signedBody) });
const result = (r: Response) => [r.status, r.headers.get('x-free-left') ?? r.headers.get('x-free-reason')];

test('web: a stranger gets the price and the offer', async () => {
  const { handle } = await route(3);
  const res = await handle(new Request(URL_));
  assert.deepEqual(result(res), [402, 'no-identity']);
  assert.ok(res.headers.get('payment-required'));
  assert.equal(res.headers.get('x-free-terms'), '3 free per person per day with Self Agent ID');
});

test('web: two agents of one person share the count, then the stock x402 buyer pays once', async () => {
  const { handle, facilitator } = await route(2);
  const person = newPerson();
  const [one, two] = [newAgent(person), newAgent(person)];
  assert.deepEqual(result(await handle(await ask(one))), [200, '1']);
  assert.deepEqual(result(await handle(await ask(two))), [200, '0']);
  assert.deepEqual(result(await handle(await ask(two))), [402, 'none-left']);
  assert.equal(facilitator.settled.length, 0);

  const buyer = new x402Client().register('eip155:*', new BuyerScheme(privateKeyToAccount(two)));
  const res = await wrapFetchWithPayment((input, init) => handle(new Request(input, init)), buyer)(URL_, { headers: await sign(two, URL_) });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(facilitator.settled.length, 1);
});

test('web: a 500 and a throw give the use back, a 400 does not', async () => {
  let answer: () => Response = () => new Response(null, { status: 500 });
  const { handle } = await route(1, async () => answer());
  const key = newAgent(newPerson());
  assert.equal((await handle(await ask(key))).status, 500);
  answer = () => { throw new Error('boom'); };
  await assert.rejects(handle(await ask(key)), /boom/);
  answer = () => new Response(null, { status: 400 });
  assert.equal((await handle(await ask(key))).status, 400);
  assert.deepEqual(result(await handle(await ask(key))), [402, 'none-left']);
});

test('web: ten calls at once with three left: exactly three are free', async () => {
  const { handle } = await route(3);
  const key = newAgent(newPerson());
  const calls: Request[] = [];
  for (let i = 0; i < 10; i++) calls.push(await ask(key));
  assert.equal((await Promise.all(calls.map(handle))).filter((r) => r.status === 200).length, 3);
});

test('web: HEAD is refused, and a response with fixed headers still gets ours', async () => {
  const { handle } = await route(1, async () => fetch('data:application/json,{}'));
  assert.equal((await handle(new Request(URL_, { method: 'HEAD' }))).status, 405);
  assert.deepEqual(result(await handle(await ask(newAgent(newPerson())))), [200, '0']);
});

test('web POST: the handler can still read the body, and a changed body is refused', async () => {
  const { handle } = await route(3, async (req) => Response.json(await req.json()));
  const key = newAgent(newPerson());
  const res = await handle(await ask(key, 'POST', '{"q": "eggs"}'));
  assert.deepEqual([res.status, await res.json()], [200, { q: 'eggs' }]);
  assert.deepEqual(result(await handle(await ask(key, 'POST', '{"q": "gold"}', '{"q": "eggs"}'))), [402, 'bad-identity']);
  assert.deepEqual(result(await handle(await ask(key, 'POST', '{"q": "gold"}', ''))), [402, 'bad-identity']);
});

test('express POST: same rule, and a missing raw body is an error, never a free answer', async () => {
  const facilitator = fakeFacilitator();
  const server = new x402ResourceServer(facilitator as never).register('eip155:*', new ExactEvmScheme());
  const x402 = paymentMiddleware({ 'POST /thing': { accepts: [price] }, 'POST /careless': { accepts: [price] } }, server);
  const gate = newGate(1);
  let served = 0;
  const app = express();
  app.set('env', 'test');
  app.post('/careless', express.json(), perHuman(gate, 'careless', x402), (_req, res) => { served++; res.end(); });
  app.use(express.json({ verify: (req, _res, buf) => { (req as { rawBody?: Buffer }).rawBody = buf; } }));
  app.post('/thing', perHuman(gate, 'thing', x402), (req, res) => { res.json(req.body); });
  const listening = app.listen(0, '127.0.0.1');
  closers.push(() => listening.close());
  await new Promise((r) => listening.once('listening', r));
  const base = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
  const post = async (path: string, body: string, signedBody = body) => fetch(base + path, {
    method: 'POST', body, headers: { 'content-type': 'application/json', ...(await sign(key, base + path, 'POST', signedBody)) },
  });

  const key = newAgent(newPerson());
  assert.deepEqual(result(await post('/thing', '{"q": "gold"}', '{"q": "eggs"}')), [402, 'bad-identity']);
  const res = await post('/thing', '{"q": "eggs"}');
  assert.deepEqual([res.status, await res.json()], [200, { q: 'eggs' }]);
  assert.deepEqual(result(await post('/thing', '{"q": "eggs"}')), [402, 'none-left']);
  assert.equal((await post('/careless', '{"q": "eggs"}')).status, 500);
  assert.equal(served, 0);
});
