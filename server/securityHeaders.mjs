const HOST_PATTERN = /^[A-Za-z0-9.\-:[\]]{1,255}$/;
const DEFAULT_HOST = 'localhost';

function safeHost(host) {
  const value = String(host || '').trim();
  return HOST_PATTERN.test(value) ? value : DEFAULT_HOST;
}

/**
 * Build the application-wide security headers for a given request origin.
 * Shared by the Cloudflare Worker, the Node fallback server and auth helpers.
 */
export function buildSecurityHeaders({ host = DEFAULT_HOST, isHttps = false } = {}) {
  const originHost = safeHost(host);
  const httpScheme = isHttps ? 'https' : 'http';
  const wsScheme = isHttps ? 'wss' : 'ws';
  const httpOrigin = `${httpScheme}://${originHost}`;
  const wsOrigin = `${wsScheme}://${originHost}`;

  const csp = [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval' https://accounts.google.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https://*.googleusercontent.com",
    "media-src 'self' blob: data:",
    `connect-src 'self' blob: data: ${httpOrigin} ${wsOrigin} https://accounts.google.com https://*.peerjs.com wss://*.peerjs.com https://fonts.googleapis.com https://fonts.gstatic.com stun: turn:`,
    'frame-src https://accounts.google.com',
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
  ].join('; ');

  const headers = {
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), payment=(), usb=(), microphone=(self)',
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };

  if (isHttps) {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }

  return headers;
}

/**
 * Node HTTP server parity helper. Writes headers once, early in the request
 * lifecycle, so static assets, API routes, OPTIONS and error responses all get
 * the same baseline policy. Existing per-route headers are never overwritten.
 */
export function applySecurityHeaders(req, res) {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const isHttps = Boolean(req.socket && req.socket.encrypted) || forwardedProto === 'https';
  const headers = buildSecurityHeaders({
    host: req.headers.host || DEFAULT_HOST,
    isHttps,
  });
  for (const [name, value] of Object.entries(headers)) {
    if (!res.hasHeader(name)) {
      res.setHeader(name, value);
    }
  }
}
