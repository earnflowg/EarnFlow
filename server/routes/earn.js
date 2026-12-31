import express from 'express';
import { requireAuth } from '../auth.js';
import {
  applyReferralCode,
  claimDailyStreak,
  completeTimedTask,
  getEarnOverview,
  playSpinWheel,
  startTimedTask
} from '../store.js';
import { asyncHandler, extractClientIp, extractDeviceHash } from '../security.js';

const router = express.Router();
router.use(requireAuth);

router.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const overview = await getEarnOverview(req.user.id);
    res.json(overview);
  })
);

router.post(
  '/referral/apply',
  asyncHandler(async (req, res) => {
    const code = typeof req.body?.referralCode === 'string' ? req.body.referralCode.trim().toUpperCase() : '';
    if (!code) {
      return res.status(400).json({ error: 'Enter a referral code.' });
    }

    const result = await applyReferralCode({
      userId: req.user.id,
      referralCode: code,
      deviceHash: extractDeviceHash(req),
      clientIp: extractClientIp(req)
    });
    return res.status(result.status).json(result.body);
  })
);

router.post(
  '/streak/claim',
  asyncHandler(async (req, res) => {
    const result = await claimDailyStreak(req.user.id);
    res.status(result.status).json(result.body);
  })
);

router.post(
  '/videos/:id/start',
  asyncHandler(async (req, res) => {
    const result = await startTimedTask({
      userId: req.user.id,
      taskType: 'video',
      itemId: req.params.id
    });
    res.status(result.status).json(result.body);
  })
);

router.post(
  '/videos/:id/complete',
  asyncHandler(async (req, res) => {
    const result = await completeTimedTask({
      userId: req.user.id,
      taskType: 'video',
      itemId: req.params.id,
      sessionId: req.body?.sessionId,
      deviceHash: extractDeviceHash(req),
      clientIp: extractClientIp(req)
    });
    res.status(result.status).json(result.body);
  })
);

router.post(
  '/articles/:id/start',
  asyncHandler(async (req, res) => {
    const result = await startTimedTask({
      userId: req.user.id,
      taskType: 'article',
      itemId: req.params.id
    });
    res.status(result.status).json(result.body);
  })
);

router.post(
  '/articles/:id/complete',
  asyncHandler(async (req, res) => {
    const result = await completeTimedTask({
      userId: req.user.id,
      taskType: 'article',
      itemId: req.params.id,
      sessionId: req.body?.sessionId,
      deviceHash: extractDeviceHash(req),
      clientIp: extractClientIp(req)
    });
    res.status(result.status).json(result.body);
  })
);

router.post(
  '/spin',
  asyncHandler(async (req, res) => {
    const result = await playSpinWheel(req.user.id);
    res.status(result.status).json(result.body);
  })
);

export default router;
