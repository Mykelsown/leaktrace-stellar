// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reads, type Counts, type Dataset, type License, type Report } from '../src/lib/chain';
import * as events from '../src/lib/events';
import { REFRESH_MS } from '../src/lib/use-refresh';
import { Activity } from '../src/pages/Activity';
import { Home } from '../src/pages/Home';

vi.mock('../src/lib/chain', () => ({
  describeChainError: () => 'The network could not be reached.',
  reads: { counts: vi.fn(), report: vi.fn(), license: vi.fn(), dataset: vi.fn() },
}));

vi.mock('../src/lib/records', () => ({
  recordReader: () => ({ dataset: async () => ({ name: 'Members 2026' }) }),
}));

const counts = (datasets: number, licenses: number, reports: number) =>
  ({ datasets, licenses, reports }) as Counts;
const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const ledgerText = () => screen.getByLabelText('Live on the ledger').textContent;

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(reads.dataset).mockResolvedValue({ name: 'Members 2026' } as Dataset);
  vi.mocked(reads.license).mockResolvedValue({ label: 'Mail House', dataset_id: 1 } as License);
  vi.mocked(reads.report).mockResolvedValue({
    id: 1,
    license_id: 1,
    matched_indices: [0, 1, 2],
    total: 5,
    confidence_bps: 9_900,
    filed_at: 1_798_000_000n,
  } as unknown as Report);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe('new records', () => {
  it('appear on the home page without reloading it', async () => {
    vi.mocked(reads.counts).mockResolvedValue(counts(0, 0, 0));
    render(<Home />);
    await settle();
    expect(ledgerText()).toContain('0datasets0licenses0verified leak reports');

    vi.mocked(reads.counts).mockResolvedValue(counts(1, 1, 1));
    await settle(REFRESH_MS);
    expect(ledgerText()).toContain('1datasets1licenses1verified leak reports');
    expect(ledgerText()).toContain('Members 2026 traced to Mail House');
  });

  it('stay on the home page when a refresh fails', async () => {
    vi.mocked(reads.counts).mockResolvedValue(counts(2, 1, 0));
    render(<Home />);
    await settle();
    vi.mocked(reads.counts).mockRejectedValue(new Error('offline'));
    await settle(REFRESH_MS);
    expect(ledgerText()).toContain('2datasets1licenses');
  });

  it('are not looked for while nobody is looking at the page', async () => {
    vi.mocked(reads.counts).mockResolvedValue(counts(0, 0, 0));
    render(<Home />);
    await settle();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await settle(REFRESH_MS * 3);
    expect(reads.counts).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(reads.counts).toHaveBeenCalledTimes(2);
  });

  it('join the activity list, which then reads only the newest ledgers', async () => {
    const item = (id: string, dataset_id: number) => ({
      id,
      kind: 'dataset_registered',
      fields: { dataset_id },
      txHash: 'ab'.repeat(32),
      at: '2026-12-25T10:00:00Z',
    });
    const recent = vi
      .spyOn(events, 'recentActivity')
      .mockResolvedValueOnce({ items: [], latestLedger: 500 })
      .mockResolvedValueOnce({ items: [item('b', 2)], latestLedger: 502 })
      .mockResolvedValue({ items: [item('c', 3), item('b', 2)], latestLedger: 504 });
    const { container } = render(<Activity />);
    await settle();
    expect(screen.getByText(/No activity/)).toBeTruthy();
    await settle(REFRESH_MS);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
    await settle(REFRESH_MS);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(recent.mock.calls.map(([since]) => since)).toEqual([undefined, 490, 492]);
  });
});
