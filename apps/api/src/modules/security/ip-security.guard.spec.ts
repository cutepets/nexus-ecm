import type { ExecutionContext } from '@nestjs/common';
import { IpSecurityGuard } from './ip-security.guard';

function makeContext(req: { ip?: string; path?: string }): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => req,
    }),
  } as unknown as ExecutionContext;
}

describe('IpSecurityGuard', () => {
  it('normalizes request.ip via extractHttpClientIp and forwards to IpSecurityService.assertAccessAllowed', async () => {
    const geoIp = {
      isCountryFilteringEnabled: jest.fn().mockReturnValue(true),
      countryCode: jest.fn().mockReturnValue('VN'),
    };
    const ipSecurity = {
      assertAccessAllowed: jest.fn().mockResolvedValue({ allowed: true, reason: 'ALLOWED' }),
    };
    const guard = new IpSecurityGuard(geoIp as never, ipSecurity as never);

    const allowed = await guard.canActivate(
      makeContext({ ip: '::ffff:203.0.113.10', path: '/api/v1/auth/login' }),
    );

    expect(allowed).toBe(true);
    expect(ipSecurity.assertAccessAllowed).toHaveBeenCalledWith(
      expect.objectContaining({
        ip: '203.0.113.10',
        path: '/api/v1/auth/login',
        geoIpEnabled: true,
      }),
    );
  });
});
