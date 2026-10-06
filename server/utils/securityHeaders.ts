import { setHeader, type H3Event } from 'h3'

export const SECURITY_HEADERS: Record<string, string> = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com https://cdn.jsdelivr.net",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob:",
    "connect-src 'self' ws: wss:",
    "worker-src 'self' blob:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; '),
}

function canSetHeaders(event: H3Event): boolean {
  const res = event.node?.res
  if (!res) return true
  return !res.headersSent && !res.writableEnded
}

/** Safe: no-op if the response already started (streaming, HMR, early close). */
export function applySecurityHeaders(event: H3Event): void {
  if (!canSetHeaders(event)) return
  try {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      setHeader(event, name, value)
    }
  } catch {
    // Response may race between check and setHeader (WebSocket upgrade, aborted request).
  }
}
