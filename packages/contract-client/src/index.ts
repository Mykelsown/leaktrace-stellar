import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}





/**
 * Record counts, for the landing page.
 */
export interface Counts {
  datasets: u32;
  licenses: u32;
  reports: u32;
}


/**
 * A verified leak report. Permanent and public. One per license; later sightings of the
 * same leak are added to it.
 */
export interface Report {
  /**
 * Confidence in basis points (0 to 10000).
 */
confidence_bps: u32;
  digests: Array<Buffer>;
  evidence_hash: Buffer;
  filed_at: u64;
  id: u32;
  license_id: u32;
  /**
 * Which of the license's canaries were found, as positions in its digest list.
 */
matched_indices: Array<u32>;
  note: string;
  /**
 * The license's salt and canary digests, checked against its commitment. Kept here so
 * anyone with the leaked file can look for these digests in it at any time.
 */
salt: Buffer;
  /**
 * Later sightings, oldest first, at most `MAX_SIGHTINGS`.
 */
sightings: Array<Sighting>;
  source: string;
  total: u32;
}


/**
 * A registered master file. Only its hash and basic facts are public, never the data.
 */
export interface Dataset {
  created_at: u64;
  file_hash: Buffer;
  id: u32;
  name: string;
  owner: string;
  row_count: u32;
}


/**
 * One partner's copy. `commitment` binds the copy's canaries without revealing them.
 */
export interface License {
  canary_count: u32;
  /**
 * Set when the partner signs for their copy: their public receipt.
 */
claimed_at: Option<u64>;
  commitment: Buffer;
  copy_hash: Buffer;
  dataset_id: u32;
  id: u32;
  issued_at: u64;
  label: string;
  partner: string;
  status: LicenseStatus;
}


/**
 * The accused partner's one public reply to a report.
 */
export interface Response {
  responded_at: u64;
  text: string;
}


/**
 * A later sighting of a reported leak: another copy of the leaked file found somewhere.
 */
export interface Sighting {
  added_at: u64;
  evidence_hash: Buffer;
  source: string;
}

export type LicenseStatus = {tag: "Active", values: void} | {tag: "Revoked", values: void};

/**
 * Every way a call can be rejected. Codes are stable: the web app maps them to messages.
 */
export const Errors = {
  1: {message:"DatasetNotFound"},
  2: {message:"LicenseNotFound"},
  3: {message:"ReportNotFound"},
  /**
   * Rule 3: only the dataset owner may license, revoke or report.
   */
  4: {message:"NotDatasetOwner"},
  /**
   * Rules 4 and 5: only the licensed partner may claim or respond.
   */
  5: {message:"NotLicensedPartner"},
  /**
   * Rule 1: the owner cannot license a dataset to themselves.
   */
  6: {message:"SelfLicense"},
  /**
   * Rule 1: one license per partner wallet per dataset.
   */
  7: {message:"PartnerAlreadyLicensed"},
  /**
   * Rule 1: no two licenses on a dataset with the same commitment.
   */
  8: {message:"DuplicateCommitment"},
  9: {message:"LicenseRevoked"},
  /**
   * Rule 5: one claim per license.
   */
  10: {message:"AlreadyClaimed"},
  /**
   * Rule 5: the claim must name the exact copy that was licensed.
   */
  11: {message:"CopyHashMismatch"},
  /**
   * Rule 6: revealed salt and digests do not reproduce the license's commitment.
   */
  12: {message:"CommitmentMismatch"},
  /**
   * Rule 2: this leaked file is already on the license's report, as the report itself or
   * as a sighting. Use `find_report`.
   */
  13: {message:"DuplicateEvidence"},
  /**
   * Rule 4: one response per report.
   */
  14: {message:"AlreadyResponded"},
  /**
   * A license can be revoked only once.
   */
  15: {message:"AlreadyRevoked"},
  16: {message:"EmptyField"},
  17: {message:"FieldTooLong"},
  18: {message:"InvalidCanaryCount"},
  19: {message:"InvalidMatchedIndices"},
  20: {message:"InvalidConfidence"},
  21: {message:"InvalidRowCount"},
  /**
   * Rule 2: a license has at most one report. Use `report_for_license` and add a
   * sighting to that report instead.
   */
  22: {message:"LicenseAlreadyReported"},
  /**
   * A report holds at most `MAX_SIGHTINGS` sightings.
   */
  23: {message:"TooManySightings"},
  /**
   * Rule 5: the partner never signed for this copy, so nothing shows they received it
   * and it cannot be reported against them.
   */
  24: {message:"NotClaimed"}
}








export interface Client {
  /**
   * Construct and simulate a counts transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  counts: (options?: MethodOptions) => Promise<AssembledTransaction<Counts>>

  /**
   * Construct and simulate a respond transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The accused partner's one public response to a report.
   */
  respond: ({partner, report_id, text}: {partner: string, report_id: u32, text: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a claim_copy transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The partner signs for their copy, bound to its hash. This is their public receipt.
   */
  claim_copy: ({partner, license_id, copy_hash}: {partner: string, license_id: u32, copy_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a get_report transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_report: ({report_id}: {report_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Report>>>

  /**
   * Construct and simulate a file_report transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Files a leak report. The revealed salt and digests must reproduce the license's
   * commitment. Returns the new report id.
   * 
   * The partner must have claimed the copy: without their signature nothing shows they
   * ever had it, and an owner could leak an undelivered copy and blame them.
   * 
   * Allowed on licenses revoked after the claim: leaks are often found long after a
   * partner's contract ends, and revoking must not let an ex-partner off the hook.
   */
  file_report: ({owner, license_id, salt, digests, matched_indices, confidence_bps, evidence_hash, source, note}: {owner: string, license_id: u32, salt: Buffer, digests: Array<Buffer>, matched_indices: Array<u32>, confidence_bps: u32, evidence_hash: Buffer, source: string, note: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u32>>>

  /**
   * Construct and simulate a find_report transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The report this leaked file is already on, as the report or a sighting, if any
   * (see `DuplicateEvidence`).
   */
  find_report: ({license_id, evidence_hash}: {license_id: u32, evidence_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Option<u32>>>

  /**
   * Construct and simulate a get_dataset transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_dataset: ({dataset_id}: {dataset_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Dataset>>>

  /**
   * Construct and simulate a get_license transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_license: ({license_id}: {license_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<License>>>

  /**
   * Construct and simulate a add_sighting transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Adds a later sighting of a reported leak: another copy of the leaked file, found at
   * `source`. Anyone can check it holds the canaries with the salt the report revealed.
   * Allowed on revoked licenses, like the report itself.
   */
  add_sighting: ({owner, report_id, evidence_hash, source}: {owner: string, report_id: u32, evidence_hash: Buffer, source: string}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a find_license transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The license a partner holds on a dataset, if any.
   */
  find_license: ({dataset_id, partner}: {dataset_id: u32, partner: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<u32>>>

  /**
   * Construct and simulate a get_response transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get_response: ({report_id}: {report_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Option<Response>>>

  /**
   * Construct and simulate a issue_license transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Licenses a canary-marked copy of a dataset to a partner. Returns the license id.
   */
  issue_license: ({owner, dataset_id, partner, label, commitment, copy_hash, canary_count}: {owner: string, dataset_id: u32, partner: string, label: string, commitment: Buffer, copy_hash: Buffer, canary_count: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u32>>>

  /**
   * Construct and simulate a revoke_license transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Revokes a license, for example when a contract ends or after a leak.
   */
  revoke_license: ({owner, license_id}: {owner: string, license_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a register_dataset transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Registers a dataset by its file hash. Returns the new dataset id.
   */
  register_dataset: ({owner, name, row_count, file_hash}: {owner: string, name: string, row_count: u32, file_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u32>>>

  /**
   * Construct and simulate a report_for_license transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The license's one report, if it has one (see `LicenseAlreadyReported`).
   */
  report_for_license: ({license_id}: {license_id: u32}, options?: MethodOptions) => Promise<AssembledTransaction<Option<u32>>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(null, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAAAAAAAAAAAGY291bnRzAAAAAAAAAAAAAQAAB9AAAAAGQ291bnRzAAA=",
        "AAAAAAAAADZUaGUgYWNjdXNlZCBwYXJ0bmVyJ3Mgb25lIHB1YmxpYyByZXNwb25zZSB0byBhIHJlcG9ydC4AAAAAAAdyZXNwb25kAAAAAAMAAAAAAAAAB3BhcnRuZXIAAAAAEwAAAAAAAAAJcmVwb3J0X2lkAAAAAAAABAAAAAAAAAAEdGV4dAAAABAAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAFJUaGUgcGFydG5lciBzaWducyBmb3IgdGhlaXIgY29weSwgYm91bmQgdG8gaXRzIGhhc2guIFRoaXMgaXMgdGhlaXIgcHVibGljIHJlY2VpcHQuAAAAAAAKY2xhaW1fY29weQAAAAAAAwAAAAAAAAAHcGFydG5lcgAAAAATAAAAAAAAAApsaWNlbnNlX2lkAAAAAAAEAAAAAAAAAAljb3B5X2hhc2gAAAAAAAPuAAAAIAAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAAAAAAAKZ2V0X3JlcG9ydAAAAAAAAQAAAAAAAAAJcmVwb3J0X2lkAAAAAAAABAAAAAEAAAPpAAAH0AAAAAZSZXBvcnQAAAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAbNGaWxlcyBhIGxlYWsgcmVwb3J0LiBUaGUgcmV2ZWFsZWQgc2FsdCBhbmQgZGlnZXN0cyBtdXN0IHJlcHJvZHVjZSB0aGUgbGljZW5zZSdzCmNvbW1pdG1lbnQuIFJldHVybnMgdGhlIG5ldyByZXBvcnQgaWQuCgpUaGUgcGFydG5lciBtdXN0IGhhdmUgY2xhaW1lZCB0aGUgY29weTogd2l0aG91dCB0aGVpciBzaWduYXR1cmUgbm90aGluZyBzaG93cyB0aGV5CmV2ZXIgaGFkIGl0LCBhbmQgYW4gb3duZXIgY291bGQgbGVhayBhbiB1bmRlbGl2ZXJlZCBjb3B5IGFuZCBibGFtZSB0aGVtLgoKQWxsb3dlZCBvbiBsaWNlbnNlcyByZXZva2VkIGFmdGVyIHRoZSBjbGFpbTogbGVha3MgYXJlIG9mdGVuIGZvdW5kIGxvbmcgYWZ0ZXIgYQpwYXJ0bmVyJ3MgY29udHJhY3QgZW5kcywgYW5kIHJldm9raW5nIG11c3Qgbm90IGxldCBhbiBleC1wYXJ0bmVyIG9mZiB0aGUgaG9vay4AAAAAC2ZpbGVfcmVwb3J0AAAAAAkAAAAAAAAABW93bmVyAAAAAAAAEwAAAAAAAAAKbGljZW5zZV9pZAAAAAAABAAAAAAAAAAEc2FsdAAAA+4AAAAgAAAAAAAAAAdkaWdlc3RzAAAAA+oAAAPuAAAAIAAAAAAAAAAPbWF0Y2hlZF9pbmRpY2VzAAAAA+oAAAAEAAAAAAAAAA5jb25maWRlbmNlX2JwcwAAAAAABAAAAAAAAAANZXZpZGVuY2VfaGFzaAAAAAAAA+4AAAAgAAAAAAAAAAZzb3VyY2UAAAAAABAAAAAAAAAABG5vdGUAAAAQAAAAAQAAA+kAAAAEAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAGlUaGUgcmVwb3J0IHRoaXMgbGVha2VkIGZpbGUgaXMgYWxyZWFkeSBvbiwgYXMgdGhlIHJlcG9ydCBvciBhIHNpZ2h0aW5nLCBpZiBhbnkKKHNlZSBgRHVwbGljYXRlRXZpZGVuY2VgKS4AAAAAAAALZmluZF9yZXBvcnQAAAAAAgAAAAAAAAAKbGljZW5zZV9pZAAAAAAABAAAAAAAAAANZXZpZGVuY2VfaGFzaAAAAAAAA+4AAAAgAAAAAQAAA+gAAAAE",
        "AAAAAAAAAAAAAAALZ2V0X2RhdGFzZXQAAAAAAQAAAAAAAAAKZGF0YXNldF9pZAAAAAAABAAAAAEAAAPpAAAH0AAAAAdEYXRhc2V0AAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAAAAAAALZ2V0X2xpY2Vuc2UAAAAAAQAAAAAAAAAKbGljZW5zZV9pZAAAAAAABAAAAAEAAAPpAAAH0AAAAAdMaWNlbnNlAAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAANxBZGRzIGEgbGF0ZXIgc2lnaHRpbmcgb2YgYSByZXBvcnRlZCBsZWFrOiBhbm90aGVyIGNvcHkgb2YgdGhlIGxlYWtlZCBmaWxlLCBmb3VuZCBhdApgc291cmNlYC4gQW55b25lIGNhbiBjaGVjayBpdCBob2xkcyB0aGUgY2FuYXJpZXMgd2l0aCB0aGUgc2FsdCB0aGUgcmVwb3J0IHJldmVhbGVkLgpBbGxvd2VkIG9uIHJldm9rZWQgbGljZW5zZXMsIGxpa2UgdGhlIHJlcG9ydCBpdHNlbGYuAAAADGFkZF9zaWdodGluZwAAAAQAAAAAAAAABW93bmVyAAAAAAAAEwAAAAAAAAAJcmVwb3J0X2lkAAAAAAAABAAAAAAAAAANZXZpZGVuY2VfaGFzaAAAAAAAA+4AAAAgAAAAAAAAAAZzb3VyY2UAAAAAABAAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAADFUaGUgbGljZW5zZSBhIHBhcnRuZXIgaG9sZHMgb24gYSBkYXRhc2V0LCBpZiBhbnkuAAAAAAAADGZpbmRfbGljZW5zZQAAAAIAAAAAAAAACmRhdGFzZXRfaWQAAAAAAAQAAAAAAAAAB3BhcnRuZXIAAAAAEwAAAAEAAAPoAAAABA==",
        "AAAAAAAAAAAAAAAMZ2V0X3Jlc3BvbnNlAAAAAQAAAAAAAAAJcmVwb3J0X2lkAAAAAAAABAAAAAEAAAPoAAAH0AAAAAhSZXNwb25zZQ==",
        "AAAAAAAAAFBMaWNlbnNlcyBhIGNhbmFyeS1tYXJrZWQgY29weSBvZiBhIGRhdGFzZXQgdG8gYSBwYXJ0bmVyLiBSZXR1cm5zIHRoZSBsaWNlbnNlIGlkLgAAAA1pc3N1ZV9saWNlbnNlAAAAAAAABwAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAApkYXRhc2V0X2lkAAAAAAAEAAAAAAAAAAdwYXJ0bmVyAAAAABMAAAAAAAAABWxhYmVsAAAAAAAAEAAAAAAAAAAKY29tbWl0bWVudAAAAAAD7gAAACAAAAAAAAAACWNvcHlfaGFzaAAAAAAAA+4AAAAgAAAAAAAAAAxjYW5hcnlfY291bnQAAAAEAAAAAQAAA+kAAAAEAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAERSZXZva2VzIGEgbGljZW5zZSwgZm9yIGV4YW1wbGUgd2hlbiBhIGNvbnRyYWN0IGVuZHMgb3IgYWZ0ZXIgYSBsZWFrLgAAAA5yZXZva2VfbGljZW5zZQAAAAAAAgAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAApsaWNlbnNlX2lkAAAAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAEFSZWdpc3RlcnMgYSBkYXRhc2V0IGJ5IGl0cyBmaWxlIGhhc2guIFJldHVybnMgdGhlIG5ldyBkYXRhc2V0IGlkLgAAAAAAABByZWdpc3Rlcl9kYXRhc2V0AAAABAAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAARuYW1lAAAAEAAAAAAAAAAJcm93X2NvdW50AAAAAAAABAAAAAAAAAAJZmlsZV9oYXNoAAAAAAAD7gAAACAAAAABAAAD6QAAAAQAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAEdUaGUgbGljZW5zZSdzIG9uZSByZXBvcnQsIGlmIGl0IGhhcyBvbmUgKHNlZSBgTGljZW5zZUFscmVhZHlSZXBvcnRlZGApLgAAAAAScmVwb3J0X2Zvcl9saWNlbnNlAAAAAAABAAAAAAAAAApsaWNlbnNlX2lkAAAAAAAEAAAAAQAAA+gAAAAE",
        "AAAAAQAAACRSZWNvcmQgY291bnRzLCBmb3IgdGhlIGxhbmRpbmcgcGFnZS4AAAAAAAAABkNvdW50cwAAAAAAAwAAAAAAAAAIZGF0YXNldHMAAAAEAAAAAAAAAAhsaWNlbnNlcwAAAAQAAAAAAAAAB3JlcG9ydHMAAAAABA==",
        "AAAAAQAAAHBBIHZlcmlmaWVkIGxlYWsgcmVwb3J0LiBQZXJtYW5lbnQgYW5kIHB1YmxpYy4gT25lIHBlciBsaWNlbnNlOyBsYXRlciBzaWdodGluZ3Mgb2YgdGhlCnNhbWUgbGVhayBhcmUgYWRkZWQgdG8gaXQuAAAAAAAAAAZSZXBvcnQAAAAAAAwAAAAoQ29uZmlkZW5jZSBpbiBiYXNpcyBwb2ludHMgKDAgdG8gMTAwMDApLgAAAA5jb25maWRlbmNlX2JwcwAAAAAABAAAAAAAAAAHZGlnZXN0cwAAAAPqAAAD7gAAACAAAAAAAAAADWV2aWRlbmNlX2hhc2gAAAAAAAPuAAAAIAAAAAAAAAAIZmlsZWRfYXQAAAAGAAAAAAAAAAJpZAAAAAAABAAAAAAAAAAKbGljZW5zZV9pZAAAAAAABAAAAExXaGljaCBvZiB0aGUgbGljZW5zZSdzIGNhbmFyaWVzIHdlcmUgZm91bmQsIGFzIHBvc2l0aW9ucyBpbiBpdHMgZGlnZXN0IGxpc3QuAAAAD21hdGNoZWRfaW5kaWNlcwAAAAPqAAAABAAAAAAAAAAEbm90ZQAAABAAAACdVGhlIGxpY2Vuc2UncyBzYWx0IGFuZCBjYW5hcnkgZGlnZXN0cywgY2hlY2tlZCBhZ2FpbnN0IGl0cyBjb21taXRtZW50LiBLZXB0IGhlcmUgc28KYW55b25lIHdpdGggdGhlIGxlYWtlZCBmaWxlIGNhbiBsb29rIGZvciB0aGVzZSBkaWdlc3RzIGluIGl0IGF0IGFueSB0aW1lLgAAAAAAAARzYWx0AAAD7gAAACAAAAA3TGF0ZXIgc2lnaHRpbmdzLCBvbGRlc3QgZmlyc3QsIGF0IG1vc3QgYE1BWF9TSUdIVElOR1NgLgAAAAAJc2lnaHRpbmdzAAAAAAAD6gAAB9AAAAAIU2lnaHRpbmcAAAAAAAAABnNvdXJjZQAAAAAAEAAAAAAAAAAFdG90YWwAAAAAAAAE",
        "AAAAAQAAAFNBIHJlZ2lzdGVyZWQgbWFzdGVyIGZpbGUuIE9ubHkgaXRzIGhhc2ggYW5kIGJhc2ljIGZhY3RzIGFyZSBwdWJsaWMsIG5ldmVyIHRoZSBkYXRhLgAAAAAAAAAAB0RhdGFzZXQAAAAABgAAAAAAAAAKY3JlYXRlZF9hdAAAAAAABgAAAAAAAAAJZmlsZV9oYXNoAAAAAAAD7gAAACAAAAAAAAAAAmlkAAAAAAAEAAAAAAAAAARuYW1lAAAAEAAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAlyb3dfY291bnQAAAAAAAAE",
        "AAAAAQAAAFJPbmUgcGFydG5lcidzIGNvcHkuIGBjb21taXRtZW50YCBiaW5kcyB0aGUgY29weSdzIGNhbmFyaWVzIHdpdGhvdXQgcmV2ZWFsaW5nIHRoZW0uAAAAAAAAAAAAB0xpY2Vuc2UAAAAACgAAAAAAAAAMY2FuYXJ5X2NvdW50AAAABAAAAEBTZXQgd2hlbiB0aGUgcGFydG5lciBzaWducyBmb3IgdGhlaXIgY29weTogdGhlaXIgcHVibGljIHJlY2VpcHQuAAAACmNsYWltZWRfYXQAAAAAA+gAAAAGAAAAAAAAAApjb21taXRtZW50AAAAAAPuAAAAIAAAAAAAAAAJY29weV9oYXNoAAAAAAAD7gAAACAAAAAAAAAACmRhdGFzZXRfaWQAAAAAAAQAAAAAAAAAAmlkAAAAAAAEAAAAAAAAAAlpc3N1ZWRfYXQAAAAAAAAGAAAAAAAAAAVsYWJlbAAAAAAAABAAAAAAAAAAB3BhcnRuZXIAAAAAEwAAAAAAAAAGc3RhdHVzAAAAAAfQAAAADUxpY2Vuc2VTdGF0dXMAAAA=",
        "AAAAAQAAADNUaGUgYWNjdXNlZCBwYXJ0bmVyJ3Mgb25lIHB1YmxpYyByZXBseSB0byBhIHJlcG9ydC4AAAAAAAAAAAhSZXNwb25zZQAAAAIAAAAAAAAADHJlc3BvbmRlZF9hdAAAAAYAAAAAAAAABHRleHQAAAAQ",
        "AAAAAQAAAFVBIGxhdGVyIHNpZ2h0aW5nIG9mIGEgcmVwb3J0ZWQgbGVhazogYW5vdGhlciBjb3B5IG9mIHRoZSBsZWFrZWQgZmlsZSBmb3VuZCBzb21ld2hlcmUuAAAAAAAAAAAAAAhTaWdodGluZwAAAAMAAAAAAAAACGFkZGVkX2F0AAAABgAAAAAAAAANZXZpZGVuY2VfaGFzaAAAAAAAA+4AAAAgAAAAAAAAAAZzb3VyY2UAAAAAABA=",
        "AAAAAgAAAAAAAAAAAAAADUxpY2Vuc2VTdGF0dXMAAAAAAAACAAAAAAAAAAAAAAAGQWN0aXZlAAAAAAAAAAAAAAAAAAdSZXZva2VkAA==",
        "AAAABAAAAFZFdmVyeSB3YXkgYSBjYWxsIGNhbiBiZSByZWplY3RlZC4gQ29kZXMgYXJlIHN0YWJsZTogdGhlIHdlYiBhcHAgbWFwcyB0aGVtIHRvIG1lc3NhZ2VzLgAAAAAAAAAAAAVFcnJvcgAAAAAAABgAAAAAAAAAD0RhdGFzZXROb3RGb3VuZAAAAAABAAAAAAAAAA9MaWNlbnNlTm90Rm91bmQAAAAAAgAAAAAAAAAOUmVwb3J0Tm90Rm91bmQAAAAAAAMAAAA9UnVsZSAzOiBvbmx5IHRoZSBkYXRhc2V0IG93bmVyIG1heSBsaWNlbnNlLCByZXZva2Ugb3IgcmVwb3J0LgAAAAAAAA9Ob3REYXRhc2V0T3duZXIAAAAABAAAAD5SdWxlcyA0IGFuZCA1OiBvbmx5IHRoZSBsaWNlbnNlZCBwYXJ0bmVyIG1heSBjbGFpbSBvciByZXNwb25kLgAAAAAAEk5vdExpY2Vuc2VkUGFydG5lcgAAAAAABQAAADlSdWxlIDE6IHRoZSBvd25lciBjYW5ub3QgbGljZW5zZSBhIGRhdGFzZXQgdG8gdGhlbXNlbHZlcy4AAAAAAAALU2VsZkxpY2Vuc2UAAAAABgAAADNSdWxlIDE6IG9uZSBsaWNlbnNlIHBlciBwYXJ0bmVyIHdhbGxldCBwZXIgZGF0YXNldC4AAAAAFlBhcnRuZXJBbHJlYWR5TGljZW5zZWQAAAAAAAcAAAA+UnVsZSAxOiBubyB0d28gbGljZW5zZXMgb24gYSBkYXRhc2V0IHdpdGggdGhlIHNhbWUgY29tbWl0bWVudC4AAAAAABNEdXBsaWNhdGVDb21taXRtZW50AAAAAAgAAAAAAAAADkxpY2Vuc2VSZXZva2VkAAAAAAAJAAAAHlJ1bGUgNTogb25lIGNsYWltIHBlciBsaWNlbnNlLgAAAAAADkFscmVhZHlDbGFpbWVkAAAAAAAKAAAAPVJ1bGUgNTogdGhlIGNsYWltIG11c3QgbmFtZSB0aGUgZXhhY3QgY29weSB0aGF0IHdhcyBsaWNlbnNlZC4AAAAAAAAQQ29weUhhc2hNaXNtYXRjaAAAAAsAAABMUnVsZSA2OiByZXZlYWxlZCBzYWx0IGFuZCBkaWdlc3RzIGRvIG5vdCByZXByb2R1Y2UgdGhlIGxpY2Vuc2UncyBjb21taXRtZW50LgAAABJDb21taXRtZW50TWlzbWF0Y2gAAAAAAAwAAAB2UnVsZSAyOiB0aGlzIGxlYWtlZCBmaWxlIGlzIGFscmVhZHkgb24gdGhlIGxpY2Vuc2UncyByZXBvcnQsIGFzIHRoZSByZXBvcnQgaXRzZWxmIG9yCmFzIGEgc2lnaHRpbmcuIFVzZSBgZmluZF9yZXBvcnRgLgAAAAAAEUR1cGxpY2F0ZUV2aWRlbmNlAAAAAAAADQAAACBSdWxlIDQ6IG9uZSByZXNwb25zZSBwZXIgcmVwb3J0LgAAABBBbHJlYWR5UmVzcG9uZGVkAAAADgAAACNBIGxpY2Vuc2UgY2FuIGJlIHJldm9rZWQgb25seSBvbmNlLgAAAAAOQWxyZWFkeVJldm9rZWQAAAAAAA8AAAAAAAAACkVtcHR5RmllbGQAAAAAABAAAAAAAAAADEZpZWxkVG9vTG9uZwAAABEAAAAAAAAAEkludmFsaWRDYW5hcnlDb3VudAAAAAAAEgAAAAAAAAAVSW52YWxpZE1hdGNoZWRJbmRpY2VzAAAAAAAAEwAAAAAAAAARSW52YWxpZENvbmZpZGVuY2UAAAAAAAAUAAAAAAAAAA9JbnZhbGlkUm93Q291bnQAAAAAFQAAAG1SdWxlIDI6IGEgbGljZW5zZSBoYXMgYXQgbW9zdCBvbmUgcmVwb3J0LiBVc2UgYHJlcG9ydF9mb3JfbGljZW5zZWAgYW5kIGFkZCBhCnNpZ2h0aW5nIHRvIHRoYXQgcmVwb3J0IGluc3RlYWQuAAAAAAAAFkxpY2Vuc2VBbHJlYWR5UmVwb3J0ZWQAAAAAABYAAAAxQSByZXBvcnQgaG9sZHMgYXQgbW9zdCBgTUFYX1NJR0hUSU5HU2Agc2lnaHRpbmdzLgAAAAAAABBUb29NYW55U2lnaHRpbmdzAAAAFwAAAHlSdWxlIDU6IHRoZSBwYXJ0bmVyIG5ldmVyIHNpZ25lZCBmb3IgdGhpcyBjb3B5LCBzbyBub3RoaW5nIHNob3dzIHRoZXkgcmVjZWl2ZWQgaXQKYW5kIGl0IGNhbm5vdCBiZSByZXBvcnRlZCBhZ2FpbnN0IHRoZW0uAAAAAAAACk5vdENsYWltZWQAAAAAABg=",
        "AAAABQAAAAAAAAAAAAAAC0NvcHlDbGFpbWVkAAAAAAEAAAAMY29weV9jbGFpbWVkAAAAAwAAAAAAAAAKbGljZW5zZV9pZAAAAAAABAAAAAEAAAAAAAAAB3BhcnRuZXIAAAAAEwAAAAEAAAAAAAAACWNvcHlfaGFzaAAAAAAAA+4AAAAgAAAAAAAAAAI=",
        "AAAABQAAAHJDYXJyaWVzIHRoZSByZXZlYWxlZCBzYWx0IGFuZCBkaWdlc3RzLCBzbyBhbnlvbmUgaG9sZGluZyB0aGUgbGVha2VkIGZpbGUgY2FuCnJlY29tcHV0ZSB3aGljaCBjYW5hcmllcyBpdCBjb250YWlucy4AAAAAAAAAAAALUmVwb3J0RmlsZWQAAAAAAQAAAAxyZXBvcnRfZmlsZWQAAAAFAAAAAAAAAAlyZXBvcnRfaWQAAAAAAAAEAAAAAQAAAAAAAAAKbGljZW5zZV9pZAAAAAAABAAAAAEAAAAAAAAABHNhbHQAAAPuAAAAIAAAAAAAAAAAAAAAB2RpZ2VzdHMAAAAD6gAAA+4AAAAgAAAAAAAAAAAAAAAPbWF0Y2hlZF9pbmRpY2VzAAAAA+oAAAAEAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAADUxpY2Vuc2VJc3N1ZWQAAAAAAAABAAAADmxpY2Vuc2VfaXNzdWVkAAAAAAAEAAAAAAAAAApsaWNlbnNlX2lkAAAAAAAEAAAAAQAAAAAAAAAKZGF0YXNldF9pZAAAAAAABAAAAAEAAAAAAAAAB3BhcnRuZXIAAAAAEwAAAAEAAAAAAAAACmNvbW1pdG1lbnQAAAAAA+4AAAAgAAAAAAAAAAI=",
        "AAAABQAAACNPbmUgcGVyIHNpZ2h0aW5nIGFkZGVkIHRvIGEgcmVwb3J0LgAAAAAAAAAADVNpZ2h0aW5nQWRkZWQAAAAAAAABAAAADnNpZ2h0aW5nX2FkZGVkAAAAAAADAAAAAAAAAAlyZXBvcnRfaWQAAAAAAAAEAAAAAQAAAAAAAAAKbGljZW5zZV9pZAAAAAAABAAAAAEAAAAAAAAADWV2aWRlbmNlX2hhc2gAAAAAAAPuAAAAIAAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAADkxpY2Vuc2VSZXZva2VkAAAAAAABAAAAD2xpY2Vuc2VfcmV2b2tlZAAAAAABAAAAAAAAAApsaWNlbnNlX2lkAAAAAAAEAAAAAQAAAAI=",
        "AAAABQAAAAAAAAAAAAAADlJlc3BvbnNlUG9zdGVkAAAAAAABAAAAD3Jlc3BvbnNlX3Bvc3RlZAAAAAACAAAAAAAAAAlyZXBvcnRfaWQAAAAAAAAEAAAAAQAAAAAAAAAHcGFydG5lcgAAAAATAAAAAQAAAAI=",
        "AAAABQAAAAAAAAAAAAAAEURhdGFzZXRSZWdpc3RlcmVkAAAAAAAAAQAAABJkYXRhc2V0X3JlZ2lzdGVyZWQAAAAAAAMAAAAAAAAACmRhdGFzZXRfaWQAAAAAAAQAAAABAAAAAAAAAAVvd25lcgAAAAAAABMAAAABAAAAAAAAAAlmaWxlX2hhc2gAAAAAAAPuAAAAIAAAAAAAAAAC" ]),
      options
    )
  }
  public readonly fromJSON = {
    counts: this.txFromJSON<Counts>,
        respond: this.txFromJSON<Result<void>>,
        claim_copy: this.txFromJSON<Result<void>>,
        get_report: this.txFromJSON<Result<Report>>,
        file_report: this.txFromJSON<Result<u32>>,
        find_report: this.txFromJSON<Option<u32>>,
        get_dataset: this.txFromJSON<Result<Dataset>>,
        get_license: this.txFromJSON<Result<License>>,
        add_sighting: this.txFromJSON<Result<void>>,
        find_license: this.txFromJSON<Option<u32>>,
        get_response: this.txFromJSON<Option<Response>>,
        issue_license: this.txFromJSON<Result<u32>>,
        revoke_license: this.txFromJSON<Result<void>>,
        register_dataset: this.txFromJSON<Result<u32>>,
        report_for_license: this.txFromJSON<Option<u32>>
  }
}