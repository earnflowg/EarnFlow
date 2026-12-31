import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, HelpCircle, RotateCw, Sparkles, Trophy, XCircle } from 'lucide-react';
import { apiRequest } from '../api.js';
import { SpinWheelView } from './EarnModules.jsx';
import { playCoinClaim, playWinChime } from '../utils/sound.js';

function ScratchCardPanel({ overview, onRefresh, notify }) {
  const canvasRef = useRef(null);
  const claimingRef = useRef(false);
  const drawingRef = useRef(false);
  const revealedRef = useRef(false);

  const [cardSeed, setCardSeed] = useState(0);
  const [scratchedPct, setScratchedPct] = useState(0);
  const [revealedResult, setRevealedResult] = useState(null);
  const [claiming, setClaiming] = useState(false);

  const scratchesToday = overview.progress?.scratchesToday || 0;
  const limit = overview.settings?.daily_scratch_limit ?? 3;
  const pool = overview.settings?.scratch_rewards || [5, 10, 15, 25, 35, 50];
  const limitReached = scratchesToday >= limit;

  function drawFoilCover() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.globalCompositeOperation = 'source-over';

    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#f59e0b');
    grad.addColorStop(0.5, '#fbbf24');
    grad.addColorStop(1, '#d97706');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 10;
    for (let x = -h; x < w + h; x += 28) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + h, h);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
    ctx.font = '800 18px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(limitReached ? 'DAILY LIMIT REACHED' : 'RUB HERE TO SCRATCH', w / 2, h / 2 - 10);

    ctx.fillStyle = 'rgba(15, 23, 42, 0.7)';
    ctx.font = '600 12px Inter, system-ui, sans-serif';
    ctx.fillText(
      limitReached ? 'Come back tomorrow for more cards' : 'Scratch to reveal surprise coins',
      w / 2,
      h / 2 + 16
    );
  }

  useEffect(() => {
    revealedRef.current = false;
    claimingRef.current = false;
    setScratchedPct(0);
    drawFoilCover();
  }, [cardSeed, limitReached]);

  async function revealScratchReward() {
    if (claimingRef.current || revealedRef.current || limitReached) return;
    claimingRef.current = true;
    setClaiming(true);
    try {
      const res = await apiRequest('/earn/scratch', { method: 'POST' });
      revealedRef.current = true;
      setRevealedResult(res);
      setScratchedPct(100);
      if (res.rewardCoins >= 25) {
        playWinChime();
      } else {
        playCoinClaim();
      }
      notify(res.rewardCoins > 0 ? `Scratch Card won +${res.rewardCoins} coins!` : 'Card scratched! Try your next card.');
      await onRefresh();
    } catch (err) {
      notify(err.message, true);
    } finally {
      claimingRef.current = false;
      setClaiming(false);
    }
  }

  function scratchAt(clientX, clientY) {
    if (revealedRef.current || claimingRef.current || limitReached) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const x = (clientX - rect.left) * scaleX;
    const y = (clientY - rect.top) * scaleY;

    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(x, y, 24, 0, Math.PI * 2);
    ctx.fill();

    // Sample alpha across every 8th pixel for instant percentage calculation
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let cleared = 0;
    let total = 0;
    for (let i = 3; i < pixels.length; i += 32) {
      total += 1;
      if (pixels[i] < 40) cleared += 1;
    }
    const pct = total > 0 ? Math.round((cleared / total) * 100) : 0;
    setScratchedPct(pct);
    if (pct >= 38) {
      void revealScratchReward();
    }
  }

  function resetNextCard() {
    setRevealedResult(null);
    setCardSeed((prev) => prev + 1);
  }

  return (
    <div className="grid-2">
      <div className="card" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
        <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={18} color="#fbbf24" /> Scratch &amp; Win Card
            </h3>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>
              Scratched today: {scratchesToday} / {limit}
            </p>
          </div>
          <span className="badge amber">{Math.max(0, limit - scratchesToday)} cards left</span>
        </div>

        <div className={`scratch-stage ${revealedResult ? 'revealed' : ''}`}>
          <div className="scratch-underlay">
            {revealedResult ? (
              <>
                <Trophy size={30} color="#fbbf24" />
                <div className="scratch-prize-value">
                  {revealedResult.rewardCoins > 0 ? `+${revealedResult.rewardCoins} COINS` : '0 COINS'}
                </div>
                <div className="muted" style={{ fontSize: '0.82rem' }}>
                  {revealedResult.rewardCoins > 0 ? 'Added to your wallet balance!' : 'Better luck on your next card!'}
                </div>
              </>
            ) : (
              <>
                <Sparkles size={26} color="#34d399" />
                <div className="scratch-prize-value">SURPRISE COINS</div>
                <div className="muted" style={{ fontSize: '0.8rem' }}>Keep rubbing to unlock</div>
              </>
            )}
          </div>

          {!revealedResult && (
            <canvas
              ref={canvasRef}
              width={320}
              height={180}
              className="scratch-canvas"
              onPointerDown={(e) => {
                if (limitReached) return;
                drawingRef.current = true;
                e.currentTarget.setPointerCapture?.(e.pointerId);
                scratchAt(e.clientX, e.clientY);
              }}
              onPointerMove={(e) => {
                if (!drawingRef.current) return;
                scratchAt(e.clientX, e.clientY);
              }}
              onPointerUp={() => {
                drawingRef.current = false;
              }}
              onPointerCancel={() => {
                drawingRef.current = false;
              }}
            />
          )}
        </div>

        {!revealedResult ? (
          <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className="muted" style={{ fontSize: '0.82rem' }}>
              Scratched: {scratchedPct}% (unlocks automatically at 38%)
            </span>
            <button
              type="button"
              className="btn btn-primary"
              disabled={limitReached || claiming}
              onClick={revealScratchReward}
            >
              <Sparkles size={15} />
              {claiming ? 'Revealing...' : limitReached ? 'Limit Reached' : 'Scratch & Reveal Now'}
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            style={{ width: '100%' }}
            disabled={limitReached}
            onClick={resetNextCard}
          >
            {limitReached ? 'All Daily Scratch Cards Used' : 'Load Next Scratch Card'}
          </button>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="card">
          <h3 style={{ marginBottom: 10 }}>Possible Scratch Rewards</h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {pool.map((val, i) => (
              <span key={i} className={`badge ${val >= 25 ? 'amber' : val > 0 ? 'green' : ''}`}>
                {val > 0 ? `+${val} coins` : '0 coins'}
              </span>
            ))}
          </div>
        </div>

        <div className="card" style={{ flex: 1 }}>
          <h3>Recent Scratch History</h3>
          {(overview.recentScratches || []).length === 0 ? (
            <p className="muted">Rub the gold foil card to reveal your first surprise reward!</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {overview.recentScratches.map((item) => (
                <div
                  key={item.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'rgba(15, 23, 42, 0.55)',
                    border: '1px solid var(--border)'
                  }}
                >
                  <span className="muted" style={{ fontSize: '0.84rem' }}>
                    {new Date(item.created_at).toLocaleString()}
                  </span>
                  <span className={`badge ${item.reward_coins > 0 ? 'green' : ''}`}>
                    +{item.reward_coins} coins
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function DailyQuizPanel({ overview, onRefresh, notify }) {
  const [submittingId, setSubmittingId] = useState('');
  const [feedbackMap, setFeedbackMap] = useState({});

  const quizzes = overview.quizzes || [];
  const quizzesToday = overview.progress?.quizzesToday || 0;
  const limit = overview.settings?.daily_quiz_limit ?? 5;
  const remaining = Math.max(0, limit - quizzesToday);

  async function submitAnswer(questionId, selectedIndex) {
    if (submittingId || remaining <= 0) return;
    setSubmittingId(questionId);
    try {
      const res = await apiRequest('/earn/quiz/answer', {
        method: 'POST',
        body: JSON.stringify({ questionId, selectedIndex })
      });
      setFeedbackMap((prev) => ({
        ...prev,
        [questionId]: {
          selectedIndex,
          isCorrect: res.isCorrect,
          correctIndex: res.correctIndex,
          rewardCoins: res.rewardCoins
        }
      }));
      if (res.isCorrect) {
        playCoinClaim();
        notify(`Correct answer! +${res.rewardCoins} coins earned.`);
      } else {
        notify('Answer recorded — see the highlighted correct option.', true);
      }
      await onRefresh();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setSubmittingId('');
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
            <HelpCircle size={18} color="#818cf8" /> Daily Knowledge Quiz
          </h3>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.86rem' }}>
            Answer original GK, digital safety &amp; finance questions to earn bonus coins.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="badge">Answered Today: {quizzesToday} / {limit}</span>
          <span className={`badge ${remaining > 0 ? 'green' : 'amber'}`}>
            {remaining > 0 ? `${remaining} left today` : 'Daily Quota Full'}
          </span>
        </div>
      </div>

      {quizzes.length === 0 ? (
        <div className="card muted">No quiz questions published yet. Ask Admin to add questions!</div>
      ) : (
        <div className="grid-2">
          {quizzes.map((q, qIdx) => {
            const localFb = feedbackMap[q.id];
            const attempt = localFb
              ? {
                  selected_index: localFb.selectedIndex,
                  is_correct: localFb.isCorrect,
                  correct_index: localFb.correctIndex,
                  reward_coins: localFb.rewardCoins
                }
              : q.attempt;
            const locked = Boolean(attempt) || remaining <= 0;

            return (
              <div key={q.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className="badge">{q.category || 'General'}</span>
                  <span className="badge green">+{q.effective_reward_coins} coins</span>
                </div>
                <strong style={{ fontSize: '0.98rem', lineHeight: 1.45 }}>
                  Q{qIdx + 1}. {q.question}
                </strong>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {(q.options || []).map((opt, optIdx) => {
                    const isPicked = attempt?.selected_index === optIdx;
                    const isKnownCorrect = attempt?.correct_index === optIdx || (attempt?.is_correct && isPicked);
                    const isWrongPick = isPicked && attempt && !attempt.is_correct;

                    let cls = 'quiz-option';
                    if (isKnownCorrect) cls += ' correct';
                    else if (isWrongPick) cls += ' wrong';

                    return (
                      <button
                        key={optIdx}
                        type="button"
                        className={cls}
                        disabled={locked || submittingId === q.id}
                        onClick={() => submitAnswer(q.id, optIdx)}
                      >
                        <span className="quiz-option-letter">{String.fromCharCode(65 + optIdx)}</span>
                        <span style={{ flex: 1, textAlign: 'left' }}>{opt}</span>
                        {isKnownCorrect && <CheckCircle2 size={16} color="#34d399" />}
                        {isWrongPick && <XCircle size={16} color="#fca5a5" />}
                      </button>
                    );
                  })}
                </div>

                {attempt && (
                  <div
                    className={`badge ${attempt.is_correct ? 'green' : 'red'}`}
                    style={{ alignSelf: 'flex-start' }}
                  >
                    {attempt.is_correct
                      ? `Correct! Earned +${attempt.reward_coins} coins`
                      : 'Incorrect answer today (0 coins)'}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function PlayHub({ initialTab = 'spin', overview, onRefresh, notify }) {
  const [subTab, setSubTab] = useState(initialTab);

  useEffect(() => {
    setSubTab(initialTab);
  }, [initialTab]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="tabs" style={{ marginBottom: 0 }}>
        <button
          type="button"
          className={`tab-btn ${subTab === 'spin' ? 'active' : ''}`}
          onClick={() => setSubTab('spin')}
        >
          <RotateCw size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          Spin Wheel
        </button>
        <button
          type="button"
          className={`tab-btn ${subTab === 'scratch' ? 'active' : ''}`}
          onClick={() => setSubTab('scratch')}
        >
          <Sparkles size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          Scratch &amp; Win
        </button>
        <button
          type="button"
          className={`tab-btn ${subTab === 'quiz' ? 'active' : ''}`}
          onClick={() => setSubTab('quiz')}
        >
          <HelpCircle size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          Daily Quiz
        </button>
      </div>

      {subTab === 'spin' && <SpinWheelView overview={overview} onRefresh={onRefresh} notify={notify} />}
      {subTab === 'scratch' && <ScratchCardPanel overview={overview} onRefresh={onRefresh} notify={notify} />}
      {subTab === 'quiz' && <DailyQuizPanel overview={overview} onRefresh={onRefresh} notify={notify} />}
    </div>
  );
}
