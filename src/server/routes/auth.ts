import crypto from 'node:crypto';
import type { Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';

export const AUTH_SESSION_COOKIE = 'df_session';
export const AUTH_SESSION_MAX_AGE_SECONDS = 2592000;
const AUTH_SESSION_HMAC_INPUT = 'dreamforge-session-v1';
const MAX_CONSECUTIVE_FAILURES = 10;
const LOCKOUT_MS = 60_000;
const MAX_TRACKED_CLIENTS = 512;

export interface AuthRouteDeps {
  app: Hono;
  accessToken: string;
  formatZodIssues: (error: z.ZodError) => Array<{ path: string; message: string }>;
}

interface FailureState {
  count: number;
  lockedUntil: number;
}

export function deriveAuthSessionFingerprint(accessToken: string): string {
  return crypto
    .createHmac('sha256', accessToken)
    .update(AUTH_SESSION_HMAC_INPUT)
    .digest('hex');
}

function timingSafeEqualString(got: string, expected: string): boolean {
  const gotBuf = Buffer.from(got, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (gotBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(gotBuf, expectedBuf);
}

export function hasValidAuthBearer(c: Context, accessToken: string): boolean {
  if (!accessToken) return false;
  const header = c.req.header('authorization') || '';
  const match = /^\s*Bearer\s+(.+)$/i.exec(header);
  if (!match) return false;
  const candidate = match[1].trim();
  if (!candidate) return false;
  return timingSafeEqualString(candidate, accessToken);
}

export function hasValidAuthCookie(c: Context, accessToken: string): boolean {
  if (!accessToken) return false;
  const cookie = getCookie(c, AUTH_SESSION_COOKIE);
  if (!cookie) return false;
  return timingSafeEqualString(cookie, deriveAuthSessionFingerprint(accessToken));
}

export function isRequestAuthenticated(c: Context, accessToken: string): boolean {
  if (!accessToken) return true;
  return hasValidAuthCookie(c, accessToken) || hasValidAuthBearer(c, accessToken);
}

export function isHttpsRequest(c: Context): boolean {
  try {
    if (new URL(c.req.url).protocol === 'https:') return true;
  } catch {
    // ignore malformed URL and fall through to proxy header
  }
  const forwardedProto = c.req
    .header('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase();
  return forwardedProto === 'https';
}

function clientRateLimitKey(c: Context): string {
  const forwardedFor = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
  if (forwardedFor) return forwardedFor;
  const realIp = c.req.header('x-real-ip')?.trim();
  if (realIp) return realIp;
  const socketIp = (
    c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined
  )?.incoming?.socket?.remoteAddress?.trim();
  return socketIp || 'local';
}

export function registerAuthRoutes(deps: AuthRouteDeps): void {
  const { app, accessToken, formatZodIssues } = deps;
  const failureByClient = new Map<string, FailureState>();
  const rememberFailure = (key: string, count: number, lockedUntil: number): void => {
    if (!failureByClient.has(key) && failureByClient.size >= MAX_TRACKED_CLIENTS) {
      const oldestKey = failureByClient.keys().next().value;
      if (typeof oldestKey === 'string') failureByClient.delete(oldestKey);
    }
    failureByClient.set(key, { count, lockedUntil });
  };
  const loginBodySchema = z
    .object({
      token: z.string().min(1),
    })
    .strict();

  app.get('/api/auth/session', (c) => {
    c.header('cache-control', 'no-store');
    if (!accessToken) {
      return c.json({ authRequired: false, authenticated: true });
    }
    return c.json({
      authRequired: true,
      authenticated: isRequestAuthenticated(c, accessToken),
    });
  });

  app.post('/api/auth/session', async (c) => {
    c.header('cache-control', 'no-store');
    if (!accessToken) {
      return c.json({ ok: true, authRequired: false, authenticated: true });
    }

    const now = Date.now();
    const clientKey = clientRateLimitKey(c);
    const existing = failureByClient.get(clientKey);
    if (existing && existing.lockedUntil > 0 && existing.lockedUntil <= now) {
      failureByClient.delete(clientKey);
    }
    const locked = failureByClient.get(clientKey);
    if (locked && locked.lockedUntil > now) {
      const retryAfterSeconds = Math.max(1, Math.ceil((locked.lockedUntil - now) / 1000));
      c.header('retry-after', String(retryAfterSeconds));
      return c.json(
        {
          error: `口令连续错误次数过多，请在 ${retryAfterSeconds} 秒后重试`,
          code: 'TOO_MANY_ATTEMPTS',
          retryAfterSeconds,
        },
        429,
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch (err) {
      if (err instanceof SyntaxError) {
        return c.json({ error: '请求体不是合法的 JSON 格式' }, 400);
      }
      throw err;
    }
    const parsed = loginBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: '请求体必须包含非空字符串 token',
          issues: formatZodIssues(parsed.error),
        },
        400,
      );
    }

    if (!timingSafeEqualString(parsed.data.token, accessToken)) {
      const current = failureByClient.get(clientKey) ?? { count: 0, lockedUntil: 0 };
      const nextCount = current.count + 1;
      if (nextCount >= MAX_CONSECUTIVE_FAILURES) {
        const lockedUntil = now + LOCKOUT_MS;
        rememberFailure(clientKey, nextCount, lockedUntil);
        const retryAfterSeconds = Math.ceil(LOCKOUT_MS / 1000);
        c.header('retry-after', String(retryAfterSeconds));
        return c.json(
          {
            error: '访问口令连续错误次数过多，请 60 秒后再试',
            code: 'TOO_MANY_ATTEMPTS',
            retryAfterSeconds,
          },
          429,
        );
      }
      rememberFailure(clientKey, nextCount, 0);
      return c.json({ error: '访问口令不正确', code: 'INVALID_ACCESS_TOKEN' }, 401);
    }

    failureByClient.delete(clientKey);
    setCookie(c, AUTH_SESSION_COOKIE, deriveAuthSessionFingerprint(accessToken), {
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: AUTH_SESSION_MAX_AGE_SECONDS,
      ...(isHttpsRequest(c) ? { secure: true } : {}),
    });
    return c.json({ ok: true, authRequired: true, authenticated: true });
  });

  app.delete('/api/auth/session', (c) => {
    c.header('cache-control', 'no-store');
    deleteCookie(c, AUTH_SESSION_COOKIE, {
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
      ...(isHttpsRequest(c) ? { secure: true } : {}),
    });
    return c.json({ ok: true });
  });
}
