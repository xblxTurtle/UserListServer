import assert from 'node:assert';
import { ApolloServer } from '@apollo/server';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CredentialStore } from '../auth/CredentialStore.ts';
import { createTokenService } from '../auth/token.ts';
import type { AppContext } from '../context.ts';
import { resolvers } from './resolvers.ts';
import { typeDefs } from './typeDefs.ts';
import { seedUsers } from '../seedData.ts';
import { apiSeedUsers, prisma, resetUsers } from '../test/database.ts';

const USER_FIELDS = 'id firstName lastName email role createdAt updatedAt';

const USERS = `query { users { ${USER_FIELDS} } }`;
const USER = `query ($id: ID!) { user(id: $id) { ${USER_FIELDS} } }`;
const CREATE_USER = `
  mutation ($input: CreateUserInput!) {
    createUser(input: $input) { ${USER_FIELDS} }
  }
`;
const UPDATE_USER = `
  mutation ($id: ID!, $input: UpdateUserInput!) {
    updateUser(id: $id, input: $input) { ${USER_FIELDS} }
  }
`;

const LOGIN = `
  mutation ($username: String!, $password: String!) {
    login(username: $username, password: $password) { username token }
  }
`;

const validCreateInput = {
  firstName: 'Kate',
  lastName: 'Moore',
  email: 'kate.moore@example.com',
  role: 'editor',
};

const invalidEmails = ['not-an-email', 'a@b', '@example.com', 'kate@', 'kate moore@example.com'];

const server = new ApolloServer<AppContext>({ typeDefs, resolvers });

/** Accepts admin / admin123 only. A fake, because real hashing makes every login slow. */
const credentials: CredentialStore = {
  verify: async (username, password) => username === 'admin' && password === 'admin123',
};

const tokens = createTokenService({ secret: 'test-jwt-secret-at-least-32-characters!' });

// The real Prisma delegate on the test database, reseeded before each test.
const users = prisma.user;

beforeEach(resetUsers);
// The delegate outlives each test, so its spies must be removed.
afterEach(() => vi.restoreAllMocks());
afterAll(() => prisma.$disconnect());

/** What the database holds now, in the order the API lists it. */
function storedUsers() {
  return users.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
}

function storedUser(id: string) {
  return users.findUnique({ where: { id } });
}

/**
 * A context logged in as admin, unless another username is given. `null` means the request had no
 * valid token (the context function verifies it before any resolver runs).
 */
function context(username: string | null = 'admin'): AppContext {
  return { users, credentials, tokens, username };
}

async function execute(query: string, variables?: Record<string, unknown>, username: string | null = 'admin') {
  const response = await server.executeOperation({ query, variables }, { contextValue: context(username) });
  assert(response.body.kind === 'single');
  return { result: response.body.singleResult, status: response.http.status };
}

async function run(query: string, variables?: Record<string, unknown>, username: string | null = 'admin') {
  return (await execute(query, variables, username)).result;
}

function errorCode(result: Awaited<ReturnType<typeof run>>) {
  return result.errors?.[0]?.extensions?.code;
}

function errorField(result: Awaited<ReturnType<typeof run>>) {
  return result.errors?.[0]?.extensions?.field;
}

describe('GraphQL API', () => {
  describe('Query.users', () => {
    it('returns all users with every field', async () => {
      const result = await run(USERS);

      expect(result.errors).toBeUndefined();
      expect(result.data).toEqual({ users: apiSeedUsers });
    });

    it('returns an empty list when there are no users', async () => {
      await users.deleteMany();

      const result = await run('query { users { id } }');

      expect(result.errors).toBeUndefined();
      expect(result.data).toEqual({ users: [] });
    });
  });

  describe('Query.user', () => {
    it('returns the user with the given id', async () => {
      const result = await run(USER, { id: seedUsers[1].id });

      expect(result.errors).toBeUndefined();
      expect(result.data).toEqual({ user: apiSeedUsers[1] });
    });

    it('returns null for an unknown id', async () => {
      const result = await run(USER, { id: 'does-not-exist' });

      expect(result.errors).toBeUndefined();
      expect(result.data).toEqual({ user: null });
    });
  });

  describe('Mutation.createUser', () => {
    it('creates a user and returns it with id and timestamps', async () => {
      const result = await run(CREATE_USER, { input: validCreateInput });

      expect(result.errors).toBeUndefined();
      const created = (result.data as { createUser: Record<string, string> }).createUser;
      expect(created).toMatchObject(validCreateInput);
      expect(created.id).toEqual(expect.any(String));
      expect(created.id).not.toBe('');
      expect(Number.isNaN(Date.parse(created.createdAt))).toBe(false);
      expect(created.updatedAt).toBe(created.createdAt);
    });

    it('the new user appears in Query.users', async () => {
      const created = await run(CREATE_USER, { input: validCreateInput });
      const createdUser = (created.data as { createUser: { id: string } }).createUser;

      const result = await run(USERS);

      const listed = (result.data as { users: { id: string }[] }).users;
      expect(listed).toHaveLength(seedUsers.length + 1);
      expect(listed.at(-1)?.id).toBe(createdUser.id);
    });

    it('trims names and role, and trims and lowercases email', async () => {
      const result = await run(CREATE_USER, {
        input: {
          firstName: '  Kate  ',
          lastName: ' Moore ',
          email: '  Kate.Moore@Example.COM ',
          role: ' editor ',
        },
      });

      expect(result.errors).toBeUndefined();
      expect(result.data).toMatchObject({ createUser: validCreateInput });
    });

    describe.each(['firstName', 'lastName', 'role'])('rejects a blank %s', (field) => {
      it.each(['', '   '])('with BAD_USER_INPUT and the field name (value: %j)', async (value) => {
        const result = await run(CREATE_USER, { input: { ...validCreateInput, [field]: value } });

        expect(result.data).toBeNull();
        expect(errorCode(result)).toBe('BAD_USER_INPUT');
        expect(errorField(result)).toBe(field);
        expect(await users.count()).toBe(seedUsers.length);
      });
    });

    it.each(invalidEmails)('rejects an invalid email with BAD_USER_INPUT (%j)', async (email) => {
      const result = await run(CREATE_USER, { input: { ...validCreateInput, email } });

      expect(result.data).toBeNull();
      expect(errorCode(result)).toBe('BAD_USER_INPUT');
      expect(errorField(result)).toBe('email');
      expect(await users.count()).toBe(seedUsers.length);
    });

    it('rejects a missing required field (GraphQL validation error)', async () => {
      const result = await run(`
        mutation {
          createUser(input: { firstName: "Kate", lastName: "Moore", role: "editor" }) { id }
        }
      `);

      expect(result.data).toBeUndefined();
      expect(errorCode(result)).toBe('GRAPHQL_VALIDATION_FAILED');
      expect(await users.count()).toBe(seedUsers.length);
    });
  });

  describe('Mutation.updateUser', () => {
    const target = seedUsers[1];
    const apiTarget = apiSeedUsers[1];

    it('updates only the provided fields', async () => {
      const result = await run(UPDATE_USER, { id: target.id, input: { firstName: 'Bobby' } });

      expect(result.errors).toBeUndefined();
      const updated = (result.data as { updateUser: Record<string, string> }).updateUser;
      expect(updated).toMatchObject({
        id: target.id,
        firstName: 'Bobby',
        lastName: target.lastName,
        email: target.email,
        role: target.role,
        createdAt: apiTarget.createdAt,
      });
      expect(await storedUser(target.id)).toMatchObject({ firstName: 'Bobby' });
    });

    it('sets a new updatedAt, even when the input is empty', async () => {
      const result = await run(UPDATE_USER, { id: target.id, input: {} });

      expect(result.errors).toBeUndefined();
      const updated = (result.data as { updateUser: Record<string, string> }).updateUser;
      expect(updated.createdAt).toBe(apiTarget.createdAt);
      expect(Date.parse(updated.updatedAt)).toBeGreaterThan(target.updatedAt.getTime());
      expect((await storedUser(target.id))?.updatedAt.toISOString()).toBe(updated.updatedAt);
    });

    it('trims and lowercases values like createUser', async () => {
      const result = await run(UPDATE_USER, {
        id: target.id,
        input: {
          firstName: '  Robert ',
          lastName: ' Smithson  ',
          email: ' Robert.Smithson@Example.COM ',
          role: '  admin ',
        },
      });

      expect(result.errors).toBeUndefined();
      expect(result.data).toMatchObject({
        updateUser: {
          firstName: 'Robert',
          lastName: 'Smithson',
          email: 'robert.smithson@example.com',
          role: 'admin',
        },
      });
    });

    it.each(['firstName', 'lastName', 'email', 'role'])(
      'rejects null for %s with BAD_USER_INPUT',
      async (field) => {
        const result = await run(UPDATE_USER, { id: target.id, input: { [field]: null } });

        expect(result.data).toBeNull();
        expect(errorCode(result)).toBe('BAD_USER_INPUT');
        expect(errorField(result)).toBe(field);
      },
    );

    describe.each(['firstName', 'lastName', 'role'])('rejects a blank %s', (field) => {
      it.each(['', '   '])('with BAD_USER_INPUT (value: %j)', async (value) => {
        const result = await run(UPDATE_USER, { id: target.id, input: { [field]: value } });

        expect(result.data).toBeNull();
        expect(errorCode(result)).toBe('BAD_USER_INPUT');
        expect(errorField(result)).toBe(field);
      });
    });

    it.each(invalidEmails)('rejects an invalid email with BAD_USER_INPUT (%j)', async (email) => {
      const result = await run(UPDATE_USER, { id: target.id, input: { email } });

      expect(result.data).toBeNull();
      expect(errorCode(result)).toBe('BAD_USER_INPUT');
      expect(errorField(result)).toBe('email');
    });

    it('returns NOT_FOUND for an unknown id', async () => {
      const result = await run(UPDATE_USER, {
        id: 'does-not-exist',
        input: { firstName: 'Nobody' },
      });

      expect(result.data).toBeNull();
      expect(errorCode(result)).toBe('NOT_FOUND');
    });

    it('does not change the user when validation fails', async () => {
      const result = await run(UPDATE_USER, {
        id: target.id,
        input: { firstName: 'Bobby', email: 'not-an-email' },
      });

      expect(errorCode(result)).toBe('BAD_USER_INPUT');
      expect(await storedUser(target.id)).toEqual(target);
    });
  });
});

describe('what resolvers pass to Prisma', () => {
  const id = seedUsers[1].id;

  it('createUser stores validated input', async () => {
    const create = vi.spyOn(users, 'create');
    const input = { ...validCreateInput, firstName: ' Kate ', email: 'Kate.Moore@Example.com' };
    await run(CREATE_USER, { input });

    expect(create.mock.calls).toStrictEqual([[{ data: validCreateInput }]]);
  });

  it('createUser does not call Prisma with invalid input', async () => {
    const create = vi.spyOn(users, 'create');
    await run(CREATE_USER, { input: { ...validCreateInput, email: 'invalid' } });

    expect(create).not.toHaveBeenCalled();
  });

  it('updateUser stores validated input, without the omitted fields', async () => {
    const update = vi.spyOn(users, 'update');
    await run(UPDATE_USER, { id, input: { role: ' admin ' } });

    // toStrictEqual, so omitted fields must not arrive as `undefined` keys.
    expect(update.mock.calls).toStrictEqual([
      [{ where: { id }, data: { role: 'admin', updatedAt: expect.any(Date) } }],
    ]);
  });

  it('updateUser does not call Prisma with null', async () => {
    const update = vi.spyOn(users, 'update');
    await run(UPDATE_USER, { id, input: { role: null } });

    expect(update).not.toHaveBeenCalled();
  });
});

// Resolvers are called directly here, because GraphQL responses hide a skipped conversion.
describe('what resolvers return', () => {
  const { Query, Mutation } = resolvers;
  const id = seedUsers[1].id;
  const apiUser = { __typename: 'User' };

  it('users converts every user', async () => {
    const result = await Query.users({}, {}, context());
    expect(result).toStrictEqual(apiSeedUsers.map((user) => ({ ...apiUser, ...user })));
  });

  it('user converts the user', async () => {
    const result = await Query.user({}, { id }, context());
    expect(result).toStrictEqual({ ...apiUser, ...apiSeedUsers[1] });
  });

  it('createUser converts the created user', async () => {
    const result = await Mutation.createUser({}, { input: validCreateInput }, context());
    expect(result).toMatchObject(apiUser);
  });

  it('updateUser converts the updated user', async () => {
    const result = await Mutation.updateUser({}, { id, input: {} }, context());
    expect(result).toMatchObject(apiUser);
  });
});

describe('authentication', () => {
  const { Query, Mutation } = resolvers;
  const id = seedUsers[1].id;

  /** Every resolver except login, so a new one that forgets the token check fails here. */
  const guarded = [
    ...Object.entries(Query).map(([name, resolve]) => [`Query.${name}`, resolve] as const),
    ...Object.entries(Mutation)
      .filter(([name]) => name !== 'login')
      .map(([name, resolve]) => [`Mutation.${name}`, resolve] as const),
  ];

  it('checks the token in every Query and Mutation resolver except login', () => {
    expect(guarded.map(([name]) => name)).toEqual(
      expect.arrayContaining(['Query.users', 'Query.user', 'Mutation.createUser', 'Mutation.updateUser']),
    );
    expect(guarded.map(([name]) => name)).not.toContain('Mutation.login');
  });

  it('has no me query any more', () => {
    expect(Object.keys(Query)).not.toContain('me');
  });

  it.each(guarded)('%s rejects with UNAUTHENTICATED (401) without a token and never reaches Prisma', async (_name, resolve) => {
    const calls = (['findMany', 'findUnique', 'create', 'update'] as const).map((method) => vi.spyOn(users, method));

    // Arguments don't matter: the token check runs first.
    const call = (resolve as (...args: unknown[]) => Promise<unknown>)({}, { id, input: validCreateInput }, context(null));

    await expect(call).rejects.toMatchObject({
      message: 'Not logged in',
      extensions: { code: 'UNAUTHENTICATED', http: { status: 401 } },
    });
    for (const spy of calls) expect(spy).not.toHaveBeenCalled();
  });

  // `user` is nullable, so GraphQL keeps `data` and sets only that field to null.
  it.each([
    ['users', USERS, undefined, null],
    ['user', USER, { id }, { user: null }],
    ['createUser', CREATE_USER, { input: validCreateInput }, null],
    ['updateUser', UPDATE_USER, { id, input: { firstName: 'Bobby' } }, null],
  ])('%s answers HTTP 401 with an UNAUTHENTICATED error and no data without a token', async (_name, query, variables, data) => {
    const { result, status } = await execute(query, variables, null);

    expect(status).toBe(401);
    expect(result.data).toEqual(data);
    expect(result.errors).toHaveLength(1);
    expect(result.errors?.[0]).toMatchObject({ message: 'Not logged in', extensions: { code: 'UNAUTHENTICATED' } });
    // The http extension sets the status only, and stays out of the response body.
    expect(result.errors?.[0]?.extensions?.http).toBeUndefined();
    expect(await storedUsers()).toEqual(seedUsers);
  });

  describe('Mutation.login', () => {
    it('with valid credentials returns the username and a token for it', async () => {
      const { result, status } = await execute(LOGIN, { username: 'admin', password: 'admin123' }, null);

      expect(result.errors).toBeUndefined();
      expect(status).toBeUndefined(); // Apollo's default, 200
      const login = (result.data as { login: { username: string; token: string } }).login;
      expect(login.username).toBe('admin');
      expect(await tokens.verify(login.token)).toBe('admin');
    });

    it('works without a token (login is the one public operation)', async () => {
      const result = await run(LOGIN, { username: 'admin', password: 'admin123' }, null);

      expect(result.errors).toBeUndefined();
    });

    it.each([
      ['a wrong password', { username: 'admin', password: 'nope' }],
      ['an unknown username', { username: 'nobody', password: 'admin123' }],
      ['empty values', { username: '', password: '' }],
    ])('with %s answers 401 UNAUTHENTICATED and no token', async (_label, variables) => {
      const sign = vi.spyOn(tokens, 'sign');

      const { result, status } = await execute(LOGIN, variables, null);

      expect(status).toBe(401);
      expect(result.data).toBeNull();
      expect(result.errors?.[0]).toMatchObject({
        message: 'Invalid username or password',
        extensions: { code: 'UNAUTHENTICATED' },
      });
      expect(sign).not.toHaveBeenCalled();
    });

    it('returns a converted LoginResult', async () => {
      const result = await Mutation.login({}, { username: 'admin', password: 'admin123' }, context(null));

      expect(result).toStrictEqual({ __typename: 'LoginResult', username: 'admin', token: expect.any(String) });
    });
  });
});
