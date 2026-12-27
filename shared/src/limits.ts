/** Bounds the server enforces and the web app shows. */
export const LIMITS = {
  email: 254,
  name: 80,
  passwordMin: 12,
  passwordMax: 128,
  title: 200,
  boards: 100,
  lists: 100,
  cards: 500,
  /** On a whole board, which is read and sent in one piece. */
  boardCards: 2000,
} as const;
