import assert from 'node:assert';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inMemoryCredentialStore } from './auth/inMemoryCredentialStore.ts';
import { TOKEN_TTL_SECONDS } from './auth/token.ts';
import { resolvers } from './schema/resolvers.ts';
import { seedUsers } from './seedData.ts';
import { startServer, type RunningServer } from './server.ts';
import { prisma, resetUsers } from './test/database.ts';

const TOKEN_CONFIG = { secret: 'test-jwt-secret-at-least-32-characters!' };

// The real Prisma delegate on the test database, reseeded before each test.
const users = prisma.user;

let server: RunningServer;
beforeEach(async () => {
  await resetUsers();
  server = await startServer({
    port: 0,
    users,
    credentials: inMemoryCredentialStore,
    tokenConfig: TOKEN_CONFIG,
  });
});

afterEach(async () => {
  vi.useRealTimers();
  // The delegate outlives each test, so its spies must be removed.
  vi.restoreAllMocks();
  await server.stop();
});

afterAll(() => prisma.$disconnect());

const LOGIN = `
  mutation ($username: String!, $password: String!) {
    login(username: $username, password: $password) { username token }
  }
`;

/** Sends the login mutation, with extra headers if given. */
function login(variables: unknown, headers: Record<string, string> = {}, target: RunningServer = server) {
  return fetch(target.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ query: LOGIN, variables }),
  });
}

/** Logs in as admin on the given server and returns the token. */
async function loginToken(target: RunningServer = server): Promise<string> {
  const body = await (await login({ username: 'admin', password: 'admin123' }, {}, target)).json();
  const token = body.data?.login?.token;
  assert(typeof token === 'string', `login returned no token: ${JSON.stringify(body)}`);
  return token;
}

/** The Authorization header that carries this token. */
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** Checks for a 401 with one UNAUTHENTICATED GraphQL error and no data. */
async function expectUnauthenticated(response: Response, message = 'Not logged in') {
  expect(response.status).toBe(401);
  expect(response.headers.get('content-type')).toMatch(/^application\/json/);
  const body = await response.json();
  expect(body.data).toBeNull();
  expect(body.errors).toHaveLength(1);
  expect(body.errors[0]).toMatchObject({ message, extensions: { code: 'UNAUTHENTICATED' } });
}

// Logged in lazily on the first post() of a test, because hashing makes each login slow.
let adminToken: string | undefined;
beforeEach(() => {
  adminToken = undefined;
});

/** A GraphQL POST as the logged-in admin. Use postWithoutToken for anonymous requests. */
async function post(body: unknown, headers: Record<string, string> = {}) {
  adminToken ??= await loginToken();
  return postWithoutToken(body, { ...bearer(adminToken), ...headers });
}

function postWithoutToken(body: unknown, headers: Record<string, string> = {}) {
  return fetch(server.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

const USERS = { query: '{ users { id } }' };

describe('HTTP server', () => {
  it('answers a users query over POST with status 200 and JSON', async () => {
    const response = await post({ query: '{ users { id } }' });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^application\/json/);
    const body = await response.json();
    expect(body).toEqual({ data: { users: seedUsers.map(({ id }) => ({ id })) } });
  });

  it('passes the given user store to resolvers through the context', async () => {
    await users.create({
      data: { firstName: 'Kate', lastName: 'Moore', email: 'kate.moore@example.com', role: 'editor' },
    });

    const body = await (await post({ query: '{ users { firstName } }' })).json();

    expect(body.data.users).toHaveLength(seedUsers.length + 1);
    expect(body.data.users.at(-1)).toEqual({ firstName: 'Kate' });
  });

  it('keeps changes between requests (updateUser, then user query sees it)', async () => {
    const id = seedUsers[1].id;

    const update = await post({
      query: 'mutation ($id: ID!) { updateUser(id: $id, input: { firstName: "Bobby" }) { id } }',
      variables: { id },
    });
    expect((await update.json()).errors).toBeUndefined();

    const body = await (
      await post({ query: 'query ($id: ID!) { user(id: $id) { firstName } }', variables: { id } })
    ).json();

    expect(body).toEqual({ data: { user: { firstName: 'Bobby' } } });
  });

  it('allows cross-origin requests (Access-Control-Allow-Origin header present)', async () => {
    const response = await post(
      { query: '{ users { id } }' },
      { origin: 'http://localhost:5173' },
    );

    expect(response.headers.get('access-control-allow-origin')).not.toBeNull();
  });

  it('serves GraphQL at /graphql', () => {
    expect(new URL(server.url).pathname).toBe('/graphql');
  });

  it('returns 404 for paths outside /graphql', async () => {
    const response = await fetch(new URL('/nope', server.url), { method: 'GET' });

    expect(response.status).toBe(404);
  });

  it('returns status 400 for a malformed query', async () => {
    const response = await post({ query: '{ users { id ' });

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.errors[0].extensions.code).toBe('GRAPHQL_PARSE_FAILED');
  });
});

describe('GraphQL authentication', () => {
  it('returns 401 with a GraphQL error and runs no resolver without a token', async () => {
    const list = vi.spyOn(users, 'findMany');

    const response = await postWithoutToken(USERS);

    await expectUnauthenticated(response);
    expect(list).not.toHaveBeenCalled();
  });

  it('returns 401 for mutations too, and changes nothing', async () => {
    const response = await postWithoutToken({
      query: 'mutation { createUser(input: { firstName: "Eve", lastName: "X", email: "eve@example.com", role: "admin" }) { id } }',
    });

    await expectUnauthenticated(response);
    expect(await users.count()).toBe(seedUsers.length);
  });

  it('answers with a valid token in the Authorization header', async () => {
    const response = await postWithoutToken(USERS, bearer(await loginToken()));

    expect(response.status).toBe(200);
    expect((await response.json()).data.users).toHaveLength(seedUsers.length);
  });

  it.each([
    ['a lowercase scheme', (token: string) => `bearer ${token}`],
    ['two spaces after the scheme', (token: string) => `Bearer  ${token}`],
  ])('accepts %s', async (_label, header) => {
    const response = await postWithoutToken(USERS, { authorization: header(await loginToken()) });

    expect(response.status).toBe(200);
  });

  it.each([
    ['another scheme', (token: string) => `Basic ${token}`],
    ['the token without a scheme', (token: string) => token],
    ['the scheme without a token', () => 'Bearer'],
    ['a tampered token', (token: string) => `Bearer ${token.slice(0, -4)}AAAA`],
    ['a token that is not a JWT', () => 'Bearer not-a-jwt'],
  ])('returns 401 for %s', async (_label, header) => {
    const response = await postWithoutToken(USERS, { authorization: header(await loginToken()) });

    await expectUnauthenticated(response);
  });

  it('returns 401 for a token sent as a cookie instead of the header', async () => {
    const response = await postWithoutToken(USERS, { cookie: `token=${await loginToken()}` });

    await expectUnauthenticated(response);
  });

  it('still answers just before 5 minutes have passed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const token = await loginToken();

    vi.setSystemTime(Date.now() + (TOKEN_TTL_SECONDS - 1) * 1000);
    const response = await postWithoutToken(USERS, bearer(token));

    expect(response.status).toBe(200);
  });

  it('returns 401 once the token has expired (5 minutes after login)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const token = await loginToken();

    vi.setSystemTime(Date.now() + TOKEN_TTL_SECONDS * 1000);

    await expectUnauthenticated(await postWithoutToken(USERS, bearer(token)));
  });

  it('returns 401 for a token signed by a server with another secret', async () => {
    const other = await startServer({
      port: 0,
      users,
      credentials: inMemoryCredentialStore,
      tokenConfig: { secret: 'another-jwt-secret-of-32-characters!!' },
    });
    try {
      const token = await loginToken(other);

      await expectUnauthenticated(await postWithoutToken(USERS, bearer(token)));
    } finally {
      await other.stop();
    }
  });

  it('returns 401 for a GET query without a token', async () => {
    const url = new URL(server.url);
    url.searchParams.set('query', '{ users { id } }');

    const response = await fetch(url, {
      headers: { accept: 'application/json', 'apollo-require-preflight': 'true' },
    });

    await expectUnauthenticated(response);
  });

  it('lets CORS preflight requests that ask to send Authorization through without a token', async () => {
    const response = await fetch(server.url, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type, authorization',
      },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).not.toBeNull();
    expect(response.headers.get('access-control-allow-headers')).toMatch(/authorization/i);
  });

  it('serves the Sandbox landing page without a token', async () => {
    const response = await fetch(server.url, { headers: { accept: 'text/html' } });

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^text\/html/);
  });

  it('never returns data to a browser-style GET without a token', async () => {
    const url = new URL(server.url);
    url.searchParams.set('query', '{ users { email } }');

    const response = await fetch(url, {
      headers: { accept: 'text/html', 'apollo-require-preflight': 'true' },
    });

    expect(await response.text()).not.toContain(seedUsers[0].email);
  });

  it('gives resolvers the user store and the username from the token through the context', async () => {
    const usersResolver = vi.spyOn(resolvers.Query, 'users');
    // Started after the spy, so the schema is built with it.
    const spied = await startServer({
      port: 0,
      users,
      credentials: inMemoryCredentialStore,
      tokenConfig: TOKEN_CONFIG,
    });
    try {
      await fetch(spied.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...bearer(await loginToken(spied)) },
        body: JSON.stringify(USERS),
      });

      expect(usersResolver).toHaveBeenCalledOnce();
      // toBe, not toMatchObject: the Prisma delegate is a proxy that deep matching cannot walk.
      const ctx = usersResolver.mock.calls[0][2];
      expect(ctx.users).toBe(users);
      expect(ctx.username).toBe('admin');
    } finally {
      await spied.stop();
    }
  });
});

describe('login mutation', () => {
  it('with valid credentials returns 200, the username and a token', async () => {
    const response = await login({ username: 'admin', password: 'admin123' });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ data: { login: { username: 'admin', token: expect.any(String) } } });
    expect(body.data.login.token.split('.')).toHaveLength(3);
  });

  it('sets no cookie: the client sends the token back itself', async () => {
    const response = await login({ username: 'admin', password: 'admin123' });

    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it('needs no token (it is the only public operation)', async () => {
    const response = await login({ username: 'demo', password: 'demo123' });

    expect(response.status).toBe(200);
    expect((await response.json()).data.login.username).toBe('demo');
  });

  it.each([
    ['wrong password', { username: 'admin', password: 'nope' }],
    ['unknown username', { username: 'nobody', password: 'admin123' }],
    ['empty values', { username: '', password: '' }],
  ])('returns 401 UNAUTHENTICATED and no token for %s', async (_label, variables) => {
    const response = await login(variables);

    expect(response.headers.getSetCookie()).toEqual([]);
    await expectUnauthenticated(response, 'Invalid username or password');
  });

  it.each([
    ['a missing password', { username: 'admin' }],
    ['a missing username', { password: 'admin123' }],
    ['non-string values', { username: 1, password: true }],
  ])('returns 400 for %s', async (_label, variables) => {
    const response = await login(variables);

    expect(response.status).toBe(400);
  });

  it('ignores an invalid token sent along with it', async () => {
    const response = await login({ username: 'admin', password: 'admin123' }, { authorization: 'Bearer not-a-jwt' });

    expect(response.status).toBe(200);
  });

  it('a token from a new login works for the next request', async () => {
    const response = await login({ username: 'demo', password: 'demo123' });
    const { token } = (await response.json()).data.login;

    expect((await postWithoutToken(USERS, bearer(token))).status).toBe(200);
  });
});

describe('removed operations and routes', () => {
  it('has no me query', async () => {
    const response = await post({ query: '{ me { username } }' });

    expect(response.status).toBe(400);
    expect((await response.json()).errors[0].extensions.code).toBe('GRAPHQL_VALIDATION_FAILED');
  });

  it.each([
    ['POST', '/api/login'],
    ['GET', '/api/session'],
    ['POST', '/login'],
    ['GET', '/session'],
  ])('%s %s returns 404: auth is GraphQL only', async (method, path) => {
    const response = await fetch(new URL(path, server.url), {
      method,
      headers: { 'content-type': 'application/json' },
      body: method === 'POST' ? JSON.stringify({ username: 'admin', password: 'admin123' }) : undefined,
    });

    expect(response.status).toBe(404);
  });
});

describe('startup', () => {
  it('refuses to start with a token secret shorter than 32 characters', async () => {
    await expect(
      startServer({
        port: 0,
        users,
        credentials: inMemoryCredentialStore,
        tokenConfig: { secret: 'too-short' },
      }),
    ).rejects.toThrow(/32 characters/);
  });
});
