import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type {
  CodeSent,
  ConfirmRequest,
  DeleteAccountRequest,
  LoginRequest,
  PasswordRequest,
  ResetConfirmRequest,
  ResetRequest,
  Session,
  SignupRequest,
  User,
} from '../../../shared/src/api.ts';
import { LIMITS } from '../../../shared/src/limits.ts';
import { dropCodes, liveRequest, makeCode, useCode } from '../codes.ts';
import { clearCookies, isKnownBrowser, refreshCookie, rememberBrowser, setCookies } from '../cookies.ts';
import { invitedBy } from '../boards.ts';
import { tx } from '../db.ts';
import type { Purpose } from '../codes.ts';
import { refuseFor, Refusal, signedIn } from '../http.ts';
import type { Ctx } from '../http.ts';
import { clearLoginWait, DAY, HOUR, loginWait, MINUTE, network, overLimit } from '../limits.ts';
import type { Limit, Who } from '../limits.ts';
import { accountDeleted, alreadySignedUp, passwordChanged, resetCode, signupCode } from '../mails.ts';
import { Busy, checkPassword, needsRehash, passwordProblem, refuseIfBusy } from '../passwords.ts';
import { endByRefresh, endSessions, refresh, startSession } from '../sessions.ts';
import type { Issued } from '../sessions.ts';
import { oneLine } from '../text.ts';
import { readEmail } from './common.ts';

/** Per network, over everything that checks a password or a code, or sends mail. */
const PER_NETWORK: Limit = { scope: 'network', max: 60, windowMs: 15 * MINUTE };
/** Per address and purpose, however many networks ask. */
const MAILS_PER_HOUR: Limit = { scope: 'mail-hour', max: 5, windowMs: HOUR };
const MAILS_PER_DAY: Limit = { scope: 'mail-day', max: 15, windowMs: DAY };
/** Per account: each change sends a mail and checks two passwords. */
const CHANGES_PER_DAY: Limit = { scope: 'password-change', max: 10, windowMs: DAY };

// The shapes only bound sizes; what a person can get wrong is refused below, saying what.
const email = { type: 'string', maxLength: LIMITS.email };
const password = { type: 'string', minLength: 1, maxLength: 1024 };
const name = { type: 'string', maxLength: LIMITS.name };
const id = { type: 'string', format: 'uuid' };
const code = { type: 'string', minLength: 1, maxLength: 20 };
const body = (properties: Record<string, object>) => ({
  schema: { body: { type: 'object', properties, required: Object.keys(properties) } },
});

const badCode = () => new Refusal(400, 'bad_code', 'Wrong or expired code');

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
}

export function authRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db, config, live } = ctx;
  const { secret } = config;
  /** Spent on an address without an account, so that takes as long as one with. */
  const nobody = ctx.hash(randomUUID());

  const userByEmail = (address: string) =>
    db.prepare('SELECT id, email, name, password_hash FROM users WHERE email = ?').get(address) as UserRow | undefined;

  function limitNetwork(req: FastifyRequest): void {
    refuseFor(overLimit(db, secret, PER_NETWORK, network(req.ip), ctx.now()));
  }

  function limitMail(purpose: Purpose, address: string): void {
    for (const limit of [MAILS_PER_HOUR, MAILS_PER_DAY]) {
      refuseFor(overLimit(db, secret, limit, `${purpose}|${address}`, ctx.now()));
    }
  }

  function refuseWeak(value: string, address: string): void {
    const problem = passwordProblem(value, address);
    if (problem) throw new Refusal(400, 'weak_password', problem);
  }

  function signIn(reply: FastifyReply, issued: Issued): Session {
    setCookies(reply, issued.refreshToken);
    rememberBrowser(reply, secret, issued.session.user.email, ctx.now());
    return issued.session;
  }

  function refuseIfClosed(): void {
    if (!config.signup) throw new Refusal(403, 'signup_closed', 'Sign-up is closed');
  }

  app.post<{ Body: SignupRequest }>(
    '/api/auth/signup',
    body({ email, password, name }),
    async (req, reply): Promise<CodeSent> => {
      refuseIfClosed();
      const address = readEmail(req.body.email);
      refuseWeak(req.body.password, address);
      const fullName = oneLine(req.body.name);
      if (!fullName) throw new Refusal(400, 'bad_name', 'Enter your name');
      limitNetwork(req);
      refuseIfBusy();
      limitMail('signup', address);
      const passwordHash = await ctx.hash(req.body.password);
      const request = { purpose: 'signup', email: address, name: fullName, passwordHash } as const;
      const made = makeCode(db, secret, request, ctx.now());
      // Same answer either way; only the mail differs, and only its owner reads that.
      ctx.mail(address, userByEmail(address) ? alreadySignedUp(config.origin) : signupCode(made.code));
      reply.code(202);
      return { id: made.id };
    },
  );

  app.post<{ Body: ConfirmRequest }>('/api/auth/confirm', body({ id, code }), async (req, reply): Promise<Session> => {
    // Also for a code that was mailed before it closed.
    refuseIfClosed();
    limitNetwork(req);
    const now = ctx.now();
    const issued = tx(db, () => {
      const used = useCode(db, secret, 'signup', req.body.id, req.body.code, now);
      if (!used?.name || !used.passwordHash || userByEmail(used.email)) return null;
      const user: User = { id: randomUUID(), email: used.email, name: used.name };
      db.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(
        user.id,
        user.email,
        user.name,
        used.passwordHash,
        now,
      );
      return startSession(db, secret, user, now);
    });
    if (!issued) throw badCode();
    return signIn(reply, issued);
  });

  app.post<{ Body: LoginRequest }>(
    '/api/auth/login',
    body({ email, password }),
    async (req, reply): Promise<Session> => {
      const address = readEmail(req.body.email);
      limitNetwork(req);
      const row = userByEmail(address);
      const stored = row?.password_hash ?? (await nobody);
      const kind = isKnownBrowser(req, secret, address, ctx.now()) ? 'known' : 'address';
      const who: Who = { kind, id: address };
      // No await from here to the check, so a burst can't slip past the count.
      refuseIfBusy();
      refuseFor(loginWait(db, secret, who, ctx.now()));
      const right = await checkPassword(req.body.password, stored);
      if (!row || !right) throw new Refusal(401, 'bad_login', 'Wrong email or password');
      const stronger = needsRehash(row.password_hash)
        ? await ctx.hash(req.body.password).catch((err: unknown) => {
            // The next log in can do it.
            if (err instanceof Busy) return row.password_hash;
            throw err;
          })
        : row.password_hash;
      const issued = tx(db, () => {
        // Only if the password is still the one checked: it may have been changed meanwhile.
        const kept = db
          .prepare('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?')
          .run(stronger, row.id, row.password_hash);
        if (kept.changes === 0) return null;
        clearLoginWait(db, secret, who);
        return startSession(db, secret, { id: row.id, email: row.email, name: row.name }, ctx.now());
      });
      if (!issued) throw new Refusal(401, 'bad_login', 'Wrong email or password');
      return signIn(reply, issued);
    },
  );

  app.post('/api/auth/refresh', async (req, reply): Promise<Session> => {
    const token = refreshCookie(req);
    const result = token ? refresh(db, secret, token, ctx.now()) : null;
    if (result?.ok) {
      setCookies(reply, result.issued.refreshToken);
      return result.issued.session;
    }
    if (result?.reused) {
      req.log.warn('a used refresh token came back: its session is ended');
      live.sweep();
    }
    clearCookies(reply);
    throw new Refusal(401, 'signed_out', 'Log in again');
  });

  // Works without an access token, which may have expired, and says yes when already logged out.
  app.post('/api/auth/logout', async (req, reply) => {
    const token = refreshCookie(req);
    if (token) endByRefresh(db, secret, token, ctx.now());
    live.sweep();
    clearCookies(reply);
    return reply.code(204).send();
  });

  app.post('/api/auth/logout-all', async (req, reply) => {
    endSessions(db, signedIn(ctx, req).user.id, ctx.now());
    live.sweep();
    clearCookies(reply);
    return reply.code(204).send();
  });

  app.post<{ Body: ResetRequest }>(
    '/api/auth/reset/request',
    body({ email }),
    async (req, reply): Promise<CodeSent> => {
      const address = readEmail(req.body.email);
      limitNetwork(req);
      limitMail('reset', address);
      const made = makeCode(db, secret, { purpose: 'reset', email: address }, ctx.now());
      if (userByEmail(address)) ctx.mail(address, resetCode(made.code));
      reply.code(202);
      return { id: made.id };
    },
  );

  app.post<{ Body: ResetConfirmRequest }>(
    '/api/auth/reset/confirm',
    body({ id, code, password }),
    async (req, reply): Promise<Session> => {
      limitNetwork(req);
      // First: a made-up id must not cost a password hash.
      const address = liveRequest(db, 'reset', req.body.id, ctx.now());
      if (!address) throw badCode();
      refuseWeak(req.body.password, address);
      const passwordHash = await ctx.hash(req.body.password);
      const now = ctx.now();
      const issued = tx(db, () => {
        const used = useCode(db, secret, 'reset', req.body.id, req.body.code, now);
        const user = used && userByEmail(used.email);
        if (!user) return null;
        db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, user.id);
        endSessions(db, user.id, now);
        clearLoginWait(db, secret, { kind: 'address', id: user.email });
        clearLoginWait(db, secret, { kind: 'known', id: user.email });
        return startSession(db, secret, { id: user.id, email: user.email, name: user.name }, now);
      });
      if (!issued) throw badCode();
      live.sweep();
      ctx.mail(issued.session.user.email, passwordChanged(config.origin));
      return signIn(reply, issued);
    },
  );

  const wrongPassword = () => new Refusal(400, 'wrong_password', 'Wrong password');

  /** For what a stolen session alone must not do. */
  async function askPassword(user: User, sessionId: string, given: string): Promise<UserRow> {
    // Counted for this session: it bounds a thief's guesses, and a stranger's wrong log-ins don't count.
    const who: Who = { kind: 'session', id: sessionId };
    refuseIfBusy();
    refuseFor(loginWait(db, secret, who, ctx.now()));
    const row = userByEmail(user.email);
    if (!row || !(await checkPassword(given, row.password_hash))) throw wrongPassword();
    clearLoginWait(db, secret, who);
    return row;
  }

  app.post<{ Body: PasswordRequest }>(
    '/api/account/password',
    body({ current: password, password }),
    async (req, reply) => {
      const { user, sessionId } = signedIn(ctx, req);
      limitNetwork(req);
      refuseWeak(req.body.password, user.email);
      const row = await askPassword(user, sessionId, req.body.current);
      refuseIfBusy();
      refuseFor(overLimit(db, secret, CHANGES_PER_DAY, user.id, ctx.now()));
      const passwordHash = await ctx.hash(req.body.password);
      const changed = tx(db, () => {
        const done = db
          .prepare('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?')
          .run(passwordHash, user.id, row.password_hash);
        if (done.changes === 0) return false;
        endSessions(db, user.id, ctx.now(), sessionId);
        // A reset code someone else has read must not undo this.
        dropCodes(db, 'reset', user.email);
        return true;
      });
      if (!changed) throw wrongPassword();
      live.sweep();
      ctx.mail(user.email, passwordChanged(config.origin));
      return reply.code(204).send();
    },
  );

  app.post<{ Body: DeleteAccountRequest }>('/api/account/delete', body({ current: password }), async (req, reply) => {
    const { user, sessionId } = signedIn(ctx, req);
    limitNetwork(req);
    const row = await askPassword(user, sessionId, req.body.current);
    const { boards, invitees } = tx(db, () => {
      const invitees = invitedBy(db, user.id);
      // Changed while this one was being checked.
      if (userByEmail(user.email)?.password_hash !== row.password_hash) throw wrongPassword();
      const others = 'SELECT 1 FROM board_members o WHERE o.board_id = m.board_id AND o.user_id <> m.user_id';
      const stuck = db
        .prepare(
          `SELECT b.title FROM board_members m JOIN boards b ON b.id = m.board_id
             WHERE m.user_id = ? AND m.role = 'owner' AND EXISTS (${others})
               AND NOT EXISTS (${others} AND o.role = 'owner') ORDER BY b.created_at LIMIT 1`,
        )
        .get(user.id) as { title: string } | undefined;
      if (stuck) {
        throw new Refusal(
          409,
          'sole_owner',
          `You’re the only owner of “${stuck.title}”. Make someone else an owner, or delete the board.`,
        );
      }
      db.prepare(
        `DELETE FROM boards WHERE id IN
             (SELECT m.board_id FROM board_members m WHERE m.user_id = ? AND NOT EXISTS (${others}))`,
      ).run(user.id);
      for (const purpose of ['signup', 'reset'] as const) dropCodes(db, purpose, user.email);
      for (const kind of ['address', 'known'] as const) clearLoginWait(db, secret, { kind, id: user.email });
      db.prepare('DELETE FROM invites WHERE email = ?').run(user.email);
      const theirs = db.prepare('SELECT board_id AS id FROM board_members WHERE user_id = ?').all(user.id);
      db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
      return { boards: theirs as { id: string }[], invitees };
    });
    live.sweep();
    for (const board of boards) live.tell(reply, board.id, 'head');
    live.tellPeople(invitees);
    clearCookies(reply);
    ctx.mail(user.email, accountDeleted);
    return reply.code(204).send();
  });
}
