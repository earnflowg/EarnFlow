import express from 'express';
import { requireAdmin, requireAuth } from '../auth.js';
import {
  adjustAdminUserCoins,
  createAdminMedia,
  deleteAdminMedia,
  getAdminOverview,
  getSettings,
  listAdminMedia,
  listAdminUsers,
  listAdminWithdrawals,
  listSecurityLogs,
  reviewWithdrawal,
  updateAdminMedia,
  updateAdminUserFields,
  updateSettings
} from '../store.js';
import { asyncHandler } from '../security.js';

const router = express.Router();
router.use(requireAuth, requireAdmin);

router.get(
  '/overview',
  asyncHandler(async (_req, res) => {
    res.json(await getAdminOverview());
  })
);

router.get(
  '/settings',
  asyncHandler(async (_req, res) => {
    res.json({ settings: await getSettings() });
  })
);

router.put(
  '/settings',
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const current = await getSettings();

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
      streak_enabled: typeof body.streak_enabled === 'boolean' ? body.streak_enabled : current.streak_enabled,
      streak_rewards: streakRewards,
      referral_enabled: typeof body.referral_enabled === 'boolean' ? body.referral_enabled : current.referral_enabled,
      referrer_bonus_coins: positiveInt(body.referrer_bonus_coins, current.referrer_bonus_coins, 0),
      referee_bonus_coins: positiveInt(body.referee_bonus_coins, current.referee_bonus_coins, 0),
      strict_device_binding: typeof body.strict_device_binding === 'boolean' ? body.strict_device_binding : current.strict_device_binding,
      updated_at: new Date().toISOString()
    };

    const settings = await updateSettings(next);
    return res.json({ settings });
  })
);

router.get(
  '/videos',
  asyncHandler(async (_req, res) => {
    res.json({ items: await listAdminMedia('videos') });
  })
);

router.post(
  '/videos',
  asyncHandler(async (req, res) => {
    const { title, description, video_url, category, duration_seconds, reward_coins } = req.body || {};
    if (!title || !video_url) {
      return res.status(400).json({ error: 'Video title and video URL are required.' });
    }
    const item = await createAdminMedia('videos', {
      title: title.trim(),
      description: (description || '').trim(),
      video_url: video_url.trim(),
      category: (category || 'Featured').trim(),
      duration_seconds: Math.max(5, Math.floor(Number(duration_seconds) || 15)),
      reward_coins: reward_coins === '' || reward_coins == null ? null : Math.max(0, Math.floor(Number(reward_coins)))
    });
    return res.status(201).json({ item });
  })
);

router.put(
  '/videos/:id',
  asyncHandler(async (req, res) => {
    const { title, description, video_url, category, duration_seconds, reward_coins, is_active } = req.body || {};
    const item = await updateAdminMedia('videos', req.params.id, {
      title: typeof title === 'string' && title.trim() ? title.trim() : undefined,
      description: typeof description === 'string' ? description.trim() : undefined,
      video_url: typeof video_url === 'string' && video_url.trim() ? video_url.trim() : undefined,
      category: typeof category === 'string' && category.trim() ? category.trim() : undefined,
      duration_seconds: duration_seconds != null ? Math.max(5, Math.floor(Number(duration_seconds))) : undefined,
      reward_coins: reward_coins === '' ? null : reward_coins != null ? Math.max(0, Math.floor(Number(reward_coins))) : undefined,
      is_active: typeof is_active === 'boolean' ? is_active : undefined
    });
    if (!item) return res.status(404).json({ error: 'Video not found.' });
    return res.json({ item });
  })
);

router.delete(
  '/videos/:id',
  asyncHandler(async (req, res) => {
    await deleteAdminMedia('videos', req.params.id);
    res.json({ deleted: true });
  })
);

router.get(
  '/articles',
  asyncHandler(async (_req, res) => {
    res.json({ items: await listAdminMedia('articles') });
  })
);

router.post(
  '/articles',
  asyncHandler(async (req, res) => {
    const { title, category, summary, content, read_seconds, reward_coins } = req.body || {};
    if (!title || !content) {
      return res.status(400).json({ error: 'Article title and content are required.' });
    }
    const item = await createAdminMedia('articles', {
      title: title.trim(),
      category: (category || 'Guides').trim(),
      summary: (summary || '').trim(),
      content: content.trim(),
      read_seconds: Math.max(5, Math.floor(Number(read_seconds) || 12)),
      reward_coins: reward_coins === '' || reward_coins == null ? null : Math.max(0, Math.floor(Number(reward_coins)))
    });
    return res.status(201).json({ item });
  })
);

router.put(
  '/articles/:id',
  asyncHandler(async (req, res) => {
    const { title, category, summary, content, read_seconds, reward_coins, is_active } = req.body || {};
    const item = await updateAdminMedia('articles', req.params.id, {
      title: typeof title === 'string' && title.trim() ? title.trim() : undefined,
      category: typeof category === 'string' && category.trim() ? category.trim() : undefined,
      summary: typeof summary === 'string' ? summary.trim() : undefined,
      content: typeof content === 'string' && content.trim() ? content.trim() : undefined,
      read_seconds: read_seconds != null ? Math.max(5, Math.floor(Number(read_seconds))) : undefined,
      reward_coins: reward_coins === '' ? null : reward_coins != null ? Math.max(0, Math.floor(Number(reward_coins))) : undefined,
      is_active: typeof is_active === 'boolean' ? is_active : undefined
    });
    if (!item) return res.status(404).json({ error: 'Article not found.' });
    return res.json({ item });
  })
);

router.delete(
  '/articles/:id',
  asyncHandler(async (req, res) => {
    await deleteAdminMedia('articles', req.params.id);
    res.json({ deleted: true });
  })
);

router.get(
  '/withdrawals',
  asyncHandler(async (_req, res) => {
    res.json({ requests: await listAdminWithdrawals() });
  })
);

router.post(
  '/withdrawals/:id/approve',
  asyncHandler(async (req, res) => {
    const utrReference = typeof req.body?.utrReference === 'string' ? req.body.utrReference.trim() : '';
    const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim() : '';
    if (utrReference.length < 4) {
      return res.status(400).json({ error: 'Enter the manual payout UTR / transaction reference ID.' });
    }

    const result = await reviewWithdrawal({
      adminId: req.user.id,
      withdrawalId: req.params.id,
      action: 'approve',
      utrReference,
      adminNote
    });
    return res.status(result.status).json(result.body);
  })
);

router.post(
  '/withdrawals/:id/reject',
  asyncHandler(async (req, res) => {
    const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim() : '';
    if (!adminNote) {
      return res.status(400).json({ error: 'Please provide a rejection reason for the user.' });
    }

    const result = await reviewWithdrawal({
      adminId: req.user.id,
      withdrawalId: req.params.id,
      action: 'reject',
      adminNote
    });
    return res.status(result.status).json(result.body);
  })
);

router.get(
  '/users',
  asyncHandler(async (_req, res) => {
    res.json({ users: await listAdminUsers() });
  })
);

router.post(
  '/users/:id/status',
  asyncHandler(async (req, res) => {
    if (req.params.id === req.user.id) {
      return res.status(400).json({ error: 'You cannot suspend your own admin account.' });
    }
    const isBanned = Boolean(req.body?.isBanned);
    const updated = await updateAdminUserFields(req.params.id, { is_banned: isBanned });
    if (!updated) return res.status(404).json({ error: 'User not found.' });
    return res.json({ user: updated });
  })
);

router.post(
  '/users/:id/reset-device',
  asyncHandler(async (req, res) => {
    const updated = await updateAdminUserFields(req.params.id, { bound_device_hash: null });
    if (!updated) return res.status(404).json({ error: 'User not found.' });
    return res.json({ user: updated });
  })
);

router.post(
  '/users/:id/reset-upi',
  asyncHandler(async (req, res) => {
    const updated = await updateAdminUserFields(req.params.id, { bound_upi_id: null, bound_upi_mobile: null });
    if (!updated) return res.status(404).json({ error: 'User not found.' });
    return res.json({ user: updated });
  })
);

router.post(
  '/users/:id/adjust-coins',
  asyncHandler(async (req, res) => {
    const delta = Math.floor(Number(req.body?.delta));
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim()
      ? req.body.reason.trim()
      : 'Manual admin coin adjustment';

    if (!Number.isFinite(delta) || delta === 0) {
      return res.status(400).json({ error: 'Enter a non-zero coin adjustment value.' });
    }

    const result = await adjustAdminUserCoins({
      adminId: req.user.id,
      targetUserId: req.params.id,
      delta,
      reason
    });
    return res.status(result.status).json(result.body);
  })
);

router.get(
  '/security-logs',
  asyncHandler(async (_req, res) => {
    res.json({ logs: await listSecurityLogs() });
  })
);

export default router;
