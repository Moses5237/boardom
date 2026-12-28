import type { CardDetails, Description } from '../../shared/src/api.ts';
import type { BoardNews, Presences } from '../../shared/src/live.ts';
import { applyNews, changeCard, changeDescription, findCard, withPresences } from './board-changes.ts';
import type { Board } from './board-changes.ts';
import { CallError } from './call-error.ts';
import type { Method } from './call-error.ts';
import type { BoardListener } from './live.ts';
import { strings } from './strings.ts';

/** Asks the server as the person whose board it is. */
export type Request = (method: Method, path: string, body?: object) => Promise<unknown>;

interface Change {
  /** What it is, for when it is refused. */
  label: string;
  apply: (board: Board) => Board;
  send: (request: Request) => Promise<unknown>;
}

interface Waiting extends Change {
  settle: (saved: boolean) => void;
}

interface BoardState {
  /** The board as the person left it, with what is still to be saved. */
  board: Board | null;
  gone: boolean;
  /** Why loading or saving has stopped; `retry` goes on. */
  problem: string;
  /** Changes the server turned down, each with the reason. */
  refused: string[];
  unsaved: number;
}

/** Another kind of news is from a newer server: the board is read instead. */
const KINDS: Record<BoardNews['kind'], true> = { head: true, lists: true, card: true, cardGone: true };

/** Nothing is wrong with the change itself: it is kept, to be sent again. */
const PASSING = new Set(['signed_out', 'offline', 'busy', 'too_many_tries', 'unexpected']);

const asCallError = (err: unknown) =>
  err instanceof CallError ? err : new CallError('unexpected', strings.unexpected);

/**
 * One person's copy of one board. A change shows at once and is sent in the background, one at a time and
 * in order. It outlives the page, so going elsewhere in the app loses nothing.
 */
export class BoardStore implements BoardListener {
  state: BoardState = { board: null, gone: false, problem: '', refused: [], unsaved: 0 };
  readonly userId: string;
  readonly id: string;
  private readonly request: Request;
  /** Told of each board that was read, with what is still to be saved. */
  private readonly onLoaded: (board: Board) => void;
  private readonly watchers = new Set<() => void>();
  /** What the server has. */
  private saved: Board | null = null;
  private waiting: Waiting[] = [];
  private running: Promise<void> | null = null;
  /** The card whose details are read with the board: the last one opened. */
  private opened: string | null = null;
  /** The card whose window shows. When someone deletes it, what was typed there stays until it is closed. */
  onScreen: string | null = null;
  private loads = 0;
  /** The newest read: one that was overtaken waits for it. */
  private latest: Promise<void> = Promise.resolve();
  private sent = 0;
  private closed = false;
  /** Changes by others arrive by themselves. */
  private following = false;
  /** Reads of the board under way, and what was told meanwhile: their answers may be from before it. */
  private reading = 0;
  private told: { news: BoardNews; seq: number }[] = [];
  /** A board read before this one may miss something that was never told. */
  private needs = 0;
  /** Statuses that were told, while they still are: newer than those of any read. */
  private presences: Presences = {};
  private detailReads = 0;
  /** Of the open card, when they came before the board did. */
  private early: CardDetails | null = null;
  /** The `seq` of the change that was last saved here. */
  private answered = 0;
  private readonly listeners = new Set<(news: BoardNews | null) => void>();

  constructor(id: string, userId: string, request: Request, onLoaded: (board: Board) => void) {
    this.id = id;
    this.userId = userId;
    this.request = request;
    this.onLoaded = onLoaded;
  }

  readonly watch = (changed: () => void) => {
    this.watchers.add(changed);
    return () => {
      this.watchers.delete(changed);
    };
  };

  /** Hears what others change, or null when it may have missed something. */
  onNews(tell: (news: BoardNews | null) => void): () => void {
    this.listeners.add(tell);
    return () => {
      this.listeners.delete(tell);
    };
  }

  private tellNews(news: BoardNews | null): void {
    for (const tell of this.listeners) tell(news);
  }

  readonly ready = (seq: number) => {
    this.following = true;
    this.needs = seq;
    // What was waiting for a connection can go now.
    if (this.state.problem) void this.retry();
    else if (!this.reading && this.saved?.seq !== seq) void this.load();
    else void this.readDetails();
    this.tellNews(null);
  };

  readonly presence = (people: Presences) => {
    this.presences = { ...this.presences, ...people };
    if (this.saved && withPresences(this.saved, this.presences) !== this.saved) this.show();
  };

  readonly lost = () => {
    this.following = false;
    this.presences = {};
  };

  readonly gone = () => {
    void this.load();
  };

  readonly news = (news: BoardNews, seq: number) => {
    if (!Object.hasOwn(KINDS, news.kind)) {
      void this.load();
      this.tellNews(null);
      return;
    }
    if (this.reading) this.told.push({ news, seq });
    // It has everyone's as they are now.
    if (news.kind === 'head') {
      this.presences = Object.fromEntries(news.members.map((m) => [m.id, m.presence]));
    }
    if (this.saved && seq > this.saved.seq) {
      this.saved = { ...applyNews(this.saved, news, this.opened), seq };
      this.show();
    }
    if (news.kind === 'card' && news.details && news.card.id === this.opened) void this.readDetails();
    this.tellNews(news);
  };

  /** Told before the answer to a change here. */
  readonly answeredWith = (seq: number) => {
    this.answered = seq;
  };

  /** Without a live connection, now and then. */
  poll(): void {
    void this.retry(true);
    this.tellNews(null);
  }

  /** After a change that didn't go through here: the board shows something of it. */
  async refresh(): Promise<void> {
    if (!this.following) await this.load();
  }

  /** Whether the server still has this card, as far as is known. */
  has(cardId: string): boolean {
    return this.saved !== null && findCard(this.saved, cardId) !== null;
  }

  private show(what: Partial<BoardState> = {}): void {
    if (this.saved) this.saved = withPresences(this.saved, this.presences);
    const board = this.saved && this.waiting.reduce((b, change) => change.apply(b), this.saved);
    this.state = { ...this.state, ...what, board, unsaved: this.waiting.length };
    for (const changed of this.watchers) changed();
  }

  /** Null for a card that isn't there (any more). */
  private async details(id: string): Promise<CardDetails | null> {
    try {
      return (await this.request('GET', `cards/${id}`)) as CardDetails;
    } catch (err) {
      if (err instanceof CallError && err.code === 'not_found') return null;
      throw err;
    }
  }

  /** Someone changed what is on the open card. */
  private async readDetails(): Promise<void> {
    const id = this.opened;
    if (!id) return;
    const mine = ++this.detailReads;
    const { sent } = this;
    try {
      const details = await this.details(id);
      if (this.closed || mine !== this.detailReads) return;
      if (sent !== this.sent) {
        await this.readDetails();
        return;
      }
      if (this.saved && details) this.saved = changeCard(this.saved, id, { details });
      this.early = details;
      this.show();
    } catch {
      // This says what is wrong.
      if (!this.closed && mine === this.detailReads) await this.load();
    }
  }

  openCard(id: string): Promise<void> {
    if (id !== this.opened) this.early = null;
    this.opened = id;
    return this.load();
  }

  /** A description is saved by itself, not in the queue: it can meet a newer one. */
  async saveDescription(cardId: string, text: Description): Promise<Description> {
    const kept = (await this.request('PUT', `cards/${cardId}/description`, text)) as Description;
    this.sent++;
    // Unless a newer one was read meanwhile.
    const now = this.saved && findCard(this.saved, cardId)?.card.details?.revision;
    if (this.saved && (now ?? 0) <= kept.revision) this.saved = changeDescription(this.saved, cardId, kept);
    this.show();
    return kept;
  }

  /** Done once the newest board is on the page, or why not. */
  load(): Promise<void> {
    this.latest = this.read();
    return this.latest;
  }

  private async read(): Promise<void> {
    this.reading++;
    try {
      await this.readOnce();
    } finally {
      this.reading--;
      if (!this.reading) this.told = [];
    }
  }

  private async readOnce(): Promise<void> {
    const mine = ++this.loads;
    const { sent, opened } = this;
    const mineDetails = ++this.detailReads;
    try {
      const [fresh, details] = await Promise.all([
        this.request('GET', `boards/${this.id}`) as Promise<Board>,
        opened && this.details(opened),
      ]);
      if (this.closed) return;
      if (mine !== this.loads) {
        await this.latest;
        return;
      }
      // This answer may be from before a change that has been saved since.
      if (sent !== this.sent || fresh.seq < this.needs) {
        await this.load();
        return;
      }
      // A read of only the details that began later has newer ones, or will.
      const kept = (this.saved && opened && findCard(this.saved, opened)?.card.details) ?? this.early;
      const newest = mineDetails === this.detailReads ? details : kept;
      this.saved = opened && newest ? changeCard(fresh, opened, { details: newest }) : fresh;
      for (const { news, seq } of this.told) {
        if (seq > this.saved.seq) this.saved = { ...applyNews(this.saved, news, opened), seq };
      }
      // It may have been gone before: they were invited (again) since.
      this.show(this.waiting.length ? { gone: false } : { gone: false, problem: '' });
      if (this.state.board) this.onLoaded(this.state.board);
    } catch (err) {
      if (this.closed) return;
      if (mine !== this.loads) {
        await this.latest;
        return;
      }
      const { code, message } = asCallError(err);
      if (code !== 'not_found') {
        this.show({ problem: message });
        return;
      }
      this.saved = null;
      this.early = null;
      const lost = this.waiting.map((change) => strings.notSaved(change.label, strings.boardGone));
      this.giveUp();
      this.show({ gone: true, refused: [...this.state.refused, ...lost] });
    }
  }

  /** True once it is saved, false if it was turned down. */
  change(change: Change): Promise<boolean> {
    return new Promise((settle) => {
      if (!this.saved || this.closed) {
        settle(false);
        return;
      }
      this.waiting.push({ ...change, settle });
      this.show();
      // While stopped by a problem, it waits with the others.
      if (!this.state.problem) void this.send();
    });
  }

  private send(): Promise<void> {
    this.running ??= this.sendAll().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async sendAll(): Promise<void> {
    let refused = false;
    for (let next = this.waiting[0]; next; next = this.waiting[0]) {
      let problem: CallError | null = null;
      this.answered = 0;
      try {
        await next.send(this.request);
      } catch (err) {
        problem = asCallError(err);
      }
      // Given up meanwhile: the board is gone, or someone else is logged in.
      if (this.closed || this.waiting[0] !== next) return;
      if (problem && PASSING.has(problem.code)) {
        this.show({ problem: problem.message });
        return;
      }
      this.waiting.shift();
      this.sent++;
      if (problem) refused = true;
      else if (this.saved) this.saved = this.withSaved(this.saved, next);
      this.show({
        problem: '',
        ...(problem && { refused: [...this.state.refused, strings.notSaved(next.label, problem.message)] }),
      });
      next.settle(!problem);
    }
    if (refused) await this.load();
  }

  /** The board with a change that is saved now. */
  private withSaved(board: Board, { apply }: Change): Board {
    const after = apply(board);
    if (!this.answered || this.answered > board.seq) return after;
    // It was told already, maybe with something newer after it. But news doesn't say what is on a card.
    const id = this.opened;
    const details = id && findCard(after, id)?.card.details;
    if (!details || details === findCard(board, id)?.card.details) return board;
    void this.readDetails();
    return changeCard(board, id, { details });
  }

  /** Sends what is waiting, then fetches the board. Quietly, a problem that is still there isn't said again. */
  async retry(quiet = false): Promise<void> {
    if (await this.finish(quiet)) await this.load();
  }

  /** Whether everything is saved, after trying. */
  async finish(quiet = false): Promise<boolean> {
    if (!this.waiting.length) return true;
    if (this.state.problem && !quiet) this.show({ problem: '' });
    await this.send();
    return !this.waiting.length;
  }

  /** Something typed that can't be saved any more. */
  refuse(label: string, why: string): void {
    this.show({ refused: [...this.state.refused, strings.notSaved(label, why)] });
  }

  readonly forgetRefused = () => {
    this.show({ refused: [] });
  };

  private giveUp(): void {
    const dropped = this.waiting;
    this.waiting = [];
    for (const { settle } of dropped) settle(false);
  }

  close(): void {
    this.closed = true;
    this.giveUp();
  }
}
