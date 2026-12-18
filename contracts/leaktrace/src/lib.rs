#![no_std]
//! LeakTrace contract. Phase 0 holds only the commitment check shared with
//! `packages/core`; the records and rules arrive in phase 1.

pub mod commitment;

#[cfg(test)]
mod test_vectors;
