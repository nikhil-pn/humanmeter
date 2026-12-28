// Reference seller: answers "how many Self agents are on Celo, and how many people are behind them?".
// Three free answers per person per UTC day, then $0.01 over x402. Settings: .env.example
// With PRICES_MODULE it also sells live grocery prices in Kochi: that is Bhav, our own price service, running on
// HumanMeter instead of the limit we once wrote for it by hand.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import express from 'express';
import { SelfAgentVerifier } from '@selfxyz/agent-sdk';
import { HTTPFacilitatorClient } from '@x402/core/server';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import { paymentMiddleware, x402ResourceServer } from '@x402/express';
import { bazaarResourceServerExtension, declareDiscoveryExtension } from '@x402/extensions/bazaar';
import { census } from '../scripts/census.ts';
import type { Census } from '../scripts/census.ts';
import { perHuman } from '../src/express.ts';
import { Gate } from '../src/index.ts';
import { SqliteStore } from '../src/stores/sqlite.ts';

const env = process.env;
const PORT = Number(env.PORT ?? 3431);
const HOST = env.HOST ?? '127.0.0.1';
const PUBLIC_URL = env.PUBLIC_URL ?? `http://localhost:${PORT}`;
const PAY_TO = env.PAY_TO ?? '0x33A80697Ac038279ca8d70F4c2Cef82672683b9F';
const RPC = env.CELO_RPC_URL ?? 'https://forno.celo.org';
const DB_PATH = env.DB_PATH ?? '.data/uses.sqlite';
const PRICES_MODULE = env.PRICES_MODULE; // path to src/prices/index.mjs of github.com/nikhil-pn/bhav
const FRESH_MS = 30 * 60_000;
if (!env.HUMANMETER_SALT) throw new Error('set HUMANMETER_SALT (see .env.example)');
if (!env.X402_API_KEY) console.warn('X402_API_KEY is not set: free answers work, payments cannot settle');

// The answer: read from the chain at most every 30 minutes. When the node is down, the last answer keeps its own time.
let last: (Census & { countedAt: string }) | undefined;
let counting: Promise<void> | undefined;
async function answer() {
  if (!last || Date.now() - Date.parse(last.countedAt) > FRESH_MS) {
    counting ??= census()
      .then((c) => { last = { ...c, countedAt: new Date().toISOString() }; })
      .finally(() => { counting = undefined; });
    await counting.catch((e) => { if (!last) throw e; });
  }
  return last!;
}

// Who is asking: Self Agent ID.
mkdirSync(dirname(DB_PATH), { recursive: true });
const store = new SqliteStore(DB_PATH);
setInterval(() => store.sweep(Math.floor(Date.now() / 1000)), 3_600_000).unref();
const gate = new Gate({
  verifier: SelfAgentVerifier.create().network('mainnet').rpc(RPC).sybilLimit(10).build(),
  store,
  salt: env.HUMANMETER_SALT,
  free: 3,
  windowSeconds: 86400,
});

// Who pays: x402 on Celo.
const auth = env.X402_API_KEY ? { 'X-API-Key': env.X402_API_KEY } : {};
const facilitator = new HTTPFacilitatorClient({
  url: 'https://api.x402.celo.org',
  createAuthHeaders: async () => ({ verify: auth, settle: auth, supported: auth }) as never,
});
const resourceServer = new x402ResourceServer(facilitator)
  .register('eip155:*', new ExactEvmScheme())
  .registerExtension(bazaarResourceServerExtension);
const accepts = [{
  scheme: 'exact', network: 'eip155:42220' as const, payTo: PAY_TO,
  price: { amount: '10000', asset: '0xcebA9300f2b948710d2653dD7B07f33A8B32118C', extra: { name: 'USDC', version: '2' } },
}];
const x402 = paymentMiddleware({
  'GET /v1/census': {
    accepts,
    resource: `${PUBLIC_URL}/v1/census`,
    description: `How many Self-verified agents are on Celo, and how many people are behind them. ${gate.terms}.`,
    mimeType: 'application/json',
    extensions: declareDiscoveryExtension({
      output: { example: { block: 86508731, agents: 309, people: 152, refusedByOneAgentLimit: 227 } },
    }),
  },
  'GET /v1/prices': {
    accepts,
    resource: `${PUBLIC_URL}/v1/prices`,
    description: `Cheapest live price for a grocery item in Kochi on Zepto, Blinkit and Instamart. ${gate.terms}.`,
    mimeType: 'application/json',
    extensions: declareDiscoveryExtension({
      input: { q: 'eggs 30' },
      inputSchema: { properties: { q: { type: 'string', description: 'item and size, up to 60 characters' } }, required: ['q'] },
      output: { example: { q: 'eggs 30', answer: 'Cheapest eggs 30: ₹9.50/egg on Blinkit' } },
    }),
  },
}, resourceServer);

const app = express();
app.disable('x-powered-by');
app.get('/', (_req, res) => {
  res.json({
    what: 'HumanMeter reference seller: counts uses per person instead of per agent, with Self Agent ID on Celo',
    ask: [`${PUBLIC_URL}/v1/census`, ...(PRICES_MODULE ? [`${PUBLIC_URL}/v1/prices?q=eggs%2030`] : [])],
    price: `${gate.terms}, then $0.01 in USDC over x402`,
    source: 'https://github.com/nikhil-pn/humanmeter',
  });
});
app.get('/health', (_req, res) => { res.json({ ok: true, countedAt: last?.countedAt ?? null }); });
app.get('/v1/census', perHuman(gate, 'census', x402), async (_req, res) => { res.json(await answer()); });
if (PRICES_MODULE) {
  const { quote } = await import(PRICES_MODULE) as { quote(q: string): Promise<{ answer: string; best: unknown }> };
  const item = (req: express.Request) => String(req.query.q ?? '').trim();
  app.get('/v1/prices', (req, res, next) => {
    // Before the gate, so a mistake costs nobody a use or a cent. A bare request still gets the 402: catalogs ask that way.
    const bare = !req.get('x-self-agent-signature') && !req.get('payment-signature');
    if (!bare && (item(req).length < 2 || item(req).length > 60)) return void res.status(400).json({ error: 'ask for an item, for example ?q=eggs%2030' });
    next();
  }, perHuman(gate, 'prices', x402), async (req, res) => {
    const { answer, best } = await quote(item(req));
    if (!best) return void res.status(502).json({ error: 'no store answered with a match, nothing was charged' });
    res.json({ q: item(req), answer, best });
  });
}
app.use(((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'could not answer, nothing was charged' });
}) as express.ErrorRequestHandler);

app.listen(PORT, HOST, () => {
  console.log(`HumanMeter seller on ${HOST}:${PORT}, public address ${PUBLIC_URL}`);
  answer().catch((e) => console.error('first count failed', e));
});
