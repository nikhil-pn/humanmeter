#!/usr/bin/env bash
# Re-checks our claims from public data. Needs cast (Foundry) and jq, no keys. RPC: CELO_RPC_URL or forno.celo.org
set -euo pipefail
cd "$(dirname "$0")/.."
RPC=${CELO_RPC_URL:-https://forno.celo.org}
REGISTRY=0xaC3DF9ABf80d0F5c020C06B04Cced27763355944
get() { jq -er ".$1" contracts/deployment.json; }
ask() { cast call "$@" --rpc-url "$RPC" | cut -d' ' -f1; }

echo "1. Self agents 211 and 212 have the same person behind them, who has this many agents:"
person=$(ask $REGISTRY 'getHumanNullifier(uint256)(uint256)' 211)
[ "$person" = "$(ask $REGISTRY 'getHumanNullifier(uint256)(uint256)' 212)" ]
echo "   $(ask $REGISTRY 'getAgentCountForHuman(uint256)(uint256)' "$person")"

if [ ! -f contracts/deployment.json ]; then echo "2. HumanMeter is not on mainnet yet"; exit 0; fi
meter=$(get HumanMeter)
echo "2. HumanMeter $meter reads Self's registry: $(ask "$meter" 'registry()(address)')"
[ "$(ask "$meter" 'registry()(address)')" = $REGISTRY ]
echo "   source code on Sourcify: $(curl -sf "https://sourcify.dev/server/v2/contract/42220/$meter" | jq -r .match)"

echo "3. The first agent was accepted (true), the second agent of the same person was refused (false):"
for tx in acceptedTx refusedTx; do echo "   $(cast receipt "$(get $tx)" status --rpc-url "$RPC")  $(get $tx)"; done
tx=$(cast tx "$(get refusedTx)" --json --rpc-url "$RPC" | jq ".data // .")
part() { echo "$tx" | jq -r ".$1"; }
again=$(cast call "$(part to)" --data "$(part input)" --from "$(part from)" --block "$(cast to-dec "$(part blockNumber)")" --rpc-url "$RPC" 2>&1 || true)
if [[ $again == *"${LIMIT_REACHED:=$(cast sig 'LimitReached(uint256)')}"* ]]; then echo "   reason: LimitReached"
else echo "   reason: this node keeps no old state; see the transaction on celoscan.io"; fi
