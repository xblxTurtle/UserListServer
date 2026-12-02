import { decodeJwt, decodeProtectedHeader, SignJWT } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTokenService, parseBearer, TOKEN_TTL_SECONDS } from './token.ts';

const SECRET = 'test-jwt-secret-at-least-32-characters!';
const tokens = createTokenService({ secret: SECRET });
const key = new TextEncoder().encode(SECRET);

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

afterEach(() => {
  vi.useRealTimers();
});

describe('createTokenService', () => {
  it('signs a token that verifies back to the username', async () => {
    const token = await tokens.sign('admin');

    expect(token.split('.')).toHaveLength(3);
    expect(await tokens.verify(token)).toBe('admin');
  });

  it('signs with HS256 and puts the username in sub, valid for 5 minutes from iat', async () => {
    const token = await tokens.sign('demo');

    expect(decodeProtectedHeader(token)).toMatchObject({ alg: 'HS256' });
    const claims = decodeJwt(token);
    expect(claims.sub).toBe('demo');
    expect(TOKEN_TTL_SECONDS).toBe(300);
    expect(claims.exp! - claims.iat!).toBe(TOKEN_TTL_SECONDS);
  });

  it('keeps nothing but the username and the times in the payload', async () => {
    const claims = decodeJwt(await tokens.sign('admin'));

    expect(Object.keys(claims).sort()).toEqual(['exp', 'iat', 'sub']);
  });

  it('accepts a token just before 5 minutes have passed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const token = await tokens.sign('admin');

    vi.setSystemTime(Date.now() + (TOKEN_TTL_SECONDS - 1) * 1000);

    expect(await tokens.verify(token)).toBe('admin');
  });

  it('rejects a token once 5 minutes have passed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const token = await tokens.sign('admin');

    vi.setSystemTime(Date.now() + TOKEN_TTL_SECONDS * 1000);

    expect(await tokens.verify(token)).toBeNull();
  });

  it('rejects a token with a tampered signature', async () => {
    const token = await tokens.sign('admin');

    expect(await tokens.verify(`${token.slice(0, -4)}AAAA`)).toBeNull();
  });

  it('rejects a token whose payload was changed', async () => {
    const [header, , signature] = (await tokens.sign('demo')).split('.');
    const forged = base64url({ sub: 'admin', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 });

    expect(await tokens.verify(`${header}.${forged}.${signature}`)).toBeNull();
  });

  it('rejects a token signed with another secret', async () => {
    const other = createTokenService({ secret: 'another-jwt-secret-of-32-characters!!' });

    expect(await tokens.verify(await other.sign('admin'))).toBeNull();
  });

  it('rejects an unsigned token (alg: none)', async () => {
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${base64url({ alg: 'none', typ: 'JWT' })}.${base64url({ sub: 'admin', iat: now, exp: now + 300 })}.`;

    expect(await tokens.verify(unsigned)).toBeNull();
  });

  it('rejects a token signed with the right secret but another algorithm', async () => {
    const token = await new SignJWT({}).setProtectedHeader({ alg: 'HS512' }).setSubject('admin').setIssuedAt().setExpirationTime('5m').sign(key);

    expect(await tokens.verify(token)).toBeNull();
  });

  it('rejects a token without a subject', async () => {
    const token = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('5m').sign(key);

    expect(await tokens.verify(token)).toBeNull();
  });

  it('rejects a token without an expiry', async () => {
    const token = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject('admin').setIssuedAt().sign(key);

    expect(await tokens.verify(token)).toBeNull();
  });

  it.each(['', 'not-a-jwt', 'a.b.c', 'Bearer x'])('returns null, never throws, for %j', async (value) => {
    await expect(tokens.verify(value)).resolves.toBeNull();
  });

  it('refuses a secret shorter than 32 characters', () => {
    expect(() => createTokenService({ secret: 'too-short' })).toThrow(/32 characters/);
  });
});

describe('parseBearer', () => {
  it.each([
    ['Bearer abc.def.ghi', 'abc.def.ghi'],
    ['bearer abc.def.ghi', 'abc.def.ghi'],
    ['BEARER abc.def.ghi', 'abc.def.ghi'],
    ['Bearer  abc.def.ghi', 'abc.def.ghi'],
    ['  Bearer abc.def.ghi  ', 'abc.def.ghi'],
  ])('reads the token from %j', (header, token) => {
    expect(parseBearer(header)).toBe(token);
  });

  it.each([
    ['no header', undefined],
    ['an empty header', ''],
    ['another scheme', 'Basic YWRtaW46YWRtaW4xMjM='],
    ['the scheme alone', 'Bearer'],
    ['the scheme and a space', 'Bearer '],
    ['a bare token', 'abc.def.ghi'],
    ['two tokens', 'Bearer abc def'],
    ['a scheme glued to the token', 'Bearerabc.def.ghi'],
  ])('returns null for %s', (_label, header) => {
    expect(parseBearer(header)).toBeNull();
  });
});
