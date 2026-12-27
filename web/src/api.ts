import type { ApiError, Session } from '../../shared/src/api.ts';
import { strings } from './strings.ts';

/** A refusal from the server, or `offline` when it couldn't be reached. */
export class CallError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const CSRF_COOKIE = '__Host-boardom_csrf';

function csrf(): string {
  const pair = document.cookie.split('; ').find((c) => c.startsWith(`${CSRF_COOKIE}=`));
  return pair?.slice(CSRF_COOKIE.length + 1) ?? '';
}

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

async function send<T>(method: Method, path: string, body?: object, accessToken?: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: {
        ...(body && { 'content-type': 'application/json' }),
        ...(method !== 'GET' && { 'x-csrf-token': csrf() }),
        ...(accessToken && { authorization: `Bearer ${accessToken}` }),
      },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new CallError('offline', strings.offline);
  }
  if (res.status === 204) return undefined as T;
  const answer: unknown = await res.json().catch(() => null);
  if (res.ok && answer !== null) return answer as T;
  const refusal = answer as Partial<ApiError> | null;
  throw new CallError(refusal?.error ?? 'unexpected', refusal?.message ?? strings.unexpected);
}

export const get = <T>(path: string) => send<T>('GET', path);
export const post = <T>(path: string, body?: object) => send<T>('POST', path, body);

// The access token lives only here, in memory. After a reload the refresh cookie gets a new one.
let session: Session | null = null;
const watchers = new Set<() => void>();

export const currentSession = () => session;

export function watchSession(changed: () => void): () => void {
  watchers.add(changed);
  return () => watchers.delete(changed);
}

const userId = () => session?.user.id ?? null;

export function setSession(next: Session | null, tell = true): void {
  const before = userId();
  session = next;
  for (const changed of watchers) changed();
  if (tell && userId() !== before) tabs.postMessage(userId());
}

/** Tells the other tabs who is logged in now, by id, so none keeps showing someone who has left. */
const tabs = new BroadcastChannel('boardom-session');
tabs.onmessage = ({ data }: MessageEvent<string | null>) => {
  if (data === userId()) return;
  // The shared cookie says who it is. When that can't be asked, show nobody; the other tabs may know better.
  renew(session?.accessToken).catch(() => {
    setSession(null, false);
  });
};

/** Renewed this long before it runs out, so a request on its way doesn't arrive too late. */
const EARLY_MS = 60_000;

/**
 * Gets a new access token from the refresh cookie. All tabs share the cookie and each value works
 * once, so they take turns. Null when logged out; throws when the server can't be reached, which
 * says nothing about being logged out. `refused` is a token the server has just turned down: this
 * device's clock may be wrong about how long it lasts.
 */
async function renew(refused?: string): Promise<Session | null> {
  return navigator.locks.request('boardom-refresh', async () => {
    const lasts = session && session.expiresAt - Date.now() > EARLY_MS;
    if (lasts && session?.accessToken !== refused) return session;
    if (!csrf()) {
      setSession(null);
      return null;
    }
    try {
      setSession(await post<Session>('auth/refresh'));
    } catch (err) {
      if (!(err instanceof CallError) || err.code !== 'signed_out') throw err;
      setSession(null);
    }
    return session;
  });
}

export const openSession = () => renew();

/** A request as the signed-in person, or as `asked` when it is about something done earlier. */
export async function call<T = undefined>(method: Method, path: string, body?: object, asked = userId()): Promise<T> {
  /** Someone else may have logged in on another tab: what one person did is never sent as another. */
  const same = (now: Session | null) => (now?.user.id === asked ? now : null);
  const first = same(await renew());
  if (!first) throw new CallError('signed_out', strings.unexpected);
  try {
    return await send<T>(method, path, body, first.accessToken);
  } catch (err) {
    if (!(err instanceof CallError) || err.code !== 'signed_out') throw err;
    // Refused before it did anything, so it is safe to send again. Only a refused refresh logs out.
    const second = same(await renew(first.accessToken));
    if (!second) throw err;
    return send<T>(method, path, body, second.accessToken);
  }
}

/** For a request that uses up a code: when the answer is lost, it may still have worked. */
export async function postOnce<T>(path: string, body: object): Promise<T> {
  try {
    return await post<T>(path, body);
  } catch (err) {
    if (err instanceof CallError && err.code === 'offline') throw new CallError('offline', strings.maybeDone);
    throw err;
  }
}

export async function logOut(everywhere: boolean): Promise<void> {
  if (everywhere) await call('POST', 'auth/logout-all');
  else await post('auth/logout');
  setSession(null);
}
