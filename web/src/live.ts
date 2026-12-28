import type { Session } from '../../shared/src/api.ts';
import { CLOSED, HERE_MS } from '../../shared/src/live.ts';
import type { BoardNews, Presences, ToBrowser, ToServer } from '../../shared/src/live.ts';

/** What it uses of a WebSocket. */
export interface Socket {
  send: (text: string) => void;
  close: () => void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
}

export interface BoardListener {
  /** Every change from here on is told. `seq` says up to which one the server is. */
  ready: (seq: number) => void;
  /** Nothing is told any more, until it is ready again. */
  lost: () => void;
  news: (news: BoardNews, seq: number) => void;
  presence: (people: Presences) => void;
  gone: () => void;
}

interface Options {
  open: () => Socket;
  /** The person's session, renewed when it is about to end, or when it holds the token just `refused`. Null when
   *  logged out; throws when the server can't be reached. */
  session: (refused?: string) => Promise<Session | null>;
  /** Whether the page is on screen. In the background a connection that ends is not made again. */
  visible: () => boolean;
}

/** The server is heard this often at least, with room for a slow line. */
const SILENCE_MS = 2 * HERE_MS + 10_000;
const FIRST_WAIT_MS = 1000;
const LONGEST_WAIT_MS = 60_000;
/** A connection that lasted this long was a good one: the next try is soon again. */
const LASTED_MS = 30_000;
/** Given this long before the token runs out, so that the connection goes on. `api.ts` renews from a minute before. */
const RENEW_MS = 50_000;

/** The one connection of this tab. It comes back by itself, each time waiting longer. */
export class LiveLink {
  /** Whether changes by others arrive at once. */
  live = false;
  /** Whether it can be written to. */
  private isOpen = false;
  private wasLive = false;
  private readonly options: Options;
  private readonly watchers = new Set<() => void>();
  private readonly people = new Set<() => void>();
  private board: { id: string; listener: BoardListener } | null = null;
  private socket: Socket | null = null;
  private running = false;
  private connecting = false;
  private wait = FIRST_WAIT_MS;
  private openedAt = 0;
  private refused: string | undefined;
  private timers: { again?: Timer; silence?: Timer; renew?: Timer } = {};

  constructor(options: Options) {
    this.options = options;
  }

  readonly watch = (changed: () => void) => {
    this.watchers.add(changed);
    return () => {
      this.watchers.delete(changed);
    };
  };

  private setLive(live: boolean): void {
    if (this.live === live) return;
    this.live = live;
    if (!live) this.board?.listener.lost();
    for (const changed of this.watchers) changed();
  }

  /** Hears when there is something new for this person, and whenever the connection is back. */
  onPerson(tell: () => void): () => void {
    this.people.add(tell);
    return () => {
      this.people.delete(tell);
    };
  }

  /** Follows the board on screen, in place of the one before. */
  follow(id: string, listener: BoardListener): () => void {
    const board = { id, listener };
    this.board = board;
    if (this.isOpen) this.say({ board: id });
    return () => {
      // Another one may have taken its place already.
      if (this.board !== board) return;
      this.board = null;
      if (this.isOpen) this.say({ board: null });
    };
  }

  start(): void {
    this.running = true;
    void this.connect();
  }

  stop(): void {
    this.running = false;
    this.end();
    this.wait = FIRST_WAIT_MS;
    this.refused = undefined;
    this.wasLive = false;
  }

  /** The page came on screen, or the network is back: no need to wait longer. */
  readonly wake = () => {
    if (!this.running || this.socket) return;
    this.wait = FIRST_WAIT_MS;
    void this.connect();
  };

  private say(message: ToServer): void {
    this.socket?.send(JSON.stringify(message));
  }

  /** Forgets the connection, whatever state it is in: closing one that is dead may take minutes. */
  private end(): void {
    for (const timer of Object.values(this.timers)) clearTimeout(timer);
    this.timers = {};
    const { socket } = this;
    this.socket = null;
    this.isOpen = false;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = null;
      socket.close();
    }
    this.setLive(false);
  }

  private again(): void {
    this.end();
    if (!this.running || !this.options.visible()) return;
    // Not all at the same moment after the server was away.
    const wait = this.wait * (0.5 + Math.random() / 2);
    this.wait = Math.min(this.wait * 2, LONGEST_WAIT_MS);
    this.timers.again = setTimeout(() => void this.connect(), wait);
  }

  private async connect(): Promise<void> {
    if (this.connecting || this.socket) return;
    this.connecting = true;
    clearTimeout(this.timers.again);
    let session: Session | null;
    try {
      session = await this.options.session(this.refused);
    } catch {
      // Not reached: tried again below.
      if (this.running) this.again();
      return;
    } finally {
      this.connecting = false;
    }
    // Logged out: the page changes, and stops this.
    if (!session || !this.running) return;
    this.refused = undefined;
    this.openWith(session);
  }

  private openWith(session: Session): void {
    const socket = this.options.open();
    this.socket = socket;
    this.openedAt = Date.now();
    let token = session.accessToken;
    const heard = () => {
      clearTimeout(this.timers.silence);
      this.timers.silence = setTimeout(() => {
        this.again();
      }, SILENCE_MS);
    };
    heard();
    socket.onopen = () => {
      this.isOpen = true;
      this.say({ token });
      this.renewLater(session, (next) => {
        token = next;
        this.say({ token });
      });
      if (this.board) this.say({ board: this.board.id });
    };
    socket.onmessage = ({ data }) => {
      heard();
      this.letIn();
      this.hear(JSON.parse(String(data)) as ToBrowser);
    };
    socket.onclose = ({ code }) => {
      if (code === CLOSED.signedOut) this.refused = token;
      if (code !== CLOSED.tooMany && Date.now() - this.openedAt > LASTED_MS) this.wait = FIRST_WAIT_MS;
      this.again();
    };
  }

  /** In the background it is let go instead, when the server closes it: a forgotten tab needs no log-in kept alive. */
  private renewLater(session: Session, tell: (token: string) => void): void {
    this.timers.renew = setTimeout(
      () => {
        if (!this.options.visible()) return;
        const { socket } = this;
        this.options.session().then(
          (next) => {
            if (!next || this.socket !== socket) return;
            tell(next.accessToken);
            this.renewLater(next, tell);
          },
          // The server closes it when the token runs out, and then it is made again.
          () => undefined,
        );
      },
      Math.max(0, session.expiresAt - Date.now() - RENEW_MS),
    );
  }

  /** The server only talks to someone it knows. */
  private letIn(): void {
    if (this.live) return;
    this.setLive(true);
    // What came meanwhile was not told.
    if (this.wasLive) for (const tell of this.people) tell();
    this.wasLive = true;
  }

  private hear(message: ToBrowser): void {
    if (message.kind === 'here') return;
    if (message.kind === 'you') {
      for (const tell of this.people) tell();
      return;
    }
    // Of a board that was on screen before.
    if (!this.board || message.board !== this.board.id) return;
    const { listener } = this.board;
    if (message.kind === 'ready') listener.ready(message.seq);
    else if (message.kind === 'gone') listener.gone();
    else if (message.kind === 'presence') listener.presence(message.people);
    // Anything else is from a newer server.
    else if (isNews(message)) listener.news(message.news, message.seq);
  }
}

const isNews = ({ kind }: { kind: string }) => kind === 'news';

type Timer = ReturnType<typeof setTimeout>;
