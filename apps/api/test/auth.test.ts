import { Keypair } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { AuthService, CHALLENGE_TTL_SECONDS, SESSION_TTL_SECONDS } from '../src/services/auth.js';
import { testConfig } from './helpers.js';

const SECRET = 'test-secret-'.repeat(4);
const ORIGIN = 'https://leaktrace.example';

function clock(start = 1_766_000_000) {
  let t = start;
  return { now: () => t, advance: (s: number) => (t += s) };
}

/** Signs in a keypair through the service, the way a wallet would. */
function signIn(auth: AuthService, kp: Keypair, encoding: 'base64' | 'hex' = 'base64') {
  const { challenge, message } = auth.createChallenge(kp.publicKey());
  const signature = Buffer.from(kp.signMessage(message)).toString(encoding);
  return auth.verifyChallenge(challenge, signature);
}

describe('AuthService', () => {
  it('signs in with a SEP-53 wallet signature in base64 or hex', () => {
    const t = clock();
    const auth = new AuthService(SECRET, ORIGIN, t.now);
    const kp = Keypair.random();
    const session = signIn(auth, kp);
    expect(session.address).toBe(kp.publicKey());
    expect(session.expiresAt).toBe(t.now() + SESSION_TTL_SECONDS);
    expect(auth.readSession(session.token)).toEqual({
      address: kp.publicKey(),
      expiresAt: session.expiresAt,
    });
    expect(signIn(auth, kp, 'hex').address).toBe(kp.publicKey());
  });

  it('shows the user what they sign, naming the website', () => {
    const kp = Keypair.random();
    const { message } = new AuthService(SECRET, ORIGIN).createChallenge(kp.publicKey());
    expect(message.split('\n')).toEqual([
      'leaktrace.example wants you to sign in to LeakTrace.',
      'Only sign this on https://leaktrace.example',
      `Address: ${kp.publicKey()}`,
      expect.stringMatching(/^Nonce: [0-9a-f]{32}$/),
      expect.stringMatching(/^Expires: \d{4}-\d{2}-\d{2}T/),
    ]);
  });

  it('does not accept a signature over a message for another website', () => {
    const kp = Keypair.random();
    const real = new AuthService(SECRET, ORIGIN);
    const { challenge, message } = real.createChallenge(kp.publicKey());
    const elsewhere = message.replaceAll('leaktrace.example', 'evil.example');
    const sig = Buffer.from(kp.signMessage(elsewhere)).toString('base64');
    expect(() => real.verifyChallenge(challenge, sig)).toThrow(/does not match/);
  });

  it('rejects a signature from another key', () => {
    const auth = new AuthService(SECRET, ORIGIN);
    const { challenge, message } = auth.createChallenge(Keypair.random().publicKey());
    const forged = Buffer.from(Keypair.random().signMessage(message)).toString('base64');
    expect(() => auth.verifyChallenge(challenge, forged)).toThrow(/does not match/);
    expect(() => auth.verifyChallenge(challenge, 'not a signature')).toThrow(/does not match/);
  });

  it('rejects expired, tampered or foreign challenges', () => {
    const t = clock();
    const auth = new AuthService(SECRET, ORIGIN, t.now);
    const kp = Keypair.random();
    const { challenge, message } = auth.createChallenge(kp.publicKey());
    const sig = Buffer.from(kp.signMessage(message)).toString('base64');

    const [body, mac] = challenge.split('.');
    const swapped = JSON.parse(Buffer.from(body!, 'base64url').toString());
    swapped.sub = Keypair.random().publicKey();
    const tampered = `${Buffer.from(JSON.stringify(swapped)).toString('base64url')}.${mac}`;
    expect(() => auth.verifyChallenge(tampered, sig)).toThrow(/invalid or has expired/);
    expect(() =>
      new AuthService('other-secret-'.repeat(3), ORIGIN, t.now).verifyChallenge(challenge, sig),
    ).toThrow(/invalid or has expired/);

    t.advance(CHALLENGE_TTL_SECONDS + 1);
    expect(() => auth.verifyChallenge(challenge, sig)).toThrow(/invalid or has expired/);
  });

  it('keeps challenges and sessions apart, and expires sessions', () => {
    const t = clock();
    const auth = new AuthService(SECRET, ORIGIN, t.now);
    const kp = Keypair.random();
    const { challenge } = auth.createChallenge(kp.publicKey());
    expect(auth.readSession(challenge)).toBeUndefined();
    const { token } = signIn(auth, kp);
    expect(() => auth.verifyChallenge(token, 'x')).toThrow(/invalid or has expired/);
    t.advance(SESSION_TTL_SECONDS + 1);
    expect(auth.readSession(token)).toBeUndefined();
    expect(auth.readSession('garbage')).toBeUndefined();
  });

  it('only accepts account addresses', () => {
    const auth = new AuthService(SECRET, ORIGIN);
    expect(() =>
      auth.createChallenge('CDDX6HACG5GD6A4UXFJ4UT26JEUQHNM2JM6WDEBXI3S2S5STGINPFW34'),
    ).toThrow(/not a Stellar account/);
  });
});

describe('auth routes', () => {
  const app = createApp({ config: testConfig(), log: () => {} });
  const post = (path: string, body: unknown) =>
    app.request(path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    });

  it('signs in over HTTP and opens /api/me', async () => {
    const kp = Keypair.random();
    const { challenge, message } = (await (
      await post('/api/auth/challenge', { address: kp.publicKey() })
    ).json()) as {
      challenge: string;
      message: string;
    };
    const signature = Buffer.from(kp.signMessage(message)).toString('base64');
    const res = await post('/api/auth/verify', { challenge, signature });
    expect(res.status).toBe(200);
    const { token } = (await res.json()) as { token: string };
    const me = await app.request('/api/me', { headers: { Authorization: `Bearer ${token}` } });
    expect(((await me.json()) as { address: string }).address).toBe(kp.publicKey());
  });

  it('answers bad input and missing sessions with clear errors', async () => {
    expect((await post('/api/auth/challenge', { address: 'nope' })).status).toBe(400);
    const bad = await app.request('/api/auth/challenge', { method: 'POST', body: 'not json' });
    expect(await bad.json()).toEqual({
      error: { code: 'invalid_json', message: 'Send a JSON object.' },
    });
    expect((await post('/api/auth/verify', { challenge: 1 })).status).toBe(400);
    const me = await app.request('/api/me');
    expect(me.status).toBe(401);
    expect(await me.json()).toEqual({
      error: { code: 'unauthorized', message: 'Sign in with your wallet first.' },
    });
  });
});
