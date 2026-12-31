import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(DATA_DIR, 'earnflow.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, key] = storedHash.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  return keyBuf.length === derived.length && crypto.timingSafeEqual(keyBuf, derived);
}

export function generateReferralCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'EF';
  for (let i = 0; i < 6; i += 1) {
    out += chars[crypto.randomInt(0, chars.length)];
  }
  return out;
}

export function getDayKeyOffset(offsetDays = 0) {
  // Use UTC+05:30 (IST) date bucket so daily user resets feel consistent in India
  const istMs = Date.now() + 330 * 60 * 1000 + offsetDays * 86400000;
  return new Date(istMs).toISOString().slice(0, 10);
}

export function getTodayKey() {
  return getDayKeyOffset(0);
}

export function withTransaction(fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback errors if already rolled back
    }
    throw err;
  }
}

function ensureColumn(tableName, columnName, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all();
  if (!cols.some((c) => c.name === columnName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${ddl};`);
  }
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT,
      full_name TEXT NOT NULL,
      auth_provider TEXT NOT NULL DEFAULT 'local',
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
      is_banned INTEGER NOT NULL DEFAULT 0,
      available_coins INTEGER NOT NULL DEFAULT 0 CHECK (available_coins >= 0),
      locked_coins INTEGER NOT NULL DEFAULT 0 CHECK (locked_coins >= 0),
      lifetime_coins INTEGER NOT NULL DEFAULT 0 CHECK (lifetime_coins >= 0),
      streak_count INTEGER NOT NULL DEFAULT 0 CHECK (streak_count >= 0),
      last_checkin_day TEXT,
      referral_code TEXT,
      referred_by TEXT REFERENCES users(id),
      referral_rewarded INTEGER NOT NULL DEFAULT 0,
      bound_device_hash TEXT,
      last_ip TEXT,
      bound_upi_id TEXT,
      bound_upi_mobile TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      site_name TEXT NOT NULL,
      coins_per_rupee INTEGER NOT NULL,
      min_withdrawal_inr INTEGER NOT NULL,
      video_reward_coins INTEGER NOT NULL,
      video_watch_seconds INTEGER NOT NULL,
      daily_video_limit INTEGER NOT NULL,
      article_reward_coins INTEGER NOT NULL,
      article_read_seconds INTEGER NOT NULL,
      daily_article_limit INTEGER NOT NULL,
      daily_spin_limit INTEGER NOT NULL,
      spin_segments TEXT NOT NULL,
      streak_enabled INTEGER NOT NULL DEFAULT 1,
      streak_rewards TEXT NOT NULL DEFAULT '[10,15,25,35,50,75,150]',
      referral_enabled INTEGER NOT NULL DEFAULT 1,
      referrer_bonus_coins INTEGER NOT NULL DEFAULT 50,
      referee_bonus_coins INTEGER NOT NULL DEFAULT 25,
      strict_device_binding INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      video_url TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Featured',
      duration_seconds INTEGER NOT NULL DEFAULT 15,
      reward_coins INTEGER,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS articles (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Guides',
      summary TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      read_seconds INTEGER NOT NULL DEFAULT 12,
      reward_coins INTEGER,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS task_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      task_type TEXT NOT NULL CHECK (task_type IN ('video', 'article')),
      item_id TEXT NOT NULL,
      required_seconds INTEGER NOT NULL,
      started_at INTEGER NOT NULL,
      completed_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS task_completions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      task_type TEXT NOT NULL CHECK (task_type IN ('video', 'article')),
      item_id TEXT NOT NULL,
      reward_coins INTEGER NOT NULL,
      day_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, task_type, item_id, day_key)
    );

    CREATE TABLE IF NOT EXISTS spin_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      segment_index INTEGER NOT NULL,
      reward_coins INTEGER NOT NULL,
      day_key TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS streak_claims (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day_number INTEGER NOT NULL CHECK (day_number BETWEEN 1 AND 7),
      reward_coins INTEGER NOT NULL CHECK (reward_coins >= 0),
      day_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, day_key)
    );

    CREATE TABLE IF NOT EXISTS referrals (
      id TEXT PRIMARY KEY,
      referrer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      referee_id TEXT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_hash TEXT,
      ip_address TEXT,
      referrer_coins INTEGER NOT NULL DEFAULT 0,
      referee_coins INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'rewarded', 'blocked')),
      created_at TEXT NOT NULL,
      rewarded_at TEXT
    );

    CREATE TABLE IF NOT EXISTS coin_transactions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tx_type TEXT NOT NULL CHECK (
        tx_type IN ('video', 'article', 'spin', 'streak', 'referral', 'withdraw_lock', 'withdraw_paid', 'withdraw_refund', 'admin_adjust')
      ),
      coins INTEGER NOT NULL,
      description TEXT NOT NULL,
      reference_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS withdrawal_requests (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      coins_locked INTEGER NOT NULL CHECK (coins_locked > 0),
      amount_inr REAL NOT NULL CHECK (amount_inr > 0),
      payout_method TEXT NOT NULL CHECK (payout_method IN ('upi', 'bank')),
      payout_destination TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'rejected')),
      utr_reference TEXT,
      admin_note TEXT,
      created_at TEXT NOT NULL,
      reviewed_at TEXT,
      reviewed_by TEXT REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS security_logs (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      user_id TEXT,
      ip_address TEXT,
      device_hash TEXT,
      detail TEXT,
      created_at TEXT NOT NULL
    );
  `);

  migrateExistingSqlite();
}

function migrateExistingSqlite() {
  ensureColumn('users', 'streak_count', 'streak_count INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'last_checkin_day', 'last_checkin_day TEXT');
  ensureColumn('users', 'referral_code', 'referral_code TEXT');
  ensureColumn('users', 'referred_by', 'referred_by TEXT');
  ensureColumn('users', 'referral_rewarded', 'referral_rewarded INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'bound_device_hash', 'bound_device_hash TEXT');
  ensureColumn('users', 'last_ip', 'last_ip TEXT');
  ensureColumn('users', 'bound_upi_id', 'bound_upi_id TEXT');
  ensureColumn('users', 'bound_upi_mobile', 'bound_upi_mobile TEXT');

  ensureColumn('app_settings', 'streak_enabled', 'streak_enabled INTEGER NOT NULL DEFAULT 1');
  ensureColumn('app_settings', 'streak_rewards', "streak_rewards TEXT NOT NULL DEFAULT '[10,15,25,35,50,75,150]'");
  ensureColumn('app_settings', 'referral_enabled', 'referral_enabled INTEGER NOT NULL DEFAULT 1');
  ensureColumn('app_settings', 'referrer_bonus_coins', 'referrer_bonus_coins INTEGER NOT NULL DEFAULT 50');
  ensureColumn('app_settings', 'referee_bonus_coins', 'referee_bonus_coins INTEGER NOT NULL DEFAULT 25');
  ensureColumn('app_settings', 'strict_device_binding', 'strict_device_binding INTEGER NOT NULL DEFAULT 1');

  const txTable = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'coin_transactions'").get();
  if (txTable?.sql && !txTable.sql.includes("'referral'")) {
    withTransaction(() => {
      db.exec(`
        CREATE TABLE coin_transactions_migrated (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          tx_type TEXT NOT NULL CHECK (
            tx_type IN ('video', 'article', 'spin', 'streak', 'referral', 'withdraw_lock', 'withdraw_paid', 'withdraw_refund', 'admin_adjust')
          ),
          coins INTEGER NOT NULL,
          description TEXT NOT NULL,
          reference_id TEXT,
          created_at TEXT NOT NULL
        );
        INSERT INTO coin_transactions_migrated SELECT id, user_id, tx_type, coins, description, reference_id, created_at FROM coin_transactions;
        DROP TABLE coin_transactions;
        ALTER TABLE coin_transactions_migrated RENAME TO coin_transactions;
      `);
    });
  }

  // Backfill referral codes for any existing users
  const missingRef = db.prepare('SELECT id FROM users WHERE referral_code IS NULL').all();
  for (const row of missingRef) {
    db.prepare('UPDATE users SET referral_code = ? WHERE id = ?').run(generateReferralCode(), row.id);
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_unique_ref_code ON users(referral_code) WHERE referral_code IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_unique_device ON users(bound_device_hash) WHERE bound_device_hash IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_unique_upi ON users(LOWER(bound_upi_id)) WHERE bound_upi_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_unique_upi_mobile ON users(bound_upi_mobile) WHERE bound_upi_mobile IS NOT NULL;
  `);
}

function seedInitialData() {
  const now = new Date().toISOString();
  const settingsCount = db.prepare('SELECT COUNT(*) AS count FROM app_settings').get().count;
  if (settingsCount === 0) {
    db.prepare(`
      INSERT INTO app_settings (
        id, site_name, coins_per_rupee, min_withdrawal_inr,
        video_reward_coins, video_watch_seconds, daily_video_limit,
        article_reward_coins, article_read_seconds, daily_article_limit,
        daily_spin_limit, spin_segments,
        streak_enabled, streak_rewards,
        referral_enabled, referrer_bonus_coins, referee_bonus_coins, strict_device_binding,
        updated_at
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, 50, 25, 1, ?)
    `).run(
      'EarnFlow',
      100,
      50,
      15,
      15,
      10,
      10,
      12,
      10,
      3,
      JSON.stringify([5, 10, 15, 25, 0, 20, 50, 10]),
      JSON.stringify([10, 15, 25, 35, 50, 75, 150]),
      now
    );
  }

  const userCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  if (userCount === 0) {
    const insertUser = db.prepare(`
      INSERT INTO users (id, email, password_hash, full_name, auth_provider, role, available_coins, locked_coins, lifetime_coins, referral_code, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertUser.run(
      'user-demo-admin',
      'admin@earnflow.local',
      hashPassword('Admin@12345'),
      'Platform Admin',
      'google-demo',
      'admin',
      12000,
      0,
      12000,
      'EFADMIN1',
      now
    );
    insertUser.run(
      'user-demo-member',
      'rahul@earnflow.local',
      hashPassword('User@12345'),
      'Rahul Sharma',
      'google-demo',
      'user',
      5400,
      0,
      5400,
      'EFRAHUL1',
      now
    );

    db.prepare(`
      INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
      VALUES (?, ?, 'admin_adjust', ?, ?, NULL, ?)
    `).run(crypto.randomUUID(), 'user-demo-member', 5400, 'Welcome starter coins (demo balance)', now);
  }

  const videoCount = db.prepare('SELECT COUNT(*) AS count FROM videos').get().count;
  if (videoCount === 0) {
    const insertVideo = db.prepare(`
      INSERT INTO videos (id, title, description, video_url, category, duration_seconds, reward_coins, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);
    insertVideo.run(
      crypto.randomUUID(),
      'UPI Security Best Practices for Online Payments',
      'Learn how to keep your UPI ID safe, avoid fake collect requests, and verify payment UTR numbers properly.',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'Finance Basics',
      15,
      null,
      now
    );
    insertVideo.run(
      crypto.randomUUID(),
      '5 Digital Skills You Can Learn From Your Phone',
      'Overview of high-demand micro skills including content writing, video editing, and social media support.',
      'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
      'Career Skills',
      15,
      20,
      now
    );
    insertVideo.run(
      crypto.randomUUID(),
      'How Creators Monetize Educational Content Safely',
      'Understand affiliate partnerships, newsletter sponsorships, and compliant ad placements.',
      'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4',
      'Creator Tips',
      15,
      null,
      now
    );
  }

  const articleCount = db.prepare('SELECT COUNT(*) AS count FROM articles').get().count;
  if (articleCount === 0) {
    const insertArticle = db.prepare(`
      INSERT INTO articles (id, title, category, summary, content, read_seconds, reward_coins, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);
    insertArticle.run(
      crypto.randomUUID(),
      'How Digital Coin Rewards Work: A Clear Guide',
      'Platform Guide',
      'Understand how points convert to INR, why daily limits prevent abuse, and how manual UPI verification keeps payouts safe.',
      [
        'Digital reward platforms use an internal coin ledger so users can collect points across small daily tasks before redeeming them for real money. When 100 coins equal ₹1, every completed task adds exact integer coins to your available balance without rounding errors.',
        'Before any withdrawal is processed, the platform locks the requested coins so the same balance cannot be claimed twice. An administrator then reviews the activity history to confirm genuine engagement and transfers the payout directly via UPI or bank transfer.',
        'Always verify that your UPI ID matches your account profile, keep your daily tasks consistent, and avoid automated scripts or multiple accounts, as anti-fraud checks automatically flag unusual bursts.'
      ].join('\n\n'),
      12,
      null,
      now
    );
    insertArticle.run(
      crypto.randomUUID(),
      'Smart Budgeting Basics for Students and Freelancers',
      'Personal Finance',
      'A practical framework for splitting side-income across savings, learning investments, and everyday expenses.',
      [
        'Managing small side-income streams effectively starts with tracking every rupee coming in and separating daily spending from emergency savings. Even modest monthly earnings add up significantly when placed in a dedicated savings goal.',
        'A simple 50-30-20 guideline helps beginners stay disciplined: allocate half toward essential needs, keep a flexible budget for personal upgrades, and save or invest the remaining share consistently.',
        'Reinvesting a small portion of your digital income into better tools, faster internet, or skill courses multiplies your earning capacity over time far faster than chasing short-term tricks.'
      ].join('\n\n'),
      12,
      15,
      now
    );
    insertArticle.run(
      crypto.randomUUID(),
      'Spotting Fake Earning Apps vs Legitimate Platforms',
      'Online Safety',
      'Key warning signs to watch for before sharing personal data or paying registration fees online.',
      [
        'Legitimate online reward and content platforms never ask users to pay an upfront security deposit just to unlock earned payouts. Transparent terms, clear conversion rates, and responsive support channels are essential markers of a trustworthy site.',
        'Be cautious of sites that promise unrealistic returns within minutes or ask for your UPI PIN or OTP to send money. Receiving money on UPI never requires entering your UPI PIN.',
        'Look for dedicated Privacy Policy, Terms & Conditions, and real contact details so you always know how your data and payouts are handled.'
      ].join('\n\n'),
      12,
      null,
      now
    );
  }
}

initSchema();
seedInitialData();

export function getSettings() {
  const row = db.prepare('SELECT * FROM app_settings WHERE id = 1').get();
  let streakRewards = [10, 15, 25, 35, 50, 75, 150];
  try {
    const parsed = JSON.parse(row.streak_rewards || '[]');
    if (Array.isArray(parsed) && parsed.length === 7) {
      streakRewards = parsed.map((n) => Math.max(0, Math.floor(Number(n) || 0)));
    }
  } catch {
    // keep default
  }
  return {
    ...row,
    spin_segments: JSON.parse(row.spin_segments),
    streak_enabled: Boolean(row.streak_enabled ?? 1),
    streak_rewards: streakRewards,
    referral_enabled: Boolean(row.referral_enabled ?? 1),
    strict_device_binding: Boolean(row.strict_device_binding ?? 1)
  };
}

export function sanitizeUser(user) {
  if (!user) return null;
  const { password_hash: _ignored, ...safe } = user;
  return {
    ...safe,
    is_banned: Boolean(safe.is_banned),
    referral_rewarded: Boolean(safe.referral_rewarded)
  };
}
