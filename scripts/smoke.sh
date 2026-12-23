#!/usr/bin/env bash
# End-to-end smoke test against a deployed LeakTrace contract on testnet. Every write and
# every rule rejection is exercised through real transactions or simulations.
#
#   scripts/smoke.sh [name] [owner] [partner] [partner2]
#
# Defaults: the "dev" deployment and the lt-dev-* CLI identities. Never run this against
# the judging deployment: it leaves test records behind.
set -euo pipefail

name="${1:-dev}"
owner="${2:-lt-dev-owner}"
partner="${3:-lt-dev-partner}"
partner2="${4:-lt-dev-partner2}"
network=testnet
root="$(cd "$(dirname "$0")/.." && pwd)"
deployment="$root/deployments/$network-$name.json"

if [ "$name" = "judging" ]; then
  echo "refusing to run the smoke test on the judging deployment" >&2
  exit 1
fi

contract="$(node -p "require('$deployment').contractId")"
owner_addr="$(stellar keys address "$owner")"
partner_addr="$(stellar keys address "$partner")"
partner2_addr="$(stellar keys address "$partner2")"
log="$(mktemp)"
tally="$(mktemp)"
trap 'rm -f "$log" "$tally"' EXIT

npm run build -w @leaktrace/core -w @leaktrace/contract-client >/dev/null
canaries="$(cd "$root" && npx tsx scripts/smoke-canaries.ts)"
field() { node -p "JSON.stringify(JSON.parse(process.argv[1])['$1'])" "$canaries" | tr -d '"'; }
salt="$(field salt)"
digests="$(node -p "JSON.stringify(JSON.parse(process.argv[1]).digests)" "$canaries")"
commitment="$(field commitment)"
other_commitment="$(field otherCommitment)"
file_hash="$(field fileHash)"
copy_hash="$(field copyHash)"
evidence_hash="$(field evidenceHash)"
sighting_hash="$(field sightingHash)"
wrong_salt="$(printf '%064d' 0)"

# Shows the CLI log on failure with the salts masked: a failed call's diagnostics can
# echo its arguments, and the smoke test never prints a salt.
show_log() {
  sed -e "s/${salt}/<salt>/Ig" -e "s/${wrong_salt}/<salt>/Ig" "$log" >&2
}

# Checks run inside $(...) are subshells, so the tally is counted in a file.
transient='timeout|timed out|fetch failed|connection|SendRequest|Canceled'
invoke() { # invoke <identity> <fn> [args...]: prints the return value
  local source="$1"
  shift
  stellar contract invoke --id "$contract" --source "$source" --network "$network" -- "$@" 2>"$log"
}

ok() { # ok <label> <identity> <fn> [args...]
  local label="$1"
  shift
  local result attempt
  for attempt in 1 2 3 4; do
    if result="$(invoke "$@")"; then
      break
    fi
    # Retry only network failures that happened before the transaction was sent, so a
    # write can never land twice.
    if [ "$attempt" -lt 4 ] && ! grep -q 'Sending transaction' "$log" &&
      grep -qiE "$transient" "$log"; then
      sleep 3
      continue
    fi
    echo "FAIL  $label" >&2
    show_log
    exit 1
  done
  local tx
  tx="$(grep -oE '/tx/[0-9a-f]{64}' "$log" | tail -1 | cut -d/ -f3 || true)"
  printf 'ok    %-44s %s\n' "$label" "${tx:+tx $tx}" >&2
  echo >>"$tally"
  echo "$result"
}

rejects() { # rejects <label> <error code> <identity> <fn> [args...]
  local label="$1" code="$2"
  shift 2
  # Rejections fail in simulation and send nothing, so a network timeout is safe to retry.
  local attempt
  for attempt in 1 2 3; do
    if invoke "$@" >/dev/null; then
      echo "FAIL  $label: expected Error(Contract, #$code) but the call succeeded" >&2
      exit 1
    fi
    grep -qiE "$transient" "$log" || break
    sleep 3
  done
  if ! grep -q "Error(Contract, #$code)" "$log"; then
    echo "FAIL  $label: expected Error(Contract, #$code), got:" >&2
    show_log
    exit 1
  fi
  printf 'ok    %-44s rejected with #%s\n' "$label" "$code" >&2
  echo >>"$tally"
}

echo "Smoke test on $name contract $contract" >&2

dataset="$(ok "register dataset" "$owner" register_dataset \
  --owner "$owner_addr" --name "Smoke test customers" --row_count 500 --file_hash "$file_hash")"

license="$(ok "issue license" "$owner" issue_license --owner "$owner_addr" --dataset_id "$dataset" \
  --partner "$partner_addr" --label "Courier Co" --commitment "$commitment" \
  --copy_hash "$copy_hash" --canary_count 5)"

rejects "rule 1: second license for partner" 7 "$owner" issue_license --owner "$owner_addr" \
  --dataset_id "$dataset" --partner "$partner_addr" --label "Again" \
  --commitment "$other_commitment" --copy_hash "$copy_hash" --canary_count 5
rejects "rule 1: duplicate commitment" 8 "$owner" issue_license --owner "$owner_addr" \
  --dataset_id "$dataset" --partner "$partner2_addr" --label "Credit Bureau" \
  --commitment "$commitment" --copy_hash "$copy_hash" --canary_count 5
rejects "rule 1: license to self" 6 "$owner" issue_license --owner "$owner_addr" \
  --dataset_id "$dataset" --partner "$owner_addr" --label "Me" \
  --commitment "$other_commitment" --copy_hash "$copy_hash" --canary_count 5
rejects "rule 3: non-owner issues license" 4 "$partner2" issue_license --owner "$partner2_addr" \
  --dataset_id "$dataset" --partner "$partner_addr" --label "Stranger" \
  --commitment "$other_commitment" --copy_hash "$copy_hash" --canary_count 5

report_args=(--license_id "$license" --digests "$digests" --matched_indices '[0,1,3,4]'
  --confidence_bps 9200 --evidence_hash "$evidence_hash"
  --source "smoke test" --note "4 of 5 canaries found")
rejects "rule 6: report before the partner claims" 24 "$owner" file_report \
  --owner "$owner_addr" --salt "$salt" "${report_args[@]}"

rejects "rule 5: claim with wrong copy hash" 11 "$partner" claim_copy \
  --partner "$partner_addr" --license_id "$license" --copy_hash "$file_hash"
rejects "rule 5: claim by another wallet" 5 "$partner2" claim_copy \
  --partner "$partner2_addr" --license_id "$license" --copy_hash "$copy_hash"
ok "rule 5: partner claims copy" "$partner" claim_copy \
  --partner "$partner_addr" --license_id "$license" --copy_hash "$copy_hash" >/dev/null
rejects "rule 5: second claim" 10 "$partner" claim_copy \
  --partner "$partner_addr" --license_id "$license" --copy_hash "$copy_hash"

rejects "rule 6: report with wrong salt" 12 "$owner" file_report \
  --owner "$owner_addr" --salt "$wrong_salt" "${report_args[@]}"
rejects "rule 3: non-owner files report" 4 "$partner2" file_report \
  --owner "$partner2_addr" --salt "$salt" "${report_args[@]}"
report="$(ok "rule 6: report with matching reveal" "$owner" file_report \
  --owner "$owner_addr" --salt "$salt" "${report_args[@]}")"
rejects "rule 2: second report on a license" 22 "$owner" file_report \
  --owner "$owner_addr" --salt "$salt" "${report_args[@]/$evidence_hash/$sighting_hash}"
found="$(ok "find existing report" "$owner" find_report --license_id "$license" \
  --evidence_hash "$evidence_hash")"
[ "$found" = "$report" ] || { echo "FAIL  find_report returned $found, expected $report" >&2; exit 1; }
rejects "rule 2: report's own file as a sighting" 13 "$owner" add_sighting \
  --owner "$owner_addr" --report_id "$report" --evidence_hash "$evidence_hash" --source "mirror"
rejects "rule 3: non-owner adds sighting" 4 "$partner2" add_sighting \
  --owner "$partner2_addr" --report_id "$report" --evidence_hash "$sighting_hash" --source "mirror"
ok "rule 2: owner adds a sighting" "$owner" add_sighting \
  --owner "$owner_addr" --report_id "$report" --evidence_hash "$sighting_hash" \
  --source "mirror" >/dev/null
rejects "rule 2: same sighting twice" 13 "$owner" add_sighting \
  --owner "$owner_addr" --report_id "$report" --evidence_hash "$sighting_hash" --source "mirror"

rejects "rule 4: response by another wallet" 5 "$partner2" respond \
  --partner "$partner2_addr" --report_id "$report" --text "not us"
ok "rule 4: accused partner responds" "$partner" respond \
  --partner "$partner_addr" --report_id "$report" --text "We are investigating." >/dev/null
rejects "rule 4: second response" 14 "$partner" respond \
  --partner "$partner_addr" --report_id "$report" --text "again"

ok "revoke license" "$owner" revoke_license --owner "$owner_addr" --license_id "$license" >/dev/null
rejects "revoke twice" 15 "$owner" revoke_license --owner "$owner_addr" --license_id "$license"

# Prefer IPv4: on networks without working IPv6, Node's fetch otherwise times out.
# A read is always safe to retry on a dropped connection.
for attempt in 1 2 3 4; do
  if typed="$(cd "$root" && NODE_OPTIONS=--dns-result-order=ipv4first \
    npx tsx scripts/smoke-read.ts "$contract" "$report" 2>"$log")"; then
    break
  fi
  if [ "$attempt" -eq 4 ] || ! grep -qiE "$transient" "$log"; then
    echo "FAIL  typed client read" >&2
    show_log
    exit 1
  fi
  sleep 3
done
echo "ok    typed client read: $typed" >&2
echo >>"$tally"
echo "$(wc -l <"$tally") checks passed (dataset $dataset, license $license, report $report)" >&2
