import { createPrismaClient } from '../db.ts';
import { seedUsers } from '../seedData.ts';
import { testDatabaseUrl } from './testDatabaseUrl.ts';

/** One client per test file. Call `prisma.$disconnect()` in the file's afterAll. */
export const prisma = createPrismaClient(testDatabaseUrl());

/** Deletes every user and inserts the seed users again. Call it before each test. */
export async function resetUsers(): Promise<void> {
  await prisma.user.deleteMany();
  await prisma.user.createMany({ data: [...seedUsers] });
}

/** The seed users as the API returns them, with ISO 8601 timestamps. */
export const apiSeedUsers = seedUsers.map((user) => ({
  ...user,
  createdAt: user.createdAt.toISOString(),
  updatedAt: user.updatedAt.toISOString(),
}));
