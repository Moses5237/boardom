/** The one error shape. Clients branch on `error`; `message` is for people. */
export interface ApiError {
  error: string;
  message: string;
}

/** GET /api/health */
export interface Health {
  ok: true;
}
