# Deploying LeakTrace on Vercel

One Vercel project serves both parts from this repository:

- the web app, built into `apps/web/dist` and served as static files, with every page path
  answered by `index.html` (the app routes in the browser);
- the API, as one Vercel Function (`api/index.js`) that every `/api/*` request is sent to.

`vercel.json` holds the install command, build command, output folder and routing, so the
project needs no build settings in the dashboard. Private data (master files, partner
copies, canaries, logs) is stored in Postgres on Neon, encrypted with `DATA_KEY` before it
leaves the function, so Neon only ever holds ciphertext.

## One-time setup

1. **Create the project.** In Vercel, import this repository. Leave the Root Directory as
   the repository root and the framework preset as "Other": `vercel.json` sets the rest.
2. **Node.js version.** In Settings, Build and Deployment, set Node.js Version to 22.x.
   The root `package.json` asks for Node 22.12 or newer (`>=22.12`), which Vercel may read
   as "the newest available"; the code is tested on Node 22.
3. **Add Neon.** In the project's Storage tab, add a Neon Postgres database (or connect an
   existing one). The integration adds the connection string to the project's environment;
   check that a variable named `DATABASE_URL` holds it (add it under that name if the
   integration used another). The API creates its one table on first use.
4. **Set the environment variables** below in Settings, Environment Variables, for
   Production (and Preview if you use preview deployments). Generate each secret on your own
   machine and paste it straight into Vercel; never commit it or share it.

| Variable                            | Value                                                                                                                            |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `CONTRACT_ID`                       | The LeakTrace contract the site should use (see `deployments/`).                                                                 |
| `SESSION_SECRET`                    | Secret. `openssl rand -hex 32`                                                                                                   |
| `DATA_KEY`                          | Secret. `openssl rand -hex 32`. Losing it makes stored data unreadable; changing it does too.                                    |
| `STORAGE`                           | `neon`                                                                                                                           |
| `DATABASE_URL`                      | Secret. Set by the Neon integration in step 3.                                                                                   |
| `APP_ORIGIN`                        | The site's address, for example `https://leaktrace.vercel.app`. Shown in the wallet sign-in message.                             |
| `CORS_ORIGINS`                      | The same address.                                                                                                                |
| `CLIENT_IP_HEADER`                  | `x-real-ip` (Vercel sets it from the connection; clients cannot forge it).                                                       |
| `MAX_UPLOAD_BYTES`                  | `4194304` (4 MB). Vercel Functions accept request bodies up to 4.5 MB.                                                           |
| `VITE_CONTRACT_ID`                  | Same as `CONTRACT_ID`. Read when the web app is built, so redeploy after changing it.                                            |
| `PUBLIC_CHECKS_PER_DATASET_PER_DAY` | Optional, default 10. Public leak checks of one dataset per day before its results pause. A demo with invented data can use 200. |
| `PROXY_SECRET`                      | Optional secret, only with the Cloudflare forwarder. See [deploy-forwarder.md](deploy-forwarder.md).                             |

The other settings in `apps/api/.env.example` have working defaults (`NETWORK=testnet`,
the public testnet RPC, the leak check limits).

## Deploying

Push to the branch the project deploys from, or run `vercel deploy` (preview) and
`vercel deploy --prod` from the repository root with the Vercel CLI.

Until the variables are set, the API answers every request with
`503 not_configured` and logs which setting is missing; the web app still loads.

## Changing to a new contract

Stored records are filed under their number on the ledger (dataset 1, license 1), and every
new contract starts again at 1. A new contract therefore needs an **empty database**: with
the old one, registering fails or mixes with the old contract's records.

1. In the project's Storage tab, create a new Neon database (Create Storage, Neon). Then
   disconnect the old one from the project, without deleting it: it still belongs to the
   old contract. Connect the new one, with no custom prefix, so it sets `DATABASE_URL`. Do
   not use a Neon branch, which would copy the old data. The running deployment keeps the
   settings it was built with until the next deploy. If you set `DATABASE_URL` by hand
   instead, paste it straight from Neon; never share it or commit it.
2. Change `CONTRACT_ID` and `VITE_CONTRACT_ID` to the new contract.
3. Redeploy once, so all three take effect at the same time.
4. Check that `/api/health` shows the new contract before anyone registers a dataset.

## Checking a deployment

1. `https://<site>/api/health` answers `{"ok":true,"network":"testnet","contractId":"..."}`
   with the expected contract id. This also confirms `/api/*` reaches the function.
2. `https://<site>/check` and `https://<site>/reports/1` load the app (page paths fall
   back to `index.html`).
3. Sign in with a wallet on the Owner page. The sign-in message names the site address
   from `APP_ORIGIN`.
4. In the function logs, look for `not configured` or storage errors.

## Limits to keep in mind

- Uploads: 4 MB per file (`MAX_UPLOAD_BYTES`), below Vercel's 4.5 MB request limit.
- Function time: up to 300 seconds per request on the Hobby plan; every API call is far
  shorter.
- Testnet is reset from time to time. After a reset, deploy the contract again and
  follow [Changing to a new contract](#changing-to-a-new-contract), empty database included.
