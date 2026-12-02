// Dummy data behind `npm run db:seed`: 15 users, 3 systems, 20 accounts.
// Ids are fixed literals so they stay the same across reseeds; rows whose id
// already exists are skipped, so running it twice changes nothing.
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import type { Prisma } from '../src/generated/prisma/client.ts';

const BASE_TIME = Date.parse('2026-01-15T09:00:00.000Z');
const MINUTE = 60_000;

/** Rows get createdAt one minute apart, in list order, so ordering by createdAt is stable. */
function at(index: number): Date {
  return new Date(BASE_TIME + index * MINUTE);
}

const userRows = [
  ['0698ae11-d8d0-4227-b40f-3d121059462d', 'Alice', 'Johnson', 'admin'],
  ['33b1cf43-e822-44d6-bfab-d1150dfccdb1', 'Bob', 'Smith', 'editor'],
  ['36d0dca3-4ae6-422b-b58d-4cbb349e2d40', 'Carol', 'Williams', 'viewer'],
  ['a8802ab3-ca36-437a-83a7-dc0086e53556', 'David', 'Brown', 'editor'],
  ['73a0e7e9-7336-4c24-82e9-c07f0b4e903e', 'Eva', 'Martinez', 'viewer'],
  ['bd6a517d-b332-4496-9d80-524e400f8975', 'Frank', 'Garcia', 'viewer'],
  ['34ea0cdf-cf72-48e6-a56d-3d8ebc563090', 'Grace', 'Lee', 'admin'],
  ['1002f6c4-d5b8-4782-b169-9835d411d8c2', 'Henry', 'Wilson', 'viewer'],
  ['7ead75ca-59a3-4bbe-b86c-c4cd0d5faca9', 'Irene', 'Taylor', 'viewer'],
  ['530a4b81-a950-467d-8307-5975ee808936', 'Jack', 'Anderson', 'editor'],
  ['3b84505c-e4eb-481e-90cb-14895a750c2c', 'Karen', 'Thomas', 'viewer'],
  ['8ec83163-3102-442c-93d8-6fcb3d7f9b00', 'Leo', 'Moore', 'editor'],
  ['f4b8692b-2f82-4133-bf09-bcabab96f2fd', 'Mia', 'Jackson', 'viewer'],
  ['dcc9fd73-1bac-4cc8-99f8-f0b7f15c15ef', 'Nathan', 'White', 'admin'],
  ['0a9981da-7f89-4af1-83cf-26a32b6b1edb', 'Olivia', 'Harris', 'viewer'],
] as const;

type UserKey = Lowercase<(typeof userRows)[number][1]>;

const users: Prisma.UserCreateManyInput[] = userRows.map(([id, firstName, lastName, role], i) => ({
  id,
  firstName,
  lastName,
  email: `${firstName}.${lastName}@example.com`.toLowerCase(),
  role,
  createdAt: at(i),
  updatedAt: at(i),
}));

const userId = Object.fromEntries(
  userRows.map(([id, firstName]) => [firstName.toLowerCase(), id]),
) as Record<UserKey, string>;

const systemId = {
  crm: '3e7a02c6-d7bc-45c1-b3b0-1aead41f0341',
  helpdesk: '524903b9-164a-47a0-854e-34ac778d11db',
  payroll: '93bdffa2-8729-4287-ac89-ac3bd842a284',
} as const;

const systems: Prisma.SystemCreateManyInput[] = [
  { id: systemId.crm, name: 'CRM', createdAt: at(0), updatedAt: at(0) },
  { id: systemId.helpdesk, name: 'Helpdesk', createdAt: at(1), updatedAt: at(1) },
  { id: systemId.payroll, name: 'Payroll', createdAt: at(2), updatedAt: at(2) },
];

// Spread unevenly on purpose: Alice has 3 accounts, Bob has two in the same system,
// and Mia and Olivia have none.
const accountRows: [id: string, user: UserKey, system: keyof typeof systemId, username: string][] = [
  ['a6918e1b-180f-49bc-a4a6-7636034615d7', 'alice', 'crm', 'ajohnson'],
  ['f683ed13-6e16-4900-8324-643294dc4952', 'alice', 'helpdesk', 'alice.j'],
  ['d85c2cb6-61a3-4dee-8bbd-c5b20a91b12c', 'alice', 'payroll', 'AJ1001'],
  ['046c6451-1dc6-4d42-851e-5984453082ed', 'bob', 'crm', 'bsmith'],
  ['2dc82478-1844-4c49-8457-81fef77df90d', 'bob', 'crm', 'bsmith-admin'],
  ['725eac33-e532-4cc8-b33e-4b1adf17cb58', 'carol', 'helpdesk', 'carol.w'],
  ['c64e2708-4443-40b9-a1d1-d62812d1133c', 'david', 'crm', 'dbrown'],
  ['483e831e-dde9-4e00-9bc2-b74bf98e2e57', 'david', 'payroll', 'DB1004'],
  ['51ce7adb-5361-4b0e-b81c-508885de6963', 'eva', 'helpdesk', 'eva.m'],
  ['a5b715d1-7fa9-4f51-af15-666a0e472fce', 'frank', 'payroll', 'FG1006'],
  ['37278109-1517-4064-a018-0bc76bc8e523', 'grace', 'crm', 'glee'],
  ['30cc4ee4-e9d9-4ada-a4a4-41e5ab0feab8', 'grace', 'helpdesk', 'grace.l'],
  ['05130a87-3a62-46d7-8edd-80a281493397', 'henry', 'helpdesk', 'henry.w'],
  ['d79a4225-392a-48d1-a596-5ab55d963a8c', 'irene', 'payroll', 'IT1009'],
  ['93d7afc2-7e9c-4066-8cec-148073e788f6', 'jack', 'crm', 'janderson'],
  ['29b40402-5972-4f40-baeb-c55772d0272e', 'jack', 'helpdesk', 'jack.a'],
  ['7e399fdf-1bad-4199-8aa2-ea10498ada7b', 'karen', 'crm', 'kthomas'],
  ['f4d861b3-0a8e-4cdf-8d60-0842a4ccc098', 'leo', 'payroll', 'LM1012'],
  ['4236fb54-87c0-4905-b175-cbab5b03fe2f', 'nathan', 'crm', 'nwhite'],
  ['2643a469-2e3f-4367-b2f9-7c4b1f00fedd', 'nathan', 'payroll', 'NW1014'],
];

const accounts: Prisma.AccountCreateManyInput[] = accountRows.map(([id, user, system, username], i) => ({
  id,
  userId: userId[user],
  systemId: systemId[system],
  username,
  createdAt: at(i),
  updatedAt: at(i),
}));

const connectionString = process.env['DATABASE_URL'];
if (!connectionString) {
  throw new Error('DATABASE_URL is not set');
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

try {
  // Users and systems first: accounts reference both.
  const [u, s, a] = await prisma.$transaction([
    prisma.user.createMany({ data: users, skipDuplicates: true }),
    prisma.system.createMany({ data: systems, skipDuplicates: true }),
    prisma.account.createMany({ data: accounts, skipDuplicates: true }),
  ]);
  console.log(`Seeded ${u.count} users, ${s.count} systems, ${a.count} accounts (existing rows skipped).`);
} finally {
  await prisma.$disconnect();
}
