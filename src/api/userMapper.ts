import type * as Db from '../generated/prisma/client.ts';
import type * as Gql from '../schema/__generated__/types.ts';
import type { Validated, ValidUpdateUserInput } from './userValidation.ts';

// The only place where schema types meet Prisma types. List every field, never spread.

export function toGqlUser(user: Db.User): Gql.User {
  return {
    __typename: 'User',
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

export function fromGqlCreateInput(input: Validated<Gql.CreateUserInput>): Db.Prisma.UserCreateInput {
  return {
    firstName: input.firstName,
    lastName: input.lastName,
    email: input.email,
    role: input.role,
  } satisfies Record<keyof Gql.CreateUserInput, unknown>;
}

export function fromGqlUpdateInput(input: Validated<ValidUpdateUserInput>): Db.Prisma.UserUpdateInput {
  // Annotated, because TypeScript cannot check for unknown Prisma fields through omitUndefined.
  const update: Db.Prisma.UserUpdateInput = {
    firstName: input.firstName,
    lastName: input.lastName,
    email: input.email,
    role: input.role,
  } satisfies Record<keyof Gql.UpdateUserInput, unknown>;
  return omitUndefined(update);
}

/** An omitted field must stay omitted, so it is never written. */
function omitUndefined<T extends object>(value: T): Partial<T> {
  const entries = Object.entries(value).filter(([, fieldValue]) => fieldValue !== undefined);
  return Object.fromEntries(entries) as Partial<T>;
}
