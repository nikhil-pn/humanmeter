// One route, six kinds of caller. The buyer in row 3 is the published x402 client with nothing added.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { privateKeyToAccount } from 'viem/accounts';
import { wrapFetchWithPayment, x402Client } from '@x402/fetch';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { newAgent, newPerson, registry, sign, startSeller } from './helpers.ts';

const seller = await startSeller({ free: 3 });
const { url, facilitator } = seller;
after(() => { seller.close(); registry.close(); });

const call = async (key: string) => fetch(url, { headers: await sign(key, url) });
const useUp = async (key: string) => { for (let i = 0; i < 3; i++) assert.equal((await call(key)).status, 200); };

test('1. unsigned: 402 with a price and the free offer', async () => {
  const res = await fetch(url);
  assert.equal(res.status, 402);
  assert.ok(res.headers.get('payment-required'));
  assert.equal(res.headers.get('x-free-reason'), 'no-identity');
  assert.equal(res.headers.get('x-free-terms'), '3 free per person per day with Self Agent ID');
});

test('2. signed with uses left: free, nothing settled', async () => {
  const before = facilitator.settled.length;
  const res = await call(newAgent(newPerson()));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-free-left'), '2');
  assert.equal(facilitator.settled.length, before);
});

test('3. signed with none left, stock x402 buyer, identity headers set once: pays once and gets the answer', async () => {
  const key = newAgent(newPerson());
  await useUp(key);
  const before = facilitator.settled.length;
  const client = new x402Client().register('eip155:*', new ExactEvmScheme(privateKeyToAccount(key)));
  const res = await wrapFetchWithPayment(fetch, client)(url, { headers: await sign(key, url) });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(facilitator.settled.length, before + 1);
});

test('4. a second and a third agent of the same person share the count', async () => {
  const person = newPerson();
  const left = [];
  for (const key of [newAgent(person), newAgent(person), newAgent(person)]) left.push((await call(key)).headers.get('x-free-left'));
  assert.deepEqual(left, ['2', '1', '0']);
  const refused = await call(newAgent(person));
  assert.equal(refused.status, 402);
  assert.equal(refused.headers.get('x-free-reason'), 'none-left');
});

test('5. ten calls at once with three left: exactly three are free', async () => {
  const key = newAgent(newPerson());
  const signed = [];
  for (let i = 0; i < 10; i++) signed.push(await sign(key, url));
  const statuses = (await Promise.all(signed.map((headers) => fetch(url, { headers })))).map((r) => r.status);
  assert.equal(statuses.filter((s) => s === 200).length, 3);
  assert.equal(statuses.filter((s) => s === 402).length, 7);
});

test('6. the same signed headers twice, no payment: the second is refused', async () => {
  const headers = await sign(newAgent(newPerson()), url);
  assert.equal((await fetch(url, { headers })).status, 200);
  const again = await fetch(url, { headers });
  assert.equal(again.status, 402);
  assert.equal(again.headers.get('x-free-reason'), 'bad-identity');
});
