import express from 'express';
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
  ensureSupabaseAdminAccount,
  getOrCreateDemoUser,
  getSettings,
  getUserById,
  isSupabaseStoreEnabled,
  registerEmailAccount,
  verifyUserCredentials
} from '../store.js';
import { sanitizeUser } from '../db.js';
import {
  asyncHandler,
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

router.get(
  '/config',
  asyncHandler(async (_req, res) => {
    const settings = await getSettings();
    res.json({
      siteName: settings.site_name,
      coinsPerRupee: settings.coins_per_rupee,
      minWithdrawalInr: settings.min_withdrawal_inr,
      supportEmail: (process.env.SUPPORT_EMAIL || 'support@earnflow-app.example').trim(),
      supabaseEnabled: isSupabaseConfigured(),
      supabaseUrl: getSupabaseUrl(),
      supabaseKey: getSupabasePublishableKey(),
      storageMode: isSupabaseStoreEnabled() ? 'supabase-postgres' : 'sqlite',
      demoAuthEnabled: process.env.ENABLE_DEMO_AUTH !== 'false',
      demoAdminEnabled: process.env.ENABLE_DEMO_ADMIN === 'true'
    });
  })
);

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const settings = await getSettings();
    res.json({
      user: req.user,
      adminVerified: Boolean(req.authPayload?.adminVerified),
      coinsPerRupee: settings.coins_per_rupee,
      minWithdrawalInr: settings.min_withdrawal_inr
    });
  })
);

router.post(
  '/google-demo',
  authLimiter,
  asyncHandler(async (req, res) => {
    if (process.env.ENABLE_DEMO_AUTH === 'false') {
      return res.status(403).json({ error: 'Demo authentication is disabled.' });
    }
    const { preset } = req.body || {};

    if (preset === 'admin') {
      if (process.env.ENABLE_DEMO_ADMIN !== 'true') {
        void logSecurityEvent('blocked_demo_admin_attempt', {
          ip: extractClientIp(req),
          deviceHash: extractDeviceHash(req),
          detail: 'Blocked unauthenticated Demo Admin shortcut'
        });
        return res.status(403).json({ error: 'Admin access requires Owner Sign-In with Security PIN.' });
      }
      await ensureSupabaseAdminAccount();
      const adminUser = await verifyUserCredentials({
        email: 'admin@earnflow.local',
        password: process.env.ADMIN_INITIAL_PASSWORD || 'Admin@12345'
      });
      if (!adminUser) return res.status(404).json({ error: 'Admin account missing.' });
      return res.json({
        token: createSessionToken(adminUser, { adminVerified: true }),
        user: sanitizeUser(adminUser)
      });
    }

    if (preset !== 'user') {
      return res.status(400).json({ error: 'Only Demo User preview is allowed here.' });
    }

    const user = await getOrCreateDemoUser();
    if (!user) return res.status(404).json({ error: 'Demo account missing.' });
    if (user.is_banned) return res.status(403).json({ error: 'This account is suspended.' });

    const token = createSessionToken(user);
    return res.json({ token, user: sanitizeUser(user) });
  })
);

router.post(
  '/owner-login',
  ownerPinLimiter,
  asyncHandler(async (req, res) => {
    const { email, password, adminPin } = req.body || {};
    const clientIp = extractClientIp(req);
    const deviceHash = extractDeviceHash(req);
    const configuredPin = (process.env.ADMIN_ACCESS_PIN || '').trim();

    if (!configuredPin) {
      return res.status(503).json({ error: 'Owner Admin PIN is not configured on the server.' });
    }

    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const isOwnerEmail = getAdminEmailSet().has(normalizedEmail);
    if (!isOwnerEmail || !timingSafeEqualsText(adminPin, configuredPin)) {
      void logSecurityEvent('failed_owner_admin_login', {
        ip: clientIp,
        deviceHash,
        detail: `Failed owner admin login for ${normalizedEmail || 'empty'}`
      });
      return res.status(401).json({ error: 'Invalid owner credentials or security PIN.' });
    }

    if (isSupabaseStoreEnabled()) {
      await ensureSupabaseAdminAccount();
    }
    const user = await verifyUserCredentials({ email: normalizedEmail, password });
    if (!user || user.role !== 'admin') {
      void logSecurityEvent('failed_owner_admin_login', {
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
  })
);

router.post(
  '/supabase-session',
  authLimiter,
  asyncHandler(async (req, res) => {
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

    const user = await upsertOAuthUser({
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
  })
);

router.post(
  '/register',
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email, password, fullName, referralCode } = req.body || {};
    if (!email || !email.includes('@') || !password || password.length < 6) {
      return res.status(400).json({ error: 'Valid email and password (min 6 characters) are required.' });
    }

    const created = await registerEmailAccount({
      email,
      password,
      fullName,
      referralCode,
      deviceHash: extractDeviceHash(req),
      clientIp: extractClientIp(req)
    });

    const token = createSessionToken(created);
    return res.status(201).json({ token, user: sanitizeUser(created) });
  })
);

router.post(
  '/login',
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const user = await verifyUserCredentials({ email, password });
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (user.is_banned) {
      return res.status(403).json({ error: 'Your account has been suspended.' });
    }

    if (user.role === 'admin') {
      return res.status(403).json({ error: 'Please use Owner Admin Login with your Security PIN.' });
    }

    await assertDeviceBindingAllowed({
      existingUserId: user.id,
      deviceHash: extractDeviceHash(req),
      clientIp: extractClientIp(req),
      role: user.role,
      authProvider: user.auth_provider
    });

    const freshUser = await getUserById(user.id);
    const token = createSessionToken(freshUser);
    return res.json({ token, user: sanitizeUser(freshUser) });
  })
);

export default router;
