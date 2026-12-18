/**
 * Wallet sign-in. Owners and partners prove which Stellar address they control by signing
 * a one-off challenge with their wallet (SEP-53 signed message). No passwords, and the
 * service never sees a key.
 *
 * Challenges and sessions are HMAC-signed tokens, so no server-side state is needed (the
 * hosted API is serverless). Each kind uses its own derived key, so a challenge can never
 * be used as a session or the other way round.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { badRequest, unauthorized } from '../errors.js';

export const CHALLENGE_TTL_SECONDS = 5 * 60;
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

interface Payload {
  sub: string;
  exp: number;
  nonce?: string;
}

export interface Session {
  address: string;
  expiresAt: number;
}

const b64url = (data: Buffer | string) => Buffer.from(data).toString('base64url');

export class AuthService {
  private readonly challengeKey: Buffer;
  private readonly sessionKey: Buffer;

  constructor(
    secret: string,
    /** The web app's origin, named in the message the wallet shows. */
    private readonly origin: string,
    private readonly now: () => number = () => Math.floor(Date.now() / 1000),
  ) {
    this.challengeKey = createHmac('sha256', secret).update('leaktrace challenge v1').digest();
    this.sessionKey = createHmac('sha256', secret).update('leaktrace session v1').digest();
  }

  private sign(key: Buffer, payload: Payload): string {
    const body = b64url(JSON.stringify(payload));
    return `${body}.${createHmac('sha256', key).update(body).digest('base64url')}`;
  }

  private read(key: Buffer, token: string): Payload | undefined {
    const [body, mac, extra] = token.split('.');
    if (!body || !mac || extra !== undefined) return undefined;
    const expected = createHmac('sha256', key).update(body).digest();
    const given = Buffer.from(mac, 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
    try {
      const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Payload;
      if (typeof payload.sub !== 'string' || typeof payload.exp !== 'number') return undefined;
      return payload.exp > this.now() ? payload : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * The exact text the wallet signs, rebuilt from the challenge (never taken from the
   * client). It names the website so a signature asked for anywhere else is recognisable
   * as a phishing attempt, as in Sign-In with Ethereum.
   */
  message(payload: Payload): string {
    return [
      `${new URL(this.origin).host} wants you to sign in to LeakTrace.`,
      `Only sign this on ${this.origin}`,
      `Address: ${payload.sub}`,
      `Nonce: ${payload.nonce}`,
      `Expires: ${new Date(payload.exp * 1000).toISOString()}`,
    ].join('\n');
  }

  createChallenge(address: string): { challenge: string; message: string; expiresAt: number } {
    if (!StrKey.isValidEd25519PublicKey(address)) {
      throw badRequest('invalid_address', 'That is not a Stellar account address (G...).');
    }
    const payload: Payload = {
      sub: address,
      exp: this.now() + CHALLENGE_TTL_SECONDS,
      nonce: randomBytes(16).toString('hex'),
    };
    return {
      challenge: this.sign(this.challengeKey, payload),
      message: this.message(payload),
      expiresAt: payload.exp,
    };
  }

  /** Checks the wallet's signature over the challenge and opens a session. */
  verifyChallenge(challenge: string, signature: string): { token: string } & Session {
    const payload = this.read(this.challengeKey, challenge);
    if (!payload?.nonce) {
      throw unauthorized('This sign-in request is invalid or has expired. Please try again.');
    }
    const raw = /^[0-9a-fA-F]{128}$/.test(signature)
      ? Buffer.from(signature, 'hex')
      : Buffer.from(signature, 'base64');
    let valid = false;
    if (raw.length === 64) {
      try {
        valid = Keypair.fromPublicKey(payload.sub).verifyMessage(this.message(payload), raw);
      } catch {
        valid = false;
      }
    }
    if (!valid) throw unauthorized('The wallet signature does not match this address.');
    const session: Payload = { sub: payload.sub, exp: this.now() + SESSION_TTL_SECONDS };
    return {
      token: this.sign(this.sessionKey, session),
      address: session.sub,
      expiresAt: session.exp,
    };
  }

  /** The session behind a bearer token, if it is valid and current. */
  readSession(token: string): Session | undefined {
    const payload = this.read(this.sessionKey, token);
    return payload && { address: payload.sub, expiresAt: payload.exp };
  }
}
