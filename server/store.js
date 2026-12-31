import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import {
  db,
  generateReferralCode,
  getDayKeyOffset,
  getSettings as getSqliteSettings,
  getTodayKey,
  hashPassword,
  sanitizeUser,
  verifyPassword,
  withTransaction
} from './db.js';

let cachedAdminClient = null;
let cachedAdminSignature = '';
let adminBootstrapPromise = null;
let adminBootstrapDoneSig = '';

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

export function getSupabaseSecretKey() {
  return (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
}

export function isSupabaseAuthConfigured() {
  return Boolean(getSupabaseUrl() && getSupabasePublishableKey());
}

export function isSupabaseStoreEnabled() {
  return Boolean(getSupabaseUrl() && getSupabaseSecretKey());
}

export function getSupabaseAdmin() {
  const url = getSupabaseUrl();
  const secretKey = getSupabaseSecretKey();
  if (!url || !secretKey) return null;

  const sig = `${url}|${secretKey}`;
  if (!cachedAdminClient || cachedAdminSignature !== sig) {
    cachedAdminClient = createClient(url, secretKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });
    cachedAdminSignature = sig;
  }
  return cachedAdminClient;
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

export function isUuid(val) {
  return typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val.trim());
}

function parsePositiveIntArray(raw, fallback, { minLen = 1, exactLen = null } = {}) {
  try {
    const arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (Array.isArray(arr) && arr.length >= minLen && (exactLen == null || arr.length === exactLen)) {
      return arr.map((n) => Math.max(0, Math.floor(Number(n) || 0)));
    }
  } catch {
    // keep fallback
  }
  return fallback;
}

function normalizeSettings(row) {
  return {
    ...row,
    spin_segments: parsePositiveIntArray(row.spin_segments, [5, 10, 15, 25, 0, 20, 50, 10], { minLen: 2 }),
    streak_enabled: Boolean(row.streak_enabled ?? true),
    streak_rewards: parsePositiveIntArray(row.streak_rewards, [10, 15, 25, 35, 50, 75, 150], { exactLen: 7 }),
    referral_enabled: Boolean(row.referral_enabled ?? true),
    strict_device_binding: Boolean(row.strict_device_binding ?? true),
    daily_scratch_limit: Number(row.daily_scratch_limit ?? 3),
    scratch_rewards: parsePositiveIntArray(row.scratch_rewards, [5, 10, 15, 25, 35, 50], { minLen: 1 }),
    daily_quiz_limit: Number(row.daily_quiz_limit ?? 5),
    quiz_reward_coins: Number(row.quiz_reward_coins ?? 10),
    daily_mission_bonus_coins: Number(row.daily_mission_bonus_coins ?? 30)
  };
}

function maskDisplayName(name) {
  const clean = typeof name === 'string' ? name.trim() : '';
  if (!clean) return 'Member';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0].slice(0, 12)} ${parts[1][0].toUpperCase()}.`;
  }
  const single = parts[0];
  if (single.length <= 2) return `${single[0]}***`;
  return `${single.slice(0, Math.min(4, single.length - 1))}***`;
}

function normalizeQuizQuestion(row, { includeAnswer = false } = {}) {
  if (!row) return null;
  let options = [];
  try {
    const parsed = typeof row.options === 'string' ? JSON.parse(row.options) : row.options;
    if (Array.isArray(parsed)) options = parsed.map((o) => String(o));
  } catch {
    options = [];
  }
  const base = {
    id: row.id,
    question: row.question,
    options,
    category: row.category || 'General',
    reward_coins: row.reward_coins,
    is_active: row.is_active ? 1 : 0,
    created_at: row.created_at
  };
  if (includeAnswer) {
    base.correct_index = Number(row.correct_index ?? 0);
  }
  return base;
}

function normalizeUser(row) {
  if (!row) return null;
  const { password_hash: _ignored, ...rest } = row;
  return {
    ...rest,
    role: rest.role || 'user',
    auth_provider: rest.auth_provider || 'supabase',
    is_banned: Boolean(rest.is_banned),
    referral_rewarded: Boolean(rest.referral_rewarded),
    available_coins: Number(rest.available_coins || 0),
    locked_coins: Number(rest.locked_coins || 0),
    lifetime_coins: Number(rest.lifetime_coins || 0),
    streak_count: Number(rest.streak_count || 0)
  };
}

function normalizeMediaItem(row) {
  if (!row) return null;
  return {
    ...row,
    is_active: row.is_active ? 1 : 0
  };
}

async function rpcCall(fnName, params) {
  const supa = getSupabaseAdmin();
  const { data, error } = await supa.rpc(fnName, params);
  if (error) {
    throw Object.assign(new Error(error.message || `Database RPC ${fnName} failed.`), { status: 500 });
  }
  return data;
}

export async function recordSecurityEvent(eventType, { userId = null, ip = '', deviceHash = '', detail = '' } = {}) {
  try {
    if (isSupabaseStoreEnabled()) {
      const supa = getSupabaseAdmin();
      await supa.from('security_logs').insert({
        id: crypto.randomUUID(),
        event_type: eventType,
        user_id: isUuid(userId) ? userId : null,
        ip_address: ip || '',
        device_hash: deviceHash || '',
        detail: detail || '',
        created_at: new Date().toISOString()
      });
      return;
    }

    db.prepare(`
      INSERT INTO security_logs (id, event_type, user_id, ip_address, device_hash, detail, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(crypto.randomUUID(), eventType, userId, ip || '', deviceHash || '', detail || '', new Date().toISOString());
  } catch {
    // Never break request flow if security logging fails
  }
}

export async function ensureSupabaseAdminAccount() {
  const adminEmailSet = getAdminEmailSet();
  const adminEmails = Array.from(adminEmailSet);
  const explicitPwd = (process.env.ADMIN_INITIAL_PASSWORD || '').trim();
  const defaultPwd = explicitPwd || 'Admin@12345';
  const targetSig = `${isSupabaseStoreEnabled() ? 'supa' : 'sqlite'}|${adminEmails.join(',')}|${explicitPwd ? 'set' : 'default'}`;

  if (adminBootstrapDoneSig === targetSig) return;
  if (adminBootstrapPromise) return adminBootstrapPromise;

  if (!isSupabaseStoreEnabled()) {
    adminBootstrapPromise = (async () => {
      try {
        for (const adminEmail of adminEmails) {
          const existing = db.prepare('SELECT id, role FROM users WHERE lower(email) = ?').get(adminEmail);
          if (existing) {
            if (existing.role !== 'admin') {
              db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(existing.id);
            }
            if (explicitPwd) {
              db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(explicitPwd), existing.id);
            }
          } else {
            db.prepare(`
              INSERT INTO users (id, email, password_hash, full_name, auth_provider, role, available_coins, locked_coins, lifetime_coins, referral_code, created_at)
              VALUES (?, ?, ?, 'Platform Admin', 'local', 'admin', 0, 0, 0, ?, ?)
            `).run(crypto.randomUUID(), adminEmail, hashPassword(defaultPwd), generateReferralCode(), new Date().toISOString());
          }
        }
        const existingAdmins = db.prepare("SELECT id, email FROM users WHERE role = 'admin'").all();
        for (const adm of existingAdmins) {
          if (!adminEmailSet.has(String(adm.email || '').toLowerCase())) {
            db.prepare("UPDATE users SET role = 'user' WHERE id = ?").run(adm.id);
          }
        }
        adminBootstrapDoneSig = targetSig;
      } catch {
        adminBootstrapDoneSig = '';
      }
    })().finally(() => {
      adminBootstrapPromise = null;
    });
    return adminBootstrapPromise;
  }

  adminBootstrapPromise = (async () => {
    try {
      const supa = getSupabaseAdmin();
      for (const adminEmail of adminEmails) {
        const { data: existingProfile } = await supa
          .from('profiles')
          .select('id, role')
          .eq('email', adminEmail)
          .maybeSingle();

        if (existingProfile) {
          if (existingProfile.role !== 'admin') {
            await supa.from('profiles').update({ role: 'admin' }).eq('id', existingProfile.id);
          }
          if (explicitPwd) {
            await supa.auth.admin.updateUserById(existingProfile.id, {
              password: explicitPwd,
              email_confirm: true
            });
          }
          continue;
        }

        const { data: createdAuth, error: createErr } = await supa.auth.admin.createUser({
          email: adminEmail,
          password: defaultPwd,
          email_confirm: true,
          user_metadata: { full_name: 'Platform Admin' }
        });

        let targetId = createdAuth?.user?.id || null;
        if (!targetId && createErr) {
          const { data: listData } = await supa.auth.admin.listUsers({ page: 1, perPage: 200 });
          const matched = listData?.users?.find((u) => u.email?.toLowerCase() === adminEmail);
          targetId = matched?.id || null;
          if (targetId && explicitPwd) {
            await supa.auth.admin.updateUserById(targetId, {
              password: explicitPwd,
              email_confirm: true
            });
          }
        }
        if (targetId) {
          await supa.from('profiles').upsert(
            {
              id: targetId,
              email: adminEmail,
              full_name: 'Platform Admin',
              role: 'admin',
              auth_provider: adminEmail === 'admin@earnflow.local' ? 'local' : 'email',
              referral_code: adminEmail === 'admin@earnflow.local' ? 'EFADMIN1' : generateReferralCode()
            },
            { onConflict: 'id' }
          );
        }
      }

      const { data: currentAdmins } = await supa.from('profiles').select('id, email').eq('role', 'admin');
      for (const adm of currentAdmins || []) {
        if (!adminEmailSet.has(String(adm.email || '').toLowerCase())) {
          await supa.from('profiles').update({ role: 'user' }).eq('id', adm.id);
        }
      }
      adminBootstrapDoneSig = targetSig;
    } catch {
      adminBootstrapDoneSig = '';
    }
  })().finally(() => {
    adminBootstrapPromise = null;
  });

  return adminBootstrapPromise;
}

export async function getSettings() {
  if (!isSupabaseStoreEnabled()) {
    return getSqliteSettings();
  }
  const supa = getSupabaseAdmin();
  const { data, error } = await supa.from('app_settings').select('*').eq('id', 1).single();
  if (error || !data) {
    throw new Error(error?.message || 'Unable to load app settings from Supabase.');
  }
  return normalizeSettings(data);
}

export async function updateSettings(next) {
  if (!isSupabaseStoreEnabled()) {
    db.prepare(`
      UPDATE app_settings
      SET site_name = ?,
          coins_per_rupee = ?,
          min_withdrawal_inr = ?,
          video_reward_coins = ?,
          video_watch_seconds = ?,
          daily_video_limit = ?,
          article_reward_coins = ?,
          article_read_seconds = ?,
          daily_article_limit = ?,
          daily_spin_limit = ?,
          spin_segments = ?,
          streak_enabled = ?,
          streak_rewards = ?,
          referral_enabled = ?,
          referrer_bonus_coins = ?,
          referee_bonus_coins = ?,
          strict_device_binding = ?,
          daily_scratch_limit = ?,
          scratch_rewards = ?,
          daily_quiz_limit = ?,
          quiz_reward_coins = ?,
          daily_mission_bonus_coins = ?,
          updated_at = ?
      WHERE id = 1
    `).run(
      next.site_name,
      next.coins_per_rupee,
      next.min_withdrawal_inr,
      next.video_reward_coins,
      next.video_watch_seconds,
      next.daily_video_limit,
      next.article_reward_coins,
      next.article_read_seconds,
      next.daily_article_limit,
      next.daily_spin_limit,
      JSON.stringify(next.spin_segments),
      next.streak_enabled ? 1 : 0,
      JSON.stringify(next.streak_rewards),
      next.referral_enabled ? 1 : 0,
      next.referrer_bonus_coins,
      next.referee_bonus_coins,
      next.strict_device_binding ? 1 : 0,
      next.daily_scratch_limit,
      JSON.stringify(next.scratch_rewards),
      next.daily_quiz_limit,
      next.quiz_reward_coins,
      next.daily_mission_bonus_coins,
      next.updated_at
    );
    return getSqliteSettings();
  }

  const supa = getSupabaseAdmin();
  const { data, error } = await supa
    .from('app_settings')
    .update({
      site_name: next.site_name,
      coins_per_rupee: next.coins_per_rupee,
      min_withdrawal_inr: next.min_withdrawal_inr,
      video_reward_coins: next.video_reward_coins,
      video_watch_seconds: next.video_watch_seconds,
      daily_video_limit: next.daily_video_limit,
      article_reward_coins: next.article_reward_coins,
      article_read_seconds: next.article_read_seconds,
      daily_article_limit: next.daily_article_limit,
      daily_spin_limit: next.daily_spin_limit,
      spin_segments: next.spin_segments,
      streak_enabled: Boolean(next.streak_enabled),
      streak_rewards: next.streak_rewards,
      referral_enabled: Boolean(next.referral_enabled),
      referrer_bonus_coins: next.referrer_bonus_coins,
      referee_bonus_coins: next.referee_bonus_coins,
      strict_device_binding: Boolean(next.strict_device_binding),
      daily_scratch_limit: next.daily_scratch_limit,
      scratch_rewards: next.scratch_rewards,
      daily_quiz_limit: next.daily_quiz_limit,
      quiz_reward_coins: next.quiz_reward_coins,
      daily_mission_bonus_coins: next.daily_mission_bonus_coins,
      updated_at: next.updated_at
    })
    .eq('id', 1)
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return normalizeSettings(data);
}

export async function getUserById(userId) {
  if (!isSupabaseStoreEnabled()) {
    return sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(userId));
  }
  if (!isUuid(userId)) return null;
  const supa = getSupabaseAdmin();
  const { data } = await supa.from('profiles').select('*').eq('id', userId).maybeSingle();
  return normalizeUser(data);
}

export async function getUserByEmail(email) {
  const clean = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!clean) return null;
  if (!isSupabaseStoreEnabled()) {
    return db.prepare('SELECT * FROM users WHERE email = ?').get(clean) || null;
  }
  const supa = getSupabaseAdmin();
  const { data } = await supa.from('profiles').select('*').eq('email', clean).maybeSingle();
  return normalizeUser(data);
}

export async function assertDeviceBindingAllowed({ existingUserId = null, deviceHash, clientIp, role = 'user', authProvider = 'local' }) {
  const settings = await getSettings();
  if (!settings.strict_device_binding || role === 'admin' || authProvider === 'google-demo') {
    return;
  }
  if (!deviceHash) {
    throw Object.assign(new Error('Device verification signature is missing. Please reload the page.'), { status: 400 });
  }

  if (!isSupabaseStoreEnabled()) {
    const conflictingUser = existingUserId
      ? db.prepare('SELECT id FROM users WHERE bound_device_hash = ? AND id != ?').get(deviceHash, existingUserId)
      : db.prepare('SELECT id FROM users WHERE bound_device_hash = ?').get(deviceHash);

    if (conflictingUser) {
      await recordSecurityEvent('clone_device_blocked', {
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
        await recordSecurityEvent('second_device_blocked', {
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
    return;
  }

  const supa = getSupabaseAdmin();
  let conflictQuery = supa.from('profiles').select('id').eq('bound_device_hash', deviceHash).limit(1);
  if (existingUserId && isUuid(existingUserId)) {
    conflictQuery = conflictQuery.neq('id', existingUserId);
  }
  const { data: conflicts } = await conflictQuery;
  if (conflicts && conflicts.length > 0) {
    await recordSecurityEvent('clone_device_blocked', {
      userId: existingUserId,
      ip: clientIp,
      deviceHash,
      detail: `Blocked second account / clone on device already bound to ${conflicts[0].id}`
    });
    throw Object.assign(
      new Error('Only one account is allowed per mobile/device. App clones or multiple accounts are blocked.'),
      { status: 403 }
    );
  }

  if (existingUserId && isUuid(existingUserId)) {
    const { data: current } = await supa.from('profiles').select('bound_device_hash').eq('id', existingUserId).maybeSingle();
    if (current?.bound_device_hash && current.bound_device_hash !== deviceHash) {
      await recordSecurityEvent('second_device_blocked', {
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
    const patch = current?.bound_device_hash
      ? { last_ip: clientIp || null }
      : { bound_device_hash: deviceHash, last_ip: clientIp || null };
    await supa.from('profiles').update(patch).eq('id', existingUserId);
  }
}

export async function upsertOAuthUser({ id, email, fullName, provider, deviceHash = '', clientIp = '' }) {
  const normalizedEmail = email.trim().toLowerCase();
  const isAdmin = getAdminEmailSet().has(normalizedEmail);

  if (!isSupabaseStoreEnabled()) {
    const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(normalizedEmail);
    if (existing) {
      await assertDeviceBindingAllowed({
        existingUserId: existing.id,
        deviceHash,
        clientIp,
        role: existing.role,
        authProvider: existing.auth_provider
      });
      if (isAdmin && existing.role !== 'admin') {
        db.prepare('UPDATE users SET role = ? WHERE id = ?').run('admin', existing.id);
      }
      return sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(existing.id));
    }

    await assertDeviceBindingAllowed({
      existingUserId: null,
      deviceHash,
      clientIp,
      role: isAdmin ? 'admin' : 'user',
      authProvider: provider || 'google'
    });

    const now = new Date().toISOString();
    const userId = id || crypto.randomUUID();
    const settings = getSqliteSettings();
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

    return sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(userId));
  }

  const supa = getSupabaseAdmin();
  let existing = isUuid(id)
    ? (await supa.from('profiles').select('*').eq('id', id).maybeSingle()).data
    : null;
  if (!existing) {
    existing = (await supa.from('profiles').select('*').eq('email', normalizedEmail).maybeSingle()).data;
  }

  if (existing) {
    await assertDeviceBindingAllowed({
      existingUserId: existing.id,
      deviceHash,
      clientIp,
      role: existing.role,
      authProvider: existing.auth_provider || provider || 'google'
    });
    const updates = {};
    if (isAdmin && existing.role !== 'admin') updates.role = 'admin';
    if (!existing.referral_code) updates.referral_code = generateReferralCode();
    if (Object.keys(updates).length > 0) {
      await supa.from('profiles').update(updates).eq('id', existing.id);
    }
    const { data: fresh } = await supa.from('profiles').select('*').eq('id', existing.id).single();
    return normalizeUser(fresh);
  }

  const role = isAdmin ? 'admin' : 'user';
  await assertDeviceBindingAllowed({
    existingUserId: null,
    deviceHash,
    clientIp,
    role,
    authProvider: provider || 'google'
  });

  const settings = await getSettings();
  const bindHash = settings.strict_device_binding && !isAdmin && provider !== 'google-demo' && deviceHash ? deviceHash : null;

  const { data: inserted, error } = await supa
    .from('profiles')
    .upsert(
      {
        id,
        email: normalizedEmail,
        full_name: fullName || normalizedEmail.split('@')[0],
        auth_provider: provider || 'google',
        role,
        referral_code: generateReferralCode(),
        bound_device_hash: bindHash,
        last_ip: clientIp || null
      },
      { onConflict: 'id' }
    )
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return normalizeUser(inserted);
}

export async function verifyUserCredentials({ email, password }) {
  const clean = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!clean || !password) return null;

  if (!isSupabaseStoreEnabled()) {
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(clean);
    if (!user || !verifyPassword(password, user.password_hash)) return null;
    return user;
  }

  const url = getSupabaseUrl();
  const anonKey = getSupabasePublishableKey();
  if (!url || !anonKey) return null;

  const statelessAuth = createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data, error } = await statelessAuth.auth.signInWithPassword({ email: clean, password });
  if (error || !data?.user) return null;

  const supa = getSupabaseAdmin();
  const { data: profile } = await supa.from('profiles').select('*').eq('id', data.user.id).maybeSingle();
  return normalizeUser(profile);
}

export async function registerEmailAccount({ email, password, fullName, referralCode, deviceHash, clientIp }) {
  const normalizedEmail = email.trim().toLowerCase();
  const role = getAdminEmailSet().has(normalizedEmail) ? 'admin' : 'user';

  if (!isSupabaseStoreEnabled()) {
    return withTransaction(() => {
      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
      if (existing) {
        throw Object.assign(new Error('An account with this email already exists.'), { status: 409 });
      }

      const settings = getSqliteSettings();
      if (settings.strict_device_binding && role !== 'admin') {
        if (!deviceHash) {
          throw Object.assign(new Error('Device verification signature is missing. Please reload the page.'), { status: 400 });
        }
        const conflict = db.prepare('SELECT id FROM users WHERE bound_device_hash = ?').get(deviceHash);
        if (conflict) {
          db.prepare(`
            INSERT INTO security_logs (id, event_type, user_id, ip_address, device_hash, detail, created_at)
            VALUES (?, 'clone_device_blocked', NULL, ?, ?, ?, ?)
          `).run(crypto.randomUUID(), clientIp || '', deviceHash, `Blocked second account / clone on device already bound to ${conflict.id}`, new Date().toISOString());
          throw Object.assign(
            new Error('Only one account is allowed per mobile/device. App clones or multiple accounts are blocked.'),
            { status: 403 }
          );
        }
      }

      let referrer = null;
      if (typeof referralCode === 'string' && referralCode.trim() && settings.referral_enabled) {
        const cleanCode = referralCode.trim().toUpperCase();
        referrer = db.prepare('SELECT * FROM users WHERE referral_code = ?').get(cleanCode);
        if (!referrer) {
          throw Object.assign(new Error('Invalid referral code.'), { status: 400 });
        }
        if (referrer.bound_device_hash && deviceHash && referrer.bound_device_hash === deviceHash) {
          db.prepare(`
            INSERT INTO security_logs (id, event_type, user_id, ip_address, device_hash, detail, created_at)
            VALUES (?, 'self_referral_clone_blocked', ?, ?, ?, ?, ?)
          `).run(crypto.randomUUID(), referrer.id, clientIp || '', deviceHash, `Blocked referral registration from same device as ${referrer.email}`, new Date().toISOString());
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

      return sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id));
    });
  }

  const supa = getSupabaseAdmin();
  const { data: existingProfile } = await supa.from('profiles').select('id').eq('email', normalizedEmail).maybeSingle();
  if (existingProfile) {
    throw Object.assign(new Error('An account with this email already exists.'), { status: 409 });
  }

  await assertDeviceBindingAllowed({
    existingUserId: null,
    deviceHash,
    clientIp,
    role,
    authProvider: 'email'
  });

  const settings = await getSettings();
  let referrer = null;
  if (typeof referralCode === 'string' && referralCode.trim() && settings.referral_enabled) {
    const cleanCode = referralCode.trim().toUpperCase();
    const { data: refRow } = await supa.from('profiles').select('*').eq('referral_code', cleanCode).maybeSingle();
    if (!refRow) {
      throw Object.assign(new Error('Invalid referral code.'), { status: 400 });
    }
    if (refRow.bound_device_hash && deviceHash && refRow.bound_device_hash === deviceHash) {
      await recordSecurityEvent('self_referral_clone_blocked', {
        userId: refRow.id,
        ip: clientIp,
        deviceHash,
        detail: `Blocked referral registration from same device as ${refRow.email}`
      });
      throw Object.assign(
        new Error('Referral cannot be used from the same mobile/device as the inviter.'),
        { status: 403 }
      );
    }
    referrer = refRow;
  }

  const { data: createdAuth, error: authErr } = await supa.auth.admin.createUser({
    email: normalizedEmail,
    password,
    email_confirm: true,
    user_metadata: { full_name: (fullName || normalizedEmail.split('@')[0]).trim() }
  });
  if (authErr || !createdAuth?.user) {
    throw Object.assign(new Error(authErr?.message || 'Could not register account.'), { status: 400 });
  }

  const bindHash = settings.strict_device_binding && role !== 'admin' && deviceHash ? deviceHash : null;
  const userId = createdAuth.user.id;
  await supa
    .from('profiles')
    .upsert(
      {
        id: userId,
        email: normalizedEmail,
        full_name: (fullName || normalizedEmail.split('@')[0]).trim(),
        auth_provider: 'email',
        role,
        referral_code: generateReferralCode(),
        bound_device_hash: bindHash,
        last_ip: clientIp || null
      },
      { onConflict: 'id' }
    );

  if (referrer) {
    await applyReferralCode({ userId, referralCode: referrer.referral_code, deviceHash, clientIp });
  }

  return getUserById(userId);
}

export async function getOrCreateDemoUser() {
  if (!isSupabaseStoreEnabled()) {
    return db.prepare('SELECT * FROM users WHERE email = ?').get('rahul@earnflow.local') || null;
  }
  const supa = getSupabaseAdmin();
  const demoEmail = 'rahul@earnflow.local';
  const { data: existing } = await supa.from('profiles').select('*').eq('email', demoEmail).maybeSingle();
  if (existing) return normalizeUser(existing);

  const { data: createdAuth } = await supa.auth.admin.createUser({
    email: demoEmail,
    password: 'User@12345',
    email_confirm: true,
    user_metadata: { full_name: 'Rahul Sharma' }
  });
  let targetId = createdAuth?.user?.id || null;
  if (!targetId) {
    const { data: listData } = await supa.auth.admin.listUsers({ page: 1, perPage: 200 });
    targetId = listData?.users?.find((u) => u.email?.toLowerCase() === demoEmail)?.id || null;
  }
  if (!targetId) return null;

  const { data: profile } = await supa
    .from('profiles')
    .upsert(
      {
        id: targetId,
        email: demoEmail,
        full_name: 'Rahul Sharma',
        auth_provider: 'google-demo',
        role: 'user',
        available_coins: 5400,
        lifetime_coins: 5400,
        referral_code: 'EFRAHUL1'
      },
      { onConflict: 'id' }
    )
    .select('*')
    .single();
  return normalizeUser(profile);
}

function buildStreakStateFromRow(user, settings) {
  const todayKey = getDayKeyOffset(0);
  const yesterdayKey = getDayKeyOffset(-1);
  const rewards = Array.isArray(settings.streak_rewards) && settings.streak_rewards.length === 7
    ? settings.streak_rewards
    : [10, 15, 25, 35, 50, 75, 150];

  const lastDay = user?.last_checkin_day ? String(user.last_checkin_day).slice(0, 10) : null;
  const rawStreak = Number(user?.streak_count || 0);
  const claimedToday = lastDay === todayKey;
  const activeStreak = claimedToday ? rawStreak : lastDay === yesterdayKey ? rawStreak : 0;
  const nextDay = claimedToday ? null : (activeStreak % 7) + 1;
  const completedInCycle = claimedToday ? ((activeStreak - 1) % 7) + 1 : activeStreak % 7;

  return {
    enabled: Boolean(settings.streak_enabled),
    claimedToday,
    currentStreak: activeStreak,
    completedInCycle,
    nextDay,
    nextRewardCoins: nextDay ? rewards[nextDay - 1] : 0,
    rewards,
    dayKey: todayKey
  };
}

export async function getReferralSummary(userId, settingsInput = null) {
  const settings = settingsInput || (await getSettings());

  if (!isSupabaseStoreEnabled()) {
    const user = db
      .prepare('SELECT referral_code, referred_by, referral_rewarded FROM users WHERE id = ?')
      .get(userId);
    const invited = db.prepare(`
      SELECT r.id, r.status, r.referrer_coins, r.created_at, r.rewarded_at, u.full_name, u.email
      FROM referrals r
      JOIN users u ON u.id = r.referee_id
      WHERE r.referrer_id = ?
      ORDER BY r.created_at DESC
      LIMIT 20
    `).all(userId);

    const totalEarned = invited
      .filter((i) => i.status === 'rewarded')
      .reduce((sum, i) => sum + Number(i.referrer_coins || 0), 0);

    return {
      enabled: Boolean(settings.referral_enabled),
      referralCode: user?.referral_code || '',
      referrerBonusCoins: settings.referrer_bonus_coins,
      refereeBonusCoins: settings.referee_bonus_coins,
      canApplyCode: !user?.referred_by && !user?.referral_rewarded,
      referredByApplied: Boolean(user?.referred_by),
      referralRewarded: Boolean(user?.referral_rewarded),
      totalInvited: invited.length,
      totalRewarded: invited.filter((i) => i.status === 'rewarded').length,
      totalEarnedCoins: totalEarned,
      recentReferrals: invited
    };
  }

  const supa = getSupabaseAdmin();
  const { data: user } = await supa
    .from('profiles')
    .select('referral_code, referred_by, referral_rewarded')
    .eq('id', userId)
    .maybeSingle();

  const { data: rawRefs } = await supa
    .from('referrals')
    .select('id, status, referrer_coins, created_at, rewarded_at, referee_id')
    .eq('referrer_id', userId)
    .order('created_at', { ascending: false })
    .limit(20);

  const refs = rawRefs || [];
  const refereeIds = refs.map((r) => r.referee_id).filter(Boolean);
  let refereeMap = new Map();
  if (refereeIds.length > 0) {
    const { data: refProfiles } = await supa.from('profiles').select('id, full_name, email').in('id', refereeIds);
    for (const p of refProfiles || []) {
      refereeMap.set(p.id, p);
    }
  }

  const invited = refs.map((r) => {
    const p = refereeMap.get(r.referee_id) || {};
    return {
      id: r.id,
      status: r.status,
      referrer_coins: r.referrer_coins,
      created_at: r.created_at,
      rewarded_at: r.rewarded_at,
      full_name: p.full_name || 'Member',
      email: p.email || ''
    };
  });

  const totalEarned = invited
    .filter((i) => i.status === 'rewarded')
    .reduce((sum, i) => sum + Number(i.referrer_coins || 0), 0);

  return {
    enabled: Boolean(settings.referral_enabled),
    referralCode: user?.referral_code || '',
    referrerBonusCoins: settings.referrer_bonus_coins,
    refereeBonusCoins: settings.referee_bonus_coins,
    canApplyCode: !user?.referred_by && !user?.referral_rewarded,
    referredByApplied: Boolean(user?.referred_by),
    referralRewarded: Boolean(user?.referral_rewarded),
    totalInvited: invited.length,
    totalRewarded: invited.filter((i) => i.status === 'rewarded').length,
    totalEarnedCoins: totalEarned,
    recentReferrals: invited
  };
}

async function getCommunitySummary(userId) {
  if (!isSupabaseStoreEnabled()) {
    const topUsers = db
      .prepare('SELECT id, full_name, lifetime_coins, streak_count FROM users WHERE role = \'user\' AND is_banned = 0 ORDER BY lifetime_coins DESC, created_at ASC LIMIT 8')
      .all();
    const paidWithdrawals = db
      .prepare(`
        SELECT w.id, w.amount_inr, w.payout_method, w.reviewed_at, w.created_at, u.full_name
        FROM withdrawal_requests w
        JOIN users u ON u.id = w.user_id
        WHERE w.status = 'paid'
        ORDER BY COALESCE(w.reviewed_at, w.created_at) DESC
        LIMIT 8
      `)
      .all();

    return {
      leaderboard: topUsers.map((u, i) => ({
        rank: i + 1,
        displayName: maskDisplayName(u.full_name),
        lifetimeCoins: Number(u.lifetime_coins || 0),
        streakCount: Number(u.streak_count || 0),
        isYou: u.id === userId
      })),
      recentPayouts: paidWithdrawals.map((w) => ({
        id: w.id,
        displayName: maskDisplayName(w.full_name),
        amountInr: Number(w.amount_inr),
        method: w.payout_method === 'bank' ? 'Bank' : 'UPI',
        paidAt: w.reviewed_at || w.created_at
      }))
    };
  }

  const supa = getSupabaseAdmin();
  const [{ data: topUsers }, { data: paidWithdrawals }] = await Promise.all([
    supa
      .from('profiles')
      .select('id, full_name, lifetime_coins, streak_count')
      .eq('role', 'user')
      .eq('is_banned', false)
      .order('lifetime_coins', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(8),
    supa
      .from('withdrawal_requests')
      .select('id, user_id, amount_inr, payout_method, reviewed_at, created_at')
      .eq('status', 'paid')
      .order('reviewed_at', { ascending: false, nullsFirst: false })
      .limit(8)
  ]);

  const paidList = paidWithdrawals || [];
  let nameMap = new Map();
  if (paidList.length > 0) {
    const ids = Array.from(new Set(paidList.map((w) => w.user_id)));
    const { data: profs } = await supa.from('profiles').select('id, full_name').in('id', ids);
    nameMap = new Map((profs || []).map((p) => [p.id, p.full_name]));
  }

  return {
    leaderboard: (topUsers || []).map((u, i) => ({
      rank: i + 1,
      displayName: maskDisplayName(u.full_name),
      lifetimeCoins: Number(u.lifetime_coins || 0),
      streakCount: Number(u.streak_count || 0),
      isYou: u.id === userId
    })),
    recentPayouts: paidList.map((w) => ({
      id: w.id,
      displayName: maskDisplayName(nameMap.get(w.user_id)),
      amountInr: Number(w.amount_inr),
      method: w.payout_method === 'bank' ? 'Bank' : 'UPI',
      paidAt: w.reviewed_at || w.created_at
    }))
  };
}

export async function getEarnOverview(userId) {
  const settings = await getSettings();
  const dayKey = getTodayKey();

  if (!isSupabaseStoreEnabled()) {
    const videosToday = db
      .prepare("SELECT COUNT(*) AS count FROM task_completions WHERE user_id = ? AND task_type = 'video' AND day_key = ?")
      .get(userId, dayKey).count;
    const articlesToday = db
      .prepare("SELECT COUNT(*) AS count FROM task_completions WHERE user_id = ? AND task_type = 'article' AND day_key = ?")
      .get(userId, dayKey).count;
    const spinsToday = db
      .prepare('SELECT COUNT(*) AS count FROM spin_logs WHERE user_id = ? AND day_key = ?')
      .get(userId, dayKey).count;
    const scratchesToday = db
      .prepare('SELECT COUNT(*) AS count FROM scratch_logs WHERE user_id = ? AND day_key = ?')
      .get(userId, dayKey).count;
    const quizAttemptsToday = db
      .prepare('SELECT question_id, selected_index, is_correct, reward_coins FROM quiz_attempts WHERE user_id = ? AND day_key = ?')
      .all(userId, dayKey);
    const missionClaimedToday = Boolean(
      db.prepare('SELECT 1 FROM daily_mission_claims WHERE user_id = ? AND day_key = ?').get(userId, dayKey)
    );

    const doneVideos = new Set(
      db.prepare("SELECT item_id FROM task_completions WHERE user_id = ? AND task_type = 'video' AND day_key = ?").all(userId, dayKey).map((r) => r.item_id)
    );
    const doneArticles = new Set(
      db.prepare("SELECT item_id FROM task_completions WHERE user_id = ? AND task_type = 'article' AND day_key = ?").all(userId, dayKey).map((r) => r.item_id)
    );

    const videos = db.prepare('SELECT * FROM videos WHERE is_active = 1 ORDER BY created_at DESC').all().map((v) => ({
      ...v,
      effective_reward_coins: v.reward_coins ?? settings.video_reward_coins,
      effective_watch_seconds: v.duration_seconds || settings.video_watch_seconds,
      completedToday: doneVideos.has(v.id)
    }));

    const articles = db.prepare('SELECT * FROM articles WHERE is_active = 1 ORDER BY created_at DESC').all().map((a) => ({
      ...a,
      effective_reward_coins: a.reward_coins ?? settings.article_reward_coins,
      effective_read_seconds: a.read_seconds || settings.article_read_seconds,
      completedToday: doneArticles.has(a.id)
    }));

    const attemptMap = new Map(quizAttemptsToday.map((a) => [a.question_id, {
      selected_index: a.selected_index,
      is_correct: Boolean(a.is_correct),
      reward_coins: Number(a.reward_coins || 0)
    }]));

    const quizzes = db.prepare('SELECT * FROM quiz_questions WHERE is_active = 1 ORDER BY created_at DESC').all().map((q) => {
      const safe = normalizeQuizQuestion(q, { includeAnswer: false });
      const attempt = attemptMap.get(q.id) || null;
      return {
        ...safe,
        effective_reward_coins: q.reward_coins ?? settings.quiz_reward_coins,
        answeredToday: Boolean(attempt),
        attempt
      };
    });

    const recentSpins = db
      .prepare('SELECT id, segment_index, reward_coins, created_at FROM spin_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 8')
      .all(userId);
    const recentScratches = db
      .prepare('SELECT id, reward_coins, created_at FROM scratch_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 6')
      .all(userId);
    const userRow = db.prepare('SELECT streak_count, last_checkin_day FROM users WHERE id = ?').get(userId);
    const quizzesToday = quizAttemptsToday.length;

    return {
      dayKey,
      settings,
      progress: {
        videosToday,
        articlesToday,
        spinsToday,
        scratchesToday,
        quizzesToday,
        missionClaimedToday,
        missionReady:
          !missionClaimedToday &&
          videosToday + articlesToday >= 1 &&
          spinsToday + scratchesToday >= 1 &&
          quizzesToday >= 1
      },
      streak: buildStreakStateFromRow(userRow, settings),
      referral: await getReferralSummary(userId, settings),
      videos,
      articles,
      quizzes,
      recentSpins,
      recentScratches,
      community: await getCommunitySummary(userId)
    };
  }

  const supa = getSupabaseAdmin();
  const [
    { data: completionsToday },
    { count: spinsCount },
    { count: scratchesCount },
    { data: quizAttemptsToday },
    { data: missionClaim },
    { data: rawVideos },
    { data: rawArticles },
    { data: rawQuizzes },
    { data: recentSpins },
    { data: recentScratches },
    { data: userRow },
    referral,
    community
  ] = await Promise.all([
    supa.from('task_completions').select('task_type, item_id').eq('user_id', userId).eq('day_key', dayKey),
    supa.from('spin_logs').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('day_key', dayKey),
    supa.from('scratch_logs').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('day_key', dayKey),
    supa.from('quiz_attempts').select('question_id, selected_index, is_correct, reward_coins').eq('user_id', userId).eq('day_key', dayKey),
    supa.from('daily_mission_claims').select('id').eq('user_id', userId).eq('day_key', dayKey).maybeSingle(),
    supa.from('videos').select('*').eq('is_active', true).order('created_at', { ascending: false }),
    supa.from('articles').select('*').eq('is_active', true).order('created_at', { ascending: false }),
    supa.from('quiz_questions').select('id, question, options, category, reward_coins, is_active, created_at').eq('is_active', true).order('created_at', { ascending: false }),
    supa.from('spin_logs').select('id, segment_index, reward_coins, created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(8),
    supa.from('scratch_logs').select('id, reward_coins, created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(6),
    supa.from('profiles').select('streak_count, last_checkin_day').eq('id', userId).maybeSingle(),
    getReferralSummary(userId, settings),
    getCommunitySummary(userId)
  ]);

  const doneVideos = new Set((completionsToday || []).filter((c) => c.task_type === 'video').map((c) => c.item_id));
  const doneArticles = new Set((completionsToday || []).filter((c) => c.task_type === 'article').map((c) => c.item_id));

  const videos = (rawVideos || []).map((v) => ({
    ...normalizeMediaItem(v),
    effective_reward_coins: v.reward_coins ?? settings.video_reward_coins,
    effective_watch_seconds: v.duration_seconds || settings.video_watch_seconds,
    completedToday: doneVideos.has(v.id)
  }));

  const articles = (rawArticles || []).map((a) => ({
    ...normalizeMediaItem(a),
    effective_reward_coins: a.reward_coins ?? settings.article_reward_coins,
    effective_read_seconds: a.read_seconds || settings.article_read_seconds,
    completedToday: doneArticles.has(a.id)
  }));

  const attemptMap = new Map((quizAttemptsToday || []).map((a) => [a.question_id, {
    selected_index: a.selected_index,
    is_correct: Boolean(a.is_correct),
    reward_coins: Number(a.reward_coins || 0)
  }]));

  const quizzes = (rawQuizzes || []).map((q) => {
    const safe = normalizeQuizQuestion(q, { includeAnswer: false });
    const attempt = attemptMap.get(q.id) || null;
    return {
      ...safe,
      effective_reward_coins: q.reward_coins ?? settings.quiz_reward_coins,
      answeredToday: Boolean(attempt),
      attempt
    };
  });

  const videosToday = doneVideos.size;
  const articlesToday = doneArticles.size;
  const spinsToday = spinsCount || 0;
  const scratchesToday = scratchesCount || 0;
  const quizzesToday = (quizAttemptsToday || []).length;
  const missionClaimedToday = Boolean(missionClaim);

  return {
    dayKey,
    settings,
    progress: {
      videosToday,
      articlesToday,
      spinsToday,
      scratchesToday,
      quizzesToday,
      missionClaimedToday,
      missionReady:
        !missionClaimedToday &&
        videosToday + articlesToday >= 1 &&
        spinsToday + scratchesToday >= 1 &&
        quizzesToday >= 1
    },
    streak: buildStreakStateFromRow(userRow, settings),
    referral,
    videos,
    articles,
    quizzes,
    recentSpins: recentSpins || [],
    recentScratches: recentScratches || [],
    community
  };
}

export async function applyReferralCode({ userId, referralCode, deviceHash, clientIp }) {
  if (!isSupabaseStoreEnabled()) {
    return withTransaction(() => {
      const settings = getSqliteSettings();
      if (!settings.referral_enabled) {
        return { status: 403, body: { error: 'Referral program is currently paused.' } };
      }

      const me = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      if (!me || me.referred_by || me.referral_rewarded) {
        return { status: 409, body: { error: 'Referral code has already been applied to this account.' } };
      }

      const referrer = db.prepare('SELECT * FROM users WHERE referral_code = ?').get(referralCode);
      if (!referrer || referrer.id === me.id) {
        return { status: 400, body: { error: 'Invalid referral code.' } };
      }

      if (deviceHash && referrer.bound_device_hash && referrer.bound_device_hash === deviceHash) {
        db.prepare(`
          INSERT INTO security_logs (id, event_type, user_id, ip_address, device_hash, detail, created_at)
          VALUES (?, 'self_referral_clone_blocked', ?, ?, ?, ?, ?)
        `).run(crypto.randomUUID(), me.id, clientIp || '', deviceHash, `Blocked referral apply from same device as ${referrer.email}`, new Date().toISOString());
        return { status: 403, body: { error: 'Referral cannot be applied from the same device as the inviter.' } };
      }

      const nowIso = new Date().toISOString();
      db.prepare('UPDATE users SET referred_by = ? WHERE id = ?').run(referrer.id, me.id);
      db.prepare(`
        INSERT INTO referrals (id, referrer_id, referee_id, device_hash, ip_address, referrer_coins, referee_coins, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
      `).run(
        crypto.randomUUID(),
        referrer.id,
        me.id,
        deviceHash || '',
        clientIp || '',
        settings.referrer_bonus_coins,
        settings.referee_bonus_coins,
        nowIso
      );

      return {
        status: 200,
        body: {
          message: 'Referral code linked! Complete your first Video or Article to unlock bonus coins for both of you.'
        }
      };
    });
  }

  const res = await rpcCall('ef_apply_referral', {
    p_user_id: userId,
    p_code: referralCode,
    p_device_hash: deviceHash || '',
    p_client_ip: clientIp || ''
  });
  if (res.status === 200) {
    res.body.referral = await getReferralSummary(userId);
  }
  return res;
}

export async function claimDailyStreak(userId) {
  if (!isSupabaseStoreEnabled()) {
    return withTransaction(() => {
      const settings = getSqliteSettings();
      if (!settings.streak_enabled) {
        return { status: 403, body: { error: 'Daily streak rewards are currently paused by admin.' } };
      }
      const user = db.prepare('SELECT streak_count, last_checkin_day FROM users WHERE id = ?').get(userId);
      const state = buildStreakStateFromRow(user, settings);
      if (state.claimedToday || !state.nextDay) {
        return { status: 409, body: { error: 'You already claimed today’s streak bonus. Come back tomorrow!' } };
      }

      const dayNumber = state.nextDay;
      const newStreak = state.currentStreak + 1;
      const rewardCoins = Math.max(0, Number(state.rewards[dayNumber - 1]) || 0);
      const nowIso = new Date().toISOString();
      const claimId = crypto.randomUUID();

      db.prepare(`
        INSERT INTO streak_claims (id, user_id, day_number, reward_coins, day_key, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(claimId, userId, dayNumber, rewardCoins, state.dayKey, nowIso);

      db.prepare(`
        UPDATE users
        SET available_coins = available_coins + ?,
            lifetime_coins = lifetime_coins + ?,
            streak_count = ?,
            last_checkin_day = ?
        WHERE id = ?
      `).run(rewardCoins, rewardCoins, newStreak, state.dayKey, userId);

      if (rewardCoins > 0) {
        db.prepare(`
          INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
          VALUES (?, ?, 'streak', ?, ?, ?, ?)
        `).run(
          crypto.randomUUID(),
          userId,
          rewardCoins,
          `Daily Check-In Streak Day ${dayNumber} (+${rewardCoins} coins)`,
          claimId,
          nowIso
        );
      }

      const wallet = db
        .prepare('SELECT available_coins, locked_coins, lifetime_coins, streak_count, last_checkin_day FROM users WHERE id = ?')
        .get(userId);
      return {
        status: 200,
        body: {
          dayClaimed: dayNumber,
          newStreak,
          rewardCoins,
          wallet,
          streak: buildStreakStateFromRow(wallet, settings)
        }
      };
    });
  }

  const res = await rpcCall('ef_claim_streak', { p_user_id: userId });
  if (res.status === 200) {
    const settings = await getSettings();
    res.body.streak = buildStreakStateFromRow(res.body.wallet, settings);
  }
  return res;
}

export async function startTimedTask({ userId, taskType, itemId }) {
  const settings = await getSettings();
  const dayKey = getTodayKey();
  const limitField = taskType === 'video' ? 'daily_video_limit' : 'daily_article_limit';
  const secondsField = taskType === 'video' ? 'duration_seconds' : 'read_seconds';
  const fallbackSecondsField = taskType === 'video' ? 'video_watch_seconds' : 'article_read_seconds';
  const tableName = taskType === 'video' ? 'videos' : 'articles';
  const limit = settings[limitField];

  if (!isSupabaseStoreEnabled()) {
    const used = db
      .prepare('SELECT COUNT(*) AS count FROM task_completions WHERE user_id = ? AND task_type = ? AND day_key = ?')
      .get(userId, taskType, dayKey).count;
    if (used >= limit) {
      return { status: 429, body: { error: `Daily ${taskType} limit (${limit}) reached. Come back tomorrow!` } };
    }

    const item = db.prepare(`SELECT * FROM ${tableName} WHERE id = ? AND is_active = 1`).get(itemId);
    if (!item) {
      return { status: 404, body: { error: `${taskType} not found or currently inactive.` } };
    }

    const alreadyDone = db
      .prepare('SELECT id FROM task_completions WHERE user_id = ? AND task_type = ? AND item_id = ? AND day_key = ?')
      .get(userId, taskType, itemId, dayKey);
    if (alreadyDone) {
      return { status: 409, body: { error: `You already earned coins for this ${taskType} today.` } };
    }

    const requiredSeconds = Number(item[secondsField] || settings[fallbackSecondsField]);
    const sessionId = crypto.randomUUID();
    db.prepare(`
      INSERT INTO task_sessions (id, user_id, task_type, item_id, required_seconds, started_at, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL)
    `).run(sessionId, userId, taskType, itemId, requiredSeconds, Date.now());

    return { status: 200, body: { sessionId, requiredSeconds } };
  }

  if (!isUuid(itemId)) {
    return { status: 404, body: { error: `${taskType} not found or currently inactive.` } };
  }

  const supa = getSupabaseAdmin();
  const { count: usedCount } = await supa
    .from('task_completions')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('task_type', taskType)
    .eq('day_key', dayKey);

  if ((usedCount || 0) >= limit) {
    return { status: 429, body: { error: `Daily ${taskType} limit (${limit}) reached. Come back tomorrow!` } };
  }

  const { data: item } = await supa
    .from(tableName)
    .select('*')
    .eq('id', itemId)
    .eq('is_active', true)
    .maybeSingle();

  if (!item) {
    return { status: 404, body: { error: `${taskType} not found or currently inactive.` } };
  }

  const { data: dup } = await supa
    .from('task_completions')
    .select('id')
    .eq('user_id', userId)
    .eq('task_type', taskType)
    .eq('item_id', itemId)
    .eq('day_key', dayKey)
    .maybeSingle();

  if (dup) {
    return { status: 409, body: { error: `You already earned coins for this ${taskType} today.` } };
  }

  const requiredSeconds = Number(item[secondsField] || settings[fallbackSecondsField]);
  const sessionId = crypto.randomUUID();
  const { error } = await supa.from('task_sessions').insert({
    id: sessionId,
    user_id: userId,
    task_type: taskType,
    item_id: itemId,
    required_seconds: requiredSeconds,
    started_at: new Date().toISOString()
  });
  if (error) throw new Error(error.message);

  return { status: 200, body: { sessionId, requiredSeconds } };
}

export async function completeTimedTask({ userId, taskType, itemId, sessionId, deviceHash, clientIp }) {
  if (!sessionId) {
    return { status: 400, body: { error: 'Missing verification sessionId.' } };
  }

  if (!isSupabaseStoreEnabled()) {
    const tableName = taskType === 'video' ? 'videos' : 'articles';
    const defaultRewardField = taskType === 'video' ? 'video_reward_coins' : 'article_reward_coins';
    const limitField = taskType === 'video' ? 'daily_video_limit' : 'daily_article_limit';

    return withTransaction(() => {
      const settings = getSqliteSettings();
      const dayKey = getTodayKey();
      const session = db
        .prepare('SELECT * FROM task_sessions WHERE id = ? AND user_id = ? AND task_type = ? AND item_id = ?')
        .get(sessionId, userId, taskType, itemId);

      if (!session) return { status: 404, body: { error: 'Task session not found.' } };
      if (session.completed_at) return { status: 409, body: { error: 'This task session has already been claimed.' } };

      const elapsedSeconds = Math.floor((Date.now() - session.started_at) / 1000);
      if (elapsedSeconds < session.required_seconds) {
        const remaining = session.required_seconds - elapsedSeconds;
        return {
          status: 400,
          body: { error: `Please wait ${remaining} more second(s) before claiming coins.`, remainingSeconds: remaining }
        };
      }

      const used = db
        .prepare('SELECT COUNT(*) AS count FROM task_completions WHERE user_id = ? AND task_type = ? AND day_key = ?')
        .get(userId, taskType, dayKey).count;
      const limit = settings[limitField];
      if (used >= limit) {
        return { status: 429, body: { error: `Daily ${taskType} limit (${limit}) reached.` } };
      }

      const duplicate = db
        .prepare('SELECT id FROM task_completions WHERE user_id = ? AND task_type = ? AND item_id = ? AND day_key = ?')
        .get(userId, taskType, itemId, dayKey);
      if (duplicate) {
        return { status: 409, body: { error: `Already claimed reward for this ${taskType} today.` } };
      }

      const item = db.prepare(`SELECT * FROM ${tableName} WHERE id = ? AND is_active = 1`).get(itemId);
      if (!item) return { status: 404, body: { error: `${taskType} is no longer active.` } };

      const rewardCoins = Number(item.reward_coins ?? settings[defaultRewardField]);
      const nowIso = new Date().toISOString();

      db.prepare('UPDATE task_sessions SET completed_at = ? WHERE id = ?').run(Date.now(), sessionId);
      db.prepare(`
        INSERT INTO task_completions (id, user_id, task_type, item_id, reward_coins, day_key, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(crypto.randomUUID(), userId, taskType, itemId, rewardCoins, dayKey, nowIso);

      db.prepare(`
        UPDATE users SET available_coins = available_coins + ?, lifetime_coins = lifetime_coins + ? WHERE id = ?
      `).run(rewardCoins, rewardCoins, userId);

      db.prepare(`
        INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        userId,
        taskType,
        rewardCoins,
        `${taskType === 'video' ? 'Watched video' : 'Read article'}: ${item.title}`,
        itemId,
        nowIso
      );

      let referralBonus = null;
      if (settings.referral_enabled) {
        const referee = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
        const refRow = db.prepare("SELECT * FROM referrals WHERE referee_id = ? AND status = 'pending'").get(userId);
        const referrer = referee?.referred_by ? db.prepare('SELECT * FROM users WHERE id = ?').get(referee.referred_by) : null;
        if (referee && !referee.referral_rewarded && refRow && referrer && !referrer.is_banned) {
          if (deviceHash && referrer.bound_device_hash && referrer.bound_device_hash === deviceHash) {
            db.prepare("UPDATE referrals SET status = 'blocked' WHERE id = ?").run(refRow.id);
            db.prepare('UPDATE users SET referral_rewarded = 1 WHERE id = ?').run(userId);
            db.prepare(`
              INSERT INTO security_logs (id, event_type, user_id, ip_address, device_hash, detail, created_at)
              VALUES (?, 'referral_clone_blocked', ?, ?, ?, ?, ?)
            `).run(crypto.randomUUID(), userId, clientIp || '', deviceHash, `Blocked referral payout because device matched referrer ${referrer.id}`, nowIso);
          } else {
            const referrerCoins = Math.max(0, Number(settings.referrer_bonus_coins) || 0);
            const refereeCoins = Math.max(0, Number(settings.referee_bonus_coins) || 0);
            db.prepare('UPDATE users SET referral_rewarded = 1 WHERE id = ?').run(userId);
            db.prepare(`
              UPDATE referrals SET status = 'rewarded', referrer_coins = ?, referee_coins = ?, rewarded_at = ? WHERE id = ?
            `).run(referrerCoins, refereeCoins, nowIso, refRow.id);

            if (referrerCoins > 0) {
              db.prepare('UPDATE users SET available_coins = available_coins + ?, lifetime_coins = lifetime_coins + ? WHERE id = ?')
                .run(referrerCoins, referrerCoins, referrer.id);
              db.prepare(`
                INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
                VALUES (?, ?, 'referral', ?, ?, ?, ?)
              `).run(crypto.randomUUID(), referrer.id, referrerCoins, `Referral bonus for inviting ${referee.full_name}`, refRow.id, nowIso);
            }
            if (refereeCoins > 0) {
              db.prepare('UPDATE users SET available_coins = available_coins + ?, lifetime_coins = lifetime_coins + ? WHERE id = ?')
                .run(refereeCoins, refereeCoins, userId);
              db.prepare(`
                INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
                VALUES (?, ?, 'referral', ?, ?, ?, ?)
              `).run(crypto.randomUUID(), userId, refereeCoins, `Welcome referral bonus (code ${referrer.referral_code})`, refRow.id, nowIso);
            }
            referralBonus = { referrerCoins, refereeCoins };
          }
        }
      }

      const updatedUser = db.prepare('SELECT available_coins, locked_coins, lifetime_coins FROM users WHERE id = ?').get(userId);
      return { status: 200, body: { rewardCoins, referralBonus, wallet: updatedUser } };
    });
  }

  if (!isUuid(itemId) || !isUuid(sessionId)) {
    return { status: 404, body: { error: 'Task session not found.' } };
  }

  return rpcCall('ef_complete_timed_task', {
    p_user_id: userId,
    p_task_type: taskType,
    p_item_id: itemId,
    p_session_id: sessionId,
    p_device_hash: deviceHash || '',
    p_client_ip: clientIp || ''
  });
}

export async function playSpinWheel(userId) {
  const settings = await getSettings();
  const segments = Array.isArray(settings.spin_segments) && settings.spin_segments.length >= 2
    ? settings.spin_segments
    : [5, 10, 15, 25, 0, 20, 50, 10];
  const segmentIndex = crypto.randomInt(0, segments.length);

  if (!isSupabaseStoreEnabled()) {
    return withTransaction(() => {
      const liveSettings = getSqliteSettings();
      const dayKey = getTodayKey();
      const spinsToday = db.prepare('SELECT COUNT(*) AS count FROM spin_logs WHERE user_id = ? AND day_key = ?').get(userId, dayKey).count;
      if (spinsToday >= liveSettings.daily_spin_limit) {
        return { status: 429, body: { error: `Daily spin limit (${liveSettings.daily_spin_limit}) reached. Try again tomorrow!` } };
      }

      const rewardCoins = Math.max(0, Number(segments[segmentIndex]) || 0);
      const nowIso = new Date().toISOString();
      const spinId = crypto.randomUUID();

      db.prepare(`
        INSERT INTO spin_logs (id, user_id, segment_index, reward_coins, day_key, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(spinId, userId, segmentIndex, rewardCoins, dayKey, nowIso);

      if (rewardCoins > 0) {
        db.prepare('UPDATE users SET available_coins = available_coins + ?, lifetime_coins = lifetime_coins + ? WHERE id = ?')
          .run(rewardCoins, rewardCoins, userId);
        db.prepare(`
          INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
          VALUES (?, ?, 'spin', ?, ?, ?, ?)
        `).run(crypto.randomUUID(), userId, rewardCoins, `Spin Wheel reward (+${rewardCoins} coins)`, spinId, nowIso);
      }

      const wallet = db.prepare('SELECT available_coins, locked_coins, lifetime_coins FROM users WHERE id = ?').get(userId);
      return {
        status: 200,
        body: {
          spinId,
          segmentIndex,
          rewardCoins,
          spinsRemaining: Math.max(0, liveSettings.daily_spin_limit - (spinsToday + 1)),
          wallet
        }
      };
    });
  }

  return rpcCall('ef_play_spin', { p_user_id: userId, p_segment_index: segmentIndex });
}

export async function playScratchCard(userId) {
  const settings = await getSettings();
  const pool = Array.isArray(settings.scratch_rewards) && settings.scratch_rewards.length >= 1
    ? settings.scratch_rewards
    : [5, 10, 15, 25, 35, 50];
  const optionIndex = crypto.randomInt(0, pool.length);

  if (!isSupabaseStoreEnabled()) {
    return withTransaction(() => {
      const liveSettings = getSqliteSettings();
      const dayKey = getTodayKey();
      const scratchesToday = db.prepare('SELECT COUNT(*) AS count FROM scratch_logs WHERE user_id = ? AND day_key = ?').get(userId, dayKey).count;
      if (scratchesToday >= liveSettings.daily_scratch_limit) {
        return { status: 429, body: { error: `Daily scratch card limit (${liveSettings.daily_scratch_limit}) reached. Come back tomorrow!` } };
      }

      const rewardCoins = Math.max(0, Number(pool[optionIndex]) || 0);
      const nowIso = new Date().toISOString();
      const scratchId = crypto.randomUUID();

      db.prepare(`
        INSERT INTO scratch_logs (id, user_id, reward_coins, day_key, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(scratchId, userId, rewardCoins, dayKey, nowIso);

      if (rewardCoins > 0) {
        db.prepare('UPDATE users SET available_coins = available_coins + ?, lifetime_coins = lifetime_coins + ? WHERE id = ?')
          .run(rewardCoins, rewardCoins, userId);
        db.prepare(`
          INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
          VALUES (?, ?, 'scratch', ?, ?, ?, ?)
        `).run(crypto.randomUUID(), userId, rewardCoins, `Scratch & Win surprise (+${rewardCoins} coins)`, scratchId, nowIso);
      }

      const wallet = db.prepare('SELECT available_coins, locked_coins, lifetime_coins FROM users WHERE id = ?').get(userId);
      return {
        status: 200,
        body: {
          scratchId,
          rewardCoins,
          scratchesRemaining: Math.max(0, liveSettings.daily_scratch_limit - (scratchesToday + 1)),
          wallet
        }
      };
    });
  }

  return rpcCall('ef_scratch_card', { p_user_id: userId, p_option_index: optionIndex });
}

export async function answerDailyQuiz({ userId, questionId, selectedIndex }) {
  const idx = Math.floor(Number(selectedIndex));
  if (!Number.isInteger(idx) || idx < 0 || idx > 3) {
    return { status: 400, body: { error: 'Choose a valid answer option (0-3).' } };
  }

  if (!isSupabaseStoreEnabled()) {
    return withTransaction(() => {
      const liveSettings = getSqliteSettings();
      const dayKey = getTodayKey();
      const used = db.prepare('SELECT COUNT(*) AS count FROM quiz_attempts WHERE user_id = ? AND day_key = ?').get(userId, dayKey).count;
      if (used >= liveSettings.daily_quiz_limit) {
        return { status: 429, body: { error: `Daily quiz limit (${liveSettings.daily_quiz_limit}) reached. Come back tomorrow!` } };
      }

      const existing = db.prepare('SELECT id FROM quiz_attempts WHERE user_id = ? AND question_id = ? AND day_key = ?').get(userId, questionId, dayKey);
      if (existing) {
        return { status: 409, body: { error: 'You already answered this question today.' } };
      }

      const q = db.prepare('SELECT * FROM quiz_questions WHERE id = ? AND is_active = 1').get(questionId);
      if (!q) {
        return { status: 404, body: { error: 'Quiz question not found or inactive.' } };
      }

      const isCorrect = idx === Number(q.correct_index);
      const rewardCoins = isCorrect ? Math.max(0, Number(q.reward_coins ?? liveSettings.quiz_reward_coins) || 0) : 0;
      const attemptId = crypto.randomUUID();
      const nowIso = new Date().toISOString();

      db.prepare(`
        INSERT INTO quiz_attempts (id, user_id, question_id, selected_index, is_correct, reward_coins, day_key, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(attemptId, userId, questionId, idx, isCorrect ? 1 : 0, rewardCoins, dayKey, nowIso);

      if (rewardCoins > 0) {
        db.prepare('UPDATE users SET available_coins = available_coins + ?, lifetime_coins = lifetime_coins + ? WHERE id = ?')
          .run(rewardCoins, rewardCoins, userId);
        db.prepare(`
          INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
          VALUES (?, ?, 'quiz', ?, ?, ?, ?)
        `).run(crypto.randomUUID(), userId, rewardCoins, `Daily Quiz correct answer (+${rewardCoins} coins)`, attemptId, nowIso);
      }

      const wallet = db.prepare('SELECT available_coins, locked_coins, lifetime_coins FROM users WHERE id = ?').get(userId);
      return {
        status: 200,
        body: {
          attemptId,
          isCorrect,
          correctIndex: Number(q.correct_index),
          rewardCoins,
          quizzesRemaining: Math.max(0, liveSettings.daily_quiz_limit - (used + 1)),
          wallet
        }
      };
    });
  }

  if (!isUuid(questionId)) {
    return { status: 404, body: { error: 'Quiz question not found.' } };
  }

  return rpcCall('ef_answer_quiz', {
    p_user_id: userId,
    p_question_id: questionId,
    p_selected_index: idx
  });
}

export async function claimDailyMission(userId) {
  if (!isSupabaseStoreEnabled()) {
    return withTransaction(() => {
      const liveSettings = getSqliteSettings();
      const dayKey = getTodayKey();
      const claimed = db.prepare('SELECT id FROM daily_mission_claims WHERE user_id = ? AND day_key = ?').get(userId, dayKey);
      if (claimed) {
        return { status: 409, body: { error: 'Today’s Daily Mission bonus has already been claimed!' } };
      }

      const tasksToday = db.prepare('SELECT COUNT(*) AS count FROM task_completions WHERE user_id = ? AND day_key = ?').get(userId, dayKey).count;
      const spinsToday = db.prepare('SELECT COUNT(*) AS count FROM spin_logs WHERE user_id = ? AND day_key = ?').get(userId, dayKey).count;
      const scratchesToday = db.prepare('SELECT COUNT(*) AS count FROM scratch_logs WHERE user_id = ? AND day_key = ?').get(userId, dayKey).count;
      const quizzesToday = db.prepare('SELECT COUNT(*) AS count FROM quiz_attempts WHERE user_id = ? AND day_key = ?').get(userId, dayKey).count;

      if (tasksToday < 1 || spinsToday + scratchesToday < 1 || quizzesToday < 1) {
        return { status: 400, body: { error: 'Complete 1 Video/Article, 1 Spin or Scratch Card, and 1 Quiz first to unlock the Mission Bonus.' } };
      }

      const bonusCoins = Math.max(0, Number(liveSettings.daily_mission_bonus_coins) || 0);
      const claimId = crypto.randomUUID();
      const nowIso = new Date().toISOString();

      db.prepare(`
        INSERT INTO daily_mission_claims (id, user_id, day_key, bonus_coins, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(claimId, userId, dayKey, bonusCoins, nowIso);

      if (bonusCoins > 0) {
        db.prepare('UPDATE users SET available_coins = available_coins + ?, lifetime_coins = lifetime_coins + ? WHERE id = ?')
          .run(bonusCoins, bonusCoins, userId);
        db.prepare(`
          INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
          VALUES (?, ?, 'mission', ?, ?, ?, ?)
        `).run(crypto.randomUUID(), userId, bonusCoins, `Daily Mission 3/3 completed (+${bonusCoins} bonus coins)`, claimId, nowIso);
      }

      const wallet = db.prepare('SELECT available_coins, locked_coins, lifetime_coins FROM users WHERE id = ?').get(userId);
      return {
        status: 200,
        body: {
          claimId,
          bonusCoins,
          wallet
        }
      };
    });
  }

  return rpcCall('ef_claim_daily_mission', { p_user_id: userId });
}

export async function getWalletOverview(userId) {
  const settings = await getSettings();

  if (!isSupabaseStoreEnabled()) {
    const user = db.prepare('SELECT available_coins, locked_coins, lifetime_coins, bound_upi_id FROM users WHERE id = ?').get(userId);
    const transactions = db.prepare('SELECT * FROM coin_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 40').all(userId);
    const withdrawals = db.prepare('SELECT * FROM withdrawal_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 25').all(userId);
    return {
      wallet: user,
      boundUpiId: user.bound_upi_id || null,
      coinsPerRupee: settings.coins_per_rupee,
      minWithdrawalInr: settings.min_withdrawal_inr,
      minWithdrawalCoins: settings.min_withdrawal_inr * settings.coins_per_rupee,
      availableInr: Number((user.available_coins / settings.coins_per_rupee).toFixed(2)),
      transactions,
      withdrawals
    };
  }

  const supa = getSupabaseAdmin();
  const [{ data: user }, { data: transactions }, { data: withdrawals }] = await Promise.all([
    supa.from('profiles').select('available_coins, locked_coins, lifetime_coins, bound_upi_id').eq('id', userId).single(),
    supa.from('coin_transactions').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(40),
    supa.from('withdrawal_requests').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(25)
  ]);

  return {
    wallet: user,
    boundUpiId: user?.bound_upi_id || null,
    coinsPerRupee: settings.coins_per_rupee,
    minWithdrawalInr: settings.min_withdrawal_inr,
    minWithdrawalCoins: settings.min_withdrawal_inr * settings.coins_per_rupee,
    availableInr: Number(((user?.available_coins || 0) / settings.coins_per_rupee).toFixed(2)),
    transactions: transactions || [],
    withdrawals: withdrawals || []
  };
}

export async function requestWithdrawal({ userId, requestedCoins, method, destination, upiId, upiMobile, deviceHash, clientIp }) {
  if (!isSupabaseStoreEnabled()) {
    return withTransaction(() => {
      const settings = getSqliteSettings();
      const minCoins = settings.min_withdrawal_inr * settings.coins_per_rupee;
      if (requestedCoins < minCoins) {
        return { status: 400, body: { error: `Minimum withdrawal is ₹${settings.min_withdrawal_inr} (${minCoins} coins).` } };
      }

      const user = db
        .prepare('SELECT available_coins, locked_coins, lifetime_coins, bound_upi_id, bound_upi_mobile FROM users WHERE id = ?')
        .get(userId);
      if (!user || user.available_coins < requestedCoins) {
        return { status: 400, body: { error: 'Insufficient available coins for this withdrawal.' } };
      }

      let finalDestination = destination;
      if (method === 'upi') {
        finalDestination = upiId;
        if (user.bound_upi_id && user.bound_upi_id !== upiId) {
          return { status: 403, body: { error: `Your account is locked to UPI ${user.bound_upi_id}. Contact Admin to update it.` } };
        }

        const conflictByUpi = db.prepare('SELECT id FROM users WHERE LOWER(bound_upi_id) = ? AND id != ?').get(upiId, userId);
        const conflictByMobile = upiMobile ? db.prepare('SELECT id FROM users WHERE bound_upi_mobile = ? AND id != ?').get(upiMobile, userId) : null;
        const conflictInRequests = db
          .prepare("SELECT user_id FROM withdrawal_requests WHERE payout_method = 'upi' AND LOWER(payout_destination) = ? AND user_id != ? AND status IN ('pending', 'paid')")
          .get(upiId, userId);

        if (conflictByUpi || conflictByMobile || conflictInRequests) {
          db.prepare(`
            INSERT INTO security_logs (id, event_type, user_id, ip_address, device_hash, detail, created_at)
            VALUES (?, 'duplicate_upi_blocked', ?, ?, ?, ?, ?)
          `).run(crypto.randomUUID(), userId, clientIp || '', deviceHash || '', `Blocked reuse of UPI/mobile ${upiId}`, new Date().toISOString());
          return { status: 409, body: { error: 'This UPI ID or mobile UPI number is already linked to another account and cannot be reused.' } };
        }

        if (!user.bound_upi_id) {
          db.prepare('UPDATE users SET bound_upi_id = ?, bound_upi_mobile = ? WHERE id = ?').run(upiId, upiMobile, userId);
        }
      }

      const amountInr = Number((requestedCoins / settings.coins_per_rupee).toFixed(2));
      const requestId = crypto.randomUUID();
      const nowIso = new Date().toISOString();

      db.prepare('UPDATE users SET available_coins = available_coins - ?, locked_coins = locked_coins + ? WHERE id = ?')
        .run(requestedCoins, requestedCoins, userId);
      db.prepare(`
        INSERT INTO withdrawal_requests (id, user_id, coins_locked, amount_inr, payout_method, payout_destination, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
      `).run(requestId, userId, requestedCoins, amountInr, method, finalDestination, nowIso);
      db.prepare(`
        INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
        VALUES (?, ?, 'withdraw_lock', ?, ?, ?, ?)
      `).run(crypto.randomUUID(), userId, -requestedCoins, `Locked ${requestedCoins} coins (₹${amountInr}) for manual withdrawal review`, requestId, nowIso);

      const updatedWallet = db.prepare('SELECT available_coins, locked_coins, lifetime_coins, bound_upi_id FROM users WHERE id = ?').get(userId);
      const createdRequest = db.prepare('SELECT * FROM withdrawal_requests WHERE id = ?').get(requestId);
      return { status: 201, body: { request: createdRequest, wallet: updatedWallet, boundUpiId: updatedWallet.bound_upi_id || null } };
    });
  }

  return rpcCall('ef_request_withdraw', {
    p_user_id: userId,
    p_coins: requestedCoins,
    p_method: method,
    p_destination: destination,
    p_upi_id: upiId || null,
    p_upi_mobile: upiMobile || null,
    p_device_hash: deviceHash || '',
    p_client_ip: clientIp || ''
  });
}

export async function getAdminOverview() {
  if (!isSupabaseStoreEnabled()) {
    const userStats = db
      .prepare('SELECT COUNT(*) AS totalUsers, SUM(available_coins) AS totalAvailableCoins, SUM(locked_coins) AS totalLockedCoins, SUM(lifetime_coins) AS totalLifetimeCoins FROM users')
      .get();
    const pending = db.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(amount_inr), 0) AS totalInr FROM withdrawal_requests WHERE status = 'pending'").get();
    const paid = db.prepare("SELECT COUNT(*) AS count, COALESCE(SUM(amount_inr), 0) AS totalInr FROM withdrawal_requests WHERE status = 'paid'").get();
    const activeVideos = db.prepare('SELECT COUNT(*) AS count FROM videos WHERE is_active = 1').get().count;
    const activeArticles = db.prepare('SELECT COUNT(*) AS count FROM articles WHERE is_active = 1').get().count;
    const securityBlocked = db.prepare('SELECT COUNT(*) AS count FROM security_logs').get().count;
    return {
      usersCount: userStats.totalUsers || 0,
      totalAvailableCoins: userStats.totalAvailableCoins || 0,
      totalLockedCoins: userStats.totalLockedCoins || 0,
      totalLifetimeCoins: userStats.totalLifetimeCoins || 0,
      pendingWithdrawalsCount: pending.count || 0,
      pendingWithdrawalsInr: Number((pending.totalInr || 0).toFixed(2)),
      paidWithdrawalsCount: paid.count || 0,
      paidWithdrawalsInr: Number((paid.totalInr || 0).toFixed(2)),
      activeVideos,
      activeArticles,
      securityBlocked
    };
  }

  const supa = getSupabaseAdmin();
  const [
    { data: profiles },
    { data: withdrawals },
    { count: activeVideos },
    { count: activeArticles },
    { count: securityBlocked }
  ] = await Promise.all([
    supa.from('profiles').select('available_coins, locked_coins, lifetime_coins'),
    supa.from('withdrawal_requests').select('status, amount_inr'),
    supa.from('videos').select('id', { count: 'exact', head: true }).eq('is_active', true),
    supa.from('articles').select('id', { count: 'exact', head: true }).eq('is_active', true),
    supa.from('security_logs').select('id', { count: 'exact', head: true })
  ]);

  const profs = profiles || [];
  const wrs = withdrawals || [];
  const pending = wrs.filter((w) => w.status === 'pending');
  const paid = wrs.filter((w) => w.status === 'paid');

  return {
    usersCount: profs.length,
    totalAvailableCoins: profs.reduce((s, p) => s + Number(p.available_coins || 0), 0),
    totalLockedCoins: profs.reduce((s, p) => s + Number(p.locked_coins || 0), 0),
    totalLifetimeCoins: profs.reduce((s, p) => s + Number(p.lifetime_coins || 0), 0),
    pendingWithdrawalsCount: pending.length,
    pendingWithdrawalsInr: Number(pending.reduce((s, w) => s + Number(w.amount_inr || 0), 0).toFixed(2)),
    paidWithdrawalsCount: paid.length,
    paidWithdrawalsInr: Number(paid.reduce((s, w) => s + Number(w.amount_inr || 0), 0).toFixed(2)),
    activeVideos: activeVideos || 0,
    activeArticles: activeArticles || 0,
    securityBlocked: securityBlocked || 0
  };
}

export async function listAdminMedia(type) {
  const table = type === 'videos' ? 'videos' : 'articles';
  if (!isSupabaseStoreEnabled()) {
    return db.prepare(`SELECT * FROM ${table} ORDER BY created_at DESC`).all();
  }
  const supa = getSupabaseAdmin();
  const { data } = await supa.from(table).select('*').order('created_at', { ascending: false });
  return (data || []).map(normalizeMediaItem);
}

export async function createAdminMedia(type, payload) {
  const table = type === 'videos' ? 'videos' : 'articles';
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  if (!isSupabaseStoreEnabled()) {
    if (type === 'videos') {
      db.prepare(`
        INSERT INTO videos (id, title, description, video_url, category, duration_seconds, reward_coins, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
      `).run(id, payload.title, payload.description, payload.video_url, payload.category, payload.duration_seconds, payload.reward_coins, now);
    } else {
      db.prepare(`
        INSERT INTO articles (id, title, category, summary, content, read_seconds, reward_coins, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
      `).run(id, payload.title, payload.category, payload.summary, payload.content, payload.read_seconds, payload.reward_coins, now);
    }
    return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  }

  const supa = getSupabaseAdmin();
  const { data, error } = await supa.from(table).insert({ id, ...payload, is_active: true, created_at: now }).select('*').single();
  if (error) throw new Error(error.message);
  return normalizeMediaItem(data);
}

export async function updateAdminMedia(type, id, updates) {
  const table = type === 'videos' ? 'videos' : 'articles';
  if (!isSupabaseStoreEnabled()) {
    const existing = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
    if (!existing) return null;
    if (type === 'videos') {
      db.prepare(`
        UPDATE videos SET title = ?, description = ?, video_url = ?, category = ?, duration_seconds = ?, reward_coins = ?, is_active = ? WHERE id = ?
      `).run(
        updates.title ?? existing.title,
        updates.description ?? existing.description,
        updates.video_url ?? existing.video_url,
        updates.category ?? existing.category,
        updates.duration_seconds ?? existing.duration_seconds,
        updates.reward_coins !== undefined ? updates.reward_coins : existing.reward_coins,
        updates.is_active !== undefined ? (updates.is_active ? 1 : 0) : existing.is_active,
        id
      );
    } else {
      db.prepare(`
        UPDATE articles SET title = ?, category = ?, summary = ?, content = ?, read_seconds = ?, reward_coins = ?, is_active = ? WHERE id = ?
      `).run(
        updates.title ?? existing.title,
        updates.category ?? existing.category,
        updates.summary ?? existing.summary,
        updates.content ?? existing.content,
        updates.read_seconds ?? existing.read_seconds,
        updates.reward_coins !== undefined ? updates.reward_coins : existing.reward_coins,
        updates.is_active !== undefined ? (updates.is_active ? 1 : 0) : existing.is_active,
        id
      );
    }
    return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  }

  if (!isUuid(id)) return null;
  const supa = getSupabaseAdmin();
  const patch = {};
  for (const [k, v] of Object.entries(updates)) {
    if (v !== undefined) patch[k] = k === 'is_active' ? Boolean(v) : v;
  }
  const { data, error } = await supa.from(table).update(patch).eq('id', id).select('*').maybeSingle();
  if (error) throw new Error(error.message);
  return normalizeMediaItem(data);
}

export async function deleteAdminMedia(type, id) {
  const table = type === 'videos' ? 'videos' : 'articles';
  if (!isSupabaseStoreEnabled()) {
    db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
    return;
  }
  if (!isUuid(id)) return;
  const supa = getSupabaseAdmin();
  await supa.from(table).delete().eq('id', id);
}

export async function listAdminWithdrawals() {
  if (!isSupabaseStoreEnabled()) {
    const requests = db.prepare(`
      SELECT w.*, u.full_name, u.email, u.available_coins, u.lifetime_coins, u.is_banned, u.bound_device_hash, u.bound_upi_id
      FROM withdrawal_requests w
      JOIN users u ON u.id = w.user_id
      ORDER BY CASE w.status WHEN 'pending' THEN 0 WHEN 'paid' THEN 1 ELSE 2 END, w.created_at DESC
    `).all();
    return requests.map((item) => {
      const taskStats = db.prepare('SELECT task_type, COUNT(*) AS totalCount FROM task_completions WHERE user_id = ? GROUP BY task_type').all(item.user_id);
      const spinCount = db.prepare('SELECT COUNT(*) AS count FROM spin_logs WHERE user_id = ?').get(item.user_id).count;
      return {
        ...item,
        is_banned: Boolean(item.is_banned),
        activitySummary: {
          videosCompleted: taskStats.find((t) => t.task_type === 'video')?.totalCount || 0,
          articlesCompleted: taskStats.find((t) => t.task_type === 'article')?.totalCount || 0,
          totalSpins: spinCount
        }
      };
    });
  }

  const supa = getSupabaseAdmin();
  const { data: requests } = await supa.from('withdrawal_requests').select('*').order('created_at', { ascending: false });
  const list = requests || [];
  if (list.length === 0) return [];

  const userIds = Array.from(new Set(list.map((r) => r.user_id)));
  const [{ data: profiles }, { data: completions }, { data: spins }] = await Promise.all([
    supa.from('profiles').select('id, full_name, email, available_coins, lifetime_coins, is_banned, bound_device_hash, bound_upi_id').in('id', userIds),
    supa.from('task_completions').select('user_id, task_type').in('user_id', userIds),
    supa.from('spin_logs').select('user_id').in('user_id', userIds)
  ]);

  const profMap = new Map((profiles || []).map((p) => [p.id, p]));
  const statusWeight = { pending: 0, paid: 1, rejected: 2 };

  return list
    .sort((a, b) => (statusWeight[a.status] ?? 9) - (statusWeight[b.status] ?? 9))
    .map((item) => {
      const p = profMap.get(item.user_id) || {};
      const userTasks = (completions || []).filter((c) => c.user_id === item.user_id);
      const userSpins = (spins || []).filter((s) => s.user_id === item.user_id);
      return {
        ...item,
        full_name: p.full_name || 'User',
        email: p.email || '',
        available_coins: p.available_coins || 0,
        lifetime_coins: p.lifetime_coins || 0,
        is_banned: Boolean(p.is_banned),
        bound_device_hash: p.bound_device_hash || null,
        bound_upi_id: p.bound_upi_id || null,
        activitySummary: {
          videosCompleted: userTasks.filter((t) => t.task_type === 'video').length,
          articlesCompleted: userTasks.filter((t) => t.task_type === 'article').length,
          totalSpins: userSpins.length
        }
      };
    });
}

export async function reviewWithdrawal({ adminId, withdrawalId, action, utrReference = '', adminNote = '' }) {
  if (!isSupabaseStoreEnabled()) {
    return withTransaction(() => {
      const wr = db.prepare('SELECT * FROM withdrawal_requests WHERE id = ?').get(withdrawalId);
      if (!wr) return { status: 404, body: { error: 'Withdrawal request not found.' } };
      if (wr.status !== 'pending') return { status: 409, body: { error: 'Request already reviewed.' } };

      const nowIso = new Date().toISOString();
      if (action === 'approve') {
        db.prepare('UPDATE users SET locked_coins = MAX(0, locked_coins - ?) WHERE id = ?').run(wr.coins_locked, wr.user_id);
        db.prepare("UPDATE withdrawal_requests SET status = 'paid', utr_reference = ?, admin_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?")
          .run(utrReference, adminNote || 'Manual payout completed', nowIso, adminId, wr.id);
        db.prepare(`
          INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
          VALUES (?, ?, 'withdraw_paid', 0, ?, ?, ?)
        `).run(crypto.randomUUID(), wr.user_id, `Withdrawal ₹${wr.amount_inr} paid manually (Ref: ${utrReference})`, wr.id, nowIso);
      } else {
        db.prepare('UPDATE users SET locked_coins = MAX(0, locked_coins - ?), available_coins = available_coins + ? WHERE id = ?')
          .run(wr.coins_locked, wr.coins_locked, wr.user_id);
        db.prepare("UPDATE withdrawal_requests SET status = 'rejected', admin_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?")
          .run(adminNote, nowIso, adminId, wr.id);
        db.prepare(`
          INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
          VALUES (?, ?, 'withdraw_refund', ?, ?, ?, ?)
        `).run(crypto.randomUUID(), wr.user_id, wr.coins_locked, `Withdrawal rejected & refunded (${adminNote})`, wr.id, nowIso);
      }

      return { status: 200, body: { request: db.prepare('SELECT * FROM withdrawal_requests WHERE id = ?').get(wr.id) } };
    });
  }

  if (!isUuid(withdrawalId)) {
    return { status: 404, body: { error: 'Withdrawal request not found.' } };
  }

  return rpcCall('ef_review_withdrawal', {
    p_admin_id: adminId,
    p_withdrawal_id: withdrawalId,
    p_action: action,
    p_utr: utrReference,
    p_note: adminNote
  });
}

export async function listAdminUsers() {
  if (!isSupabaseStoreEnabled()) {
    return db.prepare('SELECT * FROM users ORDER BY created_at DESC').all().map((u) => ({
      ...sanitizeUser(u),
      referrals_count: db.prepare('SELECT COUNT(*) AS count FROM referrals WHERE referrer_id = ?').get(u.id).count
    }));
  }

  const supa = getSupabaseAdmin();
  const [{ data: users }, { data: refs }] = await Promise.all([
    supa.from('profiles').select('*').order('created_at', { ascending: false }),
    supa.from('referrals').select('referrer_id')
  ]);

  const refCounts = new Map();
  for (const r of refs || []) {
    refCounts.set(r.referrer_id, (refCounts.get(r.referrer_id) || 0) + 1);
  }

  return (users || []).map((u) => ({
    ...normalizeUser(u),
    referrals_count: refCounts.get(u.id) || 0
  }));
}

export async function updateAdminUserFields(userId, patch) {
  if (!isSupabaseStoreEnabled()) {
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!existing) return null;
    if ('is_banned' in patch) {
      db.prepare('UPDATE users SET is_banned = ? WHERE id = ?').run(patch.is_banned ? 1 : 0, userId);
    }
    if ('bound_device_hash' in patch) {
      db.prepare('UPDATE users SET bound_device_hash = ? WHERE id = ?').run(patch.bound_device_hash, userId);
    }
    if ('bound_upi_id' in patch || 'bound_upi_mobile' in patch) {
      db.prepare('UPDATE users SET bound_upi_id = ?, bound_upi_mobile = ? WHERE id = ?')
        .run(patch.bound_upi_id ?? null, patch.bound_upi_mobile ?? null, userId);
    }
    return sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(userId));
  }

  if (!isUuid(userId)) return null;
  const supa = getSupabaseAdmin();
  const { data, error } = await supa.from('profiles').update(patch).eq('id', userId).select('*').maybeSingle();
  if (error) throw new Error(error.message);
  return normalizeUser(data);
}

export async function adjustAdminUserCoins({ adminId, targetUserId, delta, reason }) {
  if (!isSupabaseStoreEnabled()) {
    return withTransaction(() => {
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(targetUserId);
      if (!user) return { status: 404, body: { error: 'User not found.' } };
      if (user.available_coins + delta < 0) {
        return { status: 400, body: { error: 'Cannot reduce available coins below zero.' } };
      }

      const lifetimeBump = delta > 0 ? delta : 0;
      db.prepare('UPDATE users SET available_coins = available_coins + ?, lifetime_coins = lifetime_coins + ? WHERE id = ?')
        .run(delta, lifetimeBump, user.id);
      db.prepare(`
        INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
        VALUES (?, ?, 'admin_adjust', ?, ?, ?, ?)
      `).run(crypto.randomUUID(), user.id, delta, reason, adminId, new Date().toISOString());

      return { status: 200, body: { user: sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) } };
    });
  }

  if (!isUuid(targetUserId)) {
    return { status: 404, body: { error: 'User not found.' } };
  }

  const res = await rpcCall('ef_adjust_coins', {
    p_admin_id: adminId,
    p_target_user_id: targetUserId,
    p_delta: delta,
    p_reason: reason
  });
  if (res.status === 200 && res.body?.user) {
    res.body.user = normalizeUser(res.body.user);
  }
  return res;
}

export async function listSecurityLogs() {
  if (!isSupabaseStoreEnabled()) {
    return db.prepare('SELECT * FROM security_logs ORDER BY created_at DESC LIMIT 40').all();
  }
  const supa = getSupabaseAdmin();
  const { data } = await supa.from('security_logs').select('*').order('created_at', { ascending: false }).limit(40);
  return data || [];
}

export async function listAdminQuizzes() {
  if (!isSupabaseStoreEnabled()) {
    return db.prepare('SELECT * FROM quiz_questions ORDER BY created_at DESC').all().map((q) => normalizeQuizQuestion(q, { includeAnswer: true }));
  }
  const supa = getSupabaseAdmin();
  const { data } = await supa.from('quiz_questions').select('*').order('created_at', { ascending: false });
  return (data || []).map((q) => normalizeQuizQuestion(q, { includeAnswer: true }));
}

export async function createAdminQuiz(payload) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  if (!isSupabaseStoreEnabled()) {
    db.prepare(`
      INSERT INTO quiz_questions (id, question, options, correct_index, category, reward_coins, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `).run(id, payload.question, JSON.stringify(payload.options), payload.correct_index, payload.category, payload.reward_coins, now);
    return normalizeQuizQuestion(db.prepare('SELECT * FROM quiz_questions WHERE id = ?').get(id), { includeAnswer: true });
  }
  const supa = getSupabaseAdmin();
  const { data, error } = await supa
    .from('quiz_questions')
    .insert({ id, ...payload, is_active: true, created_at: now })
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return normalizeQuizQuestion(data, { includeAnswer: true });
}

export async function updateAdminQuiz(id, updates) {
  if (!isSupabaseStoreEnabled()) {
    const existing = db.prepare('SELECT * FROM quiz_questions WHERE id = ?').get(id);
    if (!existing) return null;
    db.prepare(`
      UPDATE quiz_questions
      SET question = ?, options = ?, correct_index = ?, category = ?, reward_coins = ?, is_active = ?
      WHERE id = ?
    `).run(
      updates.question ?? existing.question,
      updates.options !== undefined ? JSON.stringify(updates.options) : existing.options,
      updates.correct_index !== undefined ? updates.correct_index : existing.correct_index,
      updates.category ?? existing.category,
      updates.reward_coins !== undefined ? updates.reward_coins : existing.reward_coins,
      updates.is_active !== undefined ? (updates.is_active ? 1 : 0) : existing.is_active,
      id
    );
    return normalizeQuizQuestion(db.prepare('SELECT * FROM quiz_questions WHERE id = ?').get(id), { includeAnswer: true });
  }
  if (!isUuid(id)) return null;
  const supa = getSupabaseAdmin();
  const patch = {};
  for (const [k, v] of Object.entries(updates)) {
    if (v !== undefined) patch[k] = k === 'is_active' ? Boolean(v) : v;
  }
  const { data, error } = await supa.from('quiz_questions').update(patch).eq('id', id).select('*').maybeSingle();
  if (error) throw new Error(error.message);
  return normalizeQuizQuestion(data, { includeAnswer: true });
}

export async function deleteAdminQuiz(id) {
  if (!isSupabaseStoreEnabled()) {
    db.prepare('DELETE FROM quiz_questions WHERE id = ?').run(id);
    return;
  }
  if (!isUuid(id)) return;
  const supa = getSupabaseAdmin();
  await supa.from('quiz_questions').delete().eq('id', id);
}
