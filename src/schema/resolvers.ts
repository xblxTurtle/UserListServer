import { GraphQLError } from 'graphql';
import { Prisma } from '../generated/prisma/client.ts';
import { invalidCredentials, requireUsername, toGqlLoginResult } from '../api/auth.ts';
import { fromGqlCreateInput, fromGqlUpdateInput, toGqlUser } from '../api/userMapper.ts';
import { parseCreateUserInput, parseUpdateUserInput } from '../api/userValidation.ts';
import type { MutationResolvers, QueryResolvers, Resolvers } from './__generated__/types.ts';

/**
 * Generated resolver keys are optional, so require every operation in the schema.
 * Every resolver except login starts with `requireUsername(ctx.username)`.
 */
type AppResolvers = Resolvers & {
  Query: Required<QueryResolvers>;
  Mutation: Required<MutationResolvers>;
};

/** Oldest first, with id as a tiebreaker, so the order is stable. */
const USER_ORDER = [{ createdAt: 'asc' }, { id: 'asc' }] satisfies Prisma.UserOrderByWithRelationInput[];

/** Prisma's error for an update or delete whose `where` matched no row. */
function isRecordNotFound(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025';
}

export const resolvers = {
  Query: {
    users: async (_parent, _args, ctx) => {
      requireUsername(ctx.username);
      const users = await ctx.users.findMany({ orderBy: USER_ORDER });
      return users.map(toGqlUser);
    },

    user: async (_parent, args, ctx) => {
      requireUsername(ctx.username);
      const user = await ctx.users.findUnique({ where: { id: args.id } });
      return user && toGqlUser(user);
    },
  },

  Mutation: {
    // The one operation that needs no session.
    // A token sent along with it is ignored, valid or not.
    login: async (_parent, { username, password }, ctx) => {
      if (!(await ctx.credentials.verify(username, password))) throw invalidCredentials();
      return toGqlLoginResult(username, await ctx.tokens.sign(username));
    },

    createUser: async (_parent, args, ctx) => {
      requireUsername(ctx.username);
      const valid = parseCreateUserInput(args.input);
      const created = await ctx.users.create({ data: fromGqlCreateInput(valid) });
      return toGqlUser(created);
    },

    updateUser: async (_parent, args, ctx) => {
      requireUsername(ctx.username);
      const valid = parseUpdateUserInput(args.input);
      try {
        const updated = await ctx.users.update({
          where: { id: args.id },
          // Set here rather than left to @updatedAt, so an empty update still changes it.
          data: { ...fromGqlUpdateInput(valid), updatedAt: new Date() },
        });
        return toGqlUser(updated);
      } catch (error) {
        if (isRecordNotFound(error)) {
          throw new GraphQLError(`User ${args.id} not found`, {
            extensions: { code: 'NOT_FOUND' },
          });
        }
        throw error;
      }
    },
  },
} satisfies AppResolvers;
