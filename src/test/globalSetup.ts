import { execFileSync } from 'node:child_process';
import { testDatabaseUrl } from './testDatabaseUrl.ts';

/** Applies the migrations to the test database (and creates it if it is missing). */
export default function setup(): void {
  execFileSync('npx', ['prisma', 'migrate', 'deploy', '--config', 'prisma7.config.ts'], {
    env: { ...process.env, DATABASE_URL: testDatabaseUrl() },
    stdio: 'pipe',
  });
}
