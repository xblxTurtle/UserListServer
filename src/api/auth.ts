import { GraphQLError } from 'graphql';
import type * as Gql from '../schema/__generated__/types.ts';

/**
 * An UNAUTHENTICATED error. The `http` extension makes Apollo answer with status 401, and Apollo
 * leaves that extension out of the response body.
 */
function unauthenticated(message: string): GraphQLError {
  return new GraphQLError(message, {
    extensions: { code: 'UNAUTHENTICATED', http: { status: 401 } },
  });
}

/**
 * The logged-in username (from the context). Throws UNAUTHENTICATED (401) without a valid token.
 * Every resolver except login calls it first, so nothing else runs for an anonymous request.
 */
export function requireUsername(username: string | null): string {
  if (username === null) throw unauthenticated('Not logged in');
  return username;
}

/** Thrown by login for wrong credentials. Does not say whether the username exists. */
export function invalidCredentials(): GraphQLError {
  return unauthenticated('Invalid username or password');
}

export function toGqlLoginResult(username: string, token: string): Gql.LoginResult {
  return { __typename: 'LoginResult', username, token };
}
