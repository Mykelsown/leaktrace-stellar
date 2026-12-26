# LeakTrace on Stellar

Share data with partners. If it leaks, prove who leaked it.

![LeakTrace: a canary perched beside an open brass cage, on two leather ledgers](docs/images/home.png)

Live app: **https://leaktrace.mykelsown.workers.dev** (Stellar testnet)

When a customer file shared with delivery firms, credit bureaus and vendors turns up for sale, every partner says "not us". LeakTrace gives each partner their own copy with a few realistic fake rows (canaries) that exist nowhere else, and commits to those rows on Stellar before the copy is released. When a file leaks, the canaries in it name the copy it came from, and the contract accepts a report only if the revealed canaries match what was committed.

## Try it

You add records by signing in with a wallet and approving each Stellar transaction yourself. You need two testnet accounts in a wallet that can sign messages (Varial, xBull, LOBSTR or Hana), one as the owner and one as the partner, and a CSV of at least 20 rows with invented people.

1. **Owner:** open [Owner](https://leaktrace.mykelsown.workers.dev/owner), sign in, register the CSV and license a copy to the partner's address.
2. **Partner:** switch accounts, open [Partner](https://leaktrace.mykelsown.workers.dev/partner), claim the copy and download it.
3. **Anyone, no wallet:** drop that copy on [Leak check](https://leaktrace.mykelsown.workers.dev/check). It names the partner, even after you rename columns or remove rows.
4. **Owner:** open the dataset, check the leaked file there and file the report.

New records show on the home page and on [Activity](https://leaktrace.mykelsown.workers.dev/activity) within seconds, without reloading.

To look around without a wallet, open [leak report 1](https://leaktrace.mykelsown.workers.dev/reports/1), which is read straight from the ledger. To check it without trusting us, download [the leaked file](demo/data/sample-leak.csv), press **Verify this yourself** on the report and choose the file. Your browser compares it with the digests on the ledger.

## Screenshots

**Leak check.** A disguised leaked file traces to one partner.

![Leak check: a leaked file traced to Collections Agency with 99.8% confidence](docs/images/check.png)

**Leak report.** Read from the ledger, with the partner's response.

![Leak report for Loan Applicants 2026: 4 of 5 canaries found in Collections Agency's copy](docs/images/report.png)

**Verify this yourself.** The browser confirms the report from the file and the ledger.

![Verify this yourself: every canary the report claims is confirmed, and the file is the one the report names](docs/images/verify.png)

**Activity.** Every record on the contract, each linked to its transaction. Buttons above the list narrow it to the past 24 hours, week, month or 3 months.

![Activity: the contract's events with links to their transactions](docs/images/activity.png)

## On Stellar testnet

Contract: [`CAKMIBCVHKTR4IXI7XZM2XYID6RCZQSFIT6MCDK2HFJVGT27IUEUYGZ7`](https://stellar.expert/explorer/testnet/contract/CAKMIBCVHKTR4IXI7XZM2XYID6RCZQSFIT6MCDK2HFJVGT27IUEUYGZ7)

These are the first records on the contract. Each one is a real transaction; open any of them on stellar.expert:

| What happened                                        | Signed by          | Transaction                                                                                                             |
| ---------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Deploy the contract                                  | Deployer           | [8adf7b67](https://stellar.expert/explorer/testnet/tx/8adf7b67da8b4290b3c920f58581b55fa99ff9ddf9d62a93782c1628d0dd4b79) |
| Register Loan Applicants 2026                        | Data owner         | [c228d9e9](https://stellar.expert/explorer/testnet/tx/c228d9e9c72da7ca404caeeb1de11764df7dc4053f1f3d56d0b55a2bbc029f54) |
| License Loan Applicants 2026 to Credit Bureau        | Data owner         | [a853e603](https://stellar.expert/explorer/testnet/tx/a853e6032ad39a080d18e6503b434fe508743da747bc72f626f90e93b131d8da) |
| License Loan Applicants 2026 to Collections Agency   | Data owner         | [3d31516c](https://stellar.expert/explorer/testnet/tx/3d31516c2c27e3de8af1603ffe34afdf37823bf981b904caf22897c2b499fb11) |
| License Loan Applicants 2026 to Fraud Screening AI   | Data owner         | [433b4231](https://stellar.expert/explorer/testnet/tx/433b4231711f86918fab740663e2ea88e1f124d83a4ee510bda9bc7ff94b9257) |
| Credit Bureau claims its copy                        | Credit Bureau      | [bb5e0a8a](https://stellar.expert/explorer/testnet/tx/bb5e0a8a73fbd2d1e0e6a14a75319a6b3080f67e3a6ed86976fa9b1898aa02bf) |
| Collections Agency claims its copy                   | Collections Agency | [00269272](https://stellar.expert/explorer/testnet/tx/002692724d93bbd99b420ec5ea47dabb8bacea7113d70915f049c5839969a77c) |
| Fraud Screening AI claims its copy                   | Fraud Screening AI | [ca81d854](https://stellar.expert/explorer/testnet/tx/ca81d854f3d485dc52903ecda77c85e74307300687c942f680fbe244ddc0fec4) |
| Register Insurance Claims 2026                       | Data owner         | [f2e4d1ed](https://stellar.expert/explorer/testnet/tx/f2e4d1ed024f19f4da7c5e2e3d1cde09dc1394e5d62206d51594dfd20176721c) |
| License Insurance Claims 2026 to Claims Assessor     | Data owner         | [ea5bae0c](https://stellar.expert/explorer/testnet/tx/ea5bae0c6dee2d1e9347d7340bdd07e3b4ae3a2195511bbb20358508986fa134) |
| Claims Assessor claims its copy                      | Claims Assessor    | [276c991d](https://stellar.expert/explorer/testnet/tx/276c991d9c31a2fbb59a536626403319f5b0d5f3ed385464d4ba76cbc028c69a) |
| Register Online Store Orders 2026                    | Data owner         | [4872c361](https://stellar.expert/explorer/testnet/tx/4872c361aa09fe947c17e24962f270cce842f1739982bf8488e082230c9f1fbb) |
| License Online Store Orders 2026 to Delivery Company | Data owner         | [0ebb0d80](https://stellar.expert/explorer/testnet/tx/0ebb0d806af7987da84d77722cadff860027413e47aa76a3a226abb2c97e677e) |
| Delivery Company claims its copy                     | Delivery Company   | [2f080075](https://stellar.expert/explorer/testnet/tx/2f080075c7f2207d93430cd4db6d94f721780fc2ca94520949cb5fd79ed29b87) |
| Report the leak from Collections Agency              | Data owner         | [e907ba55](https://stellar.expert/explorer/testnet/tx/e907ba5555ca1d513d7f92abe92a46463877b397700a5dd957ca362f02f7a3b8) |
| Add a second sighting                                | Data owner         | [57bf049d](https://stellar.expert/explorer/testnet/tx/57bf049dc9c94a255f0317e18a752ef040fe6215865a079c843c7d851a9779df) |
| Collections Agency responds                          | Collections Agency | [e12befe9](https://stellar.expert/explorer/testnet/tx/e12befe92f19d23920aa42470f4d15d2cfbf316da529e02e33716826a9c2b90b) |
| Revoke Collections Agency's license                  | Data owner         | [cf5d0112](https://stellar.expert/explorer/testnet/tx/cf5d01125cbf16d0e87cccf768d4ff2172a2a6f4c885392b93f075ebb728c1ec) |

The deployed code's hash is `95f0218edc099f7e0f00f1156654c5bbfad2ebcfea3c98d4ddd6f789b47d3ad6`. The full record is in [`deployments/testnet-judging.json`](deployments/testnet-judging.json).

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

|              |                                                                                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Real         | The contract on testnet, every transaction, canary generation, matching, encryption, wallet sign-in                                                  |
| Simulated    | The first three datasets, their companies and the leak: a script made those records from throwaway testnet accounts. All people in them are invented |
| Not included | Searching the internet for leaks. You bring the suspicious file. No AI is used                                                                       |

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
