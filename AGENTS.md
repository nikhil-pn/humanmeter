# AGENTS.md: check HumanMeter in five minutes

For reviewers, developers and coding agents. Nothing here needs a key or costs money.

HumanMeter counts uses per person instead of per agent, with Self Agent ID on Celo. A contract and an x402 gate share one
rule: one person, one allowance, however many agents they run.

## Where it comes from

[Bhav](https://github.com/nikhil-pn/bhav), our price service for agents, won first place in the Agent Vault track of
Celo's [Agents Open for Business](https://www.loops.house/agents-open-for-business/winners) (December 2026). Its limit per
person was written by hand. HumanMeter is that part, taken out so that other sellers and contracts can use it. Since 29
December 2026 Bhav's live API counts its free answers with it ([the change](https://github.com/nikhil-pn/bhav/commit/ec988cd)).

## Check the claims

```bash
npm ci && npm run check && npm test && npm run test:package      # Node 24
node scripts/census.ts 86508731                                  # 309 agents, 152 people, 227 refused by a limit of one
cd contracts && forge test -vv                                   # includes tests on a fork of live Celo
cd .. && scripts/recheck.sh                                      # the deployed contracts and transactions, from public data
curl -si https://devbox.tail84790b.ts.net:8443/v1/census | head -20   # 402, a price, and "3 free per person per day"
```

| Claim | Proof |
|---|---|
| The contract is live, and its source is verified | `0x9a9148d05c35A49d467C17638b4FA3aeeC217CCf`, exact match on [Sourcify](https://sourcify.dev/#/lookup/0x9a9148d05c35A49d467C17638b4FA3aeeC217CCf) |
| A person's second agent is refused | [accepted](https://celoscan.io/tx/0xb81ed4cfcd02bebfc81d100837abb8032848e26576ee2ffbbd62afca68c790e2), [refused](https://celoscan.io/tx/0xc9b1d3410bf218a87c65007c1db15b4be7fbfd51c0441b9cb3623567e82dacc1) |
| An unchanged x402 buyer works | [paid](https://celoscan.io/tx/0xc10cab606ce7e5e5c2b67bca46c3bd2bc6398d4b45d3b5b2ee47cf167619cf88), `test/six-callers.test.ts`, `test/people-only.test.ts` |
| What we attacked, and what still works | [docs/ATTACKS.md](docs/ATTACKS.md) |

**What isn't there yet:** every call to the contract so far is ours, and no outside project runs this in production.

## Add it to a project

- The seller checks nothing yet: `Gate` with `perHuman` (Express) or `perHumanFetch` (web `Request`). See the README.
- The seller already checks Self: only `await gate.count('name', nullifier, limit)`. Take the count before the work, and
  call `decision.giveBack()` when the work fails.
- A contract: inherit `PerPerson.sol` and add `perPerson(action, limit, period)`.
- Always `sybilLimit(10)` in Self's verifier, never 0: with 0 the SDK doesn't read the person number.
- Never pass an address the user typed to `take`. Pass `msg.sender`.

## Where things are

| Path | What |
|---|---|
| `contracts/src/HumanMeter.sol` | the shared contract |
| `contracts/src/PerPerson.sol` | the file a contract inherits |
| `src/gate.ts` | the rule for sellers; runs in Node, Workers, Deno and Bun |
| `src/express.ts`, `src/web.ts` | the two adapters |
| `src/stores/` | SQLite, Redis, Durable Objects, memory |
| `seller/server.ts` | a complete seller, the one that runs in public |
| `test/` | tests; the real Self SDK and x402 packages against a local registry and facilitator |

Keep changes small, with a test for each. Write down attacks that still work instead of leaving them out.
