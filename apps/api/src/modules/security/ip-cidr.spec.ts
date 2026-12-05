import {
  InvalidIpOrCidrError,
  buildIpBlockList,
  canEnableStrictAllowlist,
  canRemoveAllowlistEntry,
  evaluateIpAccess,
  extractClientIp,
  extractHttpClientIp,
  isHealthCheckPath,
  isIpInAllowlist,
  isLoopbackIp,
  isPrivateBridgeIp,
  parseIpOrCidr,
  tryNormalizeIpAddress,
} from './ip-cidr';

describe('ip-cidr pure security utilities', () => {
  describe('normalization and parsing (single IP + CIDR)', () => {
    it('normalizes IPv4, IPv4-mapped IPv6, and canonical IPv6 addresses', () => {
      expect(tryNormalizeIpAddress(' 203.0.113.10 ')).toBe('203.0.113.10');
      expect(tryNormalizeIpAddress('::ffff:203.0.113.10')).toBe('203.0.113.10');
      expect(tryNormalizeIpAddress('::FFFF:192.168.1.5')).toBe('192.168.1.5');
      expect(tryNormalizeIpAddress('0:0:0:0:0:ffff:10.0.0.1')).toBe('10.0.0.1');
      expect(tryNormalizeIpAddress('2001:0DB8:0000:0000:0000:0000:0000:0001')).toBe(
        '2001:db8::1',
      );
      expect(tryNormalizeIpAddress('not-an-ip')).toBeNull();
      expect(tryNormalizeIpAddress('')).toBeNull();
    });

    it('canonicalizes CIDR subnets down to their network address', () => {
      expect(parseIpOrCidr('192.168.1.55/24')).toEqual({
        kind: 'cidr',
        family: 4,
        address: '192.168.1.0',
        prefix: 24,
        normalized: '192.168.1.0/24',
      });
      expect(parseIpOrCidr('::ffff:10.20.30.40/16')).toEqual({
        kind: 'cidr',
        family: 4,
        address: '10.20.0.0',
        prefix: 16,
        normalized: '10.20.0.0/16',
      });
      expect(parseIpOrCidr('2001:0db8:0001:0002::99/64')).toEqual({
        kind: 'cidr',
        family: 6,
        address: '2001:db8:1:2::',
        prefix: 64,
        normalized: '2001:db8:1:2::/64',
      });
      expect(parseIpOrCidr('203.0.113.10')).toEqual({
        kind: 'ip',
        family: 4,
        address: '203.0.113.10',
        prefix: 32,
        normalized: '203.0.113.10',
      });
    });

    it('rejects /0 ranges and invalid IP/CIDR inputs', () => {
      expect(() => parseIpOrCidr('0.0.0.0/0')).toThrow(InvalidIpOrCidrError);
      expect(() => parseIpOrCidr('::/0')).toThrow(InvalidIpOrCidrError);
      expect(() => parseIpOrCidr('192.168.1.0/33')).toThrow(InvalidIpOrCidrError);
      expect(() => parseIpOrCidr('2001:db8::/129')).toThrow(InvalidIpOrCidrError);
      expect(() => parseIpOrCidr('192.168.1.0/abc')).toThrow(InvalidIpOrCidrError);
      expect(() => parseIpOrCidr('192.168.1.0/24/1')).toThrow(InvalidIpOrCidrError);
      expect(() => parseIpOrCidr('   ')).toThrow(InvalidIpOrCidrError);
    });
  });

  describe('CIDR & single IP allowlist matching', () => {
    it('matches IPv4, IPv4-mapped IPv6, and IPv6 addresses against single IPs and CIDRs', () => {
      const list = buildIpBlockList([
        '203.0.113.10',
        '10.20.0.0/16',
        '2001:db8:abcd::/48',
      ]);

      expect(isIpInAllowlist('203.0.113.10', list)).toBe(true);
      expect(isIpInAllowlist('::ffff:203.0.113.10', list)).toBe(true);
      expect(isIpInAllowlist('203.0.113.11', list)).toBe(false);

      expect(isIpInAllowlist('10.20.255.1', list)).toBe(true);
      expect(isIpInAllowlist('::ffff:10.20.5.7', list)).toBe(true);
      expect(isIpInAllowlist('10.21.0.1', list)).toBe(false);

      expect(isIpInAllowlist('2001:db8:abcd:0012::9', list)).toBe(true);
      expect(isIpInAllowlist('2001:db8:abce::1', list)).toBe(false);
    });
  });

  describe('real client IP extraction for HTTP and WebSocket behind proxy', () => {
    it('extracts right-most trusted hop and ignores spoofed left-hand X-Forwarded-For values', () => {
      // Client sends spoofed "1.2.3.4", Caddy appends real IP "203.0.113.50" -> 1 hop
      expect(
        extractClientIp({
          directIp: '::ffff:172.18.0.2',
          forwardedFor: '1.2.3.4, 203.0.113.50',
          trustProxyHops: 1,
        }),
      ).toBe('203.0.113.50');

      // Behind Cloudflare + Caddy -> 2 hops
      expect(
        extractClientIp({
          directIp: '172.18.0.2',
          forwardedFor: '9.9.9.9, 198.51.100.77, 172.68.10.2',
          trustProxyHops: 2,
        }),
      ).toBe('198.51.100.77');

      // No proxy trust -> uses direct socket IP
      expect(
        extractClientIp({
          directIp: '::ffff:192.168.1.25',
          forwardedFor: '1.2.3.4',
          trustProxyHops: 0,
        }),
      ).toBe('192.168.1.25');

      // Proxy trust configured, but direct health/local connection without forwarded header
      expect(
        extractClientIp({
          directIp: '::ffff:127.0.0.1',
          forwardedFor: undefined,
          trustProxyHops: 1,
        }),
      ).toBe('127.0.0.1');

      expect(isPrivateBridgeIp('172.20.0.1')).toBe(true);
      expect(isPrivateBridgeIp('100.115.124.62')).toBe(false);

      expect(
        extractHttpClientIp(
          {
            ip: '::ffff:172.20.0.1',
            headers: { 'x-forwarded-for': '100.88.1.5' },
          },
          { NODE_ENV: 'development', TRUST_PROXY_HOPS: '1' } as unknown as NodeJS.ProcessEnv,
        ),
      ).toBe('100.88.1.5');
    });
  });

  describe('priority order: health -> loopback -> allowlist -> strict -> blocklist -> GeoIP VN', () => {
    it('always allows health paths and loopback addresses even when strict/blocked/foreign', () => {
      expect(isHealthCheckPath('/api/v1/health/ready')).toBe(true);
      expect(isHealthCheckPath('/health')).toBe(true);
      expect(isHealthCheckPath('/api/v1/employees')).toBe(false);

      expect(isLoopbackIp('::ffff:127.0.0.1')).toBe(true);
      expect(isLoopbackIp('::1')).toBe(true);
      expect(isLoopbackIp('10.0.0.1')).toBe(false);

      expect(
        evaluateIpAccess({
          ip: null,
          isHealthPath: true,
          isProduction: true,
          isAllowlisted: false,
          strictAllowlistEnabled: true,
          isBlocked: true,
          geoIpEnabled: true,
          countryCode: 'US',
        }),
      ).toEqual({ allowed: true, reason: 'HEALTH' });

      expect(
        evaluateIpAccess({
          ip: '::ffff:127.0.0.1',
          isProduction: true,
          isAllowlisted: false,
          strictAllowlistEnabled: true,
          isBlocked: true,
          geoIpEnabled: true,
          countryCode: 'US',
        }),
      ).toEqual({ allowed: true, reason: 'LOOPBACK' });
    });

    it('Mode A (Priority): allowlisted IP bypasses both blocklist and non-VN GeoIP', () => {
      expect(
        evaluateIpAccess({
          ip: '203.0.113.10',
          isProduction: true,
          isAllowlisted: true,
          strictAllowlistEnabled: false,
          isBlocked: true,
          geoIpEnabled: true,
          countryCode: 'SG',
        }),
      ).toEqual({ allowed: true, reason: 'ALLOWLIST' });
    });

    it('Mode B (Strict): rejects non-allowlisted IP even if in VN and not blocked, unless rescue bypass is active', () => {
      expect(
        evaluateIpAccess({
          ip: '14.160.1.5',
          isProduction: true,
          isAllowlisted: false,
          strictAllowlistEnabled: true,
          isBlocked: false,
          geoIpEnabled: true,
          countryCode: 'VN',
        }),
      ).toEqual({ allowed: false, code: 'IP_NOT_ALLOWED' });

      // Rescue env flag disables strict mode so blocked/foreign rules still apply safely
      expect(
        evaluateIpAccess({
          ip: '14.160.1.5',
          isProduction: true,
          isAllowlisted: false,
          strictAllowlistEnabled: true,
          rescueDisableStrict: true,
          isBlocked: false,
          geoIpEnabled: true,
          countryCode: 'VN',
        }),
      ).toEqual({ allowed: true, reason: 'ALLOWED' });
    });

    it('rejects blocked IP before GeoIP check, and rejects non-VN IP when GeoIP enabled', () => {
      expect(
        evaluateIpAccess({
          ip: '14.160.1.5',
          isProduction: true,
          isAllowlisted: false,
          strictAllowlistEnabled: false,
          isBlocked: true,
          geoIpEnabled: true,
          countryCode: 'VN',
        }),
      ).toEqual({ allowed: false, code: 'IP_BLOCKED' });

      expect(
        evaluateIpAccess({
          ip: '8.8.8.8',
          isProduction: true,
          isAllowlisted: false,
          strictAllowlistEnabled: false,
          isBlocked: false,
          geoIpEnabled: true,
          countryCode: 'US',
        }),
      ).toEqual({ allowed: false, code: 'VIETNAM_ONLY' });
    });
  });

  describe('anti-self-lockout guards for Strict mode', () => {
    it('prevents enabling Strict mode when allowlist is empty or admin current IP does not match', () => {
      expect(canEnableStrictAllowlist('203.0.113.10', []).ok).toBe(false);
      expect(canEnableStrictAllowlist(null, ['203.0.113.10']).ok).toBe(false);
      expect(canEnableStrictAllowlist('198.51.100.5', ['203.0.113.0/24']).ok).toBe(false);
      expect(canEnableStrictAllowlist('::ffff:203.0.113.44', ['203.0.113.0/24'])).toEqual({
        ok: true,
      });
    });

    it('prevents deleting the last entry or the only entry matching admin IP while Strict mode is ON', () => {
      // Strict OFF -> deletion always allowed
      expect(canRemoveAllowlistEntry('203.0.113.44', [], false)).toEqual({ ok: true });

      // Strict ON, last entry -> blocked
      expect(canRemoveAllowlistEntry('203.0.113.44', [], true).ok).toBe(false);

      // Strict ON, remaining entries no longer match admin IP -> blocked
      expect(canRemoveAllowlistEntry('203.0.113.44', ['10.0.0.0/8'], true).ok).toBe(false);

      // Strict ON, another remaining CIDR still covers admin IP -> allowed
      expect(
        canRemoveAllowlistEntry('::ffff:203.0.113.44', ['10.0.0.0/8', '203.0.113.0/24'], true),
      ).toEqual({ ok: true });
    });
  });
});
