use soroban_sdk::contracterror;

/// Every way a call can be rejected. Codes are stable: the web app maps them to messages.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    DatasetNotFound = 1,
    LicenseNotFound = 2,
    ReportNotFound = 3,
    /// Rule 3: only the dataset owner may license, revoke or report.
    NotDatasetOwner = 4,
    /// Rules 4 and 5: only the licensed partner may claim or respond.
    NotLicensedPartner = 5,
    /// Rule 1: the owner cannot license a dataset to themselves.
    SelfLicense = 6,
    /// Rule 1: one license per partner wallet per dataset.
    PartnerAlreadyLicensed = 7,
    /// Rule 1: no two licenses on a dataset with the same commitment.
    DuplicateCommitment = 8,
    LicenseRevoked = 9,
    /// Rule 5: one claim per license.
    AlreadyClaimed = 10,
    /// Rule 5: the claim must name the exact copy that was licensed.
    CopyHashMismatch = 11,
    /// Rule 6: revealed salt and digests do not reproduce the license's commitment.
    CommitmentMismatch = 12,
    /// Rule 2: this leaked file was already filed against this license. Use `find_report`.
    DuplicateReport = 13,
    /// Rule 4: one response per report.
    AlreadyResponded = 14,
    /// A license can be revoked only once.
    AlreadyRevoked = 15,
    EmptyField = 16,
    FieldTooLong = 17,
    InvalidCanaryCount = 18,
    InvalidMatchedIndices = 19,
    InvalidConfidence = 20,
    InvalidRowCount = 21,
}
