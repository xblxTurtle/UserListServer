import { GraphQLError } from 'graphql';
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

export const resolvers = {
  Query: {
    users: async (_parent, _args, ctx) => {
      requireUsername(ctx.username);
      const users = await ctx.users.list();
      return users.map(toGqlUser);
    },

    user: async (_parent, args, ctx) => {
      requireUsername(ctx.username);
      const user = await ctx.users.getById(args.id);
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
      const created = await ctx.users.create(fromGqlCreateInput(valid));
      return toGqlUser(created);
    },

    updateUser: async (_parent, args, ctx) => {
      requireUsername(ctx.username);
      const valid = parseUpdateUserInput(args.input);
      const updated = await ctx.users.update(args.id, fromGqlUpdateInput(valid));
      if (!updated) {
        throw new GraphQLError(`User ${args.id} not found`, {
          extensions: { code: 'NOT_FOUND' },
        });
      }
      return toGqlUser(updated);
    },
  },
} satisfies AppResolvers;
