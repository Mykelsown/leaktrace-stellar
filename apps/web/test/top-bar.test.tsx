// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TopBar } from '../src/components/TopBar';
import { SessionProvider } from '../src/lib/session';

const show = () =>
  render(
    <SessionProvider>
      <TopBar page="home" />
      <main>Page</main>
    </SessionProvider>,
  );
const button = () => screen.getByRole('button', { name: /(Open|Close) menu/ });
const isOpen = () => button().getAttribute('aria-expanded') === 'true';

beforeEach(() => {
  window.scrollTo = vi.fn();
  window.history.replaceState(null, '', '/');
});
afterEach(cleanup);

describe('the menu on small screens', () => {
  it('starts closed, and its button opens and closes it', () => {
    show();
    expect(isOpen()).toBe(false);
    fireEvent.click(button());
    expect(isOpen()).toBe(true);
    expect(document.getElementById(button().getAttribute('aria-controls')!)!.className).toBe(
      'menu open',
    );
    fireEvent.click(button());
    expect(isOpen()).toBe(false);
  });

  it('closes when a page is chosen, even the page already shown', () => {
    show();
    for (const name of ['Owner', 'Owner', 'LeakTrace']) {
      fireEvent.click(button());
      fireEvent.click(screen.getByRole('link', { name }));
      expect(isOpen()).toBe(false);
    }
    expect(window.location.pathname).toBe('/');
  });

  it('closes on Escape and gives the focus back to its button', () => {
    show();
    fireEvent.click(button());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(button());
  });

  it('closes on a tap outside and on the back button, but not on a tap inside', () => {
    show();
    fireEvent.click(button());
    fireEvent.pointerDown(screen.getByText('Testnet'));
    expect(isOpen()).toBe(true);
    fireEvent.pointerDown(screen.getByText('Page'));
    expect(isOpen()).toBe(false);
    fireEvent.click(button());
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(isOpen()).toBe(false);
  });
});
