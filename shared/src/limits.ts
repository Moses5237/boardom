/** Bounds the server enforces and the web app shows. */
export const LIMITS = {
  email: 254,
  name: 80,
  /** The status of a person. */
  about: 80,
  /** Bytes. The browser makes them 256 wide and high, about 20 KB. */
  picture: 64 * 1024,
  pictureSide: 512,
  passwordMin: 12,
  passwordMax: 128,
  title: 200,
  boards: 100,
  lists: 100,
  cards: 500,
  /** On a whole board, which is read and sent in one piece. */
  boardCards: 2000,
  description: 20_000,
  /** All descriptions of a board together. */
  boardText: 1_000_000,
  labels: 30,
  labelName: 50,
  items: 100,
  /** On a board, with the invites that wait for an answer. */
  members: 50,
  comment: 5000,
  /** On a card. */
  comments: 1000,
  /** All comments of a board together. */
  boardComments: 5_000_000,
  /** People on one card. */
  assignees: 20,
  /** What the bell keeps for a person: the newest about cards, and apart from those the newest about boards,
   *  so that a busy card never pushes out that someone was removed. */
  cardNotices: 40,
  boardNotices: 10,
} as const;
