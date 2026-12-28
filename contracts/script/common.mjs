// Shared by deploy.mjs and demo.mjs. Keys are read from files outside the repo, only with --yes, and never printed.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, formatEther, formatUnits, http, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { celo } from 'viem/chains';

export const REGISTRY = '0xaC3DF9ABf80d0F5c020C06B04Cced27763355944';
export const YES = process.argv.includes('--yes');
const USDC = '0xcebA9300f2b948710d2653dD7B07f33A8B32118C';
// Celo lets a transaction pay its gas in USDC, through this adapter (listed in Celo's FeeCurrencyDirectory).
// FEE_IN=celo pays in CELO instead.
export const feeCurrency = process.env.FEE_IN === 'celo' ? undefined : '0x2F25deB3848C207fc8E0c34035B3Ba7fC157602B';

const transport = http(process.env.CELO_RPC_URL ?? 'https://forno.celo.org');
export const pub = createPublicClient({ chain: celo, transport });

export async function checkChain() {
  const chainId = await pub.getChainId();
  if (chainId !== 42220) throw new Error(`the node is on chain ${chainId}, expected Celo mainnet (42220)`);
}

export const artifact = (name) =>
  JSON.parse(readFileSync(new URL(`../out/${name}.sol/${name}.json`, import.meta.url), 'utf8'));

// Addresses and transactions of the mainnet deployment, for the README and scripts/recheck.sh.
const RECORD = new URL('../deployment.json', import.meta.url);
export const deployment = () => (existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, 'utf8')) : {});
export const record = (more) => writeFileSync(RECORD, JSON.stringify({ ...deployment(), ...more }, null, 2) + '\n');

export async function wallet(envFile, variable) {
  if (!envFile) throw new Error(`no key file given for ${variable}`);
  const key = readFileSync(envFile, 'utf8').match(new RegExp(`^${variable}=["']?(0x[0-9a-fA-F]{64})["']?\\s*$`, 'm'))?.[1];
  if (!key) throw new Error(`no ${variable} in the key file`);
  const account = privateKeyToAccount(key);
  const usdc = await pub.readContract({ address: USDC, abi: parseAbi(['function balanceOf(address) view returns (uint256)']),
    functionName: 'balanceOf', args: [account.address] });
  const balance = await pub.getBalance({ address: account.address });
  console.log(`  wallet ${account.address}: ${formatEther(balance)} CELO, ${formatUnits(usdc, 6)} USDC`);
  return createWalletClient({ account, chain: celo, transport });
}

export function run(main) {
  main().catch((e) => { console.error(e.shortMessage ?? e.message ?? e); process.exit(1); });
}
