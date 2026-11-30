import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type { NextFunction, Request, Response } from 'express';

/**
 * Generates a short Request-ID for tracing and logs slow API requests (> 1500ms).
 */
export function requestObservability(req: Request, res: Response, next: NextFunction) {
  const reqId = (req.headers['x-request-id'] as string) || crypto.randomBytes(6).toString('hex');
  res.setHeader('X-Request-Id', reqId);
  const startedAt = Date.now();

  res.on('finish', () => {
    if (!req.path.startsWith('/api/')) return;
    const ms = Date.now() - startedAt;
    if (ms >= 1500 && process.env.NODE_ENV !== 'test') {
      console.warn(`[SLOW API] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${ms}ms) reqId=${reqId}`);
    }
  });
  next();
}

/**
 * OWASP HTTP Security Headers + strict no-store cache control on /api/* PII/confidential endpoints.
 */
export function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  if (req.path.startsWith('/api/') && req.path !== '/api/health') {
    res.setHeader('Cache-Control', 'no-store, private');
  }
  next();
}

/**
 * Zero-dependency HTTP gzip compression for JSON & text responses > 1024 bytes.
 * Cuts /api/phd-students & /api/scientists JSON payloads by ~80-85%.
 */
export function gzipCompression(req: Request, res: Response, next: NextFunction) {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!acceptEncoding.includes('gzip')) return next();

  const origJson = res.json.bind(res);
  res.json = ((body: any) => {
    // Only compress if headers not sent and payload >= 1024 bytes
    if (res.headersSent) return origJson(body);
    try {
      const raw = Buffer.from(JSON.stringify(body), 'utf8');
      if (raw.length < 1024) {
        return origJson(body);
      }
      const compressed = zlib.gzipSync(raw, { level: 6 });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Origin, Accept-Encoding');
      res.setHeader('Content-Length', String(compressed.length));
      return res.send(compressed);
    } catch {
      return origJson(body);
    }
  }) as any;

  next();
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const allRateBuckets = new Set<Map<string, RateBucket>>();

export function resetAllRateLimitersForTest() {
  for (const map of allRateBuckets) {
    map.clear();
  }
}

/**
 * Lightweight in-memory sliding-window Rate Limiter keyed by client IP.
 */
export function createRateLimiter(options: { windowMs: number; max: number; message?: string }) {
  const buckets = new Map<string, RateBucket>();
  allRateBuckets.add(buckets);

  return (req: Request, res: Response, next: NextFunction) => {
    const fwd = req.headers['x-forwarded-for'];
    const ip =
      (typeof fwd === 'string' && fwd.split(',')[0].trim()) ||
      req.ip ||
      req.socket?.remoteAddress ||
      'unknown';

    const now = Date.now();
    // Opportunistic cleanup to keep memory bounded
    if (buckets.size > 2000) {
      for (const [k, v] of buckets.entries()) {
        if (v.resetAt <= now) buckets.delete(k);
      }
    }

    let bucket = buckets.get(ip);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 1, resetAt: now + options.windowMs };
      buckets.set(ip, bucket);
      return next();
    }

    bucket.count += 1;
    if (bucket.count > options.max) {
      const retrySec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      return res.status(429).json({
        error: options.message || 'Quá nhiều yêu cầu trong thời gian ngắn. Vui lòng thử lại sau ít phút.',
        retryAfterSeconds: retrySec,
      });
    }

    next();
  };
}
