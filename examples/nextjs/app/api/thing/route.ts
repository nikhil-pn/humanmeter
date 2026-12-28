// One free answer per person per day with Self Agent ID, then $0.01 over x402. GET and POST.
import { NextRequest, NextResponse } from 'next/server';
import { SelfAgentVerifier } from '@selfxyz/agent-sdk';
import { HTTPFacilitatorClient, x402ResourceServer } from '@x402/core/server';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import { withX402 } from '@x402/next';
import { Gate, MemoryStore, perHumanFetch } from 'humanmeter';

const auth = { 'X-API-Key': process.env.X402_API_KEY ?? '' };
const server = new x402ResourceServer(new HTTPFacilitatorClient({
  url: 'https://api.x402.celo.org',
  createAuthHeaders: async () => ({ verify: auth, settle: auth, supported: auth }) as never,
})).register('eip155:*', new ExactEvmScheme());

const price = {
  accepts: [{
    scheme: 'exact', network: 'eip155:42220' as const,
    payTo: '0x33A80697Ac038279ca8d70F4c2Cef82672683b9F', // change it to your address
    price: { amount: '10000', asset: '0xcebA9300f2b948710d2653dD7B07f33A8B32118C', extra: { name: 'USDC', version: '2' } },
  }],
  description: 'Example',
};

const gate = new Gate({
  verifier: SelfAgentVerifier.create().network('mainnet').sybilLimit(10).build(),
  store: new MemoryStore(), // use RedisStore when you deploy: serverless machines don't share memory
  salt: process.env.HUMANMETER_SALT ?? 'change-me-before-you-deploy',
  free: 1,
  windowSeconds: 86400,
});

const handler = async (req: NextRequest) =>
  NextResponse.json({ ok: true, sent: req.method === 'POST' ? await req.json() : null });

export const GET = perHumanFetch(gate, 'thing', handler, withX402(handler, price, server));
export const POST = GET;
