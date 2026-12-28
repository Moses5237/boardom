import type { CardDetails, Description } from '../../shared/src/api.ts';
import { changeCard, changeDescription } from './board-changes.ts';
import type { Board } from './board-changes.ts';
import { CallError } from './call-error.ts';
import type { Method } from './call-error.ts';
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

/** Nothing is wrong with the change itself: it is kept, to be sent again. */
const PASSING = new Set(['signed_out', 'offline', 'busy', 'too_many_tries', 'unexpected']);

const asCallError = (err: unknown) =>
  err instanceof CallError ? err : new CallError('unexpected', strings.unexpected);

/**
 * One person's copy of one board. A change shows at once and is sent in the background, one at a time and
 * in order. It outlives the page, so going elsewhere in the app loses nothing.
 */
export class BoardStore {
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
  private loads = 0;
  /** The newest read: one that was overtaken waits for it. */
  private latest: Promise<void> = Promise.resolve();
  private sent = 0;
  private closed = false;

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

  private show(what: Partial<BoardState> = {}): void {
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

  openCard(id: string): Promise<void> {
    this.opened = id;
    return this.load();
  }

  /** A description is saved by itself, not in the queue: it can meet a newer one. */
  async saveDescription(cardId: string, text: Description): Promise<Description> {
    const kept = (await this.request('PUT', `cards/${cardId}/description`, text)) as Description;
    this.sent++;
    if (this.saved) this.saved = changeDescription(this.saved, cardId, kept);
    this.show();
    return kept;
  }

  /** Done once the newest board is on the page, or why not. */
  load(): Promise<void> {
    this.latest = this.read();
    return this.latest;
  }

  private async read(): Promise<void> {
    const mine = ++this.loads;
    const { sent } = this;
    try {
      const [fresh, details] = await Promise.all([
        this.request('GET', `boards/${this.id}`) as Promise<Board>,
        this.opened && this.details(this.opened),
      ]);
      if (this.closed) return;
      if (mine !== this.loads) {
        await this.latest;
        return;
      }
      // This answer may be from before a change that has been saved since.
      if (sent !== this.sent) {
        await this.load();
        return;
      }
      this.saved = this.opened && details ? changeCard(fresh, this.opened, { details }) : fresh;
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
      else if (this.saved) this.saved = next.apply(this.saved);
      this.show(
        problem ? { refused: [...this.state.refused, strings.notSaved(next.label, problem.message)] } : undefined,
      );
      next.settle(!problem);
    }
    if (refused) await this.load();
  }

  /** Sends what is waiting, then fetches the board. */
  async retry(): Promise<void> {
    if (await this.finish()) await this.load();
  }

  /** Whether everything is saved, after trying. */
  async finish(): Promise<boolean> {
    if (!this.waiting.length) return true;
    if (this.state.problem) this.show({ problem: '' });
    await this.send();
    return !this.waiting.length;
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
