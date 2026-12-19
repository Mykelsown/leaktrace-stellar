//! Storage keys and access. Records live in persistent storage and are extended to the
//! network's maximum TTL on every write, so they stay readable through judging.

use soroban_sdk::{contracttype, Address, BytesN, Env, IntoVal, TryFromVal, Val};

use crate::types::{Counts, Dataset, License, Report, Response};

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Counts,
    Dataset(u32),
    License(u32),
    Report(u32),
    Response(u32),
    /// (dataset, partner) to license id. Rule 1.
    PartnerLicense(u32, Address),
    /// (dataset, commitment) to license id. Rule 1.
    CommitmentLicense(u32, BytesN<32>),
    /// (license, evidence hash) to report id, for the report and each sighting. Rule 2.
    EvidenceReport(u32, BytesN<32>),
    /// License to its one report. Rule 2.
    LicenseReport(u32),
}

fn get<V: TryFromVal<Env, Val>>(env: &Env, key: &DataKey) -> Option<V> {
    env.storage().persistent().get(key)
}

fn set<V: IntoVal<Env, Val>>(env: &Env, key: &DataKey, value: &V) {
    let storage = env.storage().persistent();
    storage.set(key, value);
    let max = env.storage().max_ttl();
    storage.extend_ttl(key, max / 2, max);
}

pub fn counts(env: &Env) -> Counts {
    get(env, &DataKey::Counts).unwrap_or(Counts {
        datasets: 0,
        licenses: 0,
        reports: 0,
    })
}

pub fn set_counts(env: &Env, counts: &Counts) {
    set(env, &DataKey::Counts, counts);
}

pub fn dataset(env: &Env, id: u32) -> Option<Dataset> {
    get(env, &DataKey::Dataset(id))
}

pub fn set_dataset(env: &Env, dataset: &Dataset) {
    set(env, &DataKey::Dataset(dataset.id), dataset);
}

pub fn license(env: &Env, id: u32) -> Option<License> {
    get(env, &DataKey::License(id))
}

pub fn set_license(env: &Env, license: &License) {
    set(env, &DataKey::License(license.id), license);
}

pub fn report(env: &Env, id: u32) -> Option<Report> {
    get(env, &DataKey::Report(id))
}

pub fn set_report(env: &Env, report: &Report) {
    set(env, &DataKey::Report(report.id), report);
}

pub fn response(env: &Env, report_id: u32) -> Option<Response> {
    get(env, &DataKey::Response(report_id))
}

pub fn set_response(env: &Env, report_id: u32, response: &Response) {
    set(env, &DataKey::Response(report_id), response);
}

pub fn license_for_partner(env: &Env, dataset_id: u32, partner: &Address) -> Option<u32> {
    get(env, &DataKey::PartnerLicense(dataset_id, partner.clone()))
}

pub fn license_for_commitment(env: &Env, dataset_id: u32, commitment: &BytesN<32>) -> Option<u32> {
    get(
        env,
        &DataKey::CommitmentLicense(dataset_id, commitment.clone()),
    )
}

pub fn report_for_evidence(env: &Env, license_id: u32, evidence: &BytesN<32>) -> Option<u32> {
    get(env, &DataKey::EvidenceReport(license_id, evidence.clone()))
}

pub fn index_license(env: &Env, license: &License) {
    set(
        env,
        &DataKey::PartnerLicense(license.dataset_id, license.partner.clone()),
        &license.id,
    );
    set(
        env,
        &DataKey::CommitmentLicense(license.dataset_id, license.commitment.clone()),
        &license.id,
    );
}

pub fn report_for_license(env: &Env, license_id: u32) -> Option<u32> {
    get(env, &DataKey::LicenseReport(license_id))
}

pub fn index_report(env: &Env, report: &Report) {
    set(env, &DataKey::LicenseReport(report.license_id), &report.id);
    index_evidence(env, report, &report.evidence_hash);
}

/// Records that this leaked file is on the report, so it cannot be added again.
pub fn index_evidence(env: &Env, report: &Report, evidence: &BytesN<32>) {
    set(
        env,
        &DataKey::EvidenceReport(report.license_id, evidence.clone()),
        &report.id,
    );
}
