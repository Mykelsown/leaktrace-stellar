// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/lib/api';
import { SessionProvider } from '../src/lib/session';
import { Owner } from '../src/pages/Owner';
import { Partner } from '../src/pages/Partner';

const address = 'GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ';

beforeEach(() => {
  const expiresAt = Date.now() / 1000 + 3600;
  sessionStorage.setItem('leaktrace.session', JSON.stringify({ token: 't', address, expiresAt }));
  vi.spyOn(api, 'myDatasets').mockResolvedValue([]);
  vi.spyOn(api, 'myLicenses').mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('a wallet with no records', () => {
  it.each([
    ['Owner', Owner, /This wallet has no datasets yet/],
    ['Partner', Partner, /This wallet has no licenses yet/],
  ])('is told on the %s page that only its own records show there', async (_, Page, empty) => {
    render(
      <SessionProvider>
        <Page />
      </SessionProvider>,
    );
    const text = (await screen.findByText(empty)).textContent;
    expect(text).toContain("This page shows only your wallet's records.");
    expect(text).toContain('GA7Q...VSGZ');
    const link = screen.getByRole('link', { name: 'Activity page' });
    expect(link.getAttribute('href')).toBe('/activity');
  });
});
