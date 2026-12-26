// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as events from '../src/lib/events';
import * as history from '../src/lib/history';
import { Activity } from '../src/pages/Activity';

vi.mock('../src/lib/records', () => ({
  recordReader: () => ({ dataset: async (id: number) => ({ name: `Set ${id}` }) }),
}));

const item = (dataset_id: number, at: string) => ({
  id: at,
  kind: 'dataset_registered',
  fields: { dataset_id, owner: 'GABC' },
  txHash: `tx${dataset_id}`,
  at,
});
const RECENT = [item(5, '2026-12-26T09:00:00Z'), item(4, '2026-12-22T09:00:00Z')];
const PAST = [
  ...RECENT,
  item(3, '2026-12-05T09:00:00Z'),
  item(2, '2026-10-20T09:00:00Z'),
  item(1, '2026-06-01T09:00:00Z'),
];

const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const rows = () => [...document.querySelectorAll('tbody tr')].map((r) => r.textContent);
const choose = (label: string) => fireEvent.click(screen.getByRole('button', { name: label }));

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-26T14:00:00Z') });
  window.history.replaceState(null, '', '/activity');
  vi.spyOn(events, 'recentActivity').mockResolvedValue({ items: RECENT, latestLedger: 500 });
  vi.spyOn(history, 'pastActivity').mockResolvedValue(PAST);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the time filter', () => {
  it('narrows the list to the chosen span', async () => {
    render(<Activity />);
    await settle();
    expect(rows()).toHaveLength(5);
    for (const [label, count] of [
      ['24 hours', 1],
      ['1 week', 2],
      ['1 month', 3],
      ['3 months', 4],
      ['All time', 5],
    ] as const) {
      choose(label);
      expect(rows(), label).toHaveLength(count);
      expect(screen.getByRole('status').textContent).toBe(
        count === 1 ? '1 record' : `${count} records`,
      );
      const pressed = screen.getAllByRole('button', { pressed: true });
      expect(pressed.map((b) => b.textContent)).toEqual([label]);
    }
    expect(rows()[4]).toContain('Set 1 registered');
  });

  it('is kept in the address, so coming back finds the same list', async () => {
    const { unmount } = render(<Activity />);
    await settle();
    choose('1 month');
    expect(window.location.search).toBe('?past=month');
    unmount();
    render(<Activity />);
    await settle();
    expect(rows()).toHaveLength(3);
    choose('All time');
    expect(window.location.search).toBe('');
  });

  it('says when the latest record was if the span has none', async () => {
    vi.setSystemTime(Date.parse('2026-12-28T14:00:00Z'));
    render(<Activity />);
    await settle();
    choose('24 hours');
    expect(rows()).toHaveLength(0);
    expect(screen.getByText(/^No records in the past 24 hours/).textContent).toBe(
      'No records in the past 24 hours. The latest one is from 2026-12-26 09:00:00 UTC.',
    );
  });

  it('waits for the older records before saying there are none', async () => {
    vi.mocked(events.recentActivity).mockResolvedValue({ items: [], latestLedger: 500 });
    vi.mocked(history.pastActivity).mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(PAST.slice(3)), 3_000)),
    );
    render(<Activity />);
    choose('1 week');
    await settle(1_000);
    expect(screen.queryByText(/^No records/)).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('Reading records');
    await settle(3_000);
    expect(screen.getByRole('status').textContent).toBe(
      'No records in the past week. The latest one is from 2026-10-20 09:00:00 UTC.',
    );
  });
});
