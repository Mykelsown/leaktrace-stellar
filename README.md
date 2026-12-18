# LeakTrace on Stellar

Share data with partners. If it leaks, prove who leaked it.

Work in progress for Stellar Hacks: Full Orbit. The full README (2-minute evaluation path, contract IDs, transaction hashes and run instructions) lands before submission.

## Layout

| Path                  | What it is                                                          |
| --------------------- | ------------------------------------------------------------------- |
| `contracts/leaktrace` | Soroban contract (Rust)                                             |
| `packages/core`       | Shared TypeScript logic: value normalization and canary commitments |

## Development

Requires Node 22.12 or later, Rust with the `wasm32v1-none` target, and Stellar CLI 30.0.1.

```bash
npm install
npm test
cargo test
stellar contract build   # the SDK only allows wasm builds through the Stellar CLI
```
