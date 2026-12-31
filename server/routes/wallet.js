import express from 'express';
import { requireAuth } from '../auth.js';
import { getWalletOverview, requestWithdrawal } from '../store.js';
import {
  asyncHandler,
  createRateLimiter,
  extractClientIp,
  extractDeviceHash,
  normalizeUpiAndMobile
} from '../security.js';

const router = express.Router();
router.use(requireAuth);

const withdrawLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 12,
  message: 'Too many withdrawal requests. Please wait a few minutes.'
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const overview = await getWalletOverview(req.user.id);
    res.json(overview);
  })
);

router.post(
  '/withdraw',
  withdrawLimiter,
  asyncHandler(async (req, res) => {
    const { coins, payoutMethod, payoutDestination } = req.body || {};
    const requestedCoins = Math.floor(Number(coins));
    const method = payoutMethod === 'bank' ? 'bank' : payoutMethod === 'upi' ? 'upi' : '';
    const destination = typeof payoutDestination === 'string' ? payoutDestination.trim() : '';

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

    const { upiId, upiMobile } = method === 'upi' ? normalizeUpiAndMobile(destination) : { upiId: null, upiMobile: null };
    const result = await requestWithdrawal({
      userId: req.user.id,
      requestedCoins,
      method,
      destination,
      upiId,
      upiMobile,
      deviceHash: extractDeviceHash(req),
      clientIp: extractClientIp(req)
    });

    return res.status(result.status).json(result.body);
  })
);

export default router;
