import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { MemoryStore } from '../src/stores/memory.ts';
import { SqliteStore } from '../src/stores/sqlite.ts';

const dir = mkdtempSync(join(tmpdir(), 'humanmeter-'));
after(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const newFile = () => join(dir, `${n++}.sqlite`);

for (const [name, make] of [['memory', () => new MemoryStore()], ['sqlite', () => new SqliteStore(newFile())]] as const) {
  test(`${name}: counts up to the limit, then null`, async () => {
    const s = make();
    assert.deepEqual([await s.take('a', 2, 100), await s.take('a', 2, 100), await s.take('a', 2, 100)], [1, 2, null]);
    assert.equal(await s.take('b', 2, 100), 1);
    assert.deepEqual([await s.used('a'), await s.used('b'), await s.used('c')], [2, 1, 0]);
  });
  test(`${name}: a use given back can be taken again, and never goes below zero`, async () => {
    const s = make();
    await s.take('a', 1, 100);
    await s.giveBack('a');
    await s.giveBack('a');
    await s.giveBack('unknown');
    assert.deepEqual([await s.take('a', 1, 100), await s.take('a', 1, 100)], [1, null]);
  });
  test(`${name}: twenty takes at once with five left give five`, async () => {
    const s = make();
    const got = await Promise.all(Array.from({ length: 20 }, () => s.take('a', 5, 100)));
    assert.equal(got.filter((x) => x !== null).length, 5);
  });
  test(`${name}: sweep deletes only what is over`, async () => {
    const s = make();
    await s.take('old', 1, 100);
    await s.take('new', 1, 200);
    s.sweep(100);
    assert.deepEqual([await s.take('old', 1, 300), await s.take('new', 1, 200)], [1, null]);
  });
}

test('sqlite: the count survives closing and reopening the file', async () => {
  const file = newFile();
  const first = new SqliteStore(file);
  await first.take('a', 1, 100);
  first.close();
  assert.equal(await new SqliteStore(file).take('a', 1, 100), null);
});

test('sqlite: two processes share one count of 3000 and get exactly 3000', async () => {
  const file = newFile();
  new SqliteStore(file).close();
  const child = new URL('./take-many.ts', import.meta.url).pathname;
  const startAt = String(Date.now() + 1500);
  const run = () => promisify(execFile)(process.execPath, [child, file, startAt]);
  const got = (await Promise.all([run(), run()])).map((r) => Number(r.stdout));
  assert.equal(got[0]! + got[1]!, 3000);
  assert.ok(got.every((g) => g > 0), `both processes took part: ${got}`);
});
