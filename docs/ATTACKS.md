# Attacks we tried

The contract holds no money, so an attacker can only win free uses, or burn somebody else's.
Every row marked **tested** runs with the two commands below. They need no keys.

```bash
npm ci && npm test                 # gate: real Self verifier and real x402 libraries, local registry and facilitator
cd contracts && forge test -vv     # contract: mock registry, fuzzing, and the live registry on a fork
```

## The count

| # | Attack | What happens | State |
|---|---|---|---|
| A1 | One person uses a second, third and fourth agent | They share one count | tested: gate, contract, live registry |
| A2 | Ten signed calls at the same moment, three left | Exactly three are free | tested |
| A3 | Two server processes on one SQLite file | Exactly the limit, never more | tested. On a busy machine one process could lock the other out; fixed in 0.3.0 |
| A4 | The seller restarts | The count stays with SQLite. **The memory store forgets it** | tested |
| A5 | Use it up at 23:59 UTC and again at 00:01 | **Works: up to twice the limit around midnight.** Windows are fixed | tested, known limit |
| A6 | Make the handler fail to get the use back | A 500 gives it back, a 400 does not | tested |
| A7 | Hang up before the answer | The use stays spent | tested |
| A8 | Register the agent again for a fresh count | Same person number, same count | tested with a mock registry |
| A9 | Call `/v1/thing/` or `/V1/Thing` instead of `/v1/thing` | Same count: the counter has its own name, not the path | tested. Our first draft had this bug |
| A10 | Two servers on one Redis, 200 calls at once, 50 left | Exactly 50 are free | tested on a real Redis |
| A11 | A Redis clock that differs from the seller's | A count is deleted a day after its window ends, so a small difference can't reset it early | tested |
| A12 | Cloudflare Workers with Durable Objects, 200 calls at once, 50 left | Exactly 50 are free | tested in workerd |

## Identity

| # | Attack | What happens | State |
|---|---|---|---|
| B1 | No identity | 402 with the price and the offer | tested |
| B2 | An agent with no person behind it | 402; the contract says `NotHumanBacked` | tested |
| B3 | An expired proof | 402; `StaleProof` | tested, also on the live registry |
| B4 | A proof from a provider that is not Self | 402; `NotFromSelf` | tested |
| B5 | Person number 0, which is what Self's SDK 0.4.0 reports with `sybilLimit(0)` | 402; `NotHumanBacked`. Never one shared count for everybody | tested |
| B6 | The same signature twice | The second one gets 402 | tested |
| B7 | A signature made for another path or query | 402 | tested |
| B8 | A signature older than five minutes | 402 | tested |
| B9 | A seller takes your signature and uses it at another seller with the same path | **Works once, within five minutes.** Self signs the path and query, not the host. The thief gets one free answer of yours | tested, known limit |
| B10 | One person registers with two identity documents | **May get two counts** | not tested |
| B11 | Self's registry cannot be reached | Nobody gets a free use, paying still works. The gate stops waiting after 5 seconds | tested. Our first draft waited for ever |
| B12 | The store is down or never answers | Nobody gets a free use, paying still works. The gate stops waiting after 2 seconds | tested. Before, this was an error 500 |
| B13 | A signed `POST` with another body | 402: the signature covers the exact body | tested, Express and web |
| B14 | A seller forgets to keep the raw body in Express | An error 500 that says what to add, never a free answer | tested |

## People only (`peopleOnly: true`)

| # | Attack | What happens | State |
|---|---|---|---|
| E1 | A stock x402 buyer that signs once and repeats the signature when it pays | Pays once, gets its answer | tested |
| E2 | A stranger, with or without a payment | 403, no price, nothing settled | tested |
| E3 | The same signature with two payments, later or at the same moment | One gets through to x402 | tested |
| E4 | A signature checked for one route, used on another | 403 | tested |
| E5 | A payment more than five minutes after the check | 403: sign again | tested |
| E6 | A buyer that signs again for the payment | Served | tested |
| E7 | Self's registry cannot be reached | 503, also for somebody who pays | tested |
| E8 | Another body on the paid call | 403 | tested |
| E9 | Somebody steals a signature we just checked and pays with it | **Works once, within five minutes.** The thief pays for one answer in your name | known limit |

## Payment

| # | Attack | What happens | State |
|---|---|---|---|
| C1 | A made-up payment header, to skip the identity check | x402 refuses it | tested |
| C2 | One payment used twice, one after the other | The second is refused | tested |
| C2b | One payment used twice at the same moment | Decided by the facilitator | not tested |
| C3 | A payment to another address, in another token, on another chain | Refused | tested |
| C4 | A payment for the cheap route, used on the dear one | Refused | tested |
| C5 | A normal x402 buyer that sends its identity headers again with the payment | Pays once, gets its answer | tested |
| C6 | The handler fails after a valid payment | Nothing is settled | tested |
| C7 | `HEAD` instead of `GET`, or a route somebody forgot to price | 405 and 500, never a free answer | tested |

## Contract

| # | Attack | What happens | State |
|---|---|---|---|
| D1 | One app uses up a person's count in another app | Impossible: the app is always the caller | tested, fuzzed |
| D2 | Somebody calls `take` directly with your agent's address | Burns a count in their own space only | tested, fuzzed |
| D3 | **An app passes an address the user typed in, instead of `msg.sender`** | Anyone can spend your allowance in that app. The contract cannot see this mistake. Inherit `PerPerson`, which always counts the caller | known limit without `PerPerson`; tested with it |
| D4 | The app changes the limit or the period | New limit: same count. New period: new count | tested |
| D5 | Limit 0, the largest limit, the largest period | `BadLimit`; no overflow | tested, fuzzed |
| D6 | The app fails after `take` | The use comes back with the transaction | tested |
| D7 | Self upgrades its registry | Calls fail, nobody passes. A daily CI job runs the fork test on the newest block | tested daily |
| D8 | A router or forwarder calls the app for an agent | Refused: the caller is the router, and no person stands behind it | tested |
| D9 | Self's registry reports address 0 as its own provider, and 0 for an agent | **The provider check would pass.** The registry reports a real address today, and an agent still needs a human proof and a person number. The next version will refuse 0. Found by [boowenchen](https://github.com/boowenchen/sidecoo-celo-verify402/issues/2#issuecomment-8158703761) of Sidecoo | known, not in the live contract |

## Privacy

| # | Check | Result |
|---|---|---|
| E1 | Person number in headers, answers or the database | None: the store only holds salted hashes. Tested |
| E2 | The contract | **Not private.** Self's registry is public, so anyone can link a count on chain to a person number |

Nobody outside our team has reviewed this code yet.
