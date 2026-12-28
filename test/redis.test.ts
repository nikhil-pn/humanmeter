// Needs a Redis: REDIS_URL=redis://127.0.0.1:6379 npm test. CI has one.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { RedisStore } from '../src/index.ts';
import { redisEval } from './redis.ts';

const url = process.env.REDIS_URL;
const skip = url ? false : 'set REDIS_URL to run this';
const clients = url ? [await redisEval(url), await redisEval(url)] as const : undefined;
after(() => clients?.forEach((c) => c.close()));
const prefix = `test:${randomUUID()}:`;
const store = (client: 0 | 1 = 0) => new RedisStore(clients![client].run, prefix);
const later = Math.floor(Date.now() / 1000) + 60;

test('redis: counts up to the limit, then null', { skip }, async () => {
  const s = store();
  assert.deepEqual([await s.take('a', 2, later), await s.take('a', 2, later), await s.take('a', 2, later)], [1, 2, null]);
  assert.equal(await s.take('b', 2, later), 1);
  assert.deepEqual([await s.used('a'), await s.used('b'), await s.used('never')], [2, 1, 0]);
});

test('redis: a use given back can be taken again, and never goes below zero', { skip }, async () => {
  const s = store();
  await s.take('c', 1, later);
  await s.giveBack('c');
  await s.giveBack('c');
  await s.giveBack('unknown');
  assert.deepEqual([await s.take('c', 1, later), await s.take('c', 1, later)], [1, null]);
});

test('redis: two connections, two hundred takes at once with fifty left give fifty', { skip }, async () => {
  const [one, two] = [store(0), store(1)];
  const got = await Promise.all(Array.from({ length: 200 }, (_, i) => (i % 2 ? one : two).take('d', 50, later)));
  assert.equal(got.filter((n) => n !== null).length, 50);
});

test('redis: a count goes a day after its window ends, and "once and for all" stays', { skip }, async () => {
  const s = store();
  await s.take('e', 1, later);
  await s.take('f', 1, Number.MAX_SAFE_INTEGER);
  const ttl = (key: string) => clients![0].run("return redis.call('TTL', KEYS[1])", [prefix + key], []);
  const seconds = Number(await ttl('e'));
  assert.ok(seconds > 86_400 && seconds <= 86_460, String(seconds));
  assert.equal(await ttl('f'), -1);
});

test('redis: an answer that is not a count is never a free use', async () => {
  for (const odd of [null, undefined, 'OK', 0, 1.5]) assert.equal(await new RedisStore(async () => odd).take('x', 1, later), null);
});
