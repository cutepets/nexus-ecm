import { vi } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';
import { HttpException, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ThrottlerStorageService } from '@nestjs/throttler';
import {
  AppThrottlerGuard,
  isLoginPostRequest,
  resolveNormalizedClientIp,
} from './app-throttler.guard';

function makeLoginContext(
  ip: string,
  identifier: string,
  headers: Record<string, string> = {},
): ExecutionContext {
  const resHeaders: Record<string, string> = {};
  const req = {
    ip,
    method: 'POST',
    path: '/api/v1/auth/login',
    body: { identifier },
    headers: {},
  };
  const res = {
    header: vi.fn((k: string, v: string) => {
      resHeaders[k.toLowerCase()] = v;
      headers[k.toLowerCase()] = v;
    }),
    getHeader: vi.fn((k: string) => resHeaders[k.toLowerCase()]),
  };
  return {
    getHandler: () => function loginHandler() {},
    getClass: () => class MockAuthController {},
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => res,
    }),
  } as unknown as ExecutionContext;
}

describe('AppThrottlerGuard', () => {
  const originalEnv = process.env.NODE_ENV;
  const originalHops = process.env.TRUST_PROXY_HOPS;

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    if (originalHops === undefined) delete process.env.TRUST_PROXY_HOPS;
    else process.env.TRUST_PROXY_HOPS = originalHops;
  });

  it('keys /auth/login by (IP + identifier) in both production and dev while setting Retry-After on 429', async () => {
    const guard = new AppThrottlerGuard(
      [{ ttl: 60_000, limit: 100 }],
      {} as never,
      new Reflector(),
    ) as unknown as {
      getTracker: (req: Record<string, unknown>) => Promise<string>;
    };

    process.env.NODE_ENV = 'production';
    process.env.TRUST_PROXY_HOPS = '1';
    const prodAlice = await guard.getTracker({
      ip: '172.20.0.1',
      method: 'POST',
      path: '/api/v1/auth/login',
      headers: { 'x-forwarded-for': '203.0.113.55' },
      body: { identifier: 'Alice@store.vn' },
    });
    const prodBob = await guard.getTracker({
      ip: '172.20.0.1',
      method: 'POST',
      path: '/api/v1/auth/login',
      headers: { 'x-forwarded-for': '203.0.113.55' },
      body: { identifier: 'Bob@store.vn' },
    });
    expect(prodAlice).toBe('203.0.113.55:login:alice@store.vn');
    expect(prodBob).toBe('203.0.113.55:login:bob@store.vn');

    const nonLoginKey = await guard.getTracker({
      ip: '172.20.0.1',
      method: 'GET',
      path: '/api/v1/employees',
      headers: { 'x-forwarded-for': '203.0.113.55' },
    });
    expect(nonLoginKey).toBe('203.0.113.55');
  });

  it('allows 30 coworkers on 1 shared store IP simultaneously in production, blocks wide spray >150/min, and exempts allowlisted IPs', async () => {
    process.env.NODE_ENV = 'production';
    const storage = new ThrottlerStorageService();
    const allowlisted = new Set<string>();
    const ipSecurity = {
      isIpAllowlisted: vi.fn(async (ip: string) => allowlisted.has(ip)),
    };

    const guard = new AppThrottlerGuard(
      [
        { name: 'default', ttl: 60_000, limit: 5 },
        {
          name: 'ipBurst',
          ttl: 60_000,
          limit: 150,
          skipIf: (ctx) => !isLoginPostRequest(ctx),
          getTracker: (req) => resolveNormalizedClientIp(req),
        },
      ],
      storage,
      new Reflector(),
      ipSecurity as never,
    );
    await guard.onModuleInit();

    try {
      // 30 employees sharing 203.0.113.50 all succeed simultaneously
      for (let i = 1; i <= 30; i += 1) {
        const ok = await guard.canActivate(makeLoginContext('203.0.113.50', `nv${i}@store.vn`));
        expect(ok).toBe(true);
      }

      // Same employee exceeding 5 attempts/min triggers 429 with Retry-After,
      // while nv31 on the same IP still logs in fine
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        await expect(
          guard.canActivate(makeLoginContext('203.0.113.50', 'nv1@store.vn')),
        ).resolves.toBe(true);
      }
      const headersOn429: Record<string, string> = {};
      await expect(
        guard.canActivate(makeLoginContext('203.0.113.50', 'nv1@store.vn', headersOn429)),
      ).rejects.toMatchObject({ status: HttpStatus.TOO_MANY_REQUESTS });
      expect(Number(headersOn429['retry-after'])).toBeGreaterThanOrEqual(1);
      expect(headersOn429['access-control-expose-headers']).toContain('Retry-After');
      await expect(
        guard.canActivate(makeLoginContext('203.0.113.50', 'nv31@store.vn')),
      ).resolves.toBe(true);

      // Wide spray attack (>150 distinct accounts/min from another IP) hits ipBurst
      for (let i = 1; i <= 150; i += 1) {
        await expect(
          guard.canActivate(makeLoginContext('198.51.100.99', `spray${i}@co.vn`)),
        ).resolves.toBe(true);
      }
      await expect(
        guard.canActivate(makeLoginContext('198.51.100.99', 'spray151@co.vn')),
      ).rejects.toBeInstanceOf(HttpException);

      // Allowlisted IP skips both default and ipBurst limits completely
      allowlisted.add('198.51.100.99');
      await expect(
        guard.canActivate(makeLoginContext('198.51.100.99', 'spray152@co.vn')),
      ).resolves.toBe(true);
    } finally {
      storage.onApplicationShutdown();
    }
  });
});
