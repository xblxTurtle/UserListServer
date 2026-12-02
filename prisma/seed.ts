// Behind `npm run db:seed`: inserts the dummy data from src/seedData.ts into DATABASE_URL.
// Rows whose id already exists are skipped, so running it twice changes nothing.
import 'dotenv/config';
import { createPrismaClient, requireDatabaseUrl } from '../src/db.ts';
import { seedAccounts, seedSystems, seedUsers } from '../src/seedData.ts';

const prisma = createPrismaClient(requireDatabaseUrl('DATABASE_URL'));

try {
  // Users and systems first: accounts reference both.
  const [users, systems, accounts] = await prisma.$transaction([
    prisma.user.createMany({ data: [...seedUsers], skipDuplicates: true }),
    prisma.system.createMany({ data: [...seedSystems], skipDuplicates: true }),
    prisma.account.createMany({ data: [...seedAccounts], skipDuplicates: true }),
  ]);
  console.log(
    `Seeded ${users.count} users, ${systems.count} systems, ${accounts.count} accounts (existing rows skipped).`,
  );
} finally {
  await prisma.$disconnect();
}
