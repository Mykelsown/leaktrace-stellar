//! One test per rule, including every rejection path.

extern crate std;

use crate::{
    commitment, Counts, Error, LeakTrace, LeakTraceClient, LicenseStatus, MAX_NOTE_LEN,
    MAX_SIGHTINGS, MAX_SOURCE_LEN,
};
use soroban_sdk::{
    testutils::{Address as _, AuthorizedFunction, Events as _, Ledger},
    vec, Address, Bytes, BytesN, Env, String, Symbol, Vec,
};

struct Setup<'a> {
    env: Env,
    client: LeakTraceClient<'a>,
    owner: Address,
    partner: Address,
    dataset_id: u32,
}

fn hash(env: &Env, seed: u8) -> BytesN<32> {
    BytesN::from_array(env, &[seed; 32])
}

fn text(env: &Env, value: &str) -> String {
    String::from_str(env, value)
}

fn long_text(env: &Env, len: u32) -> String {
    let bytes: std::vec::Vec<u8> = std::vec![b'a'; len as usize];
    String::from_bytes(env, &bytes)
}

/// Canary set for a license: salt, digests and the matching commitment.
struct Canaries {
    salt: BytesN<32>,
    digests: Vec<BytesN<32>>,
    commitment: BytesN<32>,
}

fn canaries(env: &Env, seed: u8, count: u32) -> Canaries {
    let salt = hash(env, seed);
    let mut digests = Vec::new(env);
    for i in 0..count {
        let mut preimage = Bytes::from(salt.clone());
        preimage.push_back(i as u8);
        digests.push_back(env.crypto().sha256(&preimage).to_bytes());
    }
    let commitment = commitment::compute(env, &salt, &digests).unwrap();
    Canaries {
        salt,
        digests,
        commitment,
    }
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_766_000_000);
    let contract_id = env.register(LeakTrace, ());
    let client = LeakTraceClient::new(&env, &contract_id);
    let owner = Address::generate(&env);
    let partner = Address::generate(&env);
    let dataset_id =
        client.register_dataset(&owner, &text(&env, "Customers"), &500, &hash(&env, 1));
    Setup {
        env,
        client,
        owner,
        partner,
        dataset_id,
    }
}

fn issue(s: &Setup, partner: &Address, c: &Canaries) -> u32 {
    s.client.issue_license(
        &s.owner,
        &s.dataset_id,
        partner,
        &text(&s.env, "Courier Co"),
        &c.commitment,
        &hash(&s.env, 9),
        &c.digests.len(),
    )
}

fn claim(s: &Setup, partner: &Address, license_id: u32) {
    s.client.claim_copy(partner, &license_id, &hash(&s.env, 9));
}

/// A license whose copy the partner has signed for, as every report needs.
fn issue_claimed(s: &Setup, partner: &Address, c: &Canaries) -> u32 {
    let id = issue(s, partner, c);
    claim(s, partner, id);
    id
}

fn file(s: &Setup, license_id: u32, c: &Canaries, evidence: u8) -> Result<u32, Error> {
    match s.client.try_file_report(
        &s.owner,
        &license_id,
        &c.salt,
        &c.digests,
        &vec![&s.env, 0u32, 2, 3, 4],
        &9_200,
        &hash(&s.env, evidence),
        &text(&s.env, "https://paste.example/abc"),
        &text(&s.env, "4 of 5 canaries found"),
    ) {
        Ok(Ok(id)) => Ok(id),
        Err(Ok(error)) => Err(error),
        other => panic!("unexpected result: {other:?}"),
    }
}

// ---------------------------------------------------------------- datasets

#[test]
fn registers_dataset_with_hash_only() {
    let s = setup();
    let dataset = s.client.get_dataset(&s.dataset_id);
    assert_eq!(dataset.id, 1);
    assert_eq!(dataset.owner, s.owner);
    assert_eq!(dataset.row_count, 500);
    assert_eq!(dataset.file_hash, hash(&s.env, 1));
    assert_eq!(dataset.created_at, 1_766_000_000);
    assert_eq!(
        s.client.counts(),
        Counts {
            datasets: 1,
            licenses: 0,
            reports: 0
        }
    );
}

#[test]
fn register_requires_owner_auth() {
    let s = setup();
    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    let (signer, invocation) = &auths[0];
    assert_eq!(*signer, s.owner);
    assert!(matches!(
        &invocation.function,
        AuthorizedFunction::Contract((_, name, _)) if *name == Symbol::new(&s.env, "register_dataset")
    ));
}

#[test]
fn rejects_bad_dataset_fields() {
    let s = setup();
    let empty = s
        .client
        .try_register_dataset(&s.owner, &text(&s.env, ""), &5, &hash(&s.env, 2));
    assert_eq!(empty, Err(Ok(Error::EmptyField)));
    let long =
        s.client
            .try_register_dataset(&s.owner, &long_text(&s.env, 65), &5, &hash(&s.env, 2));
    assert_eq!(long, Err(Ok(Error::FieldTooLong)));
    let no_rows = s
        .client
        .try_register_dataset(&s.owner, &text(&s.env, "x"), &0, &hash(&s.env, 2));
    assert_eq!(no_rows, Err(Ok(Error::InvalidRowCount)));
}

// ---------------------------------------------------------------- licenses (rules 1 and 3)

#[test]
fn issues_license() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let id = issue(&s, &s.partner, &c);
    let license = s.client.get_license(&id);
    assert_eq!(license.dataset_id, s.dataset_id);
    assert_eq!(license.partner, s.partner);
    assert_eq!(license.commitment, c.commitment);
    assert_eq!(license.canary_count, 5);
    assert_eq!(license.status, LicenseStatus::Active);
    assert_eq!(license.claimed_at, None);
    assert_eq!(s.client.find_license(&s.dataset_id, &s.partner), Some(id));
}

#[test]
fn rule1_one_license_per_partner_per_dataset() {
    let s = setup();
    issue(&s, &s.partner, &canaries(&s.env, 10, 5));
    let again = s.client.try_issue_license(
        &s.owner,
        &s.dataset_id,
        &s.partner,
        &text(&s.env, "Courier Co again"),
        &canaries(&s.env, 11, 5).commitment,
        &hash(&s.env, 9),
        &5,
    );
    assert_eq!(again, Err(Ok(Error::PartnerAlreadyLicensed)));
}

#[test]
fn rule1_partner_stays_blocked_after_revoke() {
    let s = setup();
    let id = issue(&s, &s.partner, &canaries(&s.env, 10, 5));
    s.client.revoke_license(&s.owner, &id);
    let again = s.client.try_issue_license(
        &s.owner,
        &s.dataset_id,
        &s.partner,
        &text(&s.env, "Courier Co"),
        &canaries(&s.env, 11, 5).commitment,
        &hash(&s.env, 9),
        &5,
    );
    assert_eq!(again, Err(Ok(Error::PartnerAlreadyLicensed)));
}

#[test]
fn rule1_unique_commitment_per_dataset() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    issue(&s, &s.partner, &c);
    let other = Address::generate(&s.env);
    let dup = s.client.try_issue_license(
        &s.owner,
        &s.dataset_id,
        &other,
        &text(&s.env, "Credit Bureau"),
        &c.commitment,
        &hash(&s.env, 9),
        &5,
    );
    assert_eq!(dup, Err(Ok(Error::DuplicateCommitment)));
}

#[test]
fn rule1_no_self_license() {
    let s = setup();
    let own = s.client.try_issue_license(
        &s.owner,
        &s.dataset_id,
        &s.owner,
        &text(&s.env, "Me"),
        &canaries(&s.env, 10, 5).commitment,
        &hash(&s.env, 9),
        &5,
    );
    assert_eq!(own, Err(Ok(Error::SelfLicense)));
}

#[test]
fn rule3_only_owner_issues_license() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    let result = s.client.try_issue_license(
        &stranger,
        &s.dataset_id,
        &s.partner,
        &text(&s.env, "Courier Co"),
        &canaries(&s.env, 10, 5).commitment,
        &hash(&s.env, 9),
        &5,
    );
    assert_eq!(result, Err(Ok(Error::NotDatasetOwner)));
}

#[test]
fn rejects_bad_license_fields() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let issue_with = |label: &String, count: u32, dataset: u32| {
        s.client.try_issue_license(
            &s.owner,
            &dataset,
            &s.partner,
            label,
            &c.commitment,
            &hash(&s.env, 9),
            &count,
        )
    };
    let ok_label = text(&s.env, "Courier Co");
    assert_eq!(
        issue_with(&text(&s.env, ""), 5, 1),
        Err(Ok(Error::EmptyField))
    );
    assert_eq!(
        issue_with(&long_text(&s.env, 49), 5, 1),
        Err(Ok(Error::FieldTooLong))
    );
    assert_eq!(
        issue_with(&ok_label, 0, 1),
        Err(Ok(Error::InvalidCanaryCount))
    );
    assert_eq!(
        issue_with(&ok_label, 17, 1),
        Err(Ok(Error::InvalidCanaryCount))
    );
    assert_eq!(
        issue_with(&ok_label, 5, 99),
        Err(Ok(Error::DatasetNotFound))
    );
}

// ---------------------------------------------------------------- claims (rule 5)

#[test]
fn rule5_partner_claims_once_for_exact_copy() {
    let s = setup();
    let id = issue(&s, &s.partner, &canaries(&s.env, 10, 5));
    s.env.ledger().set_timestamp(1_766_000_100);
    s.client.claim_copy(&s.partner, &id, &hash(&s.env, 9));
    assert_eq!(s.env.auths()[0].0, s.partner);
    assert_eq!(s.client.get_license(&id).claimed_at, Some(1_766_000_100));

    let again = s.client.try_claim_copy(&s.partner, &id, &hash(&s.env, 9));
    assert_eq!(again, Err(Ok(Error::AlreadyClaimed)));
}

#[test]
fn rule5_rejects_wrong_partner_wrong_copy_and_revoked() {
    let s = setup();
    let id = issue(&s, &s.partner, &canaries(&s.env, 10, 5));
    let stranger = Address::generate(&s.env);
    assert_eq!(
        s.client.try_claim_copy(&stranger, &id, &hash(&s.env, 9)),
        Err(Ok(Error::NotLicensedPartner))
    );
    assert_eq!(
        s.client.try_claim_copy(&s.partner, &id, &hash(&s.env, 8)),
        Err(Ok(Error::CopyHashMismatch))
    );
    assert_eq!(
        s.client.try_claim_copy(&s.partner, &99, &hash(&s.env, 9)),
        Err(Ok(Error::LicenseNotFound))
    );
    s.client.revoke_license(&s.owner, &id);
    assert_eq!(
        s.client.try_claim_copy(&s.partner, &id, &hash(&s.env, 9)),
        Err(Ok(Error::LicenseRevoked))
    );
}

// ---------------------------------------------------------------- reports (rules 2, 3 and 6)

#[test]
fn rule6_accepts_report_with_matching_reveal() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue_claimed(&s, &s.partner, &c);
    let report_id = file(&s, license_id, &c, 50).unwrap();
    let report = s.client.get_report(&report_id);
    assert_eq!(report.license_id, license_id);
    assert_eq!(report.matched_indices, vec![&s.env, 0u32, 2, 3, 4]);
    assert_eq!(report.total, 5);
    assert_eq!(report.confidence_bps, 9_200);
    // The reveal stays readable, and still reproduces the commitment made at issue time.
    assert_eq!(report.salt, c.salt);
    assert_eq!(report.digests, c.digests);
    assert_eq!(
        commitment::compute(&s.env, &report.salt, &report.digests),
        Some(s.client.get_license(&license_id).commitment)
    );
    assert_eq!(report.evidence_hash, hash(&s.env, 50));
    assert!(report.sightings.is_empty());
    assert_eq!(
        s.client.find_report(&license_id, &hash(&s.env, 50)),
        Some(report_id)
    );
    assert_eq!(s.client.report_for_license(&license_id), Some(report_id));
    assert_eq!(s.client.counts().reports, 1);
}

#[test]
fn rule6_rejects_wrong_salt_digests_or_count() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue_claimed(&s, &s.partner, &c);

    let wrong_salt = Canaries {
        salt: hash(&s.env, 11),
        digests: c.digests.clone(),
        commitment: c.commitment.clone(),
    };
    assert_eq!(
        file(&s, license_id, &wrong_salt, 50),
        Err(Error::CommitmentMismatch)
    );

    let mut swapped = c.digests.clone();
    swapped.set(0, hash(&s.env, 77));
    let wrong_digest = Canaries {
        salt: c.salt.clone(),
        digests: swapped,
        commitment: c.commitment.clone(),
    };
    assert_eq!(
        file(&s, license_id, &wrong_digest, 50),
        Err(Error::CommitmentMismatch)
    );

    let mut reordered = c.digests.clone();
    let first = reordered.get(0).unwrap();
    reordered.set(0, reordered.get(1).unwrap());
    reordered.set(1, first);
    let wrong_order = Canaries {
        salt: c.salt.clone(),
        digests: reordered,
        commitment: c.commitment.clone(),
    };
    assert_eq!(
        file(&s, license_id, &wrong_order, 50),
        Err(Error::CommitmentMismatch)
    );

    let mut short = c.digests.clone();
    short.pop_back();
    let too_few = Canaries {
        salt: c.salt.clone(),
        digests: short,
        commitment: c.commitment.clone(),
    };
    assert_eq!(
        file(&s, license_id, &too_few, 50),
        Err(Error::CommitmentMismatch)
    );

    // Canaries from a different license do not prove this one.
    let other = canaries(&s.env, 20, 5);
    assert_eq!(
        file(&s, license_id, &other, 50),
        Err(Error::CommitmentMismatch)
    );
}

fn sight(s: &Setup, owner: &Address, report_id: u32, evidence: u8) -> Result<(), Error> {
    match s.client.try_add_sighting(
        owner,
        &report_id,
        &hash(&s.env, evidence),
        &text(&s.env, "https://mirror.example/leak"),
    ) {
        Ok(Ok(())) => Ok(()),
        Err(Ok(error)) => Err(error),
        other => panic!("unexpected result: {other:?}"),
    }
}

#[test]
fn rule2_one_report_per_license() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue_claimed(&s, &s.partner, &c);
    let first = file(&s, license_id, &c, 50).unwrap();
    // Neither the same leaked file nor a re-saved copy (new hash) makes a second report.
    assert_eq!(
        file(&s, license_id, &c, 50),
        Err(Error::LicenseAlreadyReported)
    );
    assert_eq!(
        file(&s, license_id, &c, 51),
        Err(Error::LicenseAlreadyReported)
    );
    assert_eq!(s.client.report_for_license(&license_id), Some(first));
    assert_eq!(s.client.counts().reports, 1);

    // Another license on the same dataset still gets its own report.
    let other_partner = Address::generate(&s.env);
    let other = canaries(&s.env, 20, 5);
    let other_license = issue_claimed(&s, &other_partner, &other);
    assert_eq!(file(&s, other_license, &other, 50), Ok(first + 1));
}

#[test]
fn rule2_sightings_are_added_to_the_report() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue_claimed(&s, &s.partner, &c);
    let report_id = file(&s, license_id, &c, 50).unwrap();
    s.env.ledger().set_timestamp(1_766_000_500);
    assert_eq!(sight(&s, &s.owner, report_id, 51), Ok(()));
    assert_eq!(sight(&s, &s.owner, report_id, 52), Ok(()));

    let report = s.client.get_report(&report_id);
    assert_eq!(report.sightings.len(), 2);
    let first = report.sightings.get(0).unwrap();
    assert_eq!(first.evidence_hash, hash(&s.env, 51));
    assert_eq!(first.source, text(&s.env, "https://mirror.example/leak"));
    assert_eq!(first.added_at, 1_766_000_500);
    assert_eq!(
        report.sightings.get(1).unwrap().evidence_hash,
        hash(&s.env, 52)
    );
    // A sighting's file is found like the report's own.
    assert_eq!(
        s.client.find_report(&license_id, &hash(&s.env, 52)),
        Some(report_id)
    );
    assert_eq!(s.client.counts().reports, 1);
}

#[test]
fn rule2_same_leaked_file_cannot_be_recorded_twice() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue_claimed(&s, &s.partner, &c);
    let report_id = file(&s, license_id, &c, 50).unwrap();
    // The report's own file is not a new sighting.
    assert_eq!(
        sight(&s, &s.owner, report_id, 50),
        Err(Error::DuplicateEvidence)
    );
    assert_eq!(sight(&s, &s.owner, report_id, 51), Ok(()));
    assert_eq!(
        sight(&s, &s.owner, report_id, 51),
        Err(Error::DuplicateEvidence)
    );
    assert_eq!(s.client.get_report(&report_id).sightings.len(), 1);
}

#[test]
fn sightings_are_capped() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue_claimed(&s, &s.partner, &c);
    let report_id = file(&s, license_id, &c, 200).unwrap();
    for i in 0..MAX_SIGHTINGS {
        assert_eq!(sight(&s, &s.owner, report_id, i as u8), Ok(()));
    }
    assert_eq!(
        sight(&s, &s.owner, report_id, 250),
        Err(Error::TooManySightings)
    );
    assert_eq!(
        s.client.get_report(&report_id).sightings.len(),
        MAX_SIGHTINGS
    );
}

#[test]
fn sightings_allowed_on_revoked_license() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue_claimed(&s, &s.partner, &c);
    let report_id = file(&s, license_id, &c, 50).unwrap();
    s.client.revoke_license(&s.owner, &license_id);
    assert_eq!(sight(&s, &s.owner, report_id, 51), Ok(()));
}

#[test]
fn rule3_only_owner_adds_sightings() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue_claimed(&s, &s.partner, &c);
    let report_id = file(&s, license_id, &c, 50).unwrap();
    assert_eq!(
        sight(&s, &s.partner, report_id, 51),
        Err(Error::NotDatasetOwner)
    );
    assert_eq!(sight(&s, &s.owner, 99, 51), Err(Error::ReportNotFound));
}

#[test]
fn rejects_bad_sighting_source() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue_claimed(&s, &s.partner, &c);
    let report_id = file(&s, license_id, &c, 50).unwrap();
    let too_long = s.client.try_add_sighting(
        &s.owner,
        &report_id,
        &hash(&s.env, 51),
        &long_text(&s.env, MAX_SOURCE_LEN + 1),
    );
    assert_eq!(too_long, Err(Ok(Error::FieldTooLong)));
    // An empty source is allowed, as on the report itself.
    s.client
        .add_sighting(&s.owner, &report_id, &hash(&s.env, 52), &text(&s.env, ""));
}

#[test]
fn rule3_only_owner_files_reports() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue_claimed(&s, &s.partner, &c);
    let result = s.client.try_file_report(
        &s.partner,
        &license_id,
        &c.salt,
        &c.digests,
        &vec![&s.env, 0u32],
        &5_000,
        &hash(&s.env, 50),
        &text(&s.env, ""),
        &text(&s.env, ""),
    );
    assert_eq!(result, Err(Ok(Error::NotDatasetOwner)));
}

#[test]
fn reports_allowed_on_revoked_license() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue_claimed(&s, &s.partner, &c);
    s.client.revoke_license(&s.owner, &license_id);
    assert!(file(&s, license_id, &c, 50).is_ok());
}

#[test]
fn reports_refused_until_the_partner_claims() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue(&s, &s.partner, &c);
    assert_eq!(file(&s, license_id, &c, 50), Err(Error::NotClaimed));
    assert_eq!(s.client.counts().reports, 0);
    claim(&s, &s.partner, license_id);
    assert!(file(&s, license_id, &c, 50).is_ok());
}

#[test]
fn reports_refused_on_license_revoked_before_claim() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue(&s, &s.partner, &c);
    s.client.revoke_license(&s.owner, &license_id);
    assert_eq!(file(&s, license_id, &c, 50), Err(Error::NotClaimed));
}

#[test]
fn rejects_bad_report_fields() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue_claimed(&s, &s.partner, &c);
    let try_file = |matched: Vec<u32>, confidence: u32, source: String, note: String| {
        s.client.try_file_report(
            &s.owner,
            &license_id,
            &c.salt,
            &c.digests,
            &matched,
            &confidence,
            &hash(&s.env, 50),
            &source,
            &note,
        )
    };
    let e = &s.env;
    let ok = || text(e, "ok");
    assert_eq!(
        try_file(vec![e], 5_000, ok(), ok()),
        Err(Ok(Error::InvalidMatchedIndices))
    );
    assert_eq!(
        try_file(vec![e, 5u32], 5_000, ok(), ok()),
        Err(Ok(Error::InvalidMatchedIndices))
    );
    assert_eq!(
        try_file(vec![e, 2u32, 1], 5_000, ok(), ok()),
        Err(Ok(Error::InvalidMatchedIndices))
    );
    assert_eq!(
        try_file(vec![e, 1u32, 1], 5_000, ok(), ok()),
        Err(Ok(Error::InvalidMatchedIndices))
    );
    assert_eq!(
        try_file(vec![e, 1u32], 10_001, ok(), ok()),
        Err(Ok(Error::InvalidConfidence))
    );
    assert_eq!(
        try_file(vec![e, 1u32], 5_000, long_text(e, 201), ok()),
        Err(Ok(Error::FieldTooLong))
    );
    assert_eq!(
        try_file(vec![e, 1u32], 5_000, ok(), long_text(e, MAX_NOTE_LEN + 1)),
        Err(Ok(Error::FieldTooLong))
    );
    assert!(try_file(vec![e, 1u32], 5_000, text(e, ""), text(e, "")).is_ok());
}

// ---------------------------------------------------------------- responses (rule 4)

#[test]
fn rule4_accused_partner_responds_once() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue_claimed(&s, &s.partner, &c);
    let report_id = file(&s, license_id, &c, 50).unwrap();

    let stranger = Address::generate(&s.env);
    let by_stranger = s
        .client
        .try_respond(&stranger, &report_id, &text(&s.env, "not us"));
    assert_eq!(by_stranger, Err(Ok(Error::NotLicensedPartner)));
    let by_owner = s
        .client
        .try_respond(&s.owner, &report_id, &text(&s.env, "not us"));
    assert_eq!(by_owner, Err(Ok(Error::NotLicensedPartner)));

    s.client.respond(
        &s.partner,
        &report_id,
        &text(&s.env, "We are investigating."),
    );
    assert_eq!(s.env.auths()[0].0, s.partner);
    let response = s.client.get_response(&report_id).unwrap();
    assert_eq!(response.text, text(&s.env, "We are investigating."));

    let again = s
        .client
        .try_respond(&s.partner, &report_id, &text(&s.env, "second"));
    assert_eq!(again, Err(Ok(Error::AlreadyResponded)));
}

#[test]
fn rejects_bad_responses() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue_claimed(&s, &s.partner, &c);
    let report_id = file(&s, license_id, &c, 50).unwrap();
    assert_eq!(
        s.client
            .try_respond(&s.partner, &report_id, &text(&s.env, "")),
        Err(Ok(Error::EmptyField))
    );
    assert_eq!(
        s.client
            .try_respond(&s.partner, &report_id, &long_text(&s.env, 281)),
        Err(Ok(Error::FieldTooLong))
    );
    assert_eq!(
        s.client.try_respond(&s.partner, &99, &text(&s.env, "x")),
        Err(Ok(Error::ReportNotFound))
    );
    assert_eq!(s.client.get_response(&report_id), None);
}

// ---------------------------------------------------------------- revocation

#[test]
fn owner_revokes_once() {
    let s = setup();
    let id = issue(&s, &s.partner, &canaries(&s.env, 10, 5));
    let stranger = Address::generate(&s.env);
    assert_eq!(
        s.client.try_revoke_license(&stranger, &id),
        Err(Ok(Error::NotDatasetOwner))
    );
    s.client.revoke_license(&s.owner, &id);
    assert_eq!(s.client.get_license(&id).status, LicenseStatus::Revoked);
    assert_eq!(
        s.client.try_revoke_license(&s.owner, &id),
        Err(Ok(Error::AlreadyRevoked))
    );
}

// ---------------------------------------------------------------- auth and events

#[test]
#[should_panic]
fn writes_fail_without_signature() {
    let env = Env::default();
    let contract_id = env.register(LeakTrace, ());
    let client = LeakTraceClient::new(&env, &contract_id);
    let owner = Address::generate(&env);
    client.register_dataset(&owner, &text(&env, "Customers"), &5, &hash(&env, 1));
}

#[test]
fn report_event_carries_reveal() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue_claimed(&s, &s.partner, &c);
    let report_id = file(&s, license_id, &c, 50).unwrap();
    let events = s.env.events().all();
    let last = events.events().last().unwrap().clone();
    let expected = crate::events::ReportFiled {
        report_id,
        license_id,
        salt: c.salt.clone(),
        digests: c.digests.clone(),
        matched_indices: vec![&s.env, 0u32, 2, 3, 4],
    };
    use soroban_sdk::Event as _;
    assert_eq!(last, expected.to_xdr(&s.env, &s.client.address));
}

#[test]
fn sighting_emits_one_event() {
    let s = setup();
    let c = canaries(&s.env, 10, 5);
    let license_id = issue_claimed(&s, &s.partner, &c);
    let report_id = file(&s, license_id, &c, 50).unwrap();
    sight(&s, &s.owner, report_id, 51).unwrap();
    let events = s.env.events().all();
    let last = events.events().last().unwrap().clone();
    let expected = crate::events::SightingAdded {
        report_id,
        license_id,
        evidence_hash: hash(&s.env, 51),
    };
    use soroban_sdk::Event as _;
    assert_eq!(last, expected.to_xdr(&s.env, &s.client.address));
}
