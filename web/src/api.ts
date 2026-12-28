import type { ApiError, Profile, Session, User } from '../../shared/src/api.ts';
import { SEQ_HEADER } from '../../shared/src/live.ts';
import { CallError } from './call-error.ts';
import type { Method } from './call-error.ts';
import { strings } from './strings.ts';

const CSRF_COOKIE = '__Host-boardom_csrf';

function csrf(): string {
  const pair = document.cookie.split('; ').find((c) => c.startsWith(`${CSRF_COOKIE}=`));
  return pair?.slice(CSRF_COOKIE.length + 1) ?? '';
}

/** Told the `seq` of a change on a board, before its answer is given. See live.ts. */
type OnSeq = (seq: number) => void;

async function send<T>(
  method: Method,
  path: string,
  body?: object | Blob,
  accessToken?: string,
  onSeq?: OnSeq,
): Promise<T> {
  let res: Response;
  const file = body instanceof Blob;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: {
        ...(body && { 'content-type': file ? body.type : 'application/json' }),
        ...(method !== 'GET' && { 'x-csrf-token': csrf() }),
        ...(accessToken && { authorization: `Bearer ${accessToken}` }),
      },
      ...(body && { body: file ? body : JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new CallError('offline', strings.offline);
  }
  const seq = Number(res.headers.get(SEQ_HEADER));
  if (res.ok && seq) onSeq?.(seq);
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

/** Counts the times the person was read or changed: only the newest is used. */
let reads = 0;

/** What this person has just changed about themselves. Someone else may have logged in meanwhile. */
export function changeUser(id: string, what: Partial<Profile>): void {
  // What is being read may be from before this.
  reads++;
  if (session?.user.id === id) setSession({ ...session, user: { ...session.user, ...what } });
}

/** Reads them again: they may have changed something in another tab or on another device. Null when it can't. */
export async function readUser(id: string): Promise<User | null> {
  const mine = ++reads;
  // When it can't be read, what is on the page stays.
  const user = await call<User>('GET', 'account', undefined, id).catch(() => null);
  if (user && mine === reads) changeUser(id, user);
  return user;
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

/** `refused` as above. */
export const openSession = (refused?: string) => renew(refused);

/** A request as the signed-in person, or as `asked` when it is about something done earlier. */
export async function call<T = undefined>(
  method: Method,
  path: string,
  body?: object | Blob,
  asked = userId(),
  onSeq?: OnSeq,
): Promise<T> {
  /** Someone else may have logged in on another tab: what one person did is never sent as another. */
  const same = (now: Session | null) => (now?.user.id === asked ? now : null);
  const first = same(await renew());
  if (!first) throw new CallError('signed_out', strings.unexpected);
  try {
    return await send<T>(method, path, body, first.accessToken, onSeq);
  } catch (err) {
    if (!(err instanceof CallError) || err.code !== 'signed_out') throw err;
    // Refused before it did anything, so it is safe to send again. Only a refused refresh logs out.
    const second = same(await renew(first.accessToken));
    if (!second) throw err;
    return send<T>(method, path, body, second.accessToken, onSeq);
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
