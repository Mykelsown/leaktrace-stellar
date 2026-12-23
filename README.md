# LeakTrace on Stellar

Share data with partners. If it leaks, prove who leaked it.

Live app: **https://leaktrace.mykelsown.workers.dev** (Stellar testnet)

When a customer file shared with delivery firms, credit bureaus and vendors turns up for sale, every partner says "not us". LeakTrace gives each partner their own copy with a few realistic fake rows (canaries) that exist nowhere else, and commits to those rows on Stellar before the copy is released. When a file leaks, the canaries in it name the copy it came from, and the contract accepts a report only if the revealed canaries match what was committed.

## Try it in two minutes

No wallet needed:

1. Open [Leak check](https://leaktrace.mykelsown.workers.dev/check) and press **Try the sample leak**. The file is a disguised copy of one partner's **Loan Applicants 2026** file: no header, columns reordered, phone numbers reformatted, 30% of the applicants removed and unrelated rows mixed in.
2. It traces to **Collections Agency**. Follow the link to its report, which is read straight from the ledger.
3. To check that without trusting us, download the sample, press **Verify this yourself** on the report and choose the file. Your browser compares it with the digests on the ledger.
4. Open [Activity](https://leaktrace.mykelsown.workers.dev/activity) for the contract's events.

To go through it as an owner, connect a testnet wallet that can sign messages (Varial, xBull, LOBSTR or Hana), register a CSV of at least 20 rows, and license a copy to a second account.

## How it works

1. **Register.** The owner uploads a master CSV. Its hash, row count and name go on the ledger. The data does not.
2. **License.** For each partner the service makes five canary rows in the style of the data and hides them in that partner's copy. The owner's wallet signs a license holding a salted commitment to those rows.
3. **Claim.** The partner's wallet signs for the exact hash of their copy, then downloads it.
4. **Check.** Anyone can upload a suspicious CSV. Values are normalized before matching, so renamed, reordered or reformatted columns do not hide the canaries.
5. **Report.** The owner files the proof. The contract refuses it if the partner never claimed the copy, or if the commitment recomputed from the revealed salt and digests differs. A license has one report; later copies of the leak are added to it as sightings.
6. **Respond.** The accused partner, and only that partner, can post one public response.

A license can be revoked, which stops downloads. A license revoked after its copy was claimed can still be reported, because leaks are often found long after a contract ends. A copy that was never claimed cannot be reported: nothing shows the partner received it.

### What a report proves, and what it does not

- Filing a report stores the license's salt and canary digests in it, permanently. `get_report` returns them.
- Anyone who has the leaked file can check it with **Verify this yourself** on the report page. The browser hashes the file's rows with that salt and looks for those digests, both read from the ledger. The file is not uploaded. The service supplies only the original's column names, order and types; a wrong answer there could hide a match but not create one.
- A digest covers a whole row, so that check misses a canary with a changed value and finds nothing in a file with a deleted column. The leak check can still trace such files.
- Only the reported license's canaries become known. Every other license has its own salt.
- The contract proves the partner signed for the copy, that the canaries were committed to that partner before the copy was released, and that the owner did not swap them afterwards. It cannot see the leaked file, so the number of canaries found can be checked by anyone holding the file, not by the contract.
- The report shows whose copy leaked. It does not show who took it from that partner.
- The owner's service makes the copies, so it knows the canaries. The partner's signed claim records which copy they received.

## What is real and what is simulated

|              |                                                                                                                                                    |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Real         | The contract on testnet, every transaction, canary generation, matching, encryption, wallet sign-in                                                |
| Simulated    | The demo's three datasets, its companies and the leak. All people are invented; the accounts are throwaway testnet accounts run by the seed script |
| Not included | Searching the internet for leaks. You bring the suspicious file. No AI is used                                                                     |

## Run it yourself

Needs Node 22.12 or later. No account, key or setting:

```bash
npm install
npm run demo
```

This starts the app at http://localhost:5173 against the deployed testnet contract. Uploads stay on your computer in `data/demo`, encrypted with a key made on the first run. Signing uses your own testnet wallet.

Tests:

```bash
npm test
cargo test
```

`cargo test` needs Rust. Building the contract needs the `wasm32v1-none` target and Stellar CLI 30.0.1: `stellar contract build`.

## Layout

| Path                       | What it is                                                               |
| -------------------------- | ------------------------------------------------------------------------ |
| `contracts/leaktrace`      | Soroban contract (Rust)                                                  |
| `packages/core`            | Canaries, commitments, CSV profiling and leak matching (TypeScript)      |
| `packages/contract-client` | TypeScript client generated from the contract                            |
| `apps/api`                 | API: private data, partner copies, leak checks. Never signs transactions |
| `apps/web`                 | Web app. Every write is signed in the user's own wallet                  |
| `apps/forwarder`           | Cloudflare Worker that serves the site on networks that block vercel.app |
| `demo`                     | Demo data, its seed script and the local demo                            |
| `deployments`              | Contract IDs and deploy transactions                                     |
| `docs`                     | Hosting guides                                                           |

## Privacy and limits

- Master files, copies and canaries are encrypted (AES-256-GCM) before they are stored. The ledger holds only hashes, labels and addresses.
- A file sent to Leak check is not stored, only its hash. Checks are limited per visitor and per dataset, so nobody can find the canaries by trying many edited files.
- The hosted app accepts files up to 4 MB.
- This is a hackathon build on testnet. It has not been audited. Do not upload real personal data.
