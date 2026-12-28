// Self's service guide says: use sybilLimit(0) for "no cap" and group by the nullifier. In SDK 0.4.0 that groups
// everybody together, because the nullifier is only read when a cap is set. This test shows it on one registered agent.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { newAgent, newPerson, registry, sign, startSeller, verifierWith } from './helpers.ts';

after(() => registry.close());
const url = 'https://seller.example/v1/thing';

async function personSeenBy(sybilLimit: number, key: string) {
  const h = await sign(key, url);
  return verifierWith(sybilLimit).verify({
    signature: h['x-self-agent-signature'], timestamp: h['x-self-agent-timestamp'], method: 'GET', url,
  });
}

test('sybilLimit(0) reports person 0 for two different people; sybilLimit(10) reports the real numbers', async () => {
  const [p1, p2] = [newPerson(), newPerson()];
  const [a, b] = [newAgent(p1), newAgent(p2)];
  for (const key of [a, b]) {
    const seen = await personSeenBy(0, key);
    assert.equal(seen.valid, true);
    assert.equal(seen.nullifier, 0n);
  }
  assert.equal((await personSeenBy(10, a)).nullifier, BigInt(p1));
  assert.equal((await personSeenBy(10, b)).nullifier, BigInt(p2));
});

test('the gate gives nothing away when the person number is 0', async () => {
  const seller = await startSeller({ verifier: verifierWith(0) });
  const res = await fetch(seller.url, { headers: await sign(newAgent(newPerson()), seller.url) });
  seller.close();
  assert.equal(res.status, 402);
  assert.equal(res.headers.get('x-free-reason'), 'bad-identity');
});
