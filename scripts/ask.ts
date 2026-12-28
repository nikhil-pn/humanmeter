// An agent asks a HumanMeter seller, as any stranger's agent would.
//
//   AGENT_PRIVATE_KEY=0x... node scripts/ask.ts <url>          signed with Self Agent ID, never pays
//   AGENT_PRIVATE_KEY=0x... node scripts/ask.ts <url> --pay    pays the price in USDC when no free use is left
//
// The paying client is the published x402 library with its default settings (it refuses prices above $1).
import { SelfAgent } from '@selfxyz/agent-sdk';
import { decodePaymentResponseHeader, wrapFetchWithPayment, x402Client } from '@x402/fetch';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { privateKeyToAccount } from 'viem/accounts';

const url = process.argv[2];
const key = process.env.AGENT_PRIVATE_KEY as `0x${string}` | undefined;
if (!url || !key) throw new Error('usage: AGENT_PRIVATE_KEY=0x... node scripts/ask.ts <url> [--pay]');

const account = privateKeyToAccount(key);
const headers = { ...(await new SelfAgent({ privateKey: key, network: 'mainnet' }).signRequest('GET', url)) };
const ask = process.argv.includes('--pay')
  ? wrapFetchWithPayment(fetch, new x402Client().register('eip155:*', new ExactEvmScheme(account)))
  : fetch;
const res = await ask(url, { headers });
const receipt = res.headers.get('payment-response');

console.log(`${account.address}: ${res.status}`);
if (res.headers.has('x-free-left')) console.log(`  free, ${res.headers.get('x-free-left')} left today`);
if (res.headers.has('x-free-reason')) console.log(`  not free: ${res.headers.get('x-free-reason')} (${res.headers.get('x-free-terms')})`);
if (receipt) console.log(`  paid: https://celoscan.io/tx/${decodePaymentResponseHeader(receipt).transaction}`);
console.log(`  ${await res.text()}`);
