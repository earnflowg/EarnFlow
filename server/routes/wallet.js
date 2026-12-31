import crypto from 'node:crypto';
import express from 'express';
import { db, getSettings, withTransaction } from '../db.js';
import { requireAuth } from '../auth.js';
import { createRateLimiter, extractClientIp, extractDeviceHash, logSecurityEvent, normalizeUpiAndMobile } from '../security.js';

const router = express.Router();
router.use(requireAuth);

const withdrawLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 12,
  message: 'Too many withdrawal requests. Please wait a few minutes.'
});

router.get('/', (req, res) => {
  const settings = getSettings();
  const user = db
    .prepare('SELECT available_coins, locked_coins, lifetime_coins, bound_upi_id FROM users WHERE id = ?')
    .get(req.user.id);

  const transactions = db
    .prepare('SELECT * FROM coin_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 40')
    .all(req.user.id);

  const withdrawals = db
    .prepare('SELECT * FROM withdrawal_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 25')
    .all(req.user.id);

  res.json({
    wallet: user,
    boundUpiId: user.bound_upi_id || null,
    coinsPerRupee: settings.coins_per_rupee,
    minWithdrawalInr: settings.min_withdrawal_inr,
    minWithdrawalCoins: settings.min_withdrawal_inr * settings.coins_per_rupee,
    availableInr: Number((user.available_coins / settings.coins_per_rupee).toFixed(2)),
    transactions,
    withdrawals
  });
});

router.post('/withdraw', withdrawLimiter, (req, res) => {
  const { coins, payoutMethod, payoutDestination } = req.body || {};
  const requestedCoins = Math.floor(Number(coins));
  const method = payoutMethod === 'bank' ? 'bank' : payoutMethod === 'upi' ? 'upi' : '';
  const destination = typeof payoutDestination === 'string' ? payoutDestination.trim() : '';
  const clientIp = extractClientIp(req);
  const deviceHash = extractDeviceHash(req);

  if (!Number.isFinite(requestedCoins) || requestedCoins <= 0) {
    return res.status(400).json({ error: 'Enter a valid coin amount to withdraw.' });
  }
  if (!method) {
    return res.status(400).json({ error: 'Select either UPI or Bank transfer.' });
  }
  if (method === 'upi' && !/^[a-zA-Z0-9.\-_]{2,}@[a-zA-Z0-9]{2,}$/.test(destination)) {
    return res.status(400).json({ error: 'Enter a valid UPI ID (for example 9876543210@ybl or name@okicici).' });
  }
  if (method === 'bank' && destination.replace(/\s+/g, '').length < 8) {
    return res.status(400).json({ error: 'Enter complete bank account number and IFSC details.' });
  }

  const result = withTransaction(() => {
    const settings = getSettings();
    const minCoins = settings.min_withdrawal_inr * settings.coins_per_rupee;
    if (requestedCoins < minCoins) {
      return {
        status: 400,
        body: { error: `Minimum withdrawal is ₹${settings.min_withdrawal_inr} (${minCoins} coins).` }
      };
    }

    const user = db
      .prepare('SELECT available_coins, locked_coins, lifetime_coins, bound_upi_id, bound_upi_mobile FROM users WHERE id = ?')
      .get(req.user.id);
    if (!user || user.available_coins < requestedCoins) {
      return {
        status: 400,
        body: { error: 'Insufficient available coins for this withdrawal.' }
      };
    }

    let finalDestination = destination;
    if (method === 'upi') {
      const { upiId, upiMobile } = normalizeUpiAndMobile(destination);
      finalDestination = upiId;

      if (user.bound_upi_id && user.bound_upi_id !== upiId) {
        return {
          status: 403,
          body: { error: `Your account is locked to UPI ${user.bound_upi_id}. Contact Admin to update it.` }
        };
      }

      const conflictByUpi = db
        .prepare('SELECT id FROM users WHERE LOWER(bound_upi_id) = ? AND id != ?')
        .get(upiId, req.user.id);
      const conflictByMobile = upiMobile
        ? db.prepare('SELECT id FROM users WHERE bound_upi_mobile = ? AND id != ?').get(upiMobile, req.user.id)
        : null;
      const conflictInRequests = db
        .prepare("SELECT user_id FROM withdrawal_requests WHERE payout_method = 'upi' AND LOWER(payout_destination) = ? AND user_id != ? AND status IN ('pending', 'paid')")
        .get(upiId, req.user.id);

      if (conflictByUpi || conflictByMobile || conflictInRequests) {
        logSecurityEvent('duplicate_upi_blocked', {
          userId: req.user.id,
          ip: clientIp,
          deviceHash,
          detail: `Blocked reuse of UPI/mobile ${upiId}`
        });
        return {
          status: 409,
          body: { error: 'This UPI ID or mobile UPI number is already linked to another account and cannot be reused.' }
        };
      }

      if (!user.bound_upi_id) {
        db.prepare('UPDATE users SET bound_upi_id = ?, bound_upi_mobile = ? WHERE id = ?').run(upiId, upiMobile, req.user.id);
      }
    }

    const amountInr = Number((requestedCoins / settings.coins_per_rupee).toFixed(2));
    const requestId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    db.prepare(`
      UPDATE users
      SET available_coins = available_coins - ?,
          locked_coins = locked_coins + ?
      WHERE id = ?
    `).run(requestedCoins, requestedCoins, req.user.id);

    db.prepare(`
      INSERT INTO withdrawal_requests (id, user_id, coins_locked, amount_inr, payout_method, payout_destination, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(requestId, req.user.id, requestedCoins, amountInr, method, finalDestination, nowIso);

    db.prepare(`
      INSERT INTO coin_transactions (id, user_id, tx_type, coins, description, reference_id, created_at)
      VALUES (?, ?, 'withdraw_lock', ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      req.user.id,
      -requestedCoins,
      `Locked ${requestedCoins} coins (₹${amountInr}) for manual withdrawal review`,
      requestId,
      nowIso
    );

    const updatedWallet = db
      .prepare('SELECT available_coins, locked_coins, lifetime_coins, bound_upi_id FROM users WHERE id = ?')
      .get(req.user.id);
    const createdRequest = db.prepare('SELECT * FROM withdrawal_requests WHERE id = ?').get(requestId);
    return {
      status: 201,
      body: {
        request: createdRequest,
        wallet: updatedWallet,
        boundUpiId: updatedWallet.bound_upi_id || null
      }
    };
  });

  res.status(result.status).json(result.body);
});

export default router;
