import crypto from 'node:crypto';
import express from 'express';
import { db, getDayKeyOffset, getSettings, getTodayKey, withTransaction } from '../db.js';
import { requireAuth } from '../auth.js';
import { extractClientIp, extractDeviceHash, logSecurityEvent } from '../security.js';

const router = express.Router();
router.use(requireAuth);

function getDailyCounts(userId, dayKey) {
  const videoRow = db
    .prepare("SELECT COUNT(*) AS count FROM task_completions WHERE user_id = ? AND task_type = 'video' AND day_key = ?")
    .get(userId, dayKey);
  const articleRow = db
    .prepare("SELECT COUNT(*) AS count FROM task_completions WHERE user_id = ? AND task_type = 'article' AND day_key = ?")
    .get(userId, dayKey);
  const spinRow = db
    .prepare('SELECT COUNT(*) AS count FROM spin_logs WHERE user_id = ? AND day_key = ?')
    .get(userId, dayKey);

  return {
    videosToday: videoRow.count,
    articlesToday: articleRow.count,
    spinsToday: spinRow.count
  };
}

function getCompletedItemIds(userId, taskType, dayKey) {
  const rows = db
    .prepare('SELECT item_id FROM task_completions WHERE user_id = ? AND task_type = ? AND day_key = ?')
    .all(userId, taskType, dayKey);
  return new Set(rows.map((r) => r.item_id));
}

function getStreakState(userId, settings) {
  const user = db.prepare('SELECT streak_count, last_checkin_day FROM users WHERE id = ?').get(userId);
  const todayKey = getDayKeyOffset(0);
  const yesterdayKey = getDayKeyOffset(-1);
  const rewards = Array.isArray(settings.streak_rewards) && settings.streak_rewards.length === 7
    ? settings.streak_rewards
    : [10, 15, 25, 35, 50, 75, 150];

  const rawStreak = Number(user?.streak_count || 0);
  const claimedToday = user?.last_checkin_day === todayKey;
  const activeStreak = claimedToday
    ? rawStreak
    : user?.last_checkin_day === yesterdayKey
      ? rawStreak
      : 0;

  const nextDay = claimedToday ? null : (activeStreak % 7) + 1;
  const completedInCycle = claimedToday
    ? ((activeStreak - 1) % 7) + 1
    : activeStreak % 7;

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

function getReferralSummary(userId, settings) {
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

function tryUnlockPendingReferral(userId, deviceHash, clientIp, settings) {
  if (!settings.referral_enabled) return null;
  const referee = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!referee || !referee.referred_by || referee.referral_rewarded) return null;

  const referrer = db.prepare('SELECT * FROM users WHERE id = ?').get(referee.referred_by);
  const refRow = db.prepare("SELECT * FROM referrals WHERE referee_id = ? AND status = 'pending'").get(userId);
  if (!referrer || !refRow || referrer.is_banned) return null;

  // Anti-clone gate: never award referral if referrer & referee share the same device fingerprint
  if (deviceHash && referrer.bound_device_hash && referrer.bound_device_hash === deviceHash) {
    db.prepare("UPDATE referrals SET status = 'blocked' WHERE id = ?").run(refRow.id);
    db.prepare('UPDATE users SET referral_rewarded = 1 WHERE id = ?').run(userId);
    logSecurityEvent('referral_clone_blocked', {
      userId,
      ip: clientIp,
      deviceHash,
      detail: `Blocked referral payout because device matched referrer ${referrer.id}`
    });
    return null;
  }

  const nowIso = new Date().toISOString();
  const referrerCoins = Math.max(0, Number(settings.referrer_bonus_coins) || 0);
  const refereeCoins = Math.max(0, Number(settings.referee_bonus_coins) || 0);

  db.prepare('UPDATE users SET referral_rewarded = 1 WHERE id = ?').run(userId);
  db.prepare(`
    UPDATE referrals
    SET status = 'rewarded', referrer_coins = ?, referee_coins = ?, rewarded_at = ?
    WHERE id = ?
  `).run(referrerCoins, refereeCoins, nowIso, refRow.id);

  if (referrerCoins > 0) {
    db.prepare(`
      UPDATE users
      SET available_coins = available_coins + ?,
          lifetime_coins = lifetime_coins + ?
      WHERE id = ?
    `).run(referrerCoins, referrerCoins, referrer.id);

    db.prepare(`
      INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
      VALUES (?, ?, 'referral', ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      referrer.id,
      referrerCoins,
      `Referral bonus for inviting ${referee.full_name}`,
      refRow.id,
      nowIso
    );
  }

  if (refereeCoins > 0) {
    db.prepare(`
      UPDATE users
      SET available_coins = available_coins + ?,
          lifetime_coins = lifetime_coins + ?
      WHERE id = ?
    `).run(refereeCoins, refereeCoins, userId);

    db.prepare(`
      INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
      VALUES (?, ?, 'referral', ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      userId,
      refereeCoins,
      `Welcome referral bonus (code ${referrer.referral_code})`,
      refRow.id,
      nowIso
    );
  }

  return { referrerCoins, refereeCoins };
}

function startTimedTask({ userId, taskType, itemId, tableName, secondsColumn, limitField }) {
  const settings = getSettings();
  const dayKey = getTodayKey();
  const counts = getDailyCounts(userId, dayKey);
  const used = taskType === 'video' ? counts.videosToday : counts.articlesToday;
  const limit = settings[limitField];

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

  const requiredSeconds = Number(item[secondsColumn] || (taskType === 'video' ? settings.video_watch_seconds : settings.article_read_seconds));
  const sessionId = crypto.randomUUID();

  db.prepare(`
    INSERT INTO task_sessions (id, user_id, task_type, item_id, required_seconds, started_at, completed_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL)
  `).run(sessionId, userId, taskType, itemId, requiredSeconds, Date.now());

  return {
    status: 200,
    body: {
      sessionId,
      requiredSeconds
    }
  };
}

function completeTimedTask({ userId, taskType, itemId, sessionId, tableName, defaultRewardField, limitField, deviceHash, clientIp }) {
  if (!sessionId) {
    return { status: 400, body: { error: 'Missing verification sessionId.' } };
  }

  return withTransaction(() => {
    const settings = getSettings();
    const dayKey = getTodayKey();
    const session = db
      .prepare('SELECT * FROM task_sessions WHERE id = ? AND user_id = ? AND task_type = ? AND item_id = ?')
      .get(sessionId, userId, taskType, itemId);

    if (!session) {
      return { status: 404, body: { error: 'Task session not found.' } };
    }
    if (session.completed_at) {
      return { status: 409, body: { error: 'This task session has already been claimed.' } };
    }

    const elapsedSeconds = Math.floor((Date.now() - session.started_at) / 1000);
    if (elapsedSeconds < session.required_seconds) {
      const remaining = session.required_seconds - elapsedSeconds;
      return {
        status: 400,
        body: {
          error: `Please wait ${remaining} more second(s) before claiming coins.`,
          remainingSeconds: remaining
        }
      };
    }

    const counts = getDailyCounts(userId, dayKey);
    const used = taskType === 'video' ? counts.videosToday : counts.articlesToday;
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
    if (!item) {
      return { status: 404, body: { error: `${taskType} is no longer active.` } };
    }

    const rewardCoins = Number(item.reward_coins ?? settings[defaultRewardField]);
    const nowIso = new Date().toISOString();

    db.prepare('UPDATE task_sessions SET completed_at = ? WHERE id = ?').run(Date.now(), sessionId);
    db.prepare(`
      INSERT INTO task_completions (id, user_id, task_type, item_id, reward_coins, day_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(crypto.randomUUID(), userId, taskType, itemId, rewardCoins, dayKey, nowIso);

    db.prepare(`
      UPDATE users
      SET available_coins = available_coins + ?,
          lifetime_coins = lifetime_coins + ?
      WHERE id = ?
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

    const referralBonus = tryUnlockPendingReferral(userId, deviceHash, clientIp, settings);
    const updatedUser = db.prepare('SELECT available_coins, locked_coins, lifetime_coins FROM users WHERE id = ?').get(userId);
    return {
      status: 200,
      body: {
        rewardCoins,
        referralBonus,
        wallet: updatedUser
      }
    };
  });
}

router.get('/overview', (req, res) => {
  const settings = getSettings();
  const dayKey = getTodayKey();
  const counts = getDailyCounts(req.user.id, dayKey);
  const doneVideos = getCompletedItemIds(req.user.id, 'video', dayKey);
  const doneArticles = getCompletedItemIds(req.user.id, 'article', dayKey);

  const videos = db
    .prepare('SELECT * FROM videos WHERE is_active = 1 ORDER BY created_at DESC')
    .all()
    .map((v) => ({
      ...v,
      effective_reward_coins: v.reward_coins ?? settings.video_reward_coins,
      effective_watch_seconds: v.duration_seconds || settings.video_watch_seconds,
      completedToday: doneVideos.has(v.id)
    }));

  const articles = db
    .prepare('SELECT * FROM articles WHERE is_active = 1 ORDER BY created_at DESC')
    .all()
    .map((a) => ({
      ...a,
      effective_reward_coins: a.reward_coins ?? settings.article_reward_coins,
      effective_read_seconds: a.read_seconds || settings.article_read_seconds,
      completedToday: doneArticles.has(a.id)
    }));

  const recentSpins = db
    .prepare('SELECT id, segment_index, reward_coins, created_at FROM spin_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 8')
    .all(req.user.id);

  res.json({
    dayKey,
    settings,
    progress: counts,
    streak: getStreakState(req.user.id, settings),
    referral: getReferralSummary(req.user.id, settings),
    videos,
    articles,
    recentSpins
  });
});

router.post('/referral/apply', (req, res) => {
  const code = typeof req.body?.referralCode === 'string' ? req.body.referralCode.trim().toUpperCase() : '';
  if (!code) {
    return res.status(400).json({ error: 'Enter a referral code.' });
  }

  const deviceHash = extractDeviceHash(req);
  const clientIp = extractClientIp(req);

  const result = withTransaction(() => {
    const settings = getSettings();
    if (!settings.referral_enabled) {
      return { status: 403, body: { error: 'Referral program is currently paused.' } };
    }

    const me = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!me || me.referred_by || me.referral_rewarded) {
      return { status: 409, body: { error: 'Referral code has already been applied to this account.' } };
    }

    const referrer = db.prepare('SELECT * FROM users WHERE referral_code = ?').get(code);
    if (!referrer || referrer.id === me.id) {
      return { status: 400, body: { error: 'Invalid referral code.' } };
    }

    if (deviceHash && referrer.bound_device_hash && referrer.bound_device_hash === deviceHash) {
      logSecurityEvent('self_referral_clone_blocked', {
        userId: me.id,
        ip: clientIp,
        deviceHash,
        detail: `Blocked referral apply from same device as ${referrer.email}`
      });
      return {
        status: 403,
        body: { error: 'Referral cannot be applied from the same device as the inviter.' }
      };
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
      clientIp,
      settings.referrer_bonus_coins,
      settings.referee_bonus_coins,
      nowIso
    );

    return {
      status: 200,
      body: {
        message: 'Referral code linked! Complete your first Video or Article to unlock bonus coins for both of you.',
        referral: getReferralSummary(me.id, settings)
      }
    };
  });

  res.status(result.status).json(result.body);
});

router.post('/streak/claim', (req, res) => {
  const result = withTransaction(() => {
    const settings = getSettings();
    if (!settings.streak_enabled) {
      return { status: 403, body: { error: 'Daily streak rewards are currently paused by admin.' } };
    }

    const state = getStreakState(req.user.id, settings);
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
    `).run(claimId, req.user.id, dayNumber, rewardCoins, state.dayKey, nowIso);

    db.prepare(`
      UPDATE users
      SET available_coins = available_coins + ?,
          lifetime_coins = lifetime_coins + ?,
          streak_count = ?,
          last_checkin_day = ?
      WHERE id = ?
    `).run(rewardCoins, rewardCoins, newStreak, state.dayKey, req.user.id);

    if (rewardCoins > 0) {
      db.prepare(`
        INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
        VALUES (?, ?, 'streak', ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        req.user.id,
        rewardCoins,
        `Daily Check-In Streak Day ${dayNumber} (+${rewardCoins} coins)`,
        claimId,
        nowIso
      );
    }

    const wallet = db.prepare('SELECT available_coins, locked_coins, lifetime_coins, streak_count, last_checkin_day FROM users WHERE id = ?').get(req.user.id);
    const nextStreak = getStreakState(req.user.id, settings);

    return {
      status: 200,
      body: {
        dayClaimed: dayNumber,
        newStreak,
        rewardCoins,
        wallet,
        streak: nextStreak
      }
    };
  });

  res.status(result.status).json(result.body);
});

router.post('/videos/:id/start', (req, res) => {
  const result = startTimedTask({
    userId: req.user.id,
    taskType: 'video',
    itemId: req.params.id,
    tableName: 'videos',
    secondsColumn: 'duration_seconds',
    limitField: 'daily_video_limit'
  });
  res.status(result.status).json(result.body);
});

router.post('/videos/:id/complete', (req, res) => {
  const result = completeTimedTask({
    userId: req.user.id,
    taskType: 'video',
    itemId: req.params.id,
    sessionId: req.body?.sessionId,
    tableName: 'videos',
    defaultRewardField: 'video_reward_coins',
    limitField: 'daily_video_limit',
    deviceHash: extractDeviceHash(req),
    clientIp: extractClientIp(req)
  });
  res.status(result.status).json(result.body);
});

router.post('/articles/:id/start', (req, res) => {
  const result = startTimedTask({
    userId: req.user.id,
    taskType: 'article',
    itemId: req.params.id,
    tableName: 'articles',
    secondsColumn: 'read_seconds',
    limitField: 'daily_article_limit'
  });
  res.status(result.status).json(result.body);
});

router.post('/articles/:id/complete', (req, res) => {
  const result = completeTimedTask({
    userId: req.user.id,
    taskType: 'article',
    itemId: req.params.id,
    sessionId: req.body?.sessionId,
    tableName: 'articles',
    defaultRewardField: 'article_reward_coins',
    limitField: 'daily_article_limit',
    deviceHash: extractDeviceHash(req),
    clientIp: extractClientIp(req)
  });
  res.status(result.status).json(result.body);
});

router.post('/spin', (req, res) => {
  const result = withTransaction(() => {
    const settings = getSettings();
    const dayKey = getTodayKey();
    const counts = getDailyCounts(req.user.id, dayKey);

    if (counts.spinsToday >= settings.daily_spin_limit) {
      return {
        status: 429,
        body: { error: `Daily spin limit (${settings.daily_spin_limit}) reached. Try again tomorrow!` }
      };
    }

    const segments = Array.isArray(settings.spin_segments) && settings.spin_segments.length >= 2
      ? settings.spin_segments
      : [5, 10, 15, 25, 0, 20, 50, 10];

    const segmentIndex = crypto.randomInt(0, segments.length);
    const rewardCoins = Math.max(0, Number(segments[segmentIndex]) || 0);
    const nowIso = new Date().toISOString();
    const spinId = crypto.randomUUID();

    db.prepare(`
      INSERT INTO spin_logs (id, user_id, segment_index, reward_coins, day_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(spinId, req.user.id, segmentIndex, rewardCoins, dayKey, nowIso);

    if (rewardCoins > 0) {
      db.prepare(`
        UPDATE users
        SET available_coins = available_coins + ?,
            lifetime_coins = lifetime_coins + ?
        WHERE id = ?
      `).run(rewardCoins, rewardCoins, req.user.id);

      db.prepare(`
        INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
        VALUES (?, ?, 'spin', ?, ?, ?, ?)
      `).run(crypto.randomUUID(), req.user.id, rewardCoins, `Spin Wheel reward (+${rewardCoins} coins)`, spinId, nowIso);
    }

    const wallet = db.prepare('SELECT available_coins, locked_coins, lifetime_coins FROM users WHERE id = ?').get(req.user.id);
    return {
      status: 200,
      body: {
        spinId,
        segmentIndex,
        rewardCoins,
        spinsRemaining: Math.max(0, settings.daily_spin_limit - (counts.spinsToday + 1)),
        wallet
      }
    };
  });

  res.status(result.status).json(result.body);
});

export default router;
