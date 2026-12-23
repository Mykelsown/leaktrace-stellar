// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reads, type Dataset, type License, type Report } from '../src/lib/chain';
import { ReportPage } from '../src/pages/ReportPage';

vi.mock('../src/lib/chain', () => ({
  bytesHex: () => 'ab'.repeat(32),
  reads: { report: vi.fn(), response: vi.fn(), license: vi.fn(), dataset: vi.fn() },
}));

const report = {
  id: 4,
  license_id: 9,
  matched_indices: [0, 1, 2],
  total: 5,
  confidence_bps: 9920,
  evidence_hash: new Uint8Array(32),
  source: '',
  note: '',
  sightings: [],
  filed_at: 1_798_000_000n,
} as unknown as Report;
const license = {
  id: 9,
  dataset_id: 5,
  label: 'Courier Co',
  partner: `G${'A'.repeat(55)}`,
  issued_at: 1_797_000_000n,
  status: { tag: 'Revoked' },
} as unknown as License;

const never = () => new Promise<never>(() => {});

beforeEach(() => {
  vi.mocked(reads.report).mockResolvedValue(report);
  vi.mocked(reads.response).mockResolvedValue(undefined);
  vi.mocked(reads.license).mockResolvedValue(license);
  vi.mocked(reads.dataset).mockResolvedValue({ id: 5, name: 'Customers' } as unknown as Dataset);
});
afterEach(cleanup);

describe('Report page', () => {
  it('shows the report, the license, the dataset and that there is no response', async () => {
    render(<ReportPage reportId={4} />);
    expect(await screen.findByText('Leak report #4')).toBeTruthy();
    expect(await screen.findByText('Courier Co')).toBeTruthy();
    expect(await screen.findByText('Customers')).toBeTruthy();
    expect(await screen.findByText(/No response yet/)).toBeTruthy();
    expect(screen.getByText(/License status: Revoked/)).toBeTruthy();
  });

  it('shows the report before the slower parts, without claiming there is no response', async () => {
    vi.mocked(reads.license).mockImplementation(never);
    vi.mocked(reads.response).mockImplementation(never);
    render(<ReportPage reportId={4} />);
    expect(await screen.findByText('Leak report #4')).toBeTruthy();
    expect(screen.getByText('3 of 5')).toBeTruthy();
    expect(screen.queryByText(/No response yet/)).toBeNull();
  });

  it('keeps the report on screen when the response cannot be read', async () => {
    vi.mocked(reads.response).mockRejectedValue(new TypeError('Failed to fetch'));
    render(<ReportPage reportId={4} />);
    expect(await screen.findByText(/Could not reach the Stellar network/)).toBeTruthy();
    expect(screen.getByText('Leak report #4')).toBeTruthy();
  });

  it('says when the report is not on the ledger', async () => {
    vi.mocked(reads.report).mockResolvedValue(undefined);
    render(<ReportPage reportId={4} />);
    expect(await screen.findByText(/is not on the ledger/)).toBeTruthy();
  });
});
