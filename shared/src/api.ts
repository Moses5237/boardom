/** The one error shape. Clients branch on `error`; `message` is for people. */
export interface ApiError {
  error: string;
  message: string;
}

/** GET /api/health */
export interface Health {
  ok: true;
}

/** GET /api/site: what this server offers. */
export interface Site {
  signup: boolean;
}

export interface User {
  id: string;
  email: string;
  name: string;
}

/** A signed-in browser: the answer to log in, confirm, reset and refresh. The refresh token is only in a cookie. */
export interface Session {
  accessToken: string;
  /** Milliseconds since 1970. */
  expiresAt: number;
  user: User;
}

/** POST /api/auth/signup */
export interface SignupRequest {
  email: string;
  password: string;
  name: string;
}

/** POST /api/auth/reset/request */
export interface ResetRequest {
  email: string;
}

/** The answer to both, the same whether or not the address has an account. `id` goes back with the mailed code. */
export interface CodeSent {
  id: string;
}

/** POST /api/auth/confirm */
export interface ConfirmRequest {
  id: string;
  code: string;
}

/** POST /api/auth/reset/confirm */
export interface ResetConfirmRequest {
  id: string;
  code: string;
  password: string;
}

/** POST /api/auth/login */
export interface LoginRequest {
  email: string;
  password: string;
}

/** POST /api/account/password: ends every other session. */
export interface PasswordRequest {
  current: string;
  password: string;
}
