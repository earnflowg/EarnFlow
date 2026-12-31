let sharedCtx = null;
let musicInterval = null;
let musicGainNode = null;
let musicRunning = false;
let currentMusicLevel = 0.15;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedCtx) {
    sharedCtx = new Ctx();
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

export function playSpinStart(enabled = true) {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(220, now);
  osc.frequency.exponentialRampToValueAtTime(520, now + 0.14);

  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(0.16, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.17);
}

export function playWheelTick(intensity = 1, enabled = true) {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();

  osc.type = 'triangle';
  const baseFreq = 680 + intensity * 260;
  osc.frequency.setValueAtTime(baseFreq, now);
  osc.frequency.exponentialRampToValueAtTime(210, now + 0.032);

  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(1150, now);
  filter.Q.setValueAtTime(1.8, now);

  const vol = 0.08 + intensity * 0.07;
  gain.gain.setValueAtTime(vol, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.038);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.042);
}

export function scheduleSpinTicks(durationMs = 4100, enabled = true) {
  if (!enabled) return () => {};
  const timeouts = [];
  const totalTicks = 34;

  // Approximate the CSS cubic-bezier(0.14, 0.95, 0.2, 1) deceleration curve
  for (let i = 0; i < totalTicks; i += 1) {
    const progress = i / (totalTicks - 1);
    const timeFraction = 1 - Math.pow(1 - progress, 2.75);
    const delayMs = Math.round(timeFraction * (durationMs - 140));
    const intensity = Math.max(0.25, 1 - progress * 0.65);

    const id = setTimeout(() => {
      playWheelTick(intensity, true);
    }, delayMs);
    timeouts.push(id);
  }

  return () => {
    timeouts.forEach((id) => clearTimeout(id));
  };
}

export function playWinChime(rewardCoins, enabled = true) {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const notes = rewardCoins > 0 ? [523.25, 659.25, 783.99, 1046.5] : [392.0, 293.66];
  const stepSec = rewardCoins > 0 ? 0.085 : 0.14;

  notes.forEach((freq, idx) => {
    const start = now + idx * stepSec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = rewardCoins > 0 ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(freq, start);

    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(rewardCoins > 0 ? 0.18 : 0.11, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, start + (rewardCoins > 0 ? 0.45 : 0.28));

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.5);
  });
}

export function playCoinClaim(enabled = true) {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  [880, 1318.5].forEach((freq, i) => {
    const start = now + i * 0.075;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.14, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.26);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.28);
  });
}

export function playStreakClaim(enabled = true) {
  if (!enabled) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  [587.33, 739.99, 880, 1174.66, 1479.98].forEach((freq, i) => {
    const start = now + i * 0.07;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = i % 2 === 0 ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.16, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.36);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.38);
  });
}

// Gentle lounge progression for the Spin page background loop
const CHORDS = [
  [261.63, 329.63, 392.0, 493.88], // Cmaj7
  [220.0, 261.63, 329.63, 392.0],  // Am7
  [174.61, 220.0, 261.63, 329.63], // Fmaj7
  [196.0, 246.94, 293.66, 329.63]  // G6
];

const MELODY = [523.25, 659.25, 587.33, 493.88, 523.25, 659.25, 783.99, 659.25];

function scheduleAmbientBar(ctx, dest, stepIndex) {
  const now = ctx.currentTime;
  const chord = CHORDS[stepIndex % CHORDS.length];

  chord.forEach((freq) => {
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(640, now);

    env.gain.setValueAtTime(0.0005, now);
    env.gain.linearRampToValueAtTime(0.11, now + 0.55);
    env.gain.linearRampToValueAtTime(0.075, now + 2.2);
    env.gain.exponentialRampToValueAtTime(0.0005, now + 3.15);

    osc.connect(filter);
    filter.connect(env);
    env.connect(dest);
    osc.start(now);
    osc.stop(now + 3.2);
  });

  // Soft kalimba-like chimes across the bar
  for (let beat = 0; beat < 4; beat += 1) {
    const noteStart = now + beat * 0.78;
    const noteFreq = MELODY[(stepIndex * 4 + beat) % MELODY.length];
    const bell = ctx.createOscillator();
    const bellGain = ctx.createGain();

    bell.type = 'sine';
    bell.frequency.setValueAtTime(noteFreq, noteStart);

    bellGain.gain.setValueAtTime(0.0005, noteStart);
    bellGain.gain.linearRampToValueAtTime(0.085, noteStart + 0.03);
    bellGain.gain.exponentialRampToValueAtTime(0.0005, noteStart + 0.68);

    bell.connect(bellGain);
    bellGain.connect(dest);
    bell.start(noteStart);
    bell.stop(noteStart + 0.72);
  }
}

export function setSpinMusicVolume(level) {
  currentMusicLevel = Math.max(0, Math.min(0.4, level));
  if (musicGainNode && sharedCtx) {
    musicGainNode.gain.setTargetAtTime(currentMusicLevel, sharedCtx.currentTime, 0.08);
  }
}

export function startSpinAmbientMusic(level = 0.15) {
  const ctx = getAudioContext();
  if (!ctx) return;

  if (musicRunning) {
    setSpinMusicVolume(level);
    return;
  }

  currentMusicLevel = Math.max(0, Math.min(0.4, level));
  musicGainNode = ctx.createGain();
  musicGainNode.gain.setValueAtTime(0.001, ctx.currentTime);
  musicGainNode.gain.linearRampToValueAtTime(currentMusicLevel, ctx.currentTime + 0.35);
  musicGainNode.connect(ctx.destination);

  musicRunning = true;
  let barIdx = 0;
  scheduleAmbientBar(ctx, musicGainNode, barIdx);
  barIdx += 1;

  musicInterval = setInterval(() => {
    if (!musicRunning || !sharedCtx || !musicGainNode || document.hidden) return;
    if (sharedCtx.state === 'suspended') return;
    scheduleAmbientBar(sharedCtx, musicGainNode, barIdx);
    barIdx += 1;
  }, 3100);
}

export function stopSpinAmbientMusic() {
  musicRunning = false;
  if (musicInterval) {
    clearInterval(musicInterval);
    musicInterval = null;
  }
  if (musicGainNode && sharedCtx) {
    const g = musicGainNode;
    musicGainNode = null;
    try {
      g.gain.setTargetAtTime(0.0001, sharedCtx.currentTime, 0.06);
      setTimeout(() => {
        try {
          g.disconnect();
        } catch {
          // ignore
        }
      }, 240);
    } catch {
      // ignore
    }
  }
}
