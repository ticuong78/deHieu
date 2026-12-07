/**
 * Proxy ra ngoài (Squid trên VPS, xem deploy/squid). Node tự đi qua proxy khi chạy với
 * NODE_USE_ENV_PROXY=1 + HTTPS_PROXY/HTTP_PROXY/NO_PROXY (fetch, WebSocket toàn cục, http/https).
 * Chrome không đọc các biến này một cách tin cậy nên phải truyền --proxy-server tường minh.
 */

/** URL proxy cho Chrome: TRADING_BROWSER_PROXY > HTTPS_PROXY > HTTP_PROXY; trống = đi thẳng. */
export function browserProxyServer(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const raw = (
    env.TRADING_BROWSER_PROXY ??
    env.HTTPS_PROXY ??
    env.https_proxy ??
    env.HTTP_PROXY ??
    env.http_proxy ??
    ''
  ).trim();
  if (!raw || raw === 'direct') return undefined;
  const url = new URL(raw);
  if (url.username || url.password)
    throw new Error('Browser proxy must not embed credentials');
  return `${url.protocol}//${url.host}`;
}
