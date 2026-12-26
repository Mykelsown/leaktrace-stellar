// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reads, type Counts, type Dataset, type License, type Report } from '../src/lib/chain';
import * as events from '../src/lib/events';
import * as history from '../src/lib/history';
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
  vi.spyOn(history, 'pastActivity').mockResolvedValue([]);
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
    expect(screen.getByText('No records yet.')).toBeTruthy();
    await settle(REFRESH_MS);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
    await settle(REFRESH_MS);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(recent.mock.calls.map(([since]) => since)).toEqual([undefined, 490, 492]);
  });

  it('are followed by the older ones, which are asked for again if they could not be read', async () => {
    const item = (dataset_id: number, at: string) => ({
      id: at,
      kind: 'dataset_registered',
      fields: { dataset_id },
      txHash: `tx${dataset_id}`,
      at,
    });
    const recent = item(2, '2026-12-25T10:00:00Z');
    vi.spyOn(events, 'recentActivity').mockResolvedValue({ items: [recent], latestLedger: 500 });
    const past = vi
      .mocked(history.pastActivity)
      .mockRejectedValueOnce(new Error('Horizon answered 503'))
      .mockResolvedValue([recent, item(1, '2026-09-01T10:00:00Z')]);
    const { container } = render(<Activity />);
    await settle();
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(screen.getByText(/older than a week could not be read/)).toBeTruthy();
    await settle(60_000);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(screen.queryByText(/could not be read/)).toBeNull();
    await settle(120_000);
    expect(past).toHaveBeenCalledTimes(2);
  });
});
