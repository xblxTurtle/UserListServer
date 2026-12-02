import 'dotenv/config';

/**
 * TEST_DATABASE_URL, which tests delete and reseed. Throws when it is unset or the same as
 * DATABASE_URL, so tests can never wipe the development database.
 */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (url === undefined || url === '') {
    throw new Error('TEST_DATABASE_URL must be set (in .env) to a database that tests may wipe');
  }
  if (url === process.env.DATABASE_URL) {
    throw new Error('TEST_DATABASE_URL must not be the same as DATABASE_URL');
  }
  return url;
}
