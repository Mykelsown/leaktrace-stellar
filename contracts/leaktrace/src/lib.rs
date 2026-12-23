#![no_std]
//! LeakTrace: canary-based leak attribution for shared datasets.
//!
//! A data owner registers a dataset (hash only), licenses a canary-marked copy to each
//! partner (commitment only), and files a leak report by revealing the salt and canary
//! digests, which this contract checks against the license. Every product rule is
//! enforced here, so calling the contract directly cannot bypass them:
//!
//! 1. One license per partner per dataset, unique commitments, no self-licensing.
//! 2. One report per license. Later sightings of the leak are added to that report, and
//!    the same leaked file cannot be recorded twice on it.
//! 3. Only the dataset owner licenses, revokes, reports and adds sightings.
//! 4. Only the accused partner responds, once.
//! 5. One claim per license, by its partner, for the exact licensed copy.
//! 6. A report is accepted only if the partner claimed the copy, and the revealed salt and
//!    digests match the commitment.
//! 7. Only hashes and commitments are stored, never data or canaries.

pub mod commitment;
mod errors;
mod events;
mod storage;
mod types;

#[cfg(test)]
mod test;
#[cfg(test)]
mod test_vectors;

pub use errors::Error;
pub use types::{Counts, Dataset, License, LicenseStatus, Report, Response, Sighting};

use commitment::MAX_CANARIES;
use events::{
    CopyClaimed, DatasetRegistered, LicenseIssued, LicenseRevoked, ReportFiled, ResponsePosted,
    SightingAdded,
};
use soroban_sdk::{contract, contractimpl, Address, BytesN, Env, String, Vec};

pub const MAX_NAME_LEN: u32 = 64;
pub const MAX_LABEL_LEN: u32 = 48;
pub const MAX_SOURCE_LEN: u32 = 200;
pub const MAX_NOTE_LEN: u32 = 280;
pub const MAX_RESPONSE_LEN: u32 = 280;
pub const MAX_CONFIDENCE_BPS: u32 = 10_000;
/// Sightings one report can hold.
pub const MAX_SIGHTINGS: u32 = 20;

fn check_text(value: &String, max: u32, required: bool) -> Result<(), Error> {
    if required && value.is_empty() {
        return Err(Error::EmptyField);
    }
    if value.len() > max {
        return Err(Error::FieldTooLong);
    }
    Ok(())
}

fn owned_dataset(env: &Env, owner: &Address, dataset_id: u32) -> Result<Dataset, Error> {
    let dataset = storage::dataset(env, dataset_id).ok_or(Error::DatasetNotFound)?;
    if dataset.owner != *owner {
        return Err(Error::NotDatasetOwner);
    }
    Ok(dataset)
}

fn owned_license(env: &Env, owner: &Address, license_id: u32) -> Result<License, Error> {
    let license = storage::license(env, license_id).ok_or(Error::LicenseNotFound)?;
    owned_dataset(env, owner, license.dataset_id)?;
    Ok(license)
}

/// Matched positions must be non-empty, strictly increasing and inside the digest list.
fn check_matched(matched: &Vec<u32>, total: u32) -> Result<(), Error> {
    if matched.is_empty() {
        return Err(Error::InvalidMatchedIndices);
    }
    let mut previous: Option<u32> = None;
    for index in matched.iter() {
        if index >= total || previous.is_some_and(|p| index <= p) {
            return Err(Error::InvalidMatchedIndices);
        }
        previous = Some(index);
    }
    Ok(())
}

#[contract]
pub struct LeakTrace;

#[contractimpl]
impl LeakTrace {
    /// Registers a dataset by its file hash. Returns the new dataset id.
    pub fn register_dataset(
        env: Env,
        owner: Address,
        name: String,
        row_count: u32,
        file_hash: BytesN<32>,
    ) -> Result<u32, Error> {
        owner.require_auth();
        check_text(&name, MAX_NAME_LEN, true)?;
        if row_count == 0 {
            return Err(Error::InvalidRowCount);
        }

        let mut counts = storage::counts(&env);
        counts.datasets += 1;
        let dataset = Dataset {
            id: counts.datasets,
            owner: owner.clone(),
            name,
            row_count,
            file_hash: file_hash.clone(),
            created_at: env.ledger().timestamp(),
        };
        storage::set_dataset(&env, &dataset);
        storage::set_counts(&env, &counts);
        DatasetRegistered {
            dataset_id: dataset.id,
            owner,
            file_hash,
        }
        .publish(&env);
        Ok(dataset.id)
    }

    /// Licenses a canary-marked copy of a dataset to a partner. Returns the license id.
    #[allow(clippy::too_many_arguments)]
    pub fn issue_license(
        env: Env,
        owner: Address,
        dataset_id: u32,
        partner: Address,
        label: String,
        commitment: BytesN<32>,
        copy_hash: BytesN<32>,
        canary_count: u32,
    ) -> Result<u32, Error> {
        owner.require_auth();
        owned_dataset(&env, &owner, dataset_id)?;
        if partner == owner {
            return Err(Error::SelfLicense);
        }
        check_text(&label, MAX_LABEL_LEN, true)?;
        if canary_count == 0 || canary_count > MAX_CANARIES {
            return Err(Error::InvalidCanaryCount);
        }
        if storage::license_for_partner(&env, dataset_id, &partner).is_some() {
            return Err(Error::PartnerAlreadyLicensed);
        }
        if storage::license_for_commitment(&env, dataset_id, &commitment).is_some() {
            return Err(Error::DuplicateCommitment);
        }

        let mut counts = storage::counts(&env);
        counts.licenses += 1;
        let license = License {
            id: counts.licenses,
            dataset_id,
            partner: partner.clone(),
            label,
            commitment: commitment.clone(),
            copy_hash,
            canary_count,
            status: LicenseStatus::Active,
            issued_at: env.ledger().timestamp(),
            claimed_at: None,
        };
        storage::set_license(&env, &license);
        storage::index_license(&env, &license);
        storage::set_counts(&env, &counts);
        LicenseIssued {
            license_id: license.id,
            dataset_id,
            partner,
            commitment,
        }
        .publish(&env);
        Ok(license.id)
    }

    /// The partner signs for their copy, bound to its hash. This is their public receipt.
    pub fn claim_copy(
        env: Env,
        partner: Address,
        license_id: u32,
        copy_hash: BytesN<32>,
    ) -> Result<(), Error> {
        partner.require_auth();
        let mut license = storage::license(&env, license_id).ok_or(Error::LicenseNotFound)?;
        if license.partner != partner {
            return Err(Error::NotLicensedPartner);
        }
        if license.status == LicenseStatus::Revoked {
            return Err(Error::LicenseRevoked);
        }
        if license.claimed_at.is_some() {
            return Err(Error::AlreadyClaimed);
        }
        if license.copy_hash != copy_hash {
            return Err(Error::CopyHashMismatch);
        }

        license.claimed_at = Some(env.ledger().timestamp());
        storage::set_license(&env, &license);
        CopyClaimed {
            license_id,
            partner,
            copy_hash,
        }
        .publish(&env);
        Ok(())
    }

    /// Files a leak report. The revealed salt and digests must reproduce the license's
    /// commitment. Returns the new report id.
    ///
    /// The partner must have claimed the copy: without their signature nothing shows they
    /// ever had it, and an owner could leak an undelivered copy and blame them.
    ///
    /// Allowed on licenses revoked after the claim: leaks are often found long after a
    /// partner's contract ends, and revoking must not let an ex-partner off the hook.
    #[allow(clippy::too_many_arguments)]
    pub fn file_report(
        env: Env,
        owner: Address,
        license_id: u32,
        salt: BytesN<32>,
        digests: Vec<BytesN<32>>,
        matched_indices: Vec<u32>,
        confidence_bps: u32,
        evidence_hash: BytesN<32>,
        source: String,
        note: String,
    ) -> Result<u32, Error> {
        owner.require_auth();
        let license = owned_license(&env, &owner, license_id)?;
        if license.claimed_at.is_none() {
            return Err(Error::NotClaimed);
        }
        if storage::report_for_license(&env, license_id).is_some() {
            return Err(Error::LicenseAlreadyReported);
        }
        if digests.len() != license.canary_count {
            return Err(Error::CommitmentMismatch);
        }
        let recomputed =
            commitment::compute(&env, &salt, &digests).ok_or(Error::CommitmentMismatch)?;
        if recomputed != license.commitment {
            return Err(Error::CommitmentMismatch);
        }
        check_matched(&matched_indices, license.canary_count)?;
        if confidence_bps > MAX_CONFIDENCE_BPS {
            return Err(Error::InvalidConfidence);
        }
        check_text(&source, MAX_SOURCE_LEN, false)?;
        check_text(&note, MAX_NOTE_LEN, false)?;

        let mut counts = storage::counts(&env);
        counts.reports += 1;
        let report = Report {
            id: counts.reports,
            license_id,
            matched_indices: matched_indices.clone(),
            total: license.canary_count,
            salt: salt.clone(),
            digests: digests.clone(),
            confidence_bps,
            evidence_hash,
            source,
            note,
            filed_at: env.ledger().timestamp(),
            sightings: Vec::new(&env),
        };
        storage::set_report(&env, &report);
        storage::index_report(&env, &report);
        storage::set_counts(&env, &counts);
        ReportFiled {
            report_id: report.id,
            license_id,
            salt,
            digests,
            matched_indices,
        }
        .publish(&env);
        Ok(report.id)
    }

    /// Adds a later sighting of a reported leak: another copy of the leaked file, found at
    /// `source`. Anyone can check it holds the canaries with the salt the report revealed.
    /// Allowed on revoked licenses, like the report itself.
    pub fn add_sighting(
        env: Env,
        owner: Address,
        report_id: u32,
        evidence_hash: BytesN<32>,
        source: String,
    ) -> Result<(), Error> {
        owner.require_auth();
        let mut report = storage::report(&env, report_id).ok_or(Error::ReportNotFound)?;
        owned_license(&env, &owner, report.license_id)?;
        check_text(&source, MAX_SOURCE_LEN, false)?;
        if storage::report_for_evidence(&env, report.license_id, &evidence_hash).is_some() {
            return Err(Error::DuplicateEvidence);
        }
        if report.sightings.len() >= MAX_SIGHTINGS {
            return Err(Error::TooManySightings);
        }

        report.sightings.push_back(Sighting {
            evidence_hash: evidence_hash.clone(),
            source,
            added_at: env.ledger().timestamp(),
        });
        storage::set_report(&env, &report);
        storage::index_evidence(&env, &report, &evidence_hash);
        SightingAdded {
            report_id,
            license_id: report.license_id,
            evidence_hash,
        }
        .publish(&env);
        Ok(())
    }

    /// The accused partner's one public response to a report.
    pub fn respond(env: Env, partner: Address, report_id: u32, text: String) -> Result<(), Error> {
        partner.require_auth();
        let report = storage::report(&env, report_id).ok_or(Error::ReportNotFound)?;
        let license = storage::license(&env, report.license_id).ok_or(Error::LicenseNotFound)?;
        if license.partner != partner {
            return Err(Error::NotLicensedPartner);
        }
        if storage::response(&env, report_id).is_some() {
            return Err(Error::AlreadyResponded);
        }
        check_text(&text, MAX_RESPONSE_LEN, true)?;

        storage::set_response(
            &env,
            report_id,
            &Response {
                text,
                responded_at: env.ledger().timestamp(),
            },
        );
        ResponsePosted { report_id, partner }.publish(&env);
        Ok(())
    }

    /// Revokes a license, for example when a contract ends or after a leak.
    pub fn revoke_license(env: Env, owner: Address, license_id: u32) -> Result<(), Error> {
        owner.require_auth();
        let mut license = owned_license(&env, &owner, license_id)?;
        if license.status == LicenseStatus::Revoked {
            return Err(Error::AlreadyRevoked);
        }
        license.status = LicenseStatus::Revoked;
        storage::set_license(&env, &license);
        LicenseRevoked { license_id }.publish(&env);
        Ok(())
    }

    pub fn get_dataset(env: Env, dataset_id: u32) -> Result<Dataset, Error> {
        storage::dataset(&env, dataset_id).ok_or(Error::DatasetNotFound)
    }

    pub fn get_license(env: Env, license_id: u32) -> Result<License, Error> {
        storage::license(&env, license_id).ok_or(Error::LicenseNotFound)
    }

    pub fn get_report(env: Env, report_id: u32) -> Result<Report, Error> {
        storage::report(&env, report_id).ok_or(Error::ReportNotFound)
    }

    pub fn get_response(env: Env, report_id: u32) -> Option<Response> {
        storage::response(&env, report_id)
    }

    /// The license a partner holds on a dataset, if any.
    pub fn find_license(env: Env, dataset_id: u32, partner: Address) -> Option<u32> {
        storage::license_for_partner(&env, dataset_id, &partner)
    }

    /// The report this leaked file is already on, as the report or a sighting, if any
    /// (see `DuplicateEvidence`).
    pub fn find_report(env: Env, license_id: u32, evidence_hash: BytesN<32>) -> Option<u32> {
        storage::report_for_evidence(&env, license_id, &evidence_hash)
    }

    /// The license's one report, if it has one (see `LicenseAlreadyReported`).
    pub fn report_for_license(env: Env, license_id: u32) -> Option<u32> {
        storage::report_for_license(&env, license_id)
    }

    pub fn counts(env: Env) -> Counts {
        storage::counts(&env)
    }
}
