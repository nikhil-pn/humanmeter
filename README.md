# HumanMeter

**Counts uses per person instead of per agent, with [Self Agent ID](https://docs.self.xyz) on Celo.**

One person can run ten agents and take your free trial ten times. Self Agent ID can tell you those ten agents have
one person behind them, but it doesn't count what that person has used. HumanMeter does. It comes in two parts with
one rule:

- **A contract** any app on Celo can call. No owner, no fee, holds no money.
- **A gate** for x402 sellers. Each person gets a few free answers, then your normal x402 price applies.

It comes out of [Bhav](https://github.com/nikhil-pn/bhav), our price service for agents, which won first place in the
Agent Vault track of Celo's [Agents Open for Business](https://www.loops.house/agents-open-for-business/winners) in
December 2026. Bhav won with this limit written by hand. Both winners of the Self Agent ID track wrote their own too, so
we took ours out for everybody. Since 29 December Bhav's own free answers are [counted by HumanMeter](https://github.com/nikhil-pn/bhav/commit/ec988cd).

On 28 December 2026 there were 309 live Self agents on Celo and 152 people behind them. 227 of the agents belong to
somebody who runs more than one; a limit of one agent per person turns all of those away.
Check it yourself: `npm ci && node scripts/census.ts 86508731`.

## In a contract

Copy [`PerPerson.sol`](contracts/src/PerPerson.sol) into your project. It's one file with no imports.

```solidity
contract Reviews is PerPerson(0x9a9148d05c35A49d467C17638b4FA3aeeC217CCf) {
    // One review per person, per seller, per day, whichever agent they send from.
    function review(address seller, uint8 stars) external perPerson(keccak256(abi.encode("review", seller)), 1, 1 days) {
        // ...
    }
}
```

The three values are your own name for the thing you limit, how many uses, and the period in seconds (0 means once and
for all). When a person has none left, the call reverts.

You can also call the contract yourself: `meter.take(msg.sender, action, limit, period)`.

> **Then always pass the caller.** If your app passes an address the user typed in, anybody can spend somebody else's
> allowance. `PerPerson` can't make that mistake.

`left(app, agent, action, limit, period)` tells you what is left without using anything.
[`Guestbook.sol`](contracts/src/Guestbook.sol) is a complete example.

## In front of an x402 seller

It isn't on npm yet. Install it from the release:

```bash
npm i https://github.com/nikhil-pn/humanmeter/releases/download/v0.4.0/humanmeter-0.4.0.tgz @selfxyz/agent-sdk
```

```ts
import { SelfAgentVerifier } from '@selfxyz/agent-sdk';
import { Gate, perHumanFetch } from 'humanmeter';
import { perHuman } from 'humanmeter/express';
import { SqliteStore } from 'humanmeter/sqlite';

const gate = new Gate({
  verifier: SelfAgentVerifier.create().network('mainnet').sybilLimit(10).build(), // 10, not 0: see below
  store: new SqliteStore('uses.sqlite'),
  salt: process.env.HUMANMETER_SALT,
  free: 3,
  windowSeconds: 86400,
});

// Express
app.get('/v1/thing', perHuman(gate, 'thing', paymentMiddleware(routes, resourceServer)), handler);

// Next.js route handlers, and anything else that takes a web Request: the free answer first, then the paid one
export const GET = perHumanFetch(gate, 'thing', handler, withX402(handler, price, resourceServer));
```

A complete Next.js app: [`examples/nextjs`](examples/nextjs/app/api/thing/route.ts).

| Counts live in | Use it when |
|---|---|
| `SqliteStore` | one machine. Needs Node 22.13 or newer |
| `RedisStore` | many machines, or serverless. Works with ioredis, node-redis and Upstash |
| `DurableObjectStore` | Cloudflare Workers: `import { DurableObjectStore, UseCounter } from 'humanmeter/cloudflare'` |
| `MemoryStore` | tests. A restart forgets the counts |

On Workers, export `UseCounter` from your Worker, bind it as a Durable Object (`new_sqlite_classes`) and pass the binding:
`new DurableObjectStore(env.USES)`. A count in Workers KV isn't exact, because two requests can read the same number.

`POST` works too: Self signs the body, so a changed body is refused. In Express, keep the raw body with
`express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } })`.

| Who calls | What they get |
|---|---|
| No identity | 402 with your price, and `x-free-terms: 3 free per person per day with Self Agent ID` |
| A person with free uses left, through any of their agents | Your answer, and `x-free-left` |
| The same person with none left | 402, and a normal x402 buyer pays and gets the answer |
| Anybody, while Self's registry or your store is down | 402. Never free when we can't check |

It works with the published x402 buyer, unchanged. That buyer sends its identity headers again when it pays, and Self's
SDK refuses the repeated signature. The gate leaves paid calls to x402, so they go through.

**People only.** Some sellers want a known person on every call, also when it pays. Add `peopleOnly: true` (`free` may then
be 0). Strangers get 403 and no price. A normal x402 buyer still works: a signature we checked on the first call may come
back once, with the payment, for the same request. Without this, buyers that sign once are refused as a replay
([altana-sdk#189](https://github.com/altananetwork/altana-sdk/issues/189), [our tests](test/people-only.test.ts)).

**You already check Self yourself?** Then use only the count: `await gate.count('thing', nullifier)`. It answers `free` or
`pay`, and takes a different limit for each call if you have several kinds of customer. `gate.used('thing', nullifier)`
reads without taking.

**Why `sybilLimit(10)`.** With `sybilLimit(0)`, Self's SDK 0.4.0 never reads the person number and reports 0 for
everybody ([test](test/nullifier.test.ts)). Counting by that number gives all your users one shared allowance. The gate
refuses number 0.

[`seller/server.ts`](seller/server.ts) is a complete seller. Run it:

```bash
npm ci
HUMANMETER_SALT=$(openssl rand -hex 24) node seller/server.ts        # Node 24 or newer
curl -i localhost:3431/v1/census                                     # 402, with the offer
AGENT_PRIVATE_KEY=0x... node scripts/ask.ts http://localhost:3431/v1/census   # your Self agent: free
```

The same seller can also serve the live prices of [Bhav](https://github.com/nikhil-pn/bhav), our own price service:
`/v1/prices?q=eggs%2030` (set `PRICES_MODULE`). Bhav's own API uses only the count, because it checks Self itself.

## Limits

- Windows are fixed (days are UTC days), so a person can use up to twice the limit around midnight.
- Somebody with two identity documents may get two allowances. We haven't settled that with Self.
- Counts on chain are public, and so is the person number in Self's registry. This is not a privacy tool.
- Only agents with an Ethereum-style address, not Ed25519 keys.
- Everything depends on Self's registry, which Self can upgrade.
- Nobody outside our team has reviewed the code.

What we attacked, what held and what didn't: [docs/ATTACKS.md](docs/ATTACKS.md).

## On Celo mainnet

<!-- deployment -->
| | |
|---|---|
| HumanMeter | [`0x9a9148d05c35A49d467C17638b4FA3aeeC217CCf`](https://celoscan.io/address/0x9a9148d05c35A49d467C17638b4FA3aeeC217CCf), [source verified](https://sourcify.dev/#/lookup/0x9a9148d05c35A49d467C17638b4FA3aeeC217CCf) |
| Guestbook (example) | [`0xBFD5Cb68894381f453E90c7215ffbfbbcE2ab1c7`](https://celoscan.io/address/0xBFD5Cb68894381f453E90c7215ffbfbbcE2ab1c7), [source verified](https://sourcify.dev/#/lookup/0xBFD5Cb68894381f453E90c7215ffbfbbcE2ab1c7) |
| Agent 211 signs the guestbook | [accepted](https://celoscan.io/tx/0xb81ed4cfcd02bebfc81d100837abb8032848e26576ee2ffbbd62afca68c790e2) |
| Agent 212, same person, same day | [refused with `LimitReached`](https://celoscan.io/tx/0xc9b1d3410bf218a87c65007c1db15b4be7fbfd51c0441b9cb3623567e82dacc1) |
| Agent 212 pays one cent over x402 | [settled](https://celoscan.io/tx/0xc10cab606ce7e5e5c2b67bca46c3bd2bc6398d4b45d3b5b2ee47cf167619cf88) |

All of these are our own agents. You can check any agent at [humanmeter.exprmnts.fun](https://humanmeter.exprmnts.fun).
<!-- /deployment -->

Self's registry: `0xaC3DF9ABf80d0F5c020C06B04Cced27763355944`. Re-check everything from public data:
`scripts/recheck.sh` (needs Foundry and jq, no keys).

## Earlier work

The idea isn't new. World's AgentKit counted free uses per human for World ID. On Celo,
[`nonce-promo`](https://www.npmjs.com/package/nonce-promo) counts offers per person through Nonce's hosted service,
VetGate counts on its own server, and Purser and Sidecoo renew a limit every day on chain, each with a
rule made for their own product. We looked for a contract that any app can share with its own limit and period, and
didn't find one, so we wrote it.

Parts of this repo come from Bhav, so some code here is older than this repo.

## Tests

```bash
npm run check && npm test       # REDIS_URL=redis://... runs the Redis tests too
npm run test:package            # packs it, installs it in an empty project and uses it there
cd contracts && forge test -vv
```

## Licence

Our code is MIT. The TypeScript gate needs Self's SDK, which Self publishes under BUSL-1.1. The contract has no such
dependency.

Made by Nikhil P N (code) and Hina Hanan (product and design).
