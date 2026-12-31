import { useEffect, useRef, useState } from 'react';
import { BookOpen, CheckCircle2, Clock, Coins, Pause, Play, RotateCw, Sparkles, Trophy, Volume2, VolumeX } from 'lucide-react';
import { apiRequest } from '../api.js';
import {
  playCoinClaim,
  playSpinStart,
  playWinChime,
  scheduleSpinTicks,
  stopSpinAmbientMusic
} from '../utils/sound.js';

function getYoutubeVideoId(url) {
  try {
    const u = new URL(url);
    if (u.hostname.includes('youtube.com')) {
      if (u.searchParams.get('v')) return u.searchParams.get('v');
      const parts = u.pathname.split('/').filter(Boolean);
      if ((parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') && parts[1]) return parts[1];
    }
    if (u.hostname.includes('youtu.be')) {
      return u.pathname.slice(1).split('/')[0] || null;
    }
  } catch {
    return null;
  }
  return null;
}

function loadYouTubeIframeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (window.__ytApiPromise) return window.__ytApiPromise;

  window.__ytApiPromise = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prev === 'function') prev();
      resolve(window.YT);
    };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.async = true;
    tag.onerror = () => reject(new Error('YouTube player API unavailable'));
    document.head.appendChild(tag);
  });

  return window.__ytApiPromise;
}

export function VideoEarnView({ overview, onRefresh, notify }) {
  const [activeVideo, setActiveVideo] = useState(null);
  const [sessionId, setSessionId] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const ytContainerRef = useRef(null);
  const ytPlayerRef = useRef(null);

  const youtubeId = activeVideo ? getYoutubeVideoId(activeVideo.video_url) : null;

  useEffect(() => {
    if (!activeVideo || !youtubeId) return;
    let cancelled = false;

    loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !ytContainerRef.current) return;
        ytPlayerRef.current = new YT.Player(ytContainerRef.current, {
          videoId: youtubeId,
          width: '100%',
          height: '320',
          playerVars: { autoplay: 1, rel: 0, playsinline: 1, origin: window.location.origin },
          events: {
            onReady: (e) => {
              if (!cancelled && e.target.getPlayerState?.() === 1) {
                setIsPlaying(true);
              }
            },
            onStateChange: (e) => {
              if (!cancelled) {
                setIsPlaying(e.data === 1);
              }
            }
          }
        });
      })
      .catch(() => {
        if (!cancelled) setIsPlaying(false);
      });

    return () => {
      cancelled = true;
      setIsPlaying(false);
      if (ytPlayerRef.current?.destroy) {
        ytPlayerRef.current.destroy();
        ytPlayerRef.current = null;
      }
    };
  }, [activeVideo, youtubeId]);

  useEffect(() => {
    if (!activeVideo || !isPlaying) return undefined;
    const timer = setInterval(() => {
      if (!document.hidden && isPlaying) {
        setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [activeVideo, isPlaying]);

  async function startVideo(video) {
    try {
      const data = await apiRequest(`/earn/videos/${video.id}/start`, { method: 'POST' });
      setIsPlaying(false);
      setActiveVideo(video);
      setSessionId(data.sessionId);
      setSecondsLeft(data.requiredSeconds);
    } catch (err) {
      notify(err.message, true);
    }
  }

  function closeModal() {
    setIsPlaying(false);
    setActiveVideo(null);
    setSessionId('');
  }

  async function claimVideo() {
    if (!activeVideo || !sessionId) return;
    setClaiming(true);
    try {
      const data = await apiRequest(`/earn/videos/${activeVideo.id}/complete`, {
        method: 'POST',
        body: JSON.stringify({ sessionId })
      });
      playCoinClaim();
      notify(`+${data.rewardCoins} coins added to your wallet!`);
      closeModal();
      await onRefresh();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setClaiming(false);
    }
  }

  const { videosToday } = overview.progress;
  const limit = overview.settings.daily_video_limit;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ margin: 0 }}>Watch Videos &amp; Earn Coins</h2>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            Timer runs only while the video is actively playing in focus.
          </p>
        </div>
        <span className="badge amber">
          Today: {videosToday} / {limit} videos
        </span>
      </div>

      <div className="grid-3">
        {overview.videos.map((v) => (
          <div className="card" key={v.id} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
                <span className="badge">{v.category}</span>
                <span className="badge green">+{v.effective_reward_coins} coins</span>
              </div>
              <h3 style={{ marginBottom: 8 }}>{v.title}</h3>
              <p className="muted" style={{ fontSize: '0.88rem', margin: 0 }}>{v.description}</p>
            </div>
            <div>
              <div className="muted" style={{ fontSize: '0.8rem', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Clock size={14} /> Watch {v.effective_watch_seconds}s
              </div>
              {v.completedToday ? (
                <button className="btn btn-secondary" style={{ width: '100%' }} disabled>
                  <CheckCircle2 size={16} /> Completed Today
                </button>
              ) : (
                <button
                  className="btn btn-primary"
                  style={{ width: '100%' }}
                  disabled={videosToday >= limit}
                  onClick={() => startVideo(v)}
                >
                  <Play size={16} /> Watch &amp; Earn
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {activeVideo && (
        <div className="modal-backdrop">
          <div className="modal-box">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
              <h3 style={{ margin: 0 }}>{activeVideo.title}</h3>
              <span className={`badge ${secondsLeft === 0 ? 'green' : isPlaying ? 'amber' : 'red'}`}>
                {secondsLeft === 0 ? (
                  'Watch Verified!'
                ) : isPlaying ? (
                  <>
                    <Play size={12} /> Playing • {secondsLeft}s
                  </>
                ) : (
                  <>
                    <Pause size={12} /> Paused • Play video ({secondsLeft}s)
                  </>
                )}
              </span>
            </div>

            {youtubeId ? (
              <div
                ref={ytContainerRef}
                style={{ width: '100%', minHeight: 320, borderRadius: 12, overflow: 'hidden', background: '#000' }}
              />
            ) : (
              <video
                src={activeVideo.video_url}
                controls
                autoPlay
                onPlay={() => setIsPlaying(true)}
                onPlaying={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => setIsPlaying(false)}
                onError={() => {
                  setIsPlaying(false);
                  notify('Unable to load this video URL. Try another video or contact support.', true);
                }}
                style={{ width: '100%', maxHeight: 320, borderRadius: 12, background: '#000' }}
              />
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
              <button className="btn btn-secondary" onClick={closeModal}>
                Close
              </button>
              <button
                className="btn btn-primary"
                disabled={secondsLeft > 0 || claiming}
                onClick={claimVideo}
              >
                <Coins size={16} />
                {secondsLeft > 0 ? `Play ${secondsLeft}s more` : claiming ? 'Claiming...' : `Claim +${activeVideo.effective_reward_coins} Coins`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function ArticleEarnView({ overview, onRefresh, notify }) {
  const [activeArticle, setActiveArticle] = useState(null);
  const [sessionId, setSessionId] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [claiming, setClaiming] = useState(false);

  useEffect(() => {
    if (!activeArticle) return undefined;
    const timer = setInterval(() => {
      if (!document.hidden) {
        setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [activeArticle]);

  async function startArticle(article) {
    try {
      const data = await apiRequest(`/earn/articles/${article.id}/start`, { method: 'POST' });
      setActiveArticle(article);
      setSessionId(data.sessionId);
      setSecondsLeft(data.requiredSeconds);
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function claimArticle() {
    if (!activeArticle || !sessionId) return;
    setClaiming(true);
    try {
      const data = await apiRequest(`/earn/articles/${activeArticle.id}/complete`, {
        method: 'POST',
        body: JSON.stringify({ sessionId })
      });
      playCoinClaim();
      notify(`+${data.rewardCoins} coins earned from reading!`);
      setActiveArticle(null);
      setSessionId('');
      await onRefresh();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setClaiming(false);
    }
  }

  const { articlesToday } = overview.progress;
  const limit = overview.settings.daily_article_limit;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ margin: 0 }}>Read Articles &amp; Earn Coins</h2>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            Original guides — keep the article open until the read timer finishes.
          </p>
        </div>
        <span className="badge amber">
          Today: {articlesToday} / {limit} articles
        </span>
      </div>

      <div className="grid-3">
        {overview.articles.map((a) => (
          <div className="card" key={a.id} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
                <span className="badge">{a.category}</span>
                <span className="badge green">+{a.effective_reward_coins} coins</span>
              </div>
              <h3 style={{ marginBottom: 8 }}>{a.title}</h3>
              <p className="muted" style={{ fontSize: '0.88rem', margin: 0 }}>{a.summary}</p>
            </div>
            <div>
              <div className="muted" style={{ fontSize: '0.8rem', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Clock size={14} /> Read {a.effective_read_seconds}s
              </div>
              {a.completedToday ? (
                <button className="btn btn-secondary" style={{ width: '100%' }} disabled>
                  <CheckCircle2 size={16} /> Completed Today
                </button>
              ) : (
                <button
                  className="btn btn-primary"
                  style={{ width: '100%' }}
                  disabled={articlesToday >= limit}
                  onClick={() => startArticle(a)}
                >
                  <BookOpen size={16} /> Read &amp; Earn
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {activeArticle && (
        <div className="modal-backdrop">
          <div className="modal-box">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span className="badge">{activeArticle.category}</span>
              <span className="badge amber">
                {secondsLeft > 0 ? `Reading timer: ${secondsLeft}s` : 'Read verified!'}
              </span>
            </div>
            <h2 style={{ marginBottom: 14 }}>{activeArticle.title}</h2>
            <div style={{ lineHeight: 1.7, color: '#cbd5e1', whiteSpace: 'pre-line', fontSize: '0.96rem' }}>
              {activeArticle.content}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
              <button className="btn btn-secondary" onClick={() => setActiveArticle(null)}>
                Close
              </button>
              <button
                className="btn btn-primary"
                disabled={secondsLeft > 0 || claiming}
                onClick={claimArticle}
              >
                <Coins size={16} />
                {secondsLeft > 0 ? `Wait ${secondsLeft}s` : claiming ? 'Claiming...' : `Claim +${activeArticle.effective_reward_coins} Coins`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const SLICE_PALETTE = [
  ['#10b981', '#047857'],
  ['#6366f1', '#4338ca'],
  ['#f59e0b', '#b45309'],
  ['#06b6d4', '#0e7490'],
  ['#1e293b', '#0f172a'],
  ['#ec4899', '#be185d'],
  ['#8b5cf6', '#6d28d9'],
  ['#14b8a6', '#0f766e']
];

const CONFETTI_COLORS = ['#fbbf24', '#10b981', '#6366f1', '#ec4899', '#38bdf8'];

export function SpinWheelView({ overview, onRefresh, notify }) {
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [lastWin, setLastWin] = useState(null);
  const [winningIndex, setWinningIndex] = useState(null);
  const [showZoomWin, setShowZoomWin] = useState(false);
  const [confettiKey, setConfettiKey] = useState(0);
  const [sfxOn, setSfxOn] = useState(true);
  const cancelTicksRef = useRef(null);
  const spinTimersRef = useRef([]);

  const segments = overview.settings.spin_segments || [5, 10, 15, 25, 0, 20, 50, 10];
  const { spinsToday } = overview.progress;
  const limit = overview.settings.daily_spin_limit;
  const remainingSpins = Math.max(0, limit - spinsToday);
  const sliceAngle = 360 / segments.length;

  useEffect(() => {
    stopSpinAmbientMusic();
    return () => {
      if (cancelTicksRef.current) cancelTicksRef.current();
      spinTimersRef.current.forEach((id) => clearTimeout(id));
      spinTimersRef.current = [];
      stopSpinAmbientMusic();
    };
  }, []);

  async function handleSpin() {
    if (spinning || spinsToday >= limit) return;
    setSpinning(true);
    setLastWin(null);
    setWinningIndex(null);
    setShowZoomWin(false);
    playSpinStart(sfxOn);

    try {
      const data = await apiRequest('/earn/spin', { method: 'POST' });
      const targetCenter = data.segmentIndex * sliceAngle + sliceAngle / 2;
      const desiredMod = (360 - targetCenter) % 360;
      const currentMod = rotation % 360;
      const delta = (desiredMod - currentMod + 360) % 360;
      const nextRotation = rotation + 360 * 6 + delta;
      setRotation(nextRotation);

      if (cancelTicksRef.current) cancelTicksRef.current();
      spinTimersRef.current.forEach((id) => clearTimeout(id));
      spinTimersRef.current = [];
      cancelTicksRef.current = scheduleSpinTicks(4100, sfxOn);

      const finishId = setTimeout(async () => {
        setSpinning(false);
        setLastWin(data.rewardCoins);
        setWinningIndex(data.segmentIndex);
        setShowZoomWin(true);
        setConfettiKey((k) => k + 1);
        playWinChime(data.rewardCoins, sfxOn);

        if (data.rewardCoins > 0) {
          notify(`Spin won +${data.rewardCoins} coins!`);
        } else {
          notify('Better luck next spin! (+0 coins)');
        }
        const hideZoomId = setTimeout(() => setShowZoomWin(false), 2450);
        spinTimersRef.current.push(hideZoomId);
        await onRefresh();
      }, 4200);
      spinTimersRef.current.push(finishId);
    } catch (err) {
      setSpinning(false);
      if (cancelTicksRef.current) cancelTicksRef.current();
      notify(err.message, true);
    }
  }

  return (
    <div className="grid-2">
      <div className="card wheel-stage" style={{ textAlign: 'center' }}>
        {confettiKey > 0 && lastWin > 0 && (
          <div key={confettiKey} className="confetti-layer">
            {Array.from({ length: 24 }).map((_, i) => (
              <span
                key={i}
                className="confetti-piece"
                style={{
                  left: `${(i * 4.2 + 4) % 96}%`,
                  background: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
                  animationDelay: `${(i % 6) * 0.12}s`
                }}
              />
            ))}
          </div>
        )}

        <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4, flexWrap: 'wrap', gap: 8 }}>
          <div style={{ textAlign: 'left' }}>
            <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={20} color="#fbbf24" /> Royal Spin &amp; Win
            </h2>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: '0.84rem' }}>
              Win up to {Math.max(...segments)} bonus coins per spin
            </p>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="tab-btn"
                style={{ padding: '4px 10px', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: 5 }}
                onClick={() => setSfxOn((s) => !s)}
              >
                {sfxOn ? <Volume2 size={13} /> : <VolumeX size={13} />} {sfxOn ? 'SFX On' : 'SFX Off'}
              </button>
              <span className="badge amber">
                {remainingSpins} / {limit} left
              </span>
            </div>
            <div style={{ display: 'flex', gap: 5 }}>
              {Array.from({ length: Math.min(limit, 8) }).map((_, i) => (
                <span key={i} className={`spin-pip ${i < remainingSpins ? 'active' : ''}`} />
              ))}
            </div>
          </div>
        </div>

        <div className="wheel-wrap">
          <svg className="wheel-pointer" width="32" height="36" viewBox="0 0 32 36">
            <path d="M16 35 L3 10 A13 13 0 1 1 29 10 Z" fill="#fbbf24" stroke="#78350f" strokeWidth="2" />
            <circle cx="16" cy="12" r="5" fill="#fef3c7" />
          </svg>

          {showZoomWin && lastWin !== null && (
            <div key={`zoom-${confettiKey}`} className={`win-zoom-overlay ${lastWin === 0 ? 'zero' : ''}`}>
              <span className="win-zoom-number">{lastWin > 0 ? `+${lastWin}` : '0'}</span>
              <span className="win-zoom-label">{lastWin > 0 ? 'COINS WON!' : 'TRY AGAIN'}</span>
            </div>
          )}

          <div className={`wheel-bezel ${spinning ? 'spinning' : ''} ${showZoomWin ? 'win-flash' : ''}`}>
            {Array.from({ length: 20 }).map((_, i) => {
              const rad = (Math.PI * 2 * i) / 20;
              const leftPct = 50 + 46.2 * Math.sin(rad);
              const topPct = 50 - 46.2 * Math.cos(rad);
              const phaseDelay = `${((i % 2) * 0.55 + (i * 0.04)).toFixed(2)}s`;
              return (
                <span
                  key={i}
                  className={`wheel-bulb ${i % 2 === 1 ? 'alt' : ''}`}
                  style={{
                    left: `${leftPct}%`,
                    top: `${topPct}%`,
                    animationDelay: spinning ? `${(i % 4) * 0.1}s` : phaseDelay
                  }}
                />
              );
            })}

            <div className="wheel-inner-ring">
              <svg
                viewBox="-110 -110 220 220"
                className="wheel-svg"
                style={{ transform: `rotate(${rotation}deg)` }}
              >
                <defs>
                  {SLICE_PALETTE.map(([c1, c2], idx) => (
                    <radialGradient key={idx} id={`slice-grad-${idx}`} cx="50%" cy="50%" r="75%">
                      <stop offset="0%" stopColor={c1} />
                      <stop offset="100%" stopColor={c2} />
                    </radialGradient>
                  ))}
                </defs>

                {segments.map((val, idx) => {
                  const startDeg = idx * sliceAngle - 90;
                  const endDeg = startDeg + sliceAngle;
                  const midDeg = startDeg + sliceAngle / 2;
                  const startRad = (Math.PI / 180) * startDeg;
                  const endRad = (Math.PI / 180) * endDeg;
                  const x1 = 104 * Math.cos(startRad);
                  const y1 = 104 * Math.sin(startRad);
                  const x2 = 104 * Math.cos(endRad);
                  const y2 = 104 * Math.sin(endRad);
                  const largeArc = sliceAngle > 180 ? 1 : 0;
                  const midRad = (Math.PI / 180) * midDeg;
                  const tx = 68 * Math.cos(midRad);
                  const ty = 68 * Math.sin(midRad);
                  const isWinningSlice = !spinning && winningIndex === idx && showZoomWin;

                  return (
                    <g key={idx}>
                      <path
                        d={`M 0 0 L ${x1} ${y1} A 104 104 0 ${largeArc} 1 ${x2} ${y2} Z`}
                        fill={`url(#slice-grad-${idx % SLICE_PALETTE.length})`}
                        stroke={isWinningSlice ? '#fef08a' : 'rgba(253, 230, 138, 0.55)'}
                        strokeWidth={isWinningSlice ? '2.8' : '1.4'}
                      />
                      <g transform={`translate(${tx}, ${ty}) rotate(${midDeg + 90})`}>
                        <g className={isWinningSlice ? 'win-slice-text' : ''}>
                          <text
                            y="-4"
                            fill="#ffffff"
                            fontSize="13"
                            fontWeight="800"
                            textAnchor="middle"
                            dominantBaseline="middle"
                          >
                            {val > 0 ? `+${val}` : '0'}
                          </text>
                          <text
                            y="9"
                            fill="rgba(255,255,255,0.82)"
                            fontSize="6.5"
                            fontWeight="700"
                            textAnchor="middle"
                            dominantBaseline="middle"
                          >
                            {val > 0 ? 'COINS' : 'RETRY'}
                          </text>
                        </g>
                      </g>
                    </g>
                  );
                })}
                <circle cx="0" cy="0" r="104" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="2" />
              </svg>

              <button
                type="button"
                className="wheel-center-btn"
                disabled={spinning || spinsToday >= limit}
                onClick={handleSpin}
              >
                {spinning ? '...' : 'SPIN'}
              </button>
            </div>
          </div>
        </div>

        <button
          className="btn btn-primary"
          style={{ minWidth: 210, fontSize: '0.96rem', padding: '12px 24px' }}
          disabled={spinning || spinsToday >= limit}
          onClick={handleSpin}
        >
          <RotateCw size={17} />
          {spinning ? 'Spinning Wheel...' : spinsToday >= limit ? 'Daily Limit Reached' : 'Spin & Win Coins'}
        </button>

        {lastWin !== null && (
          <div className="win-banner">
            <Trophy size={16} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            {lastWin > 0 ? `Jackpot! You won +${lastWin} coins!` : 'So close! Try your next spin.'}
          </div>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="card">
          <h3 style={{ marginBottom: 10 }}>Reward Pool</h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {segments.map((val, i) => (
              <span key={i} className={`badge ${val >= 25 ? 'amber' : val > 0 ? 'green' : ''}`}>
                {val > 0 ? `+${val} coins` : 'Try Again (0)'}
              </span>
            ))}
          </div>
        </div>

        <div className="card" style={{ flex: 1 }}>
          <h3>Recent Spin History</h3>
          <p className="muted" style={{ fontSize: '0.86rem' }}>
            Every spin outcome is generated securely on the server with daily quota checks.
          </p>
          {overview.recentSpins.length === 0 ? (
            <p className="muted">No spins yet today. Tap SPIN to start!</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {overview.recentSpins.map((s) => (
                <div
                  key={s.id}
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
                    {new Date(s.created_at).toLocaleString()}
                  </span>
                  <span className={`badge ${s.reward_coins > 0 ? 'green' : ''}`}>
                    +{s.reward_coins} coins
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
