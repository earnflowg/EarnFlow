import { useState } from 'react';
import { Award, CheckCircle2, Circle, ShieldCheck, Target, Trophy } from 'lucide-react';
import { apiRequest } from '../api.js';
import { playWinChime } from '../utils/sound.js';

export function DailyMissionCard({ overview, onClaimed, onNavigatePlay, notify }) {
  const [claiming, setClaiming] = useState(false);

  const progress = overview.progress || {};
  const bonus = overview.settings?.daily_mission_bonus_coins ?? 30;
  const stepTask = (progress.videosToday || 0) + (progress.articlesToday || 0) >= 1;
  const stepGame = (progress.spinsToday || 0) + (progress.scratchesToday || 0) >= 1;
  const stepQuiz = (progress.quizzesToday || 0) >= 1;
  const completedCount = [stepTask, stepGame, stepQuiz].filter(Boolean).length;
  const claimed = Boolean(progress.missionClaimedToday);
  const ready = Boolean(progress.missionReady);

  async function handleClaim() {
    setClaiming(true);
    try {
      const res = await apiRequest('/earn/missions/claim', { method: 'POST' });
      playWinChime();
      notify(`Daily Mission complete! +${res.bonusCoins} bonus coins added!`);
      await onClaimed();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setClaiming(false);
    }
  }

  return (
    <div className="card mission-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Target size={18} color="#34d399" /> Today&apos;s Daily Mission ({completedCount}/3)
          </h3>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.86rem' }}>
            Finish all 3 quick daily goals to unlock an extra +{bonus} bonus coins.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!ready || claimed || claiming}
          onClick={handleClaim}
        >
          <Award size={16} />
          {claimed ? 'Bonus Claimed Today' : claiming ? 'Claiming...' : `Claim +${bonus} Coins`}
        </button>
      </div>

      <div className="mission-progress-track">
        <div className="mission-progress-fill" style={{ width: `${Math.round((completedCount / 3) * 100)}%` }} />
      </div>

      <div className="grid-3">
        <div className={`mission-step ${stepTask ? 'done' : ''}`}>
          {stepTask ? <CheckCircle2 size={17} color="#34d399" /> : <Circle size={17} color="#94a3b8" />}
          <span>1 Video or Article</span>
        </div>
        <button
          type="button"
          className={`mission-step ${stepGame ? 'done' : ''}`}
          style={{ cursor: 'pointer', textAlign: 'left', color: 'inherit' }}
          onClick={() => onNavigatePlay('scratch')}
        >
          {stepGame ? <CheckCircle2 size={17} color="#34d399" /> : <Circle size={17} color="#94a3b8" />}
          <span>1 Spin or Scratch Card</span>
        </button>
        <button
          type="button"
          className={`mission-step ${stepQuiz ? 'done' : ''}`}
          style={{ cursor: 'pointer', textAlign: 'left', color: 'inherit' }}
          onClick={() => onNavigatePlay('quiz')}
        >
          {stepQuiz ? <CheckCircle2 size={17} color="#34d399" /> : <Circle size={17} color="#94a3b8" />}
          <span>1 Daily Quiz Question</span>
        </button>
      </div>
    </div>
  );
}

export function CommunityTrustSection({ community }) {
  const leaderboard = community?.leaderboard || [];
  const recentPayouts = community?.recentPayouts || [];

  return (
    <div className="grid-2">
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Trophy size={18} color="#fbbf24" /> Top Earners Leaderboard
          </h3>
          <span className="badge amber">All-Time Coins</span>
        </div>

        {leaderboard.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>Start completing tasks to climb onto the leaderboard!</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {leaderboard.map((entry) => (
              <div key={`${entry.rank}-${entry.displayName}`} className={`leaderboard-row ${entry.isYou ? 'you' : ''}`}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <span className={`badge ${entry.rank === 1 ? 'amber' : entry.rank <= 3 ? 'green' : ''}`}>
                    #{entry.rank}
                  </span>
                  <strong style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {entry.displayName} {entry.isYou ? '(You)' : ''}
                  </strong>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  {entry.streakCount > 0 && (
                    <span className="muted" style={{ fontSize: '0.78rem' }}>{entry.streakCount}d streak</span>
                  )}
                  <span className="badge green">{entry.lifetimeCoins} coins</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={18} color="#34d399" /> Verified Paid Payouts
          </h3>
          <span className="badge green">Admin Approved</span>
        </div>

        {recentPayouts.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Verified payouts approved by Admin appear here once processed. Privacy-masked for user safety.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {recentPayouts.map((p) => (
              <div key={p.id} className="leaderboard-row">
                <div>
                  <strong>{p.displayName}</strong>
                  <div className="muted" style={{ fontSize: '0.78rem' }}>
                    {p.method} • {new Date(p.paidAt).toLocaleDateString()}
                  </div>
                </div>
                <span className="badge green">₹{p.amountInr} Paid</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
