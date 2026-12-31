import crypto from 'node:crypto';
import express from 'express';
import { db, getSettings, sanitizeUser, withTransaction } from '../db.js';
import { requireAdmin, requireAuth } from '../auth.js';

const router = express.Router();
router.use(requireAuth, requireAdmin);

router.get('/overview', (_req, res) => {
  const userStats = db
    .prepare('SELECT COUNT(*) AS totalUsers, SUM(available_coins) AS totalAvailableCoins, SUM(locked_coins) AS totalLockedCoins, SUM(lifetime_coins) AS totalLifetimeCoins FROM users')
    .get();
  const pending = db
    .prepare("SELECT COUNT(*) AS count, COALESCE(SUM(amount_inr), 0) AS totalInr FROM withdrawal_requests WHERE status = 'pending'")
    .get();
  const paid = db
    .prepare("SELECT COUNT(*) AS count, COALESCE(SUM(amount_inr), 0) AS totalInr FROM withdrawal_requests WHERE status = 'paid'")
    .get();
  const activeVideos = db.prepare('SELECT COUNT(*) AS count FROM videos WHERE is_active = 1').get().count;
  const activeArticles = db.prepare('SELECT COUNT(*) AS count FROM articles WHERE is_active = 1').get().count;
  const securityBlocked = db.prepare('SELECT COUNT(*) AS count FROM security_logs').get().count;

  res.json({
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
  });
});

router.get('/settings', (_req, res) => {
  res.json({ settings: getSettings() });
});

router.put('/settings', (req, res) => {
  const body = req.body || {};
  const current = getSettings();

  const positiveInt = (val, fallback, min = 1) => {
    const num = Math.floor(Number(val));
    return Number.isFinite(num) && num >= min ? num : fallback;
  };

  const siteName = typeof body.site_name === 'string' && body.site_name.trim()
    ? body.site_name.trim().slice(0, 50)
    : current.site_name;

  let spinSegments = current.spin_segments;
  if (body.spin_segments !== undefined) {
    if (!Array.isArray(body.spin_segments) || body.spin_segments.length < 2 || body.spin_segments.length > 12) {
      return res.status(400).json({ error: 'Spin wheel segments must contain between 2 and 12 numbers.' });
    }
    const parsed = body.spin_segments.map((v) => Math.floor(Number(v)));
    if (parsed.some((v) => !Number.isFinite(v) || v < 0)) {
      return res.status(400).json({ error: 'Each spin segment must be a non-negative number.' });
    }
    spinSegments = parsed;
  }

  let streakRewards = current.streak_rewards;
  if (body.streak_rewards !== undefined) {
    if (!Array.isArray(body.streak_rewards) || body.streak_rewards.length !== 7) {
      return res.status(400).json({ error: 'Streak rewards must contain exactly 7 numbers (Day 1 to Day 7).' });
    }
    const parsed = body.streak_rewards.map((v) => Math.floor(Number(v)));
    if (parsed.some((v) => !Number.isFinite(v) || v < 0)) {
      return res.status(400).json({ error: 'Each streak reward must be a non-negative number.' });
    }
    streakRewards = parsed;
  }

  const next = {
    site_name: siteName,
    coins_per_rupee: positiveInt(body.coins_per_rupee, current.coins_per_rupee, 1),
    min_withdrawal_inr: positiveInt(body.min_withdrawal_inr, current.min_withdrawal_inr, 1),
    video_reward_coins: positiveInt(body.video_reward_coins, current.video_reward_coins, 0),
    video_watch_seconds: positiveInt(body.video_watch_seconds, current.video_watch_seconds, 5),
    daily_video_limit: positiveInt(body.daily_video_limit, current.daily_video_limit, 0),
    article_reward_coins: positiveInt(body.article_reward_coins, current.article_reward_coins, 0),
    article_read_seconds: positiveInt(body.article_read_seconds, current.article_read_seconds, 5),
    daily_article_limit: positiveInt(body.daily_article_limit, current.daily_article_limit, 0),
    daily_spin_limit: positiveInt(body.daily_spin_limit, current.daily_spin_limit, 0),
    spin_segments: spinSegments,
    streak_enabled: typeof body.streak_enabled === 'boolean' ? (body.streak_enabled ? 1 : 0) : (current.streak_enabled ? 1 : 0),
    streak_rewards: streakRewards,
    referral_enabled: typeof body.referral_enabled === 'boolean' ? (body.referral_enabled ? 1 : 0) : (current.referral_enabled ? 1 : 0),
    referrer_bonus_coins: positiveInt(body.referrer_bonus_coins, current.referrer_bonus_coins, 0),
    referee_bonus_coins: positiveInt(body.referee_bonus_coins, current.referee_bonus_coins, 0),
    strict_device_binding: typeof body.strict_device_binding === 'boolean' ? (body.strict_device_binding ? 1 : 0) : (current.strict_device_binding ? 1 : 0),
    updated_at: new Date().toISOString()
  };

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
    next.streak_enabled,
    JSON.stringify(next.streak_rewards),
    next.referral_enabled,
    next.referrer_bonus_coins,
    next.referee_bonus_coins,
    next.strict_device_binding,
    next.updated_at
  );

  res.json({ settings: getSettings() });
});

router.get('/videos', (_req, res) => {
  res.json({ items: db.prepare('SELECT * FROM videos ORDER BY created_at DESC').all() });
});

router.post('/videos', (req, res) => {
  const { title, description, video_url, category, duration_seconds, reward_coins } = req.body || {};
  if (!title || !video_url) {
    return res.status(400).json({ error: 'Video title and video URL are required.' });
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO videos (id, title, description, video_url, category, duration_seconds, reward_coins, is_active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    id,
    title.trim(),
    (description || '').trim(),
    video_url.trim(),
    (category || 'Featured').trim(),
    Math.max(5, Math.floor(Number(duration_seconds) || 15)),
    reward_coins === '' || reward_coins == null ? null : Math.max(0, Math.floor(Number(reward_coins))),
    now
  );
  res.status(201).json({ item: db.prepare('SELECT * FROM videos WHERE id = ?').get(id) });
});

router.put('/videos/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM videos WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Video not found.' });
  const { title, description, video_url, category, duration_seconds, reward_coins, is_active } = req.body || {};
  db.prepare(`
    UPDATE videos
    SET title = ?, description = ?, video_url = ?, category = ?, duration_seconds = ?, reward_coins = ?, is_active = ?
    WHERE id = ?
  `).run(
    typeof title === 'string' && title.trim() ? title.trim() : existing.title,
    typeof description === 'string' ? description.trim() : existing.description,
    typeof video_url === 'string' && video_url.trim() ? video_url.trim() : existing.video_url,
    typeof category === 'string' && category.trim() ? category.trim() : existing.category,
    duration_seconds != null ? Math.max(5, Math.floor(Number(duration_seconds))) : existing.duration_seconds,
    reward_coins === '' ? null : reward_coins != null ? Math.max(0, Math.floor(Number(reward_coins))) : existing.reward_coins,
    typeof is_active === 'boolean' ? (is_active ? 1 : 0) : existing.is_active,
    req.params.id
  );
  res.json({ item: db.prepare('SELECT * FROM videos WHERE id = ?').get(req.params.id) });
});

router.delete('/videos/:id', (req, res) => {
  db.prepare('DELETE FROM videos WHERE id = ?').run(req.params.id);
  res.json({ deleted: true });
});

router.get('/articles', (_req, res) => {
  res.json({ items: db.prepare('SELECT * FROM articles ORDER BY created_at DESC').all() });
});

router.post('/articles', (req, res) => {
  const { title, category, summary, content, read_seconds, reward_coins } = req.body || {};
  if (!title || !content) {
    return res.status(400).json({ error: 'Article title and content are required.' });
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO articles (id, title, category, summary, content, read_seconds, reward_coins, is_active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    id,
    title.trim(),
    (category || 'Guides').trim(),
    (summary || '').trim(),
    content.trim(),
    Math.max(5, Math.floor(Number(read_seconds) || 12)),
    reward_coins === '' || reward_coins == null ? null : Math.max(0, Math.floor(Number(reward_coins))),
    now
  );
  res.status(201).json({ item: db.prepare('SELECT * FROM articles WHERE id = ?').get(id) });
});

router.put('/articles/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM articles WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Article not found.' });
  const { title, category, summary, content, read_seconds, reward_coins, is_active } = req.body || {};
  db.prepare(`
    UPDATE articles
    SET title = ?, category = ?, summary = ?, content = ?, read_seconds = ?, reward_coins = ?, is_active = ?
    WHERE id = ?
  `).run(
    typeof title === 'string' && title.trim() ? title.trim() : existing.title,
    typeof category === 'string' && category.trim() ? category.trim() : existing.category,
    typeof summary === 'string' ? summary.trim() : existing.summary,
    typeof content === 'string' && content.trim() ? content.trim() : existing.content,
    read_seconds != null ? Math.max(5, Math.floor(Number(read_seconds))) : existing.read_seconds,
    reward_coins === '' ? null : reward_coins != null ? Math.max(0, Math.floor(Number(reward_coins))) : existing.reward_coins,
    typeof is_active === 'boolean' ? (is_active ? 1 : 0) : existing.is_active,
    req.params.id
  );
  res.json({ item: db.prepare('SELECT * FROM articles WHERE id = ?').get(req.params.id) });
});

router.delete('/articles/:id', (req, res) => {
  db.prepare('DELETE FROM articles WHERE id = ?').run(req.params.id);
  res.json({ deleted: true });
});

router.get('/withdrawals', (_req, res) => {
  const requests = db.prepare(`
    SELECT w.*, u.full_name, u.email, u.available_coins, u.lifetime_coins, u.is_banned, u.bound_device_hash, u.bound_upi_id
    FROM withdrawal_requests w
    JOIN users u ON u.id = w.user_id
    ORDER BY
      CASE w.status WHEN 'pending' THEN 0 WHEN 'paid' THEN 1 ELSE 2 END,
      w.created_at DESC
  `).all();

  const enriched = requests.map((item) => {
    const taskStats = db.prepare(`
      SELECT task_type, COUNT(*) AS totalCount
      FROM task_completions
      WHERE user_id = ?
      GROUP BY task_type
    `).all(item.user_id);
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

  res.json({ requests: enriched });
});

router.post('/withdrawals/:id/approve', (req, res) => {
  const utrReference = typeof req.body?.utrReference === 'string' ? req.body.utrReference.trim() : '';
  const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim() : '';
  if (utrReference.length < 4) {
    return res.status(400).json({ error: 'Enter the manual payout UTR / transaction reference ID.' });
  }

  const result = withTransaction(() => {
    const wr = db.prepare('SELECT * FROM withdrawal_requests WHERE id = ?').get(req.params.id);
    if (!wr) return { status: 404, body: { error: 'Withdrawal request not found.' } };
    if (wr.status !== 'pending') return { status: 409, body: { error: 'Request already reviewed.' } };

    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE users
      SET locked_coins = MAX(0, locked_coins - ?)
      WHERE id = ?
    `).run(wr.coins_locked, wr.user_id);

    db.prepare(`
      UPDATE withdrawal_requests
      SET status = 'paid', utr_reference = ?, admin_note = ?, reviewed_at = ?, reviewed_by = ?
      WHERE id = ?
    `).run(utrReference, adminNote || 'Manual payout completed', nowIso, req.user.id, wr.id);

    db.prepare(`
      INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
      VALUES (?, ?, 'withdraw_paid', 0, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      wr.user_id,
      `Withdrawal ₹${wr.amount_inr} paid manually (Ref: ${utrReference})`,
      wr.id,
      nowIso
    );

    return { status: 200, body: { request: db.prepare('SELECT * FROM withdrawal_requests WHERE id = ?').get(wr.id) } };
  });

  res.status(result.status).json(result.body);
});

router.post('/withdrawals/:id/reject', (req, res) => {
  const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim() : '';
  if (!adminNote) {
    return res.status(400).json({ error: 'Please provide a rejection reason for the user.' });
  }

  const result = withTransaction(() => {
    const wr = db.prepare('SELECT * FROM withdrawal_requests WHERE id = ?').get(req.params.id);
    if (!wr) return { status: 404, body: { error: 'Withdrawal request not found.' } };
    if (wr.status !== 'pending') return { status: 409, body: { error: 'Request already reviewed.' } };

    const nowIso = new Date().toISOString();
    db.prepare(`
      UPDATE users
      SET locked_coins = MAX(0, locked_coins - ?),
          available_coins = available_coins + ?
      WHERE id = ?
    `).run(wr.coins_locked, wr.coins_locked, wr.user_id);

    db.prepare(`
      UPDATE withdrawal_requests
      SET status = 'rejected', admin_note = ?, reviewed_at = ?, reviewed_by = ?
      WHERE id = ?
    `).run(adminNote, nowIso, req.user.id, wr.id);

    db.prepare(`
      INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
      VALUES (?, ?, 'withdraw_refund', ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      wr.user_id,
      wr.coins_locked,
      `Withdrawal rejected & refunded (${adminNote})`,
      wr.id,
      nowIso
    );

    return { status: 200, body: { request: db.prepare('SELECT * FROM withdrawal_requests WHERE id = ?').get(wr.id) } };
  });

  res.status(result.status).json(result.body);
});

router.get('/users', (_req, res) => {
  const users = db.prepare('SELECT * FROM users ORDER BY created_at DESC').all().map((u) => {
    const refCount = db.prepare('SELECT COUNT(*) AS count FROM referrals WHERE referrer_id = ?').get(u.id).count;
    return {
      ...sanitizeUser(u),
      referrals_count: refCount
    };
  });
  res.json({ users });
});

router.post('/users/:id/status', (req, res) => {
  if (req.params.id === req.user.id) {
    return res.status(400).json({ error: 'You cannot suspend your own admin account.' });
  }
  const isBanned = Boolean(req.body?.isBanned);
  db.prepare('UPDATE users SET is_banned = ? WHERE id = ?').run(isBanned ? 1 : 0, req.params.id);
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!updated) return res.status(404).json({ error: 'User not found.' });
  res.json({ user: sanitizeUser(updated) });
});

router.post('/users/:id/reset-device', (req, res) => {
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'User not found.' });
  db.prepare('UPDATE users SET bound_device_hash = NULL WHERE id = ?').run(req.params.id);
  res.json({ user: sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id)) });
});

router.post('/users/:id/reset-upi', (req, res) => {
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'User not found.' });
  db.prepare('UPDATE users SET bound_upi_id = NULL, bound_upi_mobile = NULL WHERE id = ?').run(req.params.id);
  res.json({ user: sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id)) });
});

router.post('/users/:id/adjust-coins', (req, res) => {
  const delta = Math.floor(Number(req.body?.delta));
  const reason = typeof req.body?.reason === 'string' && req.body.reason.trim()
    ? req.body.reason.trim()
    : 'Manual admin coin adjustment';

  if (!Number.isFinite(delta) || delta === 0) {
    return res.status(400).json({ error: 'Enter a non-zero coin adjustment value.' });
  }

  const result = withTransaction(() => {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
    if (!user) return { status: 404, body: { error: 'User not found.' } };
    if (user.available_coins + delta < 0) {
      return { status: 400, body: { error: 'Cannot reduce available coins below zero.' } };
    }

    const lifetimeBump = delta > 0 ? delta : 0;
    db.prepare(`
      UPDATE users
      SET available_coins = available_coins + ?,
          lifetime_coins = lifetime_coins + ?
      WHERE id = ?
    `).run(delta, lifetimeBump, user.id);

    db.prepare(`
      INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
      VALUES (?, ?, 'admin_adjust', ?, ?, ?, ?)
    `).run(crypto.randomUUID(), user.id, delta, reason, req.user.id, new Date().toISOString());

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    return { status: 200, body: { user: sanitizeUser(updated) } };
  });

  res.status(result.status).json(result.body);
});

router.get('/security-logs', (_req, res) => {
  const logs = db.prepare('SELECT * FROM security_logs ORDER BY created_at DESC LIMIT 40').all();
  res.json({ logs });
});

export default router;
