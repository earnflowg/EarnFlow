import crypto from 'node:crypto';
import express from 'express';
import { db, generateReferralCode, getSettings, hashPassword, sanitizeUser, verifyPassword, withTransaction } from '../db.js';
import {
  assertDeviceBindingAllowed,
  createSessionToken,
  getAdminEmailSet,
  getSupabasePublishableKey,
  getSupabaseUrl,
  isSupabaseConfigured,
  requireAuth,
  upsertOAuthUser,
  verifySupabaseAccessToken
} from '../auth.js';
import {
  createRateLimiter,
  extractClientIp,
  extractDeviceHash,
  logSecurityEvent,
  timingSafeEqualsText
} from '../security.js';

const router = express.Router();
const authLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 25,
  message: 'Too many authentication attempts. Please wait a few minutes.'
});
const ownerPinLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 8,
  message: 'Admin login temporarily locked due to repeated invalid attempts.'
});

router.get('/config', (_req, res) => {
  const settings = getSettings();
  res.json({
    siteName: settings.site_name,
    coinsPerRupee: settings.coins_per_rupee,
    minWithdrawalInr: settings.min_withdrawal_inr,
    supportEmail: (process.env.SUPPORT_EMAIL || 'support@earnflow-app.example').trim(),
    supabaseEnabled: isSupabaseConfigured(),
    supabaseUrl: getSupabaseUrl(),
    supabaseKey: getSupabasePublishableKey(),
    demoAuthEnabled: process.env.ENABLE_DEMO_AUTH !== 'false',
    demoAdminEnabled: process.env.ENABLE_DEMO_ADMIN === 'true'
  });
});

router.get('/me', requireAuth, (req, res) => {
  const settings = getSettings();
  res.json({
    user: req.user,
    adminVerified: Boolean(req.authPayload?.adminVerified),
    coinsPerRupee: settings.coins_per_rupee,
    minWithdrawalInr: settings.min_withdrawal_inr
  });
});

router.post('/google-demo', authLimiter, (req, res) => {
  if (process.env.ENABLE_DEMO_AUTH === 'false') {
    return res.status(403).json({ error: 'Demo authentication is disabled.' });
  }
  const { preset } = req.body || {};

  if (preset === 'admin') {
    if (process.env.ENABLE_DEMO_ADMIN !== 'true') {
      logSecurityEvent('blocked_demo_admin_attempt', {
        ip: extractClientIp(req),
        deviceHash: extractDeviceHash(req),
        detail: 'Blocked unauthenticated Demo Admin shortcut'
      });
      return res.status(403).json({ error: 'Admin access requires Owner Sign-In with Security PIN.' });
    }
    const adminUser = db.prepare('SELECT * FROM users WHERE email = ?').get('admin@earnflow.local');
    if (!adminUser) return res.status(404).json({ error: 'Admin account missing.' });
    return res.json({
      token: createSessionToken(adminUser, { adminVerified: true }),
      user: sanitizeUser(adminUser)
    });
  }

  if (preset !== 'user') {
    return res.status(400).json({ error: 'Only Demo User preview is allowed here.' });
  }

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get('rahul@earnflow.local');
  if (!user) return res.status(404).json({ error: 'Demo account missing.' });
  if (user.is_banned) return res.status(403).json({ error: 'This account is suspended.' });

  const token = createSessionToken(user);
  return res.json({ token, user: sanitizeUser(user) });
});

router.post('/owner-login', ownerPinLimiter, (req, res) => {
  const { email, password, adminPin } = req.body || {};
  const clientIp = extractClientIp(req);
  const deviceHash = extractDeviceHash(req);
  const configuredPin = (process.env.ADMIN_ACCESS_PIN || '').trim();

  if (!configuredPin) {
    return res.status(503).json({ error: 'Owner Admin PIN is not configured on the server.' });
  }

  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(normalizedEmail);
  const isOwnerEmail = getAdminEmailSet().has(normalizedEmail);

  if (
    !isOwnerEmail ||
    !user ||
    user.role !== 'admin' ||
    !verifyPassword(password, user.password_hash) ||
    !timingSafeEqualsText(adminPin, configuredPin)
  ) {
    logSecurityEvent('failed_owner_admin_login', {
      userId: user?.id || null,
      ip: clientIp,
      deviceHash,
      detail: `Failed owner admin login for ${normalizedEmail || 'empty'}`
    });
    return res.status(401).json({ error: 'Invalid owner credentials or security PIN.' });
  }

  if (user.is_banned) {
    return res.status(403).json({ error: 'Account suspended.' });
  }

  const token = createSessionToken(user, { adminVerified: true });
  return res.json({ token, user: sanitizeUser(user) });
});

router.post('/supabase-session', authLimiter, async (req, res) => {
  try {
    const { accessToken, adminPin } = req.body || {};
    if (!accessToken) {
      return res.status(400).json({ error: 'Supabase access token is required.' });
    }
    const supaUser = await verifySupabaseAccessToken(accessToken);
    if (!supaUser) {
      return res.status(401).json({ error: 'Invalid or expired Supabase session.' });
    }

    const clientIp = extractClientIp(req);
    const deviceHash = extractDeviceHash(req);

    const user = upsertOAuthUser({
      id: supaUser.id,
      email: supaUser.email,
      fullName: supaUser.user_metadata?.full_name || supaUser.user_metadata?.name || supaUser.email.split('@')[0],
      provider: supaUser.app_metadata?.provider || 'google',
      deviceHash,
      clientIp
    });

    if (user.is_banned) {
      return res.status(403).json({ error: 'Your account has been suspended.' });
    }

    const configuredPin = (process.env.ADMIN_ACCESS_PIN || '').trim();
    const adminVerified = user.role === 'admin' && Boolean(configuredPin && timingSafeEqualsText(adminPin, configuredPin));

    const token = createSessionToken(user, { adminVerified });
    return res.json({ token, user: sanitizeUser(user), adminVerified });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message || 'Failed to exchange Supabase session.' });
  }
});

router.post('/register', authLimiter, (req, res) => {
  const { email, password, fullName, referralCode } = req.body || {};
  if (!email || !email.includes('@') || !password || password.length < 6) {
    return res.status(400).json({ error: 'Valid email and password (min 6 characters) are required.' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const clientIp = extractClientIp(req);
  const deviceHash = extractDeviceHash(req);

  try {
    const created = withTransaction(() => {
      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
      if (existing) {
        throw Object.assign(new Error('An account with this email already exists.'), { status: 409 });
      }

      const role = getAdminEmailSet().has(normalizedEmail) ? 'admin' : 'user';
      assertDeviceBindingAllowed({
        existingUserId: null,
        deviceHash,
        clientIp,
        role,
        authProvider: 'email'
      });

      const settings = getSettings();
      let referrer = null;
      if (typeof referralCode === 'string' && referralCode.trim() && settings.referral_enabled) {
        const cleanCode = referralCode.trim().toUpperCase();
        referrer = db.prepare('SELECT * FROM users WHERE referral_code = ?').get(cleanCode);
        if (!referrer) {
          throw Object.assign(new Error('Invalid referral code.'), { status: 400 });
        }
        if (referrer.bound_device_hash && deviceHash && referrer.bound_device_hash === deviceHash) {
          logSecurityEvent('self_referral_clone_blocked', {
            userId: referrer.id,
            ip: clientIp,
            deviceHash,
            detail: `Blocked referral registration from same device as ${referrer.email}`
          });
          throw Object.assign(
            new Error('Referral cannot be used from the same mobile/device as the inviter.'),
            { status: 403 }
          );
        }
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const bindHash = settings.strict_device_binding && role !== 'admin' && deviceHash ? deviceHash : null;

      db.prepare(`
        INSERT INTO users (
          id, email, password_hash, full_name, auth_provider, role,
          available_coins, locked_coins, lifetime_coins,
          referral_code, referred_by, bound_device_hash, last_ip, created_at
        )
        VALUES (?, ?, ?, ?, 'email', ?, 0, 0, 0, ?, ?, ?, ?, ?)
      `).run(
        id,
        normalizedEmail,
        hashPassword(password),
        (fullName || normalizedEmail.split('@')[0]).trim(),
        role,
        generateReferralCode(),
        referrer ? referrer.id : null,
        bindHash,
        clientIp,
        now
      );

      if (referrer) {
        db.prepare(`
          INSERT INTO referrals (id, referrer_id, referee_id, device_hash, ip_address, referrer_coins, referee_coins, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
        `).run(
          crypto.randomUUID(),
          referrer.id,
          id,
          bindHash || '',
          clientIp,
          settings.referrer_bonus_coins,
          settings.referee_bonus_coins,
          now
        );
      }

      return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    });

    const token = createSessionToken(created);
    return res.status(201).json({ token, user: sanitizeUser(created) });
  } catch (err) {
    return res.status(err.status || 400).json({ error: err.message });
  }
});

router.post('/login', authLimiter, (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const normalizedEmail = email.trim().toLowerCase();
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(normalizedEmail);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  if (user.is_banned) {
    return res.status(403).json({ error: 'Your account has been suspended.' });
  }

  // Admin accounts must sign in via /owner-login with Security PIN
  if (user.role === 'admin') {
    return res.status(403).json({ error: 'Please use Owner Admin Login with your Security PIN.' });
  }

  try {
    assertDeviceBindingAllowed({
      existingUserId: user.id,
      deviceHash: extractDeviceHash(req),
      clientIp: extractClientIp(req),
      role: user.role,
      authProvider: user.auth_provider
    });
  } catch (err) {
    return res.status(err.status || 403).json({ error: err.message });
  }

  const freshUser = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  const token = createSessionToken(freshUser);
  return res.json({ token, user: sanitizeUser(freshUser) });
});

export default router;
