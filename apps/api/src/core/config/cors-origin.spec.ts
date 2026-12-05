import { isLocalDevLanOrigin } from './cors-origin';

describe('isLocalDevLanOrigin', () => {
  it('allows LAN IPv4 origins on web port in development', () => {
    expect(isLocalDevLanOrigin('http://192.168.1.87:3100', '3100', 'development')).toBe(true);
    expect(isLocalDevLanOrigin('http://10.0.0.15:3100', '3100', 'development')).toBe(true);
    expect(isLocalDevLanOrigin('http://172.20.10.2:3000', '3100', 'development')).toBe(true);
    expect(isLocalDevLanOrigin('http://127.0.0.1:3100', '3100', 'development')).toBe(true);
  });

  it('rejects public IPs, wrong ports, HTTPS, paths, and all origins in production', () => {
    expect(isLocalDevLanOrigin('http://192.168.1.87:3100', '3100', 'production')).toBe(false);
    expect(isLocalDevLanOrigin('http://8.8.8.8:3100', '3100', 'development')).toBe(false);
    expect(isLocalDevLanOrigin('http://172.32.0.1:3100', '3100', 'development')).toBe(false);
    expect(isLocalDevLanOrigin('http://192.168.1.87:9999', '3100', 'development')).toBe(false);
    expect(isLocalDevLanOrigin('https://192.168.1.87:3100', '3100', 'development')).toBe(false);
    expect(isLocalDevLanOrigin('http://192.168.1.87:3100/foo', '3100', 'development')).toBe(false);
  });
});
