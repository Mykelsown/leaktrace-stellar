//! One event per write, for the app's Activity panel and for explorers.

use soroban_sdk::{contractevent, Address, BytesN, Vec};

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DatasetRegistered {
    #[topic]
    pub dataset_id: u32,
    #[topic]
    pub owner: Address,
    pub file_hash: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LicenseIssued {
    #[topic]
    pub license_id: u32,
    #[topic]
    pub dataset_id: u32,
    #[topic]
    pub partner: Address,
    pub commitment: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CopyClaimed {
    #[topic]
    pub license_id: u32,
    #[topic]
    pub partner: Address,
    pub copy_hash: BytesN<32>,
}

/// Carries the revealed salt and digests, so anyone holding the leaked file can
/// recompute which canaries it contains.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReportFiled {
    #[topic]
    pub report_id: u32,
    #[topic]
    pub license_id: u32,
    pub salt: BytesN<32>,
    pub digests: Vec<BytesN<32>>,
    pub matched_indices: Vec<u32>,
}

/// One per sighting added to a report.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SightingAdded {
    #[topic]
    pub report_id: u32,
    #[topic]
    pub license_id: u32,
    pub evidence_hash: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ResponsePosted {
    #[topic]
    pub report_id: u32,
    #[topic]
    pub partner: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LicenseRevoked {
    #[topic]
    pub license_id: u32,
}
