// A seller that wants a known person on every call, paid ones too. The buyers are the published x402 client, unchanged.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { privateKeyToAccount } from 'viem/accounts';
import { wrapFetchWithPayment, x402Client } from '@x402/fetch';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { Gate, MemoryStore, perHumanFetch } from '../src/index.ts';
import { newAgent, newPerson, registry, sign, startSeller, verifierWith } from './helpers.ts';

const closers: (() => void)[] = [() => registry.close()];
after(() => closers.forEach((close) => close()));
const seller = async (o: Parameters<typeof startSeller>[0] = {}) => {
  const s = await startSeller({ peopleOnly: true, free: 0, ...o });
  closers.push(s.close);
  return s;
};
const says = (r: Response) => [r.status, r.headers.get('x-free-reason')];
const buyer = (key: `0x${string}`, over: typeof fetch = fetch) =>
  wrapFetchWithPayment(over, new x402Client().register('eip155:*', new ExactEvmScheme(privateKeyToAccount(key))));

test('E1 a stock x402 buyer that signs once pays once and gets the answer', async () => {
  const s = await seller();
  const key = newAgent(newPerson());
  const res = await buyer(key)(s.url, { headers: await sign(key, s.url) });
  assert.equal(res.status, 200);
  assert.equal(s.facilitator.settled.length, 1);
});

test('E1 the free uses come first, then the same buyer pays', async () => {
  const s = await seller({ free: 1 });
  const key = newAgent(newPerson());
  for (const settled of [0, 1]) {
    assert.equal((await buyer(key)(s.url, { headers: await sign(key, s.url) })).status, 200);
    assert.equal(s.facilitator.settled.length, settled);
  }
});

test('E2 without a person nothing is sold: no price, no settlement', async () => {
  const s = await seller();
  assert.deepEqual(says(await fetch(s.url)), [403, 'no-identity']);
  const stranger = newAgent();
  assert.deepEqual(says(await fetch(s.url, { headers: await sign(stranger, s.url) })), [403, 'bad-identity']);
  const headers = { 'payment-signature': 'made-up' };
  assert.deepEqual(says(await fetch(s.url, { headers })), [403, 'no-identity']);
  assert.deepEqual(says(await fetch(s.url, { headers: { ...headers, ...(await sign(stranger, s.url)) } })), [403, 'bad-identity']);
  assert.equal(s.served(), 0);
  assert.equal(s.facilitator.settled.length, 0);
});

test('E3 a checked signature comes back with a payment once, not twice', async () => {
  const s = await seller();
  const key = newAgent(newPerson());
  const headers = await sign(key, s.url);
  assert.equal((await buyer(key)(s.url, { headers })).status, 200);
  const again = await fetch(s.url, { headers: { ...headers, 'payment-signature': 'made-up' } });
  assert.deepEqual(says(again), [403, 'bad-identity']);
});

test('E3 two payments at once on one signature: one gets through to x402', async () => {
  const s = await seller();
  const headers = await sign(newAgent(newPerson()), s.url);
  assert.equal((await fetch(s.url, { headers })).status, 402);
  const pay = () => fetch(s.url, { headers: { ...headers, 'payment-signature': 'made-up' } });
  assert.deepEqual((await Promise.all([pay(), pay()])).map((r) => r.status).sort(), [402, 403]);
});

test('E4 a signature checked for one route is no use on another', async () => {
  const s = await seller();
  const headers = await sign(newAgent(newPerson()), s.url);
  assert.equal((await fetch(s.url, { headers })).status, 402);
  const other = await fetch(`${s.base}/v1/dear`, { headers: { ...headers, 'payment-signature': 'made-up' } });
  assert.deepEqual(says(other), [403, 'bad-identity']);
});

test('E5 after five minutes the payment needs a fresh signature', async () => {
  let now = Date.now();
  const s = await seller({ now: () => now });
  const headers = await sign(newAgent(newPerson()), s.url);
  assert.equal((await fetch(s.url, { headers })).status, 402);
  now += 300_001;
  assert.deepEqual(says(await fetch(s.url, { headers: { ...headers, 'payment-signature': 'made-up' } })), [403, 'bad-identity']);
});

test('E6 a buyer that signs again for the payment is served too', async () => {
  const s = await seller();
  const key = newAgent(newPerson());
  const signs = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    for (const [name, value] of Object.entries(await sign(key, s.url))) req.headers.set(name, value);
    return fetch(req);
  };
  assert.equal((await buyer(key, signs)(s.url)).status, 200);
});

test('E7 the registry is down: 503, also for somebody who pays', async () => {
  const s = await seller({ verifier: { verify: () => new Promise(() => {}) }, identityTimeoutMs: 50 });
  const headers = await sign(newAgent(newPerson()), s.url);
  assert.deepEqual(says(await fetch(s.url, { headers })), [503, 'identity-unavailable']);
  assert.deepEqual(says(await fetch(s.url, { headers: { ...headers, 'payment-signature': 'made-up' } })), [503, 'identity-unavailable']);
});

test('E8 a changed body on the paid call is refused (web Request)', async () => {
  const gate = new Gate({
    verifier: verifierWith(10), store: new MemoryStore(), salt: 'test-salt-16-characters', free: 0, windowSeconds: 86400, peopleOnly: true,
  });
  const handle = perHumanFetch(gate, 'x', async () => new Response('free'), async (req: Request) =>
    new Response(null, { status: req.headers.has('payment-signature') ? 200 : 402 }));
  const url = 'https://seller.example/api/x';
  const headers = await sign(newAgent(newPerson()), url, 'POST', '{"a":1}');
  const post = (body: string, extra = {}) => handle(new Request(url, { method: 'POST', body, headers: { ...headers, ...extra } }));
  assert.equal((await post('{"a":1}')).status, 402);
  assert.equal((await post('{"a":2}', { 'payment-signature': 'p' })).status, 403);
  assert.equal((await post('{"a":1}', { 'payment-signature': 'p' })).status, 200);
});

test('count() and used() work without the gate reading the identity, with a limit per call', async () => {
  const gate = new Gate({ verifier: verifierWith(10), store: new MemoryStore(), salt: 'test-salt-16-characters', free: 1, windowSeconds: 86400 });
  const kinds = [];
  for (const free of [undefined, undefined, 3, 3, 3]) kinds.push((await gate.count('a', 7n, free)).kind);
  assert.deepEqual(kinds, ['free', 'pay', 'free', 'free', 'pay']);
  assert.deepEqual([await gate.used('a', 7n), await gate.used('b', 7n), await gate.used('a', 8n)], [3, 0, 0]);
  assert.deepEqual(await gate.count('a', 0n), { kind: 'pay', reason: 'bad-identity' });
});
