import { beforeAll, describe, expect, it } from 'vitest';
import {
  extractTokenFromRequest,
  hashPassword,
  signAuthToken,
  verifyAuthToken,
  verifyPassword,
} from '@/lib/services/auth';

beforeAll(() => {
  process.env.JWT_SECRET = 'test-secret-key-that-is-at-least-32-bytes-long';
});

describe('auth crypto helpers', () => {
  it('hashes and verifies passwords with bcrypt', async () => {
    const hash = await hashPassword('StrongPass!123');
    expect(hash).not.toBe('StrongPass!123');
    expect(await verifyPassword('StrongPass!123', hash)).toBe(true);
    expect(await verifyPassword('WrongPass!123', hash)).toBe(false);
  });

  it('signs and verifies JWT claims and rejects expired or tampered tokens', async () => {
    const token = await signAuthToken(
      { sub: '11111111-1111-4111-8111-111111111111', email: 'a@b.com', isEval: true },
      60
    );
    const claims = await verifyAuthToken(token);
    expect(claims).toEqual({
      sub: '11111111-1111-4111-8111-111111111111',
      email: 'a@b.com',
      isEval: true,
    });

    const expired = await signAuthToken(
      { sub: '11111111-1111-4111-8111-111111111111', email: 'a@b.com', isEval: false },
      -1
    );
    await expect(verifyAuthToken(expired)).rejects.toThrow();
    await expect(verifyAuthToken(`${token}x`)).rejects.toThrow();
  });

  it('prefers Bearer header over cookie when extracting tokens', () => {
    const req = new Request('http://localhost/api/profile', {
      headers: {
        authorization: 'Bearer header-token',
        cookie: 'twiggy_token=cookie-token',
      },
    });
    expect(extractTokenFromRequest(req)).toBe('header-token');

    const cookieReq = new Request('http://localhost/api/profile', {
      headers: { cookie: 'other=1; twiggy_token=cookie-token' },
    });
    expect(extractTokenFromRequest(cookieReq)).toBe('cookie-token');
  });
});
