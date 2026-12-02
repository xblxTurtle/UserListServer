import { errors, jwtVerify, SignJWT } from 'jose';

/** How long a token is valid, from login. It is never renewed. */
export const TOKEN_TTL_SECONDS = 5 * 60;
/** HS256 needs a key of at least 256 bits. */
export const MIN_TOKEN_SECRET_LENGTH = 32;
/** The only algorithm `verify` accepts, so `alg: none` or another algorithm can't slip through. */
const ALGORITHM = 'HS256';

export interface TokenConfig {
  /** Signs and verifies the tokens (HS256). At least 32 characters. */
  secret: string;
}

export interface TokenService {
  /** A JWT whose `sub` is the username, valid for `TOKEN_TTL_SECONDS`. */
  sign(username: string): Promise<string>;
  /**
   * The username in a valid token, or `null` when the token is malformed, tampered with, signed with
   * another secret or algorithm, expired, or has no `sub`. Never throws for a bad token.
   */
  verify(token: string): Promise<string | null>;
}

/** Builds the token service. Throws at once if the secret is too short, so a bad config stops startup. */
export function createTokenService({ secret }: TokenConfig): TokenService {
  if (secret.length < MIN_TOKEN_SECRET_LENGTH) {
    throw new Error(`Token secret must be at least ${MIN_TOKEN_SECRET_LENGTH} characters`);
  }
  const key = new TextEncoder().encode(secret);

  return {
    sign(username) {
      // One clock reading for both claims, so exp is exactly TOKEN_TTL_SECONDS after iat.
      const issuedAt = Math.floor(Date.now() / 1000);
      return new SignJWT()
        .setProtectedHeader({ alg: ALGORITHM })
        .setSubject(username)
        .setIssuedAt(issuedAt)
        .setExpirationTime(issuedAt + TOKEN_TTL_SECONDS)
        .sign(key);
    },

    async verify(token) {
      try {
        // No clock tolerance: the token is rejected exactly TOKEN_TTL_SECONDS after login.
        const { payload } = await jwtVerify(token, key, {
          algorithms: [ALGORITHM],
          requiredClaims: ['sub', 'exp'],
        });
        return typeof payload.sub === 'string' ? payload.sub : null;
      } catch (error) {
        // Every way a token can be bad is a JOSEError. Anything else is a bug, so let it surface.
        if (error instanceof errors.JOSEError) return null;
        throw error;
      }
    },
  };
}

/**
 * The token in an `Authorization: Bearer <token>` header (RFC 6750): the scheme in any case, then
 * whitespace, then one token. `null` for a missing header, another scheme or anything malformed.
 */
export function parseBearer(header: string | undefined): string | null {
  return /^\s*Bearer\s+(\S+)\s*$/i.exec(header ?? '')?.[1] ?? null;
}
