import { inMemoryCredentialStore } from './auth/inMemoryCredentialStore.ts';
import { startServer } from './server.ts';
import { InMemoryUserRepository } from './users/InMemoryUserRepository.ts';
import { seedUsers } from './users/seed.ts';

const DEFAULT_PORT = 4000;

function parsePort(value: string | undefined): number {
  if (value === undefined || value === '') return DEFAULT_PORT;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`PORT must be an integer from 0 to 65535, got "${value}"`);
  }
  return port;
}

// Development only: anyone with the source can forge tokens with it.
const DEV_JWT_SECRET = 'dev-only-jwt-secret-do-not-use-in-production';

function readJwtSecret(value: string | undefined, production: boolean): string {
  if (value !== undefined && value !== '') return value;
  if (production) throw new Error('JWT_SECRET must be set in production');
  console.warn('JWT_SECRET is not set; using an insecure development secret.');
  return DEV_JWT_SECRET;
}

try {
  const port = parsePort(process.env.PORT);
  const users = new InMemoryUserRepository(seedUsers);
  const production = process.env.NODE_ENV === 'production';
  const tokenConfig = { secret: readJwtSecret(process.env.JWT_SECRET, production) };
  const { url } = await startServer({ port, users, credentials: inMemoryCredentialStore, tokenConfig });
  console.log(`GraphQL server ready at ${url}`);
} catch (error) {
  console.error('Failed to start server:', error);
  process.exit(1);
}
