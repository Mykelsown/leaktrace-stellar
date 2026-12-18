#!/usr/bin/env bash
# Builds the contract, uploads it and deploys a fresh instance to Stellar testnet.
#
#   scripts/deploy.sh <name> <identity>
#
#   name      deployment name, e.g. "dev" (all testing) or "judging" (the clean one in the README)
#   identity  Stellar CLI identity that pays for and signs the deploy, e.g. lt-dev-owner
#
# Writes deployments/testnet-<name>.json with the contract ID, wasm hash and transaction
# hashes. Keys stay in the Stellar CLI keystore; this script never reads them.
set -euo pipefail

name="${1:?usage: scripts/deploy.sh <name> <identity>}"
identity="${2:?usage: scripts/deploy.sh <name> <identity>}"
network=testnet
root="$(cd "$(dirname "$0")/.." && pwd)"
wasm="$root/target/wasm32v1-none/release/leaktrace.wasm"
out="$root/deployments/$network-$name.json"
log="$(mktemp)"
# On failure, show what the CLI said; on success, clean up.
trap 'status=$?; [ $status -ne 0 ] && cat "$log" >&2; rm -f "$log"; exit $status' EXIT

# The CLI prints each submitted transaction as an explorer link ending in its hash.
tx_hash() { grep -oE '/tx/[0-9a-f]{64}' "$log" | tail -1 | cut -d/ -f3; }

cd "$root"
stellar contract build >/dev/null

echo "Uploading wasm..."
wasm_hash="$(stellar contract upload --wasm "$wasm" --source "$identity" --network "$network" 2>"$log")"
upload_tx="$(tx_hash || true)"

echo "Deploying contract..."
contract_id="$(stellar contract deploy --wasm-hash "$wasm_hash" --source "$identity" \
  --network "$network" --alias "leaktrace-$name" 2>"$log")"
deploy_tx="$(tx_hash || true)"

cat >"$out" <<JSON
{
  "network": "$network",
  "name": "$name",
  "contractId": "$contract_id",
  "wasmHash": "$wasm_hash",
  "deployer": "$(stellar keys address "$identity")",
  "uploadTx": "$upload_tx",
  "deployTx": "$deploy_tx",
  "deployedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
JSON

echo "Contract ID: $contract_id"
echo "Explorer:    https://stellar.expert/explorer/testnet/contract/$contract_id"
echo "Saved to:    deployments/$network-$name.json"
