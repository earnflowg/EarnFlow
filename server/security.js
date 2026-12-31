import crypto from 'node:crypto';
import { db } from './db.js';

export function extractClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  const raw = typeof fwd === 'string' && fwd.length > 0 ? fwd.split(',')[0].trim() : req.ip || req.socket?.remoteAddress || 'unknown';
  return raw.replace(/^::ffff:/, '');
}

export function extractDeviceHash(req) {
  const raw = req.headers['x-device-hash'];
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().toLowerCase();
  return /^[a-f0-9]{16,128}$/.test(cleaned) ? cleaned : '';
}

export function normalizeUpiAndMobile(destination) {
  const normalized = typeof destination === 'string' ? destination.trim().toLowerCase() : '';
  const [localPart = ''] = normalized.split('@');
  const mobileMatch = localPart.match(/(?:^|\D)(\d{10})(?!\d)/);
  return {
    upiId: normalized,
    upiMobile: mobileMatch ? mobileMatch[1] : null
  };
}

export function logSecurityEvent(eventType, { userId = null, ip = '', deviceHash = '', detail = '' } = {}) {
  try {
    db.prepare(`
      INSERT INTO security_logs (id, event_type, user_id, ip_address, device_hash, detail, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(crypto.randomUUID(), eventType, userId, ip || '', deviceHash || '', detail || '', new Date().toISOString());
  } catch {
    // Never break request flow if logging fails
  }
}

export function securityHeaders(_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  next();
}

export function createRateLimiter({ windowMs, max, message }) {
  const buckets = new Map();

  return (req, res, next) => {
    const key = `${req.path}:${extractClientIp(req)}`;
    const now = Date.now();
    if (buckets.size > 2000) {
      for (const [bKey, bEntry] of buckets.entries()) {
        if (bEntry.resetAt <= now) buckets.delete(bKey);
      }
    }
    const entry = buckets.get(key);

    if (!entry || entry.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (entry.count >= max) {
      logSecurityEvent('rate_limit_blocked', {
        ip: extractClientIp(req),
        deviceHash: extractDeviceHash(req),
        detail: `${req.method} ${req.originalUrl}`
      });
      return res.status(429).json({ error: message || 'Too many requests. Please slow down.' });
    }

    entry.count += 1;
    return next();
  };
}

export function timingSafeEqualsText(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
