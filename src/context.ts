import type { CredentialStore } from './auth/CredentialStore.ts';
import type { TokenService } from './auth/token.ts';
import type { UserStore } from './db.ts';

/** Shared by all resolvers during one GraphQL operation. */
export interface AppContext {
  /** The Prisma `user` delegate. */
  users: UserStore;
  /** Checked by the login mutation. */
  credentials: CredentialStore;
  /** Signs the token the login mutation returns. */
  tokens: TokenService;
  /**
   * The username in the request's `Authorization: Bearer` token, or `null` when the header is missing,
   * isn't Bearer, or the token is malformed, tampered with, signed with another secret or expired.
   * Every resolver except login checks it with `requireUsername`.
   */
  username: string | null;
}
