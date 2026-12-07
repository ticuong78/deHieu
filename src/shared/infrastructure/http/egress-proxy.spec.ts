import { describe, expect, it } from 'vitest';
import { browserProxyServer } from './egress-proxy.js';

describe('browserProxyServer', () => {
  it('trống khi không có biến proxy', () => {
    expect(browserProxyServer({})).toBeUndefined();
  });
  it('ưu tiên TRADING_BROWSER_PROXY, rồi HTTPS_PROXY', () => {
    expect(
      browserProxyServer({
        TRADING_BROWSER_PROXY: 'http://127.0.0.1:8080',
        HTTPS_PROXY: 'http://127.0.0.1:3128',
      }),
    ).toBe('http://127.0.0.1:8080');
    expect(browserProxyServer({ HTTPS_PROXY: 'http://127.0.0.1:3128/' })).toBe(
      'http://127.0.0.1:3128',
    );
  });
  it('TRADING_BROWSER_PROXY=direct tắt proxy cho Chrome', () => {
    expect(
      browserProxyServer({
        TRADING_BROWSER_PROXY: 'direct',
        HTTPS_PROXY: 'http://127.0.0.1:3128',
      }),
    ).toBeUndefined();
  });
  it('từ chối proxy có nhúng mật khẩu', () => {
    expect(() =>
      browserProxyServer({ HTTPS_PROXY: 'http://u:p@127.0.0.1:3128' }),
    ).toThrow();
  });
});
