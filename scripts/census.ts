// How many live Self agents are on Celo, and how many people are behind them. No keys needed.
//
//   node scripts/census.ts            latest block
//   node scripts/census.ts 86508731   a fixed block, so anyone gets the same numbers
//
// CELO_RPC_URL changes the node (default https://forno.celo.org).
import { createPublicClient, http, parseAbi } from 'viem';
import { celo } from 'viem/chains';

const REGISTRY = '0xaC3DF9ABf80d0F5c020C06B04Cced27763355944';
const PAGE = 50;
const EMPTY_IDS_BEFORE_STOP = 100;
const abi = parseAbi([
  'function hasHumanProof(uint256) view returns (bool)',
  'function isProofFresh(uint256) view returns (bool)',
  'function getHumanNullifier(uint256) view returns (uint256)',
]);
const client = createPublicClient({ chain: celo, transport: http(process.env.CELO_RPC_URL ?? 'https://forno.celo.org') });

export interface Census {
  block: number;
  /** Agents with a person behind them and a proof that has not expired. */
  agents: number;
  people: number;
  /** Agents whose person has more than one: what a limit of one agent per person turns away. */
  refusedByOneAgentLimit: number;
}

/** Totals only: person numbers never leave this function. */
export async function census(at?: bigint): Promise<Census> {
  const blockNumber = at ?? (await client.getBlockNumber());
  const agentsOf = new Map<bigint, number>();
  let agents = 0;
  let last = 0;

  // An id that does not exist answers false and 0 instead of reverting, so a failed read is an error, never a gap.
  for (let from = 1; from <= last + EMPTY_IDS_BEFORE_STOP; from += PAGE) {
    const ids = Array.from({ length: PAGE }, (_, i) => BigInt(from + i));
    const read = (functionName: 'hasHumanProof' | 'isProofFresh' | 'getHumanNullifier') =>
      client.multicall({
        allowFailure: false,
        blockNumber,
        contracts: ids.map((id) => ({ address: REGISTRY, abi, functionName, args: [id] }) as const),
      });
    const [proof, fresh, person] = await Promise.all([read('hasHumanProof'), read('isProofFresh'), read('getHumanNullifier')]);
    ids.forEach((id, i) => {
      const who = person[i] as bigint;
      if (!proof[i] || !fresh[i] || who === 0n) return;
      agents += 1;
      last = Number(id);
      agentsOf.set(who, (agentsOf.get(who) ?? 0) + 1);
    });
  }

  const shared = [...agentsOf.values()].filter((n) => n > 1);
  return {
    block: Number(blockNumber),
    agents,
    people: agentsOf.size,
    refusedByOneAgentLimit: shared.reduce((a, b) => a + b, 0),
  };
}

if (import.meta.main) console.log(await census(process.argv[2] ? BigInt(process.argv[2]) : undefined));
