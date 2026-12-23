use soroban_sdk::{contracttype, Address, BytesN, String, Vec};

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum LicenseStatus {
    Active,
    Revoked,
}

/// A registered master file. Only its hash and basic facts are public, never the data.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Dataset {
    pub id: u32,
    pub owner: Address,
    pub name: String,
    pub row_count: u32,
    pub file_hash: BytesN<32>,
    pub created_at: u64,
}

/// One partner's copy. `commitment` binds the copy's canaries without revealing them.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct License {
    pub id: u32,
    pub dataset_id: u32,
    pub partner: Address,
    pub label: String,
    pub commitment: BytesN<32>,
    pub copy_hash: BytesN<32>,
    pub canary_count: u32,
    pub status: LicenseStatus,
    pub issued_at: u64,
    /// Set when the partner signs for their copy: their public receipt.
    pub claimed_at: Option<u64>,
}

/// A later sighting of a reported leak: another copy of the leaked file found somewhere.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Sighting {
    pub evidence_hash: BytesN<32>,
    pub source: String,
    pub added_at: u64,
}

/// A verified leak report. Permanent and public. One per license; later sightings of the
/// same leak are added to it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Report {
    pub id: u32,
    pub license_id: u32,
    /// Which of the license's canaries were found, as positions in its digest list.
    pub matched_indices: Vec<u32>,
    pub total: u32,
    /// The license's salt and canary digests, checked against its commitment. Kept here so
    /// anyone with the leaked file can look for these digests in it at any time.
    pub salt: BytesN<32>,
    pub digests: Vec<BytesN<32>>,
    /// Confidence in basis points (0 to 10000).
    pub confidence_bps: u32,
    pub evidence_hash: BytesN<32>,
    pub source: String,
    pub note: String,
    pub filed_at: u64,
    /// Later sightings, oldest first, at most `MAX_SIGHTINGS`.
    pub sightings: Vec<Sighting>,
}

/// The accused partner's one public reply to a report.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Response {
    pub text: String,
    pub responded_at: u64,
}

/// Record counts, for the landing page.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Counts {
    pub datasets: u32,
    pub licenses: u32,
    pub reports: u32,
}
