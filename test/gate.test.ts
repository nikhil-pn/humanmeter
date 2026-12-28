// Attacks on the count, the identity and the payment. Letters and numbers match docs/ATTACKS.md.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { privateKeyToAccount } from 'viem/accounts';
import { x402Client, x402HTTPClient } from '@x402/fetch';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { SelfAgent } from '@selfxyz/agent-sdk';
import { Gate, MemoryStore } from '../src/index.ts';
import { SqliteStore } from '../src/stores/sqlite.ts';
import { newAgent, newPerson, registry, sign, startSeller, verifierWith } from './helpers.ts';

const closers: (() => void)[] = [() => registry.close()];
after(() => closers.forEach((close) => close()));
type Options = Parameters<typeof startSeller>[0];
const seller = async (o?: Options) => { const s = await startSeller(o); closers.push(s.close); return s; };
const call = async (key: string, url: string) => fetch(url, { headers: await sign(key, url) });
const reason = (r: Response) => [r.status, r.headers.get('x-free-reason')];

/** A payment header for the first price in a 402, optionally changed before it is signed. */
async function payment(res: Response, key: `0x${string}`, change: (accepted: any) => void = () => {}) {
  const client = new x402Client().register('eip155:*', new ExactEvmScheme(privateKeyToAccount(key)));
  const http402 = new x402HTTPClient(client);
  const required = http402.getPaymentRequiredResponse((name) => res.headers.get(name), await res.json().catch(() => undefined));
  change(required.accepts[0]);
  return http402.encodePaymentSignatureHeader(await client.createPaymentPayload(required));
}

// ── The count ───────────────────────────────────────────────────────────────

test('A4 the count survives a restart of the seller (SQLite)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'humanmeter-'));
  closers.push(() => rmSync(dir, { recursive: true, force: true }));
  const key = newAgent(newPerson());
  const one = await seller({ free: 1, store: new SqliteStore(join(dir, 'uses.sqlite')) });
  assert.equal((await call(key, one.url)).status, 200);
  one.close();
  const two = await seller({ free: 1, store: new SqliteStore(join(dir, 'uses.sqlite')) });
  assert.deepEqual(reason(await call(key, two.url)), [402, 'none-left']);
});

test('A5 a day ends at 00:00 UTC, so 23:59 and 00:01 are two allowances', async () => {
  let now = Date.UTC(2027, 0, 1, 23, 59);
  const s = await seller({ free: 1, now: () => now });
  const key = newAgent(newPerson());
  assert.equal((await call(key, s.url)).status, 200);
  assert.equal((await call(key, s.url)).status, 402);
  now = Date.UTC(2027, 0, 2, 0, 1);
  assert.equal((await call(key, s.url)).status, 200);
  assert.equal((await call(key, s.url)).status, 402);
});

test('A6 a use comes back after a 500, not after a 400', async () => {
  let status = 500;
  const s = await seller({ free: 1, handler: (_req, res) => { res.status(status).end(); } });
  const key = newAgent(newPerson());
  assert.equal((await call(key, s.url)).status, 500);
  assert.equal((await call(key, s.url)).status, 500);
  status = 400;
  assert.equal((await call(key, s.url)).status, 400);
  assert.deepEqual(reason(await call(key, s.url)), [402, 'none-left']);
});

test('A6 a handler that throws gives the use back too', async () => {
  const s = await seller({ free: 1, handler: () => { throw Object.assign(new Error('boom'), { stack: '' }); } });
  const key = newAgent(newPerson());
  assert.equal((await call(key, s.url)).status, 500);
  assert.equal((await call(key, s.url)).status, 500);
});

test('A7 hanging up before the answer does not give the use back', async () => {
  let arrived!: () => void;
  const inHandler = new Promise<void>((r) => { arrived = r; });
  let first = true;
  const s = await seller({ free: 1, handler: (_req, res) => {
    if (!first) return void res.json({ ok: true });
    first = false; arrived(); setTimeout(() => res.status(500).end(), 100);
  } });
  const key = newAgent(newPerson());
  const req = http.get(s.url, { headers: await sign(key, s.url) });
  req.on('error', () => {});
  await inHandler;
  req.destroy();
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(reason(await call(key, s.url)), [402, 'none-left']);
});

test('A9 other spellings of the path share the count', async () => {
  const s = await seller({ free: 1 });
  const key = newAgent(newPerson());
  assert.equal((await call(key, s.url)).status, 200);
  for (const url of [`${s.base}/v1/thing/`, `${s.base}/V1/Thing`, `${s.url}?x=1`])
    assert.deepEqual(reason(await call(key, url)), [402, 'none-left'], url);
});

test('two routes with different names have separate counts', async () => {
  const s = await seller({ free: 1 });
  const key = newAgent(newPerson());
  assert.equal((await call(key, s.url)).status, 200);
  assert.equal((await call(key, `${s.base}/v1/dear`)).status, 200);
});

// ── Identity ────────────────────────────────────────────────────────────────

test('B2 B3 B4 no person, expired proof, other provider: refused', async () => {
  const s = await seller();
  const cases = {
    'not registered': newAgent(),
    'no human proof': newAgent(newPerson(), { verified: false }),
    'expired proof': newAgent(newPerson(), { fresh: false }),
    'other provider': newAgent(newPerson(), { provider: '0x000000000000000000000000000000000000bEEF' }),
  };
  for (const [name, key] of Object.entries(cases)) assert.deepEqual(reason(await call(key, s.url)), [402, 'bad-identity'], name);
  assert.equal(s.served(), 0);
});

test('B7 a signature made for another path or query is refused', async () => {
  const s = await seller();
  const key = newAgent(newPerson());
  for (const other of [`${s.base}/v1/dear`, `${s.url}?x=1`])
    assert.deepEqual(reason(await fetch(s.url, { headers: await sign(key, other) })), [402, 'bad-identity'], other);
});

test('B8 a signature older than five minutes is refused', async (t) => {
  const s = await seller();
  const key = newAgent(newPerson());
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() - 6 * 60_000 });
  const headers = { ...(await new SelfAgent({ privateKey: key, network: 'mainnet' }).signRequest('GET', s.url)) };
  t.mock.timers.reset();
  assert.deepEqual(reason(await fetch(s.url, { headers })), [402, 'bad-identity']);
});

test('B9 KNOWN LIMIT: a signature sent to one seller works once at another seller with the same path', async () => {
  const [honest, victim] = [await seller({ free: 1 }), await seller({ free: 1 })];
  const headers = await sign(newAgent(newPerson()), honest.url);
  assert.equal((await fetch(honest.url, { headers })).status, 200);
  assert.equal((await fetch(victim.url, { headers })).status, 200); // Self signs path and query, not the host
  assert.equal((await fetch(victim.url, { headers })).status, 402);
});

test('B11 registry unreachable: nobody gets a free use, and paying still works', async () => {
  const s = await seller({ verifier: verifierWith(10, 'http://127.0.0.1:1'), identityTimeoutMs: 300 });
  const key = newAgent(newPerson());
  const refused = await call(key, s.url);
  assert.deepEqual(reason(refused), [402, 'identity-unavailable']);
  assert.equal((await fetch(s.url, { headers: await payment(refused, key) })).status, 200);
});

test('B12 the store is down or stuck: nobody gets a free use, and paying still works', async () => {
  const broken = { take: async () => { throw new Error('down'); }, giveBack: async () => {}, used: async () => 0 };
  const stuck = { take: () => new Promise<never>(() => {}), giveBack: async () => {}, used: async () => 0 };
  for (const store of [broken, stuck]) {
    const s = await seller({ store, storeTimeoutMs: 200 });
    const key = newAgent(newPerson());
    const refused = await call(key, s.url);
    assert.deepEqual(reason(refused), [402, 'store-unavailable']);
    assert.equal((await fetch(s.url, { headers: await payment(refused, key) })).status, 200);
  }
});

// ── Payment ─────────────────────────────────────────────────────────────────

test('C1 a made-up payment header does not get past x402', async () => {
  const s = await seller();
  for (const name of ['payment-signature', 'x-payment']) {
    const res = await fetch(s.url, { headers: { [name]: Buffer.from('{"x402Version":2}').toString('base64') } });
    assert.ok(res.status >= 400, `${name}: ${res.status}`);
  }
  assert.equal(s.served(), 0);
});

test('C2 one payment buys one answer', async () => {
  const s = await seller();
  const headers = await payment(await fetch(s.url), newAgent());
  assert.equal((await fetch(s.url, { headers })).status, 200);
  assert.equal((await fetch(s.url, { headers })).status, 402);
  assert.equal(s.facilitator.settled.length, 1);
});

test('C3 a payment to another payee, in another token or on another chain is refused', async () => {
  const s = await seller();
  const changes: ((a: any) => void)[] = [
    (a) => { a.payTo = '0x000000000000000000000000000000000000dEaD'; },
    (a) => { a.asset = '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e'; },
    (a) => { a.network = 'eip155:8453'; },
  ];
  for (const change of changes) {
    const unsafe = await fetch(s.url);
    let headers;
    try { headers = await payment(unsafe, newAgent(), change); } catch { continue; } // the buyer library itself refused
    assert.equal((await fetch(s.url, { headers })).status, 402);
  }
  assert.equal(s.served(), 0);
});

test('C4 a payment for the cheap route does not open the dear one', async () => {
  const s = await seller();
  const headers = await payment(await fetch(s.url), newAgent());
  assert.equal((await fetch(`${s.base}/v1/dear`, { headers })).status, 402);
  assert.equal(s.facilitator.settled.length, 0);
});

test('C6 when the handler fails after a valid payment, nothing is settled', async () => {
  const s = await seller({ handler: (_req, res) => { res.status(500).end(); } });
  const headers = await payment(await fetch(s.url), newAgent());
  assert.equal((await fetch(s.url, { headers })).status, 500);
  assert.equal(s.facilitator.settled.length, 0);
});

test('C7 HEAD is refused, and a route without a price is an error, not a free answer', async () => {
  const s = await seller();
  assert.equal((await fetch(s.url, { method: 'HEAD' })).status, 405);
  assert.equal((await fetch(`${s.base}/v1/unpriced`)).status, 500);
  assert.equal(s.served(), 0);
});

// ── Privacy and settings ────────────────────────────────────────────────────

test('E1 the person number is not in the headers, the body or the database', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'humanmeter-'));
  closers.push(() => rmSync(dir, { recursive: true, force: true }));
  const person = 918273645546372;
  const s = await seller({ store: new SqliteStore(join(dir, 'uses.sqlite')) });
  const res = await call(newAgent(person), s.url);
  const seen = JSON.stringify([...res.headers]) + (await res.text()) + readdirSync(dir).map((f) => readFileSync(join(dir, f), 'latin1')).join('');
  assert.equal(res.status, 200);
  assert.ok(!seen.includes(String(person)) && !seen.includes(person.toString(16)));
});

test('wrong settings are refused at the start', () => {
  const good = { verifier: verifierWith(10), store: new MemoryStore(), salt: 'x'.repeat(16), free: 1, windowSeconds: 0 };
  assert.equal(new Gate(good).terms, '1 free per person with Self Agent ID');
  for (const bad of [{ free: 0 }, { free: 1.5 }, { windowSeconds: -1 }, { salt: 'short' }])
    assert.throws(() => new Gate({ ...good, ...bad }));
});
