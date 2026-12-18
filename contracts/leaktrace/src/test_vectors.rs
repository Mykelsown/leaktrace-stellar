//! Checks the contract's hashing against the vectors that `packages/core` generates,
//! so the service and the contract can never disagree on a commitment.

extern crate std;

use crate::commitment::{compute, MAX_CANARIES};
use soroban_sdk::{Bytes, BytesN, Env, Vec};
use std::string::String;

const VECTORS: &str = include_str!("../../../packages/core/test-vectors/commitment.json");

fn bytes32(env: &Env, hex: &str) -> BytesN<32> {
    assert_eq!(hex.len(), 64, "expected 32 bytes of hex");
    let mut out = [0u8; 32];
    for (i, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).unwrap();
    }
    BytesN::from_array(env, &out)
}

fn as_str(value: &serde_json::Value) -> &str {
    value.as_str().expect("string field")
}

#[test]
fn commitments_match_shared_vectors() {
    let env = Env::default();
    let parsed: serde_json::Value = serde_json::from_str(VECTORS).unwrap();
    assert_eq!(parsed["scheme"], "leaktrace-commitment-v1");
    let cases = parsed["cases"].as_array().unwrap();
    assert!(!cases.is_empty());

    for case in cases {
        let salt = bytes32(&env, as_str(&case["salt"]));
        let mut digests = Vec::new(&env);
        for (canonical, digest) in case["canonical"]
            .as_array()
            .unwrap()
            .iter()
            .zip(case["digests"].as_array().unwrap())
        {
            // The digest of each canonical row is also reproducible with the host's sha256.
            let mut preimage = Bytes::from(salt.clone());
            preimage.append(&Bytes::from_slice(&env, as_str(canonical).as_bytes()));
            let expected = bytes32(&env, as_str(digest));
            assert_eq!(env.crypto().sha256(&preimage).to_bytes(), expected);
            digests.push_back(expected);
        }
        let expected = bytes32(&env, as_str(&case["commitment"]));
        let name: String = as_str(&case["name"]).into();
        assert_eq!(
            compute(&env, &salt, &digests),
            Some(expected),
            "case: {name}"
        );
    }
}

#[test]
fn rejects_empty_and_oversized_digest_lists() {
    let env = Env::default();
    let salt = BytesN::from_array(&env, &[1u8; 32]);
    assert_eq!(compute(&env, &salt, &Vec::new(&env)), None);

    let mut digests = Vec::new(&env);
    for _ in 0..=MAX_CANARIES {
        digests.push_back(BytesN::from_array(&env, &[2u8; 32]));
    }
    assert_eq!(compute(&env, &salt, &digests), None);
    digests.pop_back();
    assert!(compute(&env, &salt, &digests).is_some());
}
