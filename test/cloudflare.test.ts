// The Durable Object store in workerd, the runtime Cloudflare uses.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';

const bundle = await build({
  entryPoints: [new URL('./worker.ts', import.meta.url).pathname],
  bundle: true, format: 'esm', write: false, external: ['cloudflare:workers'],
});
const mf = new Miniflare({
  modules: true, script: bundle.outputFiles[0]!.text, compatibilityDate: '2026-08-01',
  durableObjects: { USES: { className: 'UseCounter', useSQLite: true } },
});
after(() => mf.dispose());
const ask = (path: string) => mf.dispatchFetch(`http://seller.example${path}`);

test('workers: two hundred calls at once with fifty left give fifty', async () => {
  const statuses = await Promise.all(Array.from({ length: 200 }, async () => (await ask('/?person=1')).status));
  assert.equal(statuses.filter((s) => s === 200).length, 50);
  assert.equal(await (await ask('/used?person=1')).json(), 50);
});

test('workers: people are counted apart, and a use given back is not lost', async () => {
  assert.deepEqual(await (await ask('/?person=2')).json(), { left: 49 });
  await ask('/fails?person=2');
  assert.deepEqual(await (await ask('/?person=2')).json(), { left: 48 });
  assert.equal(await (await ask('/used?person=3')).json(), 0);
});
