// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PublicLeakCheck } from '../src/lib/api';
import { LeakCheck } from '../src/pages/LeakCheck';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const base: PublicLeakCheck = {
  fileHash: 'ab'.repeat(32),
  dataRows: 412,
  datasetsChecked: 2,
  matches: [],
  paused: [],
};

async function checkWith(result: PublicLeakCheck | Response) {
  const fetch = vi.fn(async () => (result instanceof Response ? result : Response.json(result)));
  vi.stubGlobal('fetch', fetch);
  const { container } = render(<LeakCheck />);
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, {
    target: { files: [new File(['a,b\n1,2'], 'leak.csv', { type: 'text/csv' })] },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Check this file' }));
  return fetch;
}

describe('Leak check page', () => {
  it('offers no sample when this contract has none', () => {
    render(<LeakCheck sample={undefined} />);
    expect(screen.queryByText('Download sample leak')).toBeNull();
  });

  it('checks the sample leak in one click, sending its exact bytes', async () => {
    const csv = 'x@example.com,+44 (7700) 900-123\n';
    const fetch = vi.fn(async (...[url]: [string, RequestInit?]) =>
      url === '/sample.csv' ? new Response(csv) : Response.json(base),
    );
    vi.stubGlobal('fetch', fetch);
    render(
      <LeakCheck sample={{ url: '/sample.csv', reportId: 1, dataset: 'Loan Applicants 2026' }} />,
    );
    expect(screen.getByText('Download sample leak').getAttribute('href')).toBe('/sample.csv');
    fireEvent.click(screen.getByRole('button', { name: 'Try the sample leak' }));
    expect(await screen.findByText(/No canaries found/)).toBeTruthy();
    const sent = (fetch.mock.calls[1]![1]!.body as FormData).get('file') as File;
    expect(sent.size).toBe(csv.length);
  });

  it('needs a file before checking', () => {
    render(<LeakCheck />);
    expect(
      (screen.getByRole('button', { name: 'Check this file' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('names the partner, the canaries found and the confidence', async () => {
    const fetch = await checkWith({
      ...base,
      matches: [
        {
          datasetId: 1,
          datasetName: 'Customers 2026',
          licenseId: 3,
          partner: 'GCTBHTEFKLKXXIIVZ5DGJAILS6MVMIOUSYTRZI373ND6WFB5JED6HIBZ',
          label: 'Courier Co',
          matched: 4,
          total: 5,
          confidenceBps: 9234,
          mapping: [{ leakedColumn: 0, leakedHeader: 'nom', masterHeader: 'name', kind: 'name' }],
        },
      ],
    });
    expect(await screen.findByRole('heading', { name: 'Traced to Courier Co' })).toBeTruthy();
    expect(screen.getByText('92.3%')).toBeTruthy();
    expect(screen.getByText('4 of 5')).toBeTruthy();
    expect(screen.getByText('nom')).toBeTruthy();
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/leak-check');
    expect(init.body).toBeInstanceOf(FormData);
  });

  it('says plainly when nothing was found', async () => {
    await checkWith(base);
    expect(await screen.findByText(/No canaries found/)).toBeTruthy();
    expect(screen.getByText(/412 rows/)).toBeTruthy();
  });

  it('explains a paused dataset without hinting at canaries', async () => {
    await checkWith({ ...base, paused: [{ datasetId: 1, datasetName: 'Customers 2026' }] });
    expect(await screen.findByText(/are paused for today/)).toBeTruthy();
    expect(screen.queryByText(/No canaries found/)).toBeNull();
  });

  it("shows the service's error message", async () => {
    await checkWith(
      Response.json(
        { error: { code: 'too_many_checks', message: 'Too many checks this hour.' } },
        { status: 429 },
      ),
    );
    expect(await screen.findByText('Too many checks this hour.')).toBeTruthy();
  });
});
