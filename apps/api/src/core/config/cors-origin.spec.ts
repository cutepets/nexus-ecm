import { isLocalDevLanOrigin } from './cors-origin';

describe('isLocalDevLanOrigin', () => {
  it('allows LAN IPv4 and loopback origins on web port in development', () => {
    expect(isLocalDevLanOrigin('http://192.168.1.87:3100', '3100', 'development')).toBe(true);
    expect(isLocalDevLanOrigin('http://10.0.0.15:3100', '3100', 'development')).toBe(true);
    expect(isLocalDevLanOrigin('http://172.20.10.2:3000', '3100', 'development')).toBe(true);
    expect(isLocalDevLanOrigin('http://127.0.0.1:3100', '3100', 'development')).toBe(true);
  });

  it('allows Tailscale CGNAT (100.64.0.0/10) and MagicDNS (*.ts.net) origins in development', () => {
    expect(isLocalDevLanOrigin('http://100.115.124.62:3100', '3100', 'development')).toBe(true);
    expect(isLocalDevLanOrigin('http://100.64.0.1:3100', '3100', 'development')).toBe(true);
    expect(isLocalDevLanOrigin('http://100.127.255.254:3000', '3100', 'development')).toBe(true);
    expect(isLocalDevLanOrigin('http://admin-pc.tail1234.ts.net:3100', '3100', 'development')).toBe(
      true,
    );
    expect(isLocalDevLanOrigin('http://admin-pc.ts.net:3100', '3100', 'development')).toBe(true);
  });

  it('rejects out-of-range CGNAT, lookalike domains, public IPs, wrong ports, HTTPS, paths, and all origins in production', () => {
    expect(isLocalDevLanOrigin('http://100.63.255.255:3100', '3100', 'development')).toBe(false);
    expect(isLocalDevLanOrigin('http://100.128.0.1:3100', '3100', 'development')).toBe(false);
    expect(isLocalDevLanOrigin('http://ts.net:3100', '3100', 'development')).toBe(false);
    expect(isLocalDevLanOrigin('http://evilts.net:3100', '3100', 'development')).toBe(false);
    expect(isLocalDevLanOrigin('http://100.115.124.62:3100', '3100', 'production')).toBe(false);
    expect(isLocalDevLanOrigin('http://admin-pc.tail1234.ts.net:3100', '3100', 'production')).toBe(
      false,
    );
    expect(isLocalDevLanOrigin('http://192.168.1.87:3100', '3100', 'production')).toBe(false);
    expect(isLocalDevLanOrigin('http://8.8.8.8:3100', '3100', 'development')).toBe(false);
    expect(isLocalDevLanOrigin('http://172.32.0.1:3100', '3100', 'development')).toBe(false);
    expect(isLocalDevLanOrigin('http://192.168.1.87:9999', '3100', 'development')).toBe(false);
    expect(isLocalDevLanOrigin('https://192.168.1.87:3100', '3100', 'development')).toBe(false);
    expect(isLocalDevLanOrigin('http://192.168.1.87:3100/foo', '3100', 'development')).toBe(false);
  });
});
