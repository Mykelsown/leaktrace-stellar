// @vitest-environment jsdom
import {
  canonicalRow,
  commitCanaries,
  newSalt,
  writeCsv,
  type PublicColumn,
} from '@leaktrace/core';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/lib/api';
import { reads, type Dataset, type License, type Report } from '../src/lib/chain';
import { ReportPage } from '../src/pages/ReportPage';

vi.mock('../src/lib/chain', () => ({
  bytesHex: (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(''),
  reads: { report: vi.fn(), response: vi.fn(), license: vi.fn(), dataset: vi.fn() },
}));

const columns: PublicColumn[] = [
  { header: 'Name', kind: 'name' },
  { header: 'Phone', kind: 'phone' },
];
const canaries = [1, 2, 3, 4, 5].map((i) => [`Canary Person${'abcde'[i - 1]}`, `0803 555 010${i}`]);
const salt = newSalt();
const { digests } = commitCanaries(
  salt,
  canaries.map((row) => canonicalRow(columns, row)),
);
const real = [6, 7, 8].map((i) => [`Real Person${'abcdefgh'[i - 1]}`, `0803 555 020${i}`]);

const report = {
  id: 4,
  license_id: 9,
  matched_indices: [0, 1, 2],
  total: 5,
  salt,
  digests,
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
    const heading = await screen.findByRole('heading', { name: /^Leak report: Customers/ });
    expect(heading.textContent).toBe('Leak report: Customers report #4');
    expect(screen.getByText('Courier Co')).toBeTruthy();
    expect(screen.getByText('license #9')).toBeTruthy();
    expect(await screen.findByText(/No response yet/)).toBeTruthy();
    expect(screen.getByText(/License status: Revoked/)).toBeTruthy();
  });

  it('shows the report before the slower parts, without claiming there is no response', async () => {
    vi.mocked(reads.license).mockImplementation(never);
    vi.mocked(reads.response).mockImplementation(never);
    render(<ReportPage reportId={4} />);
    expect(await screen.findByRole('heading', { name: /^Leak report/ })).toBeTruthy();
    expect(screen.getByText('3 of 5')).toBeTruthy();
    expect(screen.queryByText(/No response yet/)).toBeNull();
  });

  it('keeps the report on screen when the response cannot be read', async () => {
    vi.mocked(reads.response).mockRejectedValue(new TypeError('Failed to fetch'));
    render(<ReportPage reportId={4} />);
    expect(await screen.findByText(/Could not reach the Stellar network/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: /^Leak report/ })).toBeTruthy();
  });

  it('says when the report is not on the ledger', async () => {
    vi.mocked(reads.report).mockResolvedValue(undefined);
    render(<ReportPage reportId={4} />);
    expect(await screen.findByText(/is not on the ledger/)).toBeTruthy();
  });

  describe('Verify this yourself', () => {
    const verify = async (rows: string[][]) => {
      vi.spyOn(api, 'reportSchema').mockResolvedValue({ licenseId: 9, columns });
      const leakCheck = vi.spyOn(api, 'leakCheck');
      const { container } = render(<ReportPage reportId={4} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Verify this yourself' }));
      const bytes = new TextEncoder().encode(writeCsv(rows));
      const file = new File([bytes], 'leak.csv');
      Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.buffer });
      fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [file] } });
      await screen.findByText(/canary digests found in this file/);
      // The verdict is worked out here: the file never goes to the service.
      expect(leakCheck).not.toHaveBeenCalled();
    };

    it('confirms the claimed canaries against the digests on the ledger', async () => {
      await verify([...real, ...canaries.slice(0, 3)].map(([name, phone]) => [phone!, name!]));
      expect(screen.getByText(/^3 of 5 canary digests/)).toBeTruthy();
      expect(screen.getByText(/Every one of them is confirmed/)).toBeTruthy();
      expect(screen.getByText(/not the exact file the report names/)).toBeTruthy();
    });

    it('says which claimed canaries are not in the file', async () => {
      await verify([...real, canaries[0]!]);
      expect(screen.getByText(/^1 of 5 canary digests/)).toBeTruthy();
      expect(screen.getByText(/Not confirmed from this file: 2, 3/)).toBeTruthy();
    });

    it('confirms nothing from an unrelated file or one with a deleted column', async () => {
      await verify(real);
      expect(screen.getByText(/^0 of 5 canary digests/)).toBeTruthy();
      expect(screen.getByText(/None could be confirmed/)).toBeTruthy();
      cleanup();
      await verify(canaries.map(([name]) => [name!]));
      expect(screen.getByText(/fewer columns than the original/)).toBeTruthy();
      expect(screen.getByText('This is not the exact file the report names.')).toBeTruthy();
      expect(screen.queryByText(/can still be checked/)).toBeNull();
    });
  });
});
