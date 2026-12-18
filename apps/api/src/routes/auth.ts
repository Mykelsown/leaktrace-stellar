import { Hono, type MiddlewareHandler } from 'hono';
import { badRequest, unauthorized } from '../errors.js';
import type { AuthService, Session } from '../services/auth.js';

export type AuthEnv = { Variables: { session: Session } };

/** Requires a valid `Authorization: Bearer <token>` header and exposes the session. */
export function requireSession(auth: AuthService): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const header = c.req.header('Authorization') ?? '';
    const token = /^Bearer (\S+)$/.exec(header)?.[1];
    const session = token ? auth.readSession(token) : undefined;
    if (!session) throw unauthorized();
    c.set('session', session);
    await next();
  };
}

async function jsonBody(c: {
  req: { json: () => Promise<unknown> };
}): Promise<Record<string, unknown>> {
  try {
    const body = await c.req.json();
    if (body && typeof body === 'object') return body as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw badRequest('invalid_json', 'Send a JSON object.');
}

export function authRoutes(auth: AuthService): Hono {
  const app = new Hono();

  app.post('/challenge', async (c) => {
    const { address } = await jsonBody(c);
    if (typeof address !== 'string')
      throw badRequest('invalid_address', 'Send your wallet address.');
    return c.json(auth.createChallenge(address.trim()));
  });

  app.post('/verify', async (c) => {
    const { challenge, signature } = await jsonBody(c);
    if (typeof challenge !== 'string' || typeof signature !== 'string') {
      throw badRequest('invalid_request', 'Send the challenge and the wallet signature.');
    }
    return c.json(auth.verifyChallenge(challenge, signature.trim()));
  });

  return app;
}
