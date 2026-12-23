/**
 * `npm run demo`: the whole app on this computer, reading the deployed testnet contract.
 * Needs no account, key or setting. Private data goes to data/demo (never committed),
 * encrypted with a key made on the first run.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../../apps/api/src/config.js';
import { createStore } from '../../apps/api/src/data/index.js';
import { Repo } from '../../apps/api/src/data/repo.js';
import { restoreDemo } from './local.js';
import { LEAKED, LEAKER_COPY, type SeedRecord } from './seed.js';

const root = new URL('../../', import.meta.url);
const text = (path: string) => readFile(new URL(path, root), 'utf8');
const optional = (path: string) => text(path).catch(() => undefined);

const seeded = await optional('demo/data/seed.json');
const record = seeded ? (JSON.parse(seeded) as SeedRecord) : undefined;
const contractId =
  record?.contractId ??
  (JSON.parse(await text('deployments/testnet-dev.json')) as { contractId: string }).contractId;

// One folder per contract, so data from an older deployment never mixes in.
const folder = `data/demo/${contractId.slice(0, 12)}/`;
await mkdir(new URL(folder, root), { recursive: true });
const savedKeys = await optional(`${folder}keys.json`);
const keys = savedKeys
  ? (JSON.parse(savedKeys) as Record<string, string>)
  : {
      SESSION_SECRET: randomBytes(32).toString('hex'),
      DATA_KEY: randomBytes(32).toString('hex'),
    };
if (!savedKeys) {
  await writeFile(new URL(`${folder}keys.json`, root), JSON.stringify(keys), { mode: 0o600 });
}

const web = 'http://localhost:5173';
const env = {
  ...keys,
  NETWORK: 'testnet',
  CONTRACT_ID: contractId,
  STORAGE: 'local',
  DATA_DIR: fileURLToPath(new URL(`${folder}store`, root)),
  CORS_ORIGINS: web,
  APP_ORIGIN: web,
  PORT: '8787',
};
// The files are saved last, so a seed that was stopped partway has none yet.
const master = await optional(`demo/data/${LEAKED.file}`);
const leakerCopy = await optional(`demo/data/${LEAKER_COPY}`);
const complete = record !== undefined && master !== undefined && leakerCopy !== undefined;
if (complete) {
  await restoreDemo(new Repo(createStore(loadConfig(env))), record, {
    master,
    leakerCopy,
  });
}

const children: ChildProcess[] = [];
function stop(code: number) {
  for (const child of children) child.kill();
  process.exit(code);
}
function start(cwd: string, args: string[], extra: Record<string, string>) {
  const child = spawn(process.execPath, args, {
    cwd: fileURLToPath(new URL(cwd, root)),
    env: { ...process.env, ...extra },
    stdio: 'inherit',
  });
  child.on('exit', (code) => stop(code ?? 1));
  children.push(child);
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

// Node gives each address 250 ms to connect, which slow connections often miss.
const patient = '--network-family-autoselection-attempt-timeout=5000';
start('apps/api', [patient, '--import', 'tsx', 'src/server.ts'], env);
start('apps/web', [fileURLToPath(new URL('node_modules/vite/bin/vite.js', root)), '--strictPort'], {
  VITE_CONTRACT_ID: contractId,
  VITE_API_URL: '',
});

console.log(`
LeakTrace is starting at ${web}
Contract ${contractId} on Stellar testnet
${complete ? `Try the sample leak: ${web}/check\nIts report:          ${web}/reports/${record.reportId}` : 'No demo data yet: this contract has not been seeded.'}
Press Ctrl+C to stop.
`);
