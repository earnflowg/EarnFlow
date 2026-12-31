import { useState } from 'react';
import { Check, Coins, Crown, Flame, Gift, Lock, Sparkles } from 'lucide-react';
import { apiRequest } from '../api.js';
import { playStreakClaim } from '../utils/sound.js';

const BURST_COLORS = ['#fbbf24', '#f97316', '#10b981', '#fde047', '#38bdf8'];

export default function StreakWidget({ streak, onClaimed, notify }) {
  const [claiming, setClaiming] = useState(false);
  const [burstKey, setBurstKey] = useState(0);
  const [claimedBanner, setClaimedBanner] = useState(null);

  if (!streak?.enabled) return null;

  const rewards = Array.isArray(streak.rewards) && streak.rewards.length === 7
    ? streak.rewards
    : [10, 15, 25, 35, 50, 75, 150];

  const completedCount = streak.completedInCycle || 0;
  const fillPercent = Math.min(100, Math.round((completedCount / 7) * 100));

  async function handleClaim() {
    if (claiming || streak.claimedToday) return;
    setClaiming(true);
    try {
      const data = await apiRequest('/earn/streak/claim', { method: 'POST' });
      playStreakClaim(true);
      setBurstKey((k) => k + 1);
      setClaimedBanner({ day: data.dayClaimed, coins: data.rewardCoins, streak: data.newStreak });
      notify(`Day ${data.dayClaimed} streak claimed! +${data.rewardCoins} coins added.`);
      setTimeout(() => setClaimedBanner(null), 2600);
      await onClaimed();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setClaiming(false);
    }
  }

  return (
    <div className="card streak-hero">
      {burstKey > 0 && (
        <div key={burstKey} className="confetti-layer">
          {Array.from({ length: 22 }).map((_, i) => (
            <span
              key={i}
              className="confetti-piece"
              style={{
                left: `${(i * 4.5 + 3) % 95}%`,
                background: BURST_COLORS[i % BURST_COLORS.length],
                animationDelay: `${(i % 5) * 0.09}s`
              }}
            />
          ))}
        </div>
      )}

      {claimedBanner && (
        <div key={`banner-${burstKey}`} className="streak-zoom-pop">
          <div className="streak-zoom-coins">+{claimedBanner.coins} COINS</div>
          <div className="streak-zoom-sub">
            Day {claimedBanner.day} Streak Unlocked • {claimedBanner.streak} Day Fire!
          </div>
        </div>
      )}

      <div className="streak-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div className={`streak-flame-orb ${streak.currentStreak > 0 || !streak.claimedToday ? 'lit' : ''}`}>
            <Flame size={28} color="#fde047" className="streak-flame-icon" />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2 style={{ margin: 0, fontSize: '1.2rem' }}>7-Day Streak Bonus</h2>
              <span className={`badge ${streak.claimedToday ? 'green' : 'amber'}`}>
                <Sparkles size={12} /> {streak.currentStreak} Day Streak
              </span>
            </div>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.86rem' }}>
              {streak.claimedToday
                ? 'Today’s bonus is secured! Come back tomorrow to keep the fire alive.'
                : `Claim Day ${streak.nextDay} right now to unlock +${streak.nextRewardCoins} coins!`}
            </p>
          </div>
        </div>

        <button
          type="button"
          className={`btn ${streak.claimedToday ? 'btn-secondary' : 'streak-claim-btn'}`}
          disabled={claiming || streak.claimedToday}
          onClick={handleClaim}
        >
          {streak.claimedToday ? (
            <>
              <Check size={17} /> Claimed Today
            </>
          ) : claiming ? (
            'Claiming...'
          ) : (
            <>
              <Gift size={17} /> Claim Day {streak.nextDay} (+{streak.nextRewardCoins} coins)
            </>
          )}
        </button>
      </div>

      <div className="streak-track-wrap">
        <div className="streak-track-bg">
          <div className="streak-track-fill" style={{ width: `${fillPercent}%` }} />
        </div>
      </div>

      <div className="streak-grid">
        {rewards.map((coins, idx) => {
          const dayNum = idx + 1;
          const isClaimed = dayNum <= completedCount;
          const isTodayReady = !streak.claimedToday && streak.nextDay === dayNum;
          const isMegaDay = dayNum === 7;

          return (
            <div
              key={dayNum}
              className={[
                'streak-day-card',
                isClaimed ? 'claimed' : '',
                isTodayReady ? 'ready' : '',
                isMegaDay ? 'mega' : ''
              ].join(' ')}
            >
              <div className="streak-day-top">
                <span>Day {dayNum}</span>
                {isMegaDay && <Crown size={13} color="#fbbf24" />}
              </div>

              <div className="streak-day-icon">
                {isClaimed ? (
                  <Check size={18} color="#34d399" />
                ) : isTodayReady ? (
                  <Coins size={20} color="#fde047" className="streak-coin-bounce" />
                ) : (
                  <Lock size={15} color="#64748b" />
                )}
              </div>

              <div className="streak-day-coins">+{coins}</div>
              <div className="streak-day-status">
                {isClaimed ? 'Claimed' : isTodayReady ? 'Ready!' : isMegaDay ? 'Mega' : 'Locked'}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
