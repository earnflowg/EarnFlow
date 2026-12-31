import crypto from 'node:crypto';
import { db, generateReferralCode, getSettings, sanitizeUser } from './db.js';
import { logSecurityEvent } from './security.js';

const SESSION_SECRET = process.env.SESSION_SECRET || 'earnflow-dev-secret-change-in-production';

export function getSupabaseUrl() {
  return (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
}

export function getSupabasePublishableKey() {
  return (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
}

export function isSupabaseConfigured() {
  return Boolean(getSupabaseUrl() && getSupabasePublishableKey());
}

export function getAdminEmailSet() {
  const raw = process.env.ADMIN_EMAILS || 'admin@earnflow.local';
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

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

export function assertDeviceBindingAllowed({ existingUserId = null, deviceHash, clientIp, role = 'user', authProvider = 'local' }) {
  const settings = getSettings();
  if (!settings.strict_device_binding || role === 'admin' || authProvider === 'google-demo') {
    return;
  }
  if (!deviceHash) {
    throw Object.assign(new Error('Device verification signature is missing. Please reload the page.'), { status: 400 });
  }

  const conflictingUser = existingUserId
    ? db.prepare('SELECT id FROM users WHERE bound_device_hash = ? AND id != ?').get(deviceHash, existingUserId)
    : db.prepare('SELECT id FROM users WHERE bound_device_hash = ?').get(deviceHash);

  if (conflictingUser) {
    logSecurityEvent('clone_device_blocked', {
      userId: existingUserId,
      ip: clientIp,
      deviceHash,
      detail: `Blocked second account / clone on device already bound to ${conflictingUser.id}`
    });
    throw Object.assign(
      new Error('Only one account is allowed per mobile/device. App clones or multiple accounts are blocked.'),
      { status: 403 }
    );
  }

  if (existingUserId) {
    const current = db.prepare('SELECT bound_device_hash FROM users WHERE id = ?').get(existingUserId);
    if (current?.bound_device_hash && current.bound_device_hash !== deviceHash) {
      logSecurityEvent('second_device_blocked', {
        userId: existingUserId,
        ip: clientIp,
        deviceHash,
        detail: 'Attempted login from a second device while locked to primary device'
      });
      throw Object.assign(
        new Error('This account is locked to your primary device. Contact Admin to reset device binding.'),
        { status: 403 }
      );
    }
    if (!current?.bound_device_hash) {
      db.prepare('UPDATE users SET bound_device_hash = ?, last_ip = ? WHERE id = ?').run(deviceHash, clientIp, existingUserId);
    } else {
      db.prepare('UPDATE users SET last_ip = ? WHERE id = ?').run(clientIp, existingUserId);
    }
  }
}

export function upsertOAuthUser({ id, email, fullName, provider, deviceHash = '', clientIp = '' }) {
  const normalizedEmail = email.trim().toLowerCase();
  const isAdmin = getAdminEmailSet().has(normalizedEmail);
  const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(normalizedEmail);

  if (existing) {
    assertDeviceBindingAllowed({
      existingUserId: existing.id,
      deviceHash,
      clientIp,
      role: existing.role,
      authProvider: existing.auth_provider
    });
    if (isAdmin && existing.role !== 'admin') {
      db.prepare('UPDATE users SET role = ? WHERE id = ?').run('admin', existing.id);
      existing.role = 'admin';
    }
    return db.prepare('SELECT * FROM users WHERE id = ?').get(existing.id);
  }

  assertDeviceBindingAllowed({
    existingUserId: null,
    deviceHash,
    clientIp,
    role: isAdmin ? 'admin' : 'user',
    authProvider: provider || 'google'
  });

  const now = new Date().toISOString();
  const userId = id || crypto.randomUUID();
  const settings = getSettings();
  const bindHash = settings.strict_device_binding && !isAdmin && provider !== 'google-demo' && deviceHash ? deviceHash : null;

  db.prepare(`
    INSERT INTO users (id, email, password_hash, full_name, auth_provider, role, available_coins, locked_coins, lifetime_coins, referral_code, bound_device_hash, last_ip, created_at)
    VALUES (?, ?, NULL, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?)
  `).run(
    userId,
    normalizedEmail,
    fullName || normalizedEmail.split('@')[0],
    provider || 'google',
    isAdmin ? 'admin' : 'user',
    generateReferralCode(),
    bindHash,
    clientIp || null,
    now
  );

  return db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
}

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const payload = verifySessionToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub);
  if (!user) {
    return res.status(401).json({ error: 'Account not found.' });
  }
  if (user.is_banned) {
    return res.status(403).json({ error: 'Your account has been suspended by an administrator.' });
  }

  req.authPayload = payload;
  req.user = sanitizeUser(user);
  return next();
}

export function requireAdmin(req, res, next) {
  const email = req.user?.email?.toLowerCase() || '';
  const isOwnerListed = getAdminEmailSet().has(email);
  if (!req.user || req.user.role !== 'admin' || !isOwnerListed || !req.authPayload?.adminVerified) {
    logSecurityEvent('unauthorized_admin_access', {
      userId: req.user?.id || null,
      detail: `Blocked admin route access for ${email || 'unknown'}`
    });
    return res.status(403).json({ error: 'Owner Admin verification required.' });
  }
  return next();
}
