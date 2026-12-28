import type { AddressInfo } from 'node:net';
import express from 'express';
import type { RequestHandler } from 'express';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { SelfAgent, SelfAgentVerifier } from '@selfxyz/agent-sdk';
import { paymentMiddleware, x402ResourceServer } from '@x402/express';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import { startFakeRegistry, fakeFacilitator } from './fakes.mjs';
import { Gate } from '../src/gate.ts';
import { perHuman } from '../src/express.ts';
import { MemoryStore } from '../src/stores/memory.ts';
import type { IdentityVerifier, Store } from '../src/types.ts';

export const USDC = '0xcebA9300f2b948710d2653dD7B07f33A8B32118C';
export const PAY_TO = '0x33A80697Ac038279ca8d70F4c2Cef82672683b9F';

/** The local registry. Close it in after(). */
export const registry = await startFakeRegistry();
let nextId = 500;
let nextPerson = 1;
export const newPerson = () => nextPerson++;

/** A new agent key. Without a person it is not registered. */
export function newAgent(person?: number, flags: Record<string, unknown> = {}): `0x${string}` {
  const key = generatePrivateKey();
  if (person !== undefined)
    registry.agents.set(privateKeyToAccount(key).address.toLowerCase(), { id: nextId++, human: person, ...flags });
  return key;
}

export const verifierWith = (sybilLimit: number, rpc = registry.url) =>
  SelfAgentVerifier.create().network('mainnet').rpc(rpc).sybilLimit(sybilLimit).build();

/** Identity headers for one request, made by Self's own client code. */
export async function sign(key: string, url: string, method = 'GET', body?: string): Promise<Record<string, string>> {
  await new Promise((r) => setTimeout(r, 2)); // the timestamp is in ms: two signatures in one ms would be identical
  return { ...(await new SelfAgent({ privateKey: key, network: 'mainnet' }).signRequest(method, url, body)) };
}

interface SellerOptions {
  free?: number;
  peopleOnly?: boolean;
  store?: Store;
  verifier?: IdentityVerifier;
  identityTimeoutMs?: number;
  storeTimeoutMs?: number;
  now?: () => number;
  handler?: RequestHandler;
}

/** A seller as a developer would write it: real Self verifier, real x402 middleware, local registry and facilitator. */
export async function startSeller(o: SellerOptions = {}) {
  const facilitator = fakeFacilitator();
  const resourceServer = new x402ResourceServer(facilitator as never).register('eip155:*', new ExactEvmScheme());
  const priced = (amount: string) => ({
    accepts: [{ scheme: 'exact', network: 'eip155:42220' as const, payTo: PAY_TO,
      price: { amount, asset: USDC, extra: { name: 'USDC', version: '2' } } }],
    description: 'test',
  });
  const x402 = paymentMiddleware({ 'GET /v1/thing': priced('10000'), 'GET /v1/dear': priced('500000') }, resourceServer);
  const gate = new Gate({
    verifier: o.verifier ?? verifierWith(10),
    store: o.store ?? new MemoryStore(),
    salt: 'test-salt-16-characters',
    free: o.free ?? 3,
    windowSeconds: 86400,
    peopleOnly: o.peopleOnly,
    identityTimeoutMs: o.identityTimeoutMs,
    storeTimeoutMs: o.storeTimeoutMs,
    now: o.now,
  });
  let served = 0;
  const handler: RequestHandler = o.handler ?? ((_req, res) => { served++; res.json({ ok: true }); });
  const app = express();
  app.set('env', 'test'); // no stack traces in the test output
  app.get('/v1/thing', perHuman(gate, 'thing', x402), handler);
  app.get('/v1/dear', perHuman(gate, 'dear', x402), handler);
  app.get('/v1/unpriced', perHuman(gate, 'unpriced', x402), handler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, url: `${base}/v1/thing`, facilitator, served: () => served, close: () => server.close() };
}
