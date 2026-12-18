//! Canary commitment, byte for byte the same as `packages/core/src/commitment.ts`:
//!
//! ```text
//! commitment = sha256(salt || digest_1 || ... || digest_n)
//! ```
//!
//! The contract never sees canary values. At report time it receives the salt and the
//! salted digests and recomputes the commitment stored on the license.

use soroban_sdk::{Bytes, BytesN, Env, Vec};

/// Upper bound on canaries per license; the TypeScript side uses the same limit.
pub const MAX_CANARIES: u32 = 16;

/// Returns `None` when the digest count is outside `1..=MAX_CANARIES`.
pub fn compute(env: &Env, salt: &BytesN<32>, digests: &Vec<BytesN<32>>) -> Option<BytesN<32>> {
    if digests.is_empty() || digests.len() > MAX_CANARIES {
        return None;
    }
    let mut preimage = Bytes::from(salt.clone());
    for digest in digests.iter() {
        preimage.append(&Bytes::from(digest));
    }
    Some(env.crypto().sha256(&preimage).to_bytes())
}
