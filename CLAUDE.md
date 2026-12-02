# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

This is the backend of a full-stack "user list" app: a GraphQL API built with Apollo Server 5 and `graphql` 16, written in TypeScript. Clients can list users, get one user, create a user and update a user. Auth is part of GraphQL too: the `login` mutation returns a JWT, clients send it as `Authorization: Bearer <token>`, and every other operation requires it. There are no REST routes and no cookies. Users are stored in PostgreSQL through Prisma 7 (`prisma-client` generator, `@prisma/adapter-pg`). The database also has `systems` and `accounts` tables, which the API does not expose yet. Logins are still hardcoded in memory. The frontend lives in the sibling `../UserListUI`.

## Commands

Node version is pinned in `.nvmrc` (v22.23.2). Run `nvm use` first.

Run `npm install` once: its `postinstall` generates the Prisma client. A local PostgreSQL server must be running.

- `npm run dev`: start the server with GraphQL at `http://localhost:4000/graphql` (Apollo Sandbox opens there in a browser) and restart it on any change under `src/`, `.graphql` included. Uses `node --watch-path`, which Node 22 supports only on macOS and Windows. On Linux, use `npm start` or `node --watch src/index.ts` (which misses `.graphql` edits)
- `npm start`: start the server without watch
- `npm test`: generate the Prisma client, then run all Vitest tests once against the test database (see Tests)
- `npm run codegen`: regenerate types after editing `typeDefs.graphql`
- `npm run codegen:check`: fail, without writing, if the generated types are out of date
- `npm run typecheck`: `codegen:check`, `db:generate`, then `tsc --noEmit` (covers `src/`, `scripts/`, `prisma/` and the config files)
- `npm run hash-password -- <password>`: print a hash to paste into the list in `src/auth/inMemoryCredentialStore.ts`

Database scripts. Each passes `--config prisma7.config.ts`, because the config file does not have the default name, and each works on `DATABASE_URL`. Prisma 7 never runs `generate` or the seed on its own after `migrate dev` or `migrate reset`.

- `npm run db:generate`: generate the Prisma client into `src/generated/prisma/` (gitignored). Rerun after editing `prisma/schema.prisma`
- `npm run db:migrate -- --name <name>`: create a migration from `prisma/schema.prisma` and apply it. Development only
- `npm run db:deploy`: apply pending migrations without creating any
- `npm run db:status`: show which migrations are applied
- `npm run db:seed`: insert the seed data (`src/seedData.ts`: 15 users, 3 systems, 20 accounts) through `prisma/seed.ts`. Existing ids are skipped, so rerunning changes nothing
- `npm run db:reset`: drop every table in `DATABASE_URL`, then reapply all migrations. It does not seed: run `db:seed` after it. Prisma blocks it for AI agents until the user gives explicit consent

Environment variables (read from `.env`, which is gitignored, by `dotenv`):

- `DATABASE_URL`: the development database. Required: startup runs one query and exits with code 1 when the database cannot be reached.
- `TEST_DATABASE_URL`: the database `npm test` deletes and reseeds. Required for tests, which refuse to run when it is unset or equal to `DATABASE_URL`. The migrations create it if it does not exist.
- `PORT` overrides the default port 4000. An invalid value stops startup with exit code 1.
- `JWT_SECRET` signs the tokens (HS256) and must be at least 32 characters, or startup fails. When it is unset, a fixed development secret is used and a warning is printed. With `NODE_ENV=production` it is required. Changing it invalidates every token already issued.
- `NODE_ENV=production` makes `JWT_SECRET` required.

## TypeScript without a build step

Node 22.18+ runs `.ts` files directly by stripping types. There is no `tsx`, no build and no `dist/`. `tsc` only type-checks, because Node never checks types. This means:

- Only erasable syntax is allowed: no `enum`, `namespace` or constructor parameter properties (`erasableSyntaxOnly`).
- Imports use explicit `.ts` extensions (`allowImportingTsExtensions`).
- Type-only imports must use `import type` (`verbatimModuleSyntax`).
- No tsconfig `paths` aliases. Imports stay relative.
- `noUnusedLocals` and `noUnusedParameters` are on. Prefix unused resolver parameters with `_`.

## Schema-first, with separate API and storage models

`src/schema/typeDefs.graphql` is the source of truth for the API. `prisma/schema.prisma` is the source of truth for storage, and the Prisma types generated from it (`User`, `Prisma.UserCreateInput`, `Prisma.UserUpdateInput` in `src/generated/prisma/client.ts`) are the storage model. They are independent, and only `src/api/userMapper.ts` converts between them:

- `src/schema/` uses the generated schema types. Resolvers get Prisma `User` rows from `ctx.users` (the Prisma `user` delegate) and convert them before returning, and `codegen.ts` has no `mappers` pointing at Prisma types.
- `src/api/` holds the boundary helpers that resolvers call:
  - `userValidation.ts` validates GraphQL input. It knows schema types only, never Prisma types.
  - `userMapper.ts` only converts between the two (`Gql.User` from a Prisma `User`, Prisma create and update input from validated GraphQL input), and its types are the drift check. It has no business rules, and accepts input only after validation.

Each resolver runs the steps it needs in this order: validate the input (`parse*Input`), convert it (`fromGql*Input`), call `ctx.users`, convert the result (`toGqlUser`). Keep the logic of each step in `src/api/`: resolvers only call it. There is deliberately no repository or service layer between resolvers and Prisma, because it would only repeat the resolvers.

To change the API:

1. Edit `typeDefs.graphql`.
2. Run `npm run codegen`. Never edit `src/schema/__generated__/types.ts`. Commit it with the schema change.
3. Run `npm run typecheck` and fix what it reports. `npm test` does not check types.

What enforces the separation (do not remove it to silence a type error):

- `nonOptionalTypename` in `codegen.ts`: only the mapper adds `__typename`, so returning an unconverted model is a type error.
- `avoidOptionals.field`: the mapper must set every schema field, nullable ones too.
- `satisfies Record<keyof Gql.*Input, unknown>` in the mapper and the validator (`UPDATE_FIELDS` for updates): every input field must be handled.
- `Validated<T>`: only `userValidation.ts` creates it and the mapper requires it, so converting unvalidated input is a type error. Never cast to it elsewhere.
- `satisfies AppResolvers` in `resolvers.ts`: every Query and Mutation must have a resolver. Never write resolver argument or return types by hand.

List every field in the mapper and never spread. A storage-only column (or relation, such as `accounts`) then stays out of the API with no other change.

To change storage:

1. Edit `prisma/schema.prisma`. Tables and columns are snake_case (`@@map("users")`, `@map("first_name")`), while Prisma fields stay camelCase.
2. Run `npm run db:migrate -- --name <name>`, then `npm run db:generate`. Commit the new folder in `prisma/migrations/`. Never edit a migration that has been applied.
3. Run `npm run typecheck` and update the mapper (and `src/seedData.ts` for a required column).

## Structure

- `src/index.ts`: entry point. Loads `.env`, reads `PORT`, `JWT_SECRET`, `NODE_ENV` and `DATABASE_URL`, creates one Prisma client, checks the connection with `SELECT 1`, and calls `startServer` with `prisma.user`, `inMemoryCredentialStore` and the token config.
- `src/db.ts`: `createPrismaClient(connectionString)` (a `PrismaClient` with the `PrismaPg` adapter), `requireDatabaseUrl(name)` and `UserStore`, the type of `prisma.user`.
- `src/generated/prisma/`: the generated Prisma client (gitignored, never edited). The generator writes ESM `.ts` files with `.ts` imports, so Node runs them by stripping types like the rest of `src/`.
- `src/seedData.ts`: the seed rows as Prisma types, with fixed ids and `createdAt` one minute apart: `seedUsers` (15), `seedSystems` (3) and `seedAccounts` (20, spread unevenly: some users have several, two have none).
- `src/server.ts`: `startServer({ port, users, credentials, tokenConfig })` builds an Express 5 app, mounts Apollo at `/graphql` (`GRAPHQL_PATH`) with `cors()`, `express.json()` and `expressMiddleware` from `@as-integrations/express5`, and returns `{ url, stop }`. `url` is the full GraphQL endpoint. `ApolloServerPluginDrainHttpServer` makes `stop()` close the HTTP server too. It creates one `createTokenService(tokenConfig)`. For each request the `context` function reads the `Authorization` header with `parseBearer`, verifies the token and puts the username (or `null`) in the context, along with the same user store (`prisma.user`), credential store and token service. There is no auth middleware: resolvers check the username themselves. Other paths return Express's 404.
- `src/context.ts`: `AppContext`, which is `{ users: UserStore; credentials: CredentialStore; tokens: TokenService; username: string | null }`. `username` is `null` when the request has no valid token.
- `src/schema/typeDefs.graphql`: the schema (SDL). `typeDefs.ts` reads it from disk once at startup.
- `src/schema/__generated__/types.ts`: generated API types.
- `src/schema/resolvers.ts`: thin resolvers. Every resolver except `login` starts with `requireUsername(ctx.username)`. They validate and convert input, call `ctx.users`, convert the result and turn a missing user into an error. `users` lists by `createdAt`, then `id`. `updateUser` sets `updatedAt` itself and turns Prisma's `P2025` (no row matched) into `NOT_FOUND`. `login` is described under Auth rules.
- `src/api/auth.ts`: `requireUsername(username)`, `invalidCredentials()` and `toGqlLoginResult(username, token)`. Both errors are `UNAUTHENTICATED` with `extensions.http.status: 401`, which makes Apollo answer with HTTP 401. Apollo leaves `http` out of the response body.
- `src/api/userValidation.ts`: `parseCreateUserInput` and `parseUpdateUserInput`.
- `src/api/userMapper.ts`: converts between API types and Prisma types. `toGqlUser` turns the `Date` timestamps into ISO 8601 strings.
- `src/auth/`: login and tokens. It is separate from users and must never import the Prisma client or the seed: a credential is who may log in, not a user in the list.
  - `CredentialStore.ts`: the async interface, `verify(username, password): Promise<boolean>`.
  - `inMemoryCredentialStore.ts`: the hardcoded logins (`{ username, passwordHash }`) and the store, in one module. The logins are stored as precomputed hashes only, with no plaintext passwords in source. The store is a plain object, `inMemoryCredentialStore`, that implements `CredentialStore` over a `Map`. For an unknown username it still verifies against a dummy hash, so response times don't reveal which usernames exist.
  - `password.ts`: `hashPassword` and `verifyPassword`, using async `node:crypto` scrypt with a random salt, stored as `scrypt$<salt>$<hash>` (base64url) and compared with `timingSafeEqual`. A malformed hash verifies as `false` and never throws.
  - `token.ts` (uses `jose`): `TOKEN_TTL_SECONDS` (300), `TokenConfig` (`{ secret }`), `createTokenService(config)`, which rejects secrets under 32 characters and returns `{ sign(username), verify(token) }`, and `parseBearer(header)`. `sign` makes an HS256 JWT whose claims are only `sub` (the username), `iat` and `exp` (`iat` + 300, from one clock reading). `verify` returns the username, or `null` for any bad token, and never throws for one. It accepts only HS256 and requires `sub` and `exp`. `parseBearer` returns the token from `Bearer <token>` (scheme in any case, any whitespace before the token, exactly one token), or `null`.
- `scripts/hash-password.ts`: CLI behind `npm run hash-password`.
- `prisma/schema.prisma`: the models `User` (`users`), `System` (`systems`) and `Account` (`accounts`).
- `prisma/migrations/`: one folder per migration, applied in order. `init` creates all three tables.
- `prisma/seed.ts`: behind `npm run db:seed` (the `migrations.seed` command in `prisma7.config.ts`). Inserts `src/seedData.ts` with `skipDuplicates`.
- `prisma7.config.ts`: the Prisma CLI config: schema, migrations, seed command and `DATABASE_URL`.
- `vitest.config.ts` and `src/test/`: test setup (see Tests).

## Data rules

- Every `User` field is required and never `null`, including `role`. In the schema they are all non-null (`String!` / `ID!`).
- `role` is free text, not an enum.
- Emails do not have to be unique.
- Ids are UUIDs, generated by Prisma (`@default(uuid())`). The column is `TEXT`, not `uuid`, so looking up an id that is not a UUID finds nothing instead of failing. Seed rows have fixed UUID literals, so their ids stay the same across reseeds. Do not generate seed ids at runtime.
- `createdAt` and `updatedAt` are `timestamp(3)` columns and `Date` in Prisma, and ISO 8601 strings in the API. `updateUser` always sets a new `updatedAt`, even when the input is empty. It sets it explicitly, because `@updatedAt` does not change it for an empty update.
- `users` returns the oldest first (`createdAt`, then `id`). Without `orderBy` the order would not be fixed.
- `updateUser` changes only the fields that were provided. The mapper leaves omitted fields out entirely (`omitUndefined`), so they are never written.
- Accounts: a user has many accounts and a system has many accounts. An account is a user's login (`username`) in one system, unique per `(system_id, username)`. A user may have several accounts in the same system. Deleting a user deletes their accounts (`CASCADE`). A system that still has accounts cannot be deleted (`RESTRICT`). `systems.name` is unique.

## Auth rules

- `login(username: String!, password: String!): LoginResult!` is the only operation that needs no token. With matching credentials it returns `{ username, token }` with status 200. Otherwise (wrong password, unknown username or empty strings) it fails with `UNAUTHENTICATED`, the message "Invalid username or password" and status 401. A missing or non-string argument fails GraphQL validation with 400 before any resolver runs. A token sent along with `login` is ignored, valid or not. It sets no cookie.
- Every other operation calls `requireUsername(ctx.username)` before anything else. Without a valid token it fails with `UNAUTHENTICATED`, the message "Not logged in" and status 401, and Prisma is never called.
  - A missing header, another scheme (`Basic ...`), a bare token, or a token that is malformed, tampered with, signed with another secret or algorithm (`alg: none` included), expired or without `sub` all count as no token. So does a token sent as a cookie.
  - A nullable field such as `user` comes back as `null` next to the error.
  - A test in `resolvers.test.ts` calls every Query and Mutation resolver except `login` without a username, so a new resolver that forgets the check fails it.
- The token is valid for 5 minutes from login and is never renewed. There is no clock tolerance, so it is rejected exactly at 5 minutes.
- Tokens are stateless: the server keeps no record of them. One can't be revoked before it expires (a failed login, for example, no longer ends anything), and changing `JWT_SECRET` invalidates them all. Real revocation would need server-side state, such as a denylist.
- Apollo serves the Sandbox page at `/graphql` to a browser without a token, because loading it runs no resolver. Queries sent from Sandbox need a token like any other: run `login` there, then add the `Authorization: Bearer <token>` header in Sandbox's headers panel.
- Usernames are matched exactly (case-sensitive). The token holds only the username.

## Validation and errors

- `UpdateUserInput` fields are nullable in the schema only so they can be left out, because GraphQL cannot express "optional but never null". `parseUpdateUserInput` rejects an explicit `null`.
- `parseCreateUserInput` and `parseUpdateUserInput` trim all values and lowercase emails. They reject blank names or roles and emails that do not match `x@y.z`.
- Every validation failure is a `GraphQLError` with `extensions: { code: 'BAD_USER_INPUT', field }`.
- `updateUser` on an unknown id fails with `NOT_FOUND`. `user(id)` on an unknown id returns `null` and no error.
- Validation runs on GraphQL input, before conversion and before Prisma is called, so failed requests never change data.

## Tests

- Tests sit next to their source as `*.test.ts`, which Vitest finds by default.
- The resolver and server tests use a real PostgreSQL database, `TEST_DATABASE_URL`:
  - `vitest.config.ts` runs `src/test/globalSetup.ts` once, which applies the migrations to it (and creates it if needed). It sets `fileParallelism: false`, because the test files share the `users` table.
  - `src/test/database.ts` exports one `prisma` client per test file (disconnect it in `afterAll`), `resetUsers()` (delete every user, which cascades to their accounts, and insert the seed users, run before each test) and `apiSeedUsers` (the seed users as the API returns them).
  - `src/test/testDatabaseUrl.ts` refuses an unset `TEST_DATABASE_URL` or one equal to `DATABASE_URL`, so tests can never wipe the development database.
  - Tests spy on the delegate methods (`vi.spyOn(prisma.user, 'update')`). The delegate lives as long as the file, so `afterEach` calls `vi.restoreAllMocks()`.
  - The delegate is a proxy: compare it with `toBe`, never `toEqual` or `toMatchObject`, which throw on it.
- `src/api/userMapper.test.ts`: tests the conversions, including timestamps and that storage-only and omitted fields are dropped. It needs no database. Its `@ts-expect-error` lines are checked by `npm run typecheck`, not by `npm test`.
- `src/schema/resolvers.test.ts`: runs real operations through `ApolloServer.executeOperation` against the reseeded test database. Narrow the result with `assert(response.body.kind === 'single')`. It also checks what reaches Prisma, and calls resolvers directly to check that results are converted. `context(username?)` builds the context logged in as `admin` by default (`null` means no valid token), with a real token service and a fake credential store that accepts `admin` / `admin123`, so no test waits on hashing. `response.http.status` is the status a resolver error set, and `undefined` means 200.
- `src/server.test.ts`: starts a real server per test with `startServer({ port: 0, ... })` and sends requests with `fetch`. It covers HTTP status codes, routing, CORS, the context, the `Authorization` header and the `login` mutation. `post()` sends GraphQL as the logged-in `admin`: it logs in on its first call in each test, because hashing makes logins slow. `postWithoutToken()` sends no token, `login(variables, headers?)` sends the mutation, `loginToken(server?)` returns a fresh token, `bearer(token)` builds the header, and `expectUnauthenticated(response, message?)` checks a 401. To tamper with a token, replace its last characters (`slice(0, -4) + 'AAAA'`). The expiry tests use `vi.useFakeTimers({ toFake: ['Date'] })`. Fake only `Date`, because faking timers hangs `fetch`.
- `src/auth/token.test.ts`: tests signing, verifying (expiry at 4:59 and 5:00, tampering, another secret, `alg: none`, another algorithm, missing claims) and `parseBearer`.
- `src/auth/password.test.ts` and `src/auth/inMemoryCredentialStore.test.ts`: test hashing and the store. The store is a single module-level object, so its tests and the auth tests in `server.test.ts` use the hardcoded logins (`admin` / `admin123`, `demo` / `demo123`). These plaintext passwords appear only in tests.
- New behavior is written test-first: add the tests, confirm they fail, then implement.

## Known limitations

- CORS allows any origin on `/graphql` (`cors()` with no options). Preflights allow the `Authorization` header, so a cross-origin client can send its token. That is fine for a token held by the client, but a production deployment should still restrict `origin`.
- Resolvers don't check per-user permissions: any logged-in user can read and change every user. There is no logout mutation.
- Systems and accounts are in the database and the seed, but not in the GraphQL API.
- Typecheck cannot catch these changes, so check them by hand and with tests:
  - a new optional argument that a resolver ignores, or any new argument on a `User` field (a required operation argument is caught only by the direct resolver calls in `resolvers.test.ts`);
  - a new Subscription type, until it is added to `AppResolvers`;
  - a result or `User` field made nullable (the existing code stays type-correct);
  - a resolver that passes raw create input, or validated but unconverted input, straight to Prisma while the API and Prisma input shapes are identical.
- A relation such as `User.accounts` will need its own parent type in codegen (not a storage model), or `toGqlUser` would have to load it eagerly.
- Validation is API-only: seed data and any other writer to the database are not validated, and the database has no checks beyond `NOT NULL`, the unique constraints and the foreign keys. When a second writer appears (an import job, a REST route), move the business rules (email format, not blank) out of `src/api/` and keep the GraphQL-only ones (rejecting null) there.
- Tests need a running PostgreSQL server and run one file at a time.
- `users` has no pagination yet.
- `npm audit` reports one high-severity issue in `@graphql-tools/utils`, which comes in through `@apollo/server`. It affects `@defer` result merging, which this API does not use. A non-breaking `npm audit fix` is available but has not been run.
- `npm audit` also reports three moderate, dev-only `minimatch` advisories through `@graphql-codegen/cli`. Do not run `npm audit fix --force`: it downgrades the CLI to v5.
