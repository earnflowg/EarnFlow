import crypto from 'node:crypto';
import {
  assertDeviceBindingAllowed,
  getAdminEmailSet,
  getSupabasePublishableKey,
  getSupabaseUrl,
  getUserById,
  isSupabaseAuthConfigured,
  upsertOAuthUser
} from './store.js';
import { logSecurityEvent } from './security.js';

const SESSION_SECRET = process.env.SESSION_SECRET || 'earnflow-dev-secret-change-in-production';

export {
  assertDeviceBindingAllowed,
  getAdminEmailSet,
  getSupabasePublishableKey,
  getSupabaseUrl,
  isSupabaseAuthConfigured as isSupabaseConfigured,
  upsertOAuthUser
};

export function createSessionToken(user, { adminVerified = false } = {}) {
  const payload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    adminVerified: Boolean(adminVerified && user.role === 'admin'),
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token) {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload.sub || !payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function verifySupabaseAccessToken(accessToken) {
  const supabaseUrl = getSupabaseUrl();
  const publishableKey = getSupabasePublishableKey();
  if (!supabaseUrl || !publishableKey || !accessToken) return null;

  const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${accessToken}`
    }
  });
  if (!response.ok) return null;
  const user = await response.json().catch(() => null);
  return user?.email ? user : null;
}

export async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const payload = verifySessionToken(token);
    if (!payload) {
      return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }

    const user = await getUserById(payload.sub);
    if (!user) {
      return res.status(401).json({ error: 'Account not found.' });
    }
    if (user.is_banned) {
      return res.status(403).json({ error: 'Your account has been suspended by an administrator.' });
    }

    req.authPayload = payload;
    req.user = user;
    return next();
  } catch (err) {
    return next(err);
  }
}

export function requireAdmin(req, res, next) {
  const email = req.user?.email?.toLowerCase() || '';
  const isOwnerListed = getAdminEmailSet().has(email);
  if (!req.user || req.user.role !== 'admin' || !isOwnerListed || !req.authPayload?.adminVerified) {
    void logSecurityEvent('unauthorized_admin_access', {
      userId: req.user?.id || null,
      detail: `Blocked admin route access for ${email || 'unknown'}`
    });
    return res.status(403).json({ error: 'Owner Admin verification required.' });
  }
  return next();
}
