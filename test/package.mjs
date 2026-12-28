// Packs the package, installs it in an empty project the way a stranger would, and uses it there.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'humanmeter-package-'));
const npm = (args, cwd) => execFileSync('npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

const file = JSON.parse(npm(['pack', '--json', '--pack-destination', dir], root).replace(/^[^[]*/s, ''))[0].filename;
writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
npm(['install', '--omit=peer', '--legacy-peer-deps', '--no-audit', '--no-fund', join(dir, file)], dir);
writeFileSync(join(dir, 'use.mjs'), `
import assert from 'node:assert/strict';
import { Gate, MemoryStore, perHumanFetch, RedisStore } from 'humanmeter';
import { perHuman } from 'humanmeter/express';
import { SqliteStore } from 'humanmeter/sqlite';
const gate = new Gate({
  verifier: { verify: async () => ({ valid: true, nullifier: 7n }) },
  store: new SqliteStore(':memory:'), salt: 'sixteen-characters', free: 1, windowSeconds: 86400,
});
const handle = perHumanFetch(gate, 'thing', async () => new Response('free'), async () => new Response('pay', { status: 402 }));
const ask = () => handle(new Request('https://x.example/', { headers: { 'x-self-agent-signature': 's', 'x-self-agent-timestamp': '1' } }));
assert.deepEqual([(await ask()).status, (await ask()).status], [200, 402]);
assert.ok(perHuman && RedisStore && MemoryStore);
`);
execFileSync(process.execPath, [join(dir, 'use.mjs')], { cwd: dir, stdio: 'inherit' });
console.log(`${file}: installs in an empty project and works there`);
