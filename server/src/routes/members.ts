import type { FastifyInstance } from 'fastify';
import type {
  BoardSummary,
  InviteList,
  InviteRequest,
  Member,
  Members,
  PendingInvite,
  Role,
  RoleChange,
} from '../../../shared/src/api.ts';
import { LIMITS } from '../../../shared/src/limits.ts';
import { access, invitedBy, roleOn, notFound } from '../boards.ts';
import { tx } from '../db.ts';
import { refuseFor, Refusal, signedIn } from '../http.ts';
import type { Ctx } from '../http.ts';
import { notify } from '../notices.ts';
import { DAY, HOUR, overLimit } from '../limits.ts';
import type { Limit } from '../limits.ts';
import { asSeen, PERSON } from '../views.ts';
import { byId, countersOn, done, full, object, params, readEmail, taken, uuid } from './common.ts';
import type { ById } from './common.ts';

const INVITE_LASTS_MS = 14 * DAY;
/** Per person. An invite puts a board's title before someone who didn't ask for it. */
const INVITES: Limit = { scope: 'invites', max: 20, windowMs: HOUR };

const role = { type: 'string', enum: ['owner', 'editor', 'viewer'] satisfies Role[] };
const invited = { type: 'string', enum: ['editor', 'viewer'] satisfies InviteRequest['role'][] };
const email = { type: 'string', maxLength: LIMITS.email };
const memberParams = object({ id: uuid, userId: uuid });

interface OfMember {
  Params: { id: string; userId: string };
}

export function memberRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { db, live } = ctx;
  const { count } = countersOn(ctx);

  const noInvite = () => new Refusal(404, 'not_found', 'This invite no longer works');
  const onBoard = () => new Refusal(409, 'already_member', 'Already on this board');
  const lastOwner = () => new Refusal(409, 'last_owner', 'A board needs an owner. Make someone else an owner first.');
  const owners = (boardId: string) =>
    count("SELECT count(*) AS n FROM board_members WHERE board_id = ? AND role = 'owner'", boardId);
  /** Someone who is no longer an owner must not let people in with an invite sent before. Returns who had one. */
  function dropInvitesBy(boardId: string, userId: string): string[] {
    const people = invitedBy(db, userId, boardId);
    db.prepare('DELETE FROM invites WHERE board_id = ? AND inviter_id = ? AND accepted = 0').run(boardId, userId);
    return people;
  }

  /** Their Boards page shows it, if they have an account. */
  function tellInvited(address: string): void {
    const row = db.prepare('SELECT id FROM users WHERE email = ?').get(address) as { id: string } | undefined;
    if (row) live.tellPeople([row.id]);
  }

  app.get<ById>('/api/boards/:id/members', byId, (req): Members => {
    const { boardId, role: own } = access(ctx, req, 'board', req.params.id, 'viewer');
    // Addresses are for whoever invites; the others see names.
    const email = own === 'owner' ? ', u.email' : '';
    const rows = db
      .prepare(
        `SELECT ${PERSON}${email}, m.role FROM board_members m JOIN users u ON u.id = m.user_id
         WHERE m.board_id = ? ORDER BY u.name COLLATE NOCASE, u.id`,
      )
      .all(boardId) as unknown as Member[];
    const members = rows.map(asSeen(live.isHere));
    if (own !== 'owner') return { members, invites: [] };
    const invites = db
      .prepare(
        'SELECT id, email, role FROM invites WHERE board_id = ? AND expires_at > ? AND accepted = 0 ORDER BY created_at, id',
      )
      .all(boardId, ctx.now()) as unknown as PendingInvite[];
    return { members, invites };
  });

  app.patch<OfMember & { Body: RoleChange }>(
    '/api/boards/:id/members/:userId',
    { schema: { params: memberParams, body: object({ role }) } },
    (req, reply) => {
      const { boardId, userId: by } = access(ctx, req, 'board', req.params.id, 'owner');
      const { userId } = req.params;
      const wanted = req.body.role;
      const invitees = tx(db, () => {
        let dropped: string[] = [];
        const old = roleOn(db, boardId, userId);
        if (!old) throw notFound();
        if (old === 'owner' && wanted !== 'owner') {
          if (owners(boardId) === 1) throw lastOwner();
          dropped = dropInvitesBy(boardId, userId);
        }
        db.prepare('UPDATE board_members SET role = ? WHERE board_id = ? AND user_id = ?').run(wanted, boardId, userId);
        if (old !== wanted) notify(db, ctx.now(), { kind: 'role', to: userId, by, boardId });
        return dropped;
      });
      live.tell(reply, boardId, 'head');
      live.tellPeople([userId, ...invitees]);
      return done(reply);
    },
  );

  /** Everyone may remove themselves: that is how to leave. */
  app.delete<OfMember>('/api/boards/:id/members/:userId', { schema: { params: memberParams } }, (req, reply) => {
    const { userId } = req.params;
    const by = signedIn(ctx, req).user.id;
    const isSelf = by === userId;
    const { boardId } = access(ctx, req, 'board', req.params.id, isSelf ? 'viewer' : 'owner');
    const invitees = tx(db, () => {
      const old = roleOn(db, boardId, userId);
      if (!old) throw notFound();
      if (old === 'owner' && owners(boardId) === 1) throw lastOwner();
      const dropped = dropInvitesBy(boardId, userId);
      db.prepare('DELETE FROM board_members WHERE board_id = ? AND user_id = ?').run(boardId, userId);
      // Nor may an invite they used let them back in.
      db.prepare('DELETE FROM invites WHERE board_id = ? AND email = (SELECT email FROM users WHERE id = ?)').run(
        boardId,
        userId,
      );
      db.prepare(
        `DELETE FROM card_assignees WHERE user_id = ? AND card_id IN
           (SELECT c.id FROM cards c JOIN lists l ON l.id = c.list_id WHERE l.board_id = ?)`,
      ).run(userId, boardId);
      // Older news is about cards they can't open any more.
      db.prepare('DELETE FROM notices WHERE user_id = ? AND board_id = ?').run(userId, boardId);
      notify(db, ctx.now(), { kind: 'removed', to: userId, by, boardId });
      return dropped;
    });
    live.tell(reply, boardId, 'head');
    live.tellPeople([userId, ...invitees]);
    return done(reply);
  });

  /** The answer is the same whether or not the address has an account. */
  app.post<ById & { Body: InviteRequest }>(
    '/api/boards/:id/invites',
    { schema: { params, body: object({ id: uuid, email, role: invited }) } },
    (req, reply): PendingInvite => {
      const { boardId, userId } = access(ctx, req, 'board', req.params.id, 'owner');
      const { id, role: wanted } = req.body;
      const address = readEmail(req.body.email);
      const now = ctx.now();
      const { invite, isNew } = tx(db, () => {
        db.prepare('DELETE FROM invites WHERE board_id = ? AND expires_at <= ?').run(boardId, now);
        const old = db.prepare('SELECT board_id AS board, email, role FROM invites WHERE id = ?').get(id) as
          (Omit<PendingInvite, 'id'> & { board: string }) | undefined;
        if (old) {
          if (old.board !== boardId) throw taken();
          return { invite: { id, email: old.email, role: old.role }, isNew: false };
        }
        const isMember = db
          .prepare(
            'SELECT 1 FROM board_members m JOIN users u ON u.id = m.user_id WHERE m.board_id = ? AND u.email = ?',
          )
          .get(boardId, address);
        if (isMember) throw onBoard();
        if (db.prepare('SELECT 1 FROM invites WHERE board_id = ? AND email = ?').get(boardId, address)) {
          throw new Refusal(409, 'already_invited', 'Already invited');
        }
        const people =
          count('SELECT count(*) AS n FROM board_members WHERE board_id = ?', boardId) +
          count('SELECT count(*) AS n FROM invites WHERE board_id = ? AND accepted = 0', boardId);
        if (people >= LIMITS.members) throw full('A board', LIMITS.members, 'members and invites');
        refuseFor(overLimit(db, ctx.config.secret, INVITES, userId, now), 'Too many invites.');
        db.prepare(
          `INSERT INTO invites (id, board_id, email, role, inviter_id, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(id, boardId, address, wanted, userId, now, now + INVITE_LASTS_MS);
        return { invite: { id, email: address, role: wanted }, isNew: true };
      });
      if (isNew) {
        tellInvited(address);
        reply.code(201);
      }
      return invite;
    },
  );

  app.delete<ById>('/api/invites/:id', byId, (req, reply) => {
    access(ctx, req, 'invite', req.params.id, 'owner');
    const row = db.prepare('DELETE FROM invites WHERE id = ? AND accepted = 0 RETURNING email').get(req.params.id) as
      { email: string } | undefined;
    if (!row) throw onBoard();
    tellInvited(row.email);
    return done(reply);
  });

  app.get('/api/invites', (req): InviteList => {
    const invites = db
      .prepare(
        `SELECT i.id, b.title AS board, u.name AS inviter, u.email AS inviterEmail, i.role
         FROM invites i JOIN boards b ON b.id = i.board_id JOIN users u ON u.id = i.inviter_id
         WHERE i.email = ? AND i.expires_at > ? AND i.accepted = 0 ORDER BY i.created_at, i.id LIMIT 50`,
      )
      .all(signedIn(ctx, req).user.email, ctx.now()) as unknown as InviteList['invites'];
    return { invites };
  });

  /** An invite to this person that still works, or that they accepted. Anyone else's looks as if it didn't exist. */
  function ownInvite(
    id: string,
    address: string,
  ): { boardId: string; title: string; role: InviteRequest['role']; accepted: number; inviter: string } {
    const row = db
      .prepare(
        `SELECT i.board_id AS boardId, b.title, i.role, i.accepted, i.inviter_id AS inviter FROM invites i JOIN boards b ON b.id = i.board_id
         WHERE i.id = ? AND i.email = ? AND i.expires_at > ?`,
      )
      .get(id, address, ctx.now());
    if (!row) throw noInvite();
    return row as unknown as ReturnType<typeof ownInvite>;
  }

  app.post<ById>('/api/invites/:id/accept', byId, (req, reply): BoardSummary => {
    const { user } = signedIn(ctx, req);
    const joined = tx(db, () => {
      const { boardId, title, role: given, accepted, inviter } = ownInvite(req.params.id, user.email);
      if (accepted) {
        const has = roleOn(db, boardId, user.id);
        if (!has) throw noInvite();
        return { board: { id: boardId, title, role: has }, inviter: null };
      }
      if (count('SELECT count(*) AS n FROM board_members WHERE user_id = ?', user.id) >= LIMITS.boards) {
        throw full('An account', LIMITS.boards, 'boards');
      }
      db.prepare('INSERT INTO board_members (board_id, user_id, role) VALUES (?, ?, ?)').run(boardId, user.id, given);
      db.prepare('UPDATE invites SET accepted = 1 WHERE id = ?').run(req.params.id);
      notify(db, ctx.now(), { kind: 'joined', to: inviter, by: user.id, boardId });
      return { board: { id: boardId, title, role: given }, inviter };
    });
    if (joined.inviter) {
      live.tell(reply, joined.board.id, 'head');
      live.tellPeople([joined.inviter, user.id]);
    }
    return joined.board;
  });

  app.post<ById>('/api/invites/:id/decline', byId, (req, reply) => {
    const { user } = signedIn(ctx, req);
    const inviter = tx(db, () => {
      const { boardId, inviter, accepted } = ownInvite(req.params.id, user.email);
      if (accepted) throw noInvite();
      db.prepare('DELETE FROM invites WHERE id = ?').run(req.params.id);
      notify(db, ctx.now(), { kind: 'declined', to: inviter, by: user.id, boardId });
      return inviter;
    });
    live.tellPeople([inviter, user.id]);
    return done(reply);
  });
}
