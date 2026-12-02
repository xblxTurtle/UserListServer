import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.ts';

/** The Prisma delegate resolvers use to read and write users. */
export type UserStore = PrismaClient['user'];

/** A Prisma client for the PostgreSQL database at this connection string. */
export function createPrismaClient(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

/** Reads a required connection string, such as DATABASE_URL, from the environment. */
export function requireDatabaseUrl(name: string): string {
  const url = process.env[name];
  if (url === undefined || url === '') throw new Error(`${name} must be set`);
  return url;
}
