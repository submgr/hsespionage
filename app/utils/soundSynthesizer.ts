/**
 * Procedural Web Audio API sound synthesizer for ВШЭшпионаж.
 * Generates zero-latency game audio directly in JavaScript without requiring external assets.
 */

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

/**
 * Short crisp UI click / tap for button presses, slider ticks, and tabs
 */
export function synthTap(volume = 0.15): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(1400, ctx.currentTime);
  osc.frequency.exponentialRampToValueAtTime(350, ctx.currentTime + 0.035);

  gain.gain.setValueAtTime(volume, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.035);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(ctx.currentTime);
  osc.stop(ctx.currentTime + 0.04);
}

/**
 * Bright, joyful chime (e.g. for accurate guess, score increase, or successful action)
 */
export function synthChime(volume = 0.25): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const notes = [1046.5, 1318.5, 1567.98]; // C6, E6, G6

  notes.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + i * 0.06);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.setValueAtTime(volume, now + i * 0.06);
    gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.06 + 0.35);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now + i * 0.06);
    osc.stop(now + i * 0.06 + 0.4);
  });
}

/**
 * Low descending buzz/thud for mistakes, penalties, or wrong choices
 */
export function synthError(volume = 0.22): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(160, now);
  osc.frequency.exponentialRampToValueAtTime(65, now + 0.22);

  gain.gain.setValueAtTime(volume, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + 0.23);
}

/**
 * Countdown timer tick (3, 2, 1 at 440Hz, GO at 880Hz)
 */
export function synthCountBeep(isGo = false, volume = 0.25): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(isGo ? 880 : 520, now);

  gain.gain.setValueAtTime(volume, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + (isGo ? 0.35 : 0.12));

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + (isGo ? 0.4 : 0.15));
}

/**
 * Urgent double-pulse alert when timer is running out (< 5 seconds)
 */
export function synthTimerUrgent(volume = 0.18): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  [0, 0.11].forEach(offset => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(880, now + offset);
    osc.frequency.setValueAtTime(987.77, now + offset + 0.04);

    gain.gain.setValueAtTime(volume, now + offset);
    gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.08);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now + offset);
    osc.stop(now + offset + 0.09);
  });
}

/**
 * Filtered frequency sweep for swooshes, cards sliding in, and transitions
 */
export function synthWhoosh(volume = 0.2): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(200, now);
  osc.frequency.exponentialRampToValueAtTime(900, now + 0.1);
  osc.frequency.exponentialRampToValueAtTime(150, now + 0.25);

  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(volume, now + 0.08);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + 0.26);
}

/**
 * Triumphant fanfare arpeggio for victory reveals and champions
 */
export function synthFanfare(volume = 0.28): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const notes = [523.25, 659.25, 783.99, 1046.5]; // C5, E5, G5, C6

  notes.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = idx === notes.length - 1 ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(freq, now + idx * 0.09);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.setValueAtTime(volume, now + idx * 0.09);
    gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + (idx === notes.length - 1 ? 0.7 : 0.25));

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now + idx * 0.09);
    osc.stop(now + idx * 0.09 + (idx === notes.length - 1 ? 0.75 : 0.3));
  });
}

/**
 * Punchy game start brassy chime swell
 */
export function synthGameStart(volume = 0.35): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  // Sub impact
  const subOsc = ctx.createOscillator();
  const subGain = ctx.createGain();
  subOsc.type = 'sine';
  subOsc.frequency.setValueAtTime(140, now);
  subOsc.frequency.exponentialRampToValueAtTime(45, now + 0.3);
  subGain.gain.setValueAtTime(volume * 0.9, now);
  subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
  subOsc.connect(subGain);
  subGain.connect(ctx.destination);
  subOsc.start(now);
  subOsc.stop(now + 0.36);

  // Gameshow brass/lead chord: C4, G4, C5, E5
  const chords = [261.63, 392.0, 523.25, 659.25];
  chords.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = i % 2 === 0 ? 'triangle' : 'sawtooth';
    osc.frequency.setValueAtTime(freq, now + 0.04);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(volume * 0.25, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.75);
  });
}

/**
 * Bubbly happy ping when a new player joins the lobby
 */
export function synthPlayerJoin(volume = 0.22): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const tones = [880, 1318.5]; // A5 -> E6
  tones.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now + idx * 0.07);

    gain.gain.setValueAtTime(volume * (idx === 1 ? 1.1 : 0.8), now + idx * 0.07);
    gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.22);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + idx * 0.07);
    osc.stop(now + idx * 0.07 + 0.25);
  });
}

/**
 * Cheerful confirmation when all players have submitted answers
 */
export function synthAllReady(volume = 0.25): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const freqs = [659.25, 987.77, 1318.5]; // E5, B5, E6
  freqs.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now + i * 0.08);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(volume * 0.7, now + i * 0.08 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.4);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + i * 0.08);
    osc.stop(now + i * 0.08 + 0.45);
  });
}

/**
 * Suspense heartbeat / tension swell
 */
export function synthSuspenseBuildup(volume = 0.28): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  // Deep bass pulse
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(55, now);
  osc.frequency.linearRampToValueAtTime(82, now + 1.2);

  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(volume * 0.8, now + 0.4);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 1.4);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 1.45);
}

/**
 * Massive Jackbox slam for percentage reveal
 */
export function synthPercentageReveal(volume = 0.4): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;

  // 1. Heavy sub-bass impact
  const subOsc = ctx.createOscillator();
  const subGain = ctx.createGain();
  subOsc.type = 'sine';
  subOsc.frequency.setValueAtTime(160, now);
  subOsc.frequency.exponentialRampToValueAtTime(38, now + 0.45);

  subGain.gain.setValueAtTime(volume, now);
  subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
  subOsc.connect(subGain);
  subGain.connect(ctx.destination);
  subOsc.start(now);
  subOsc.stop(now + 0.65);

  // 2. Metallic clang/anvil overtone
  const metalOsc = ctx.createOscillator();
  const metalGain = ctx.createGain();
  metalOsc.type = 'triangle';
  metalOsc.frequency.setValueAtTime(880, now);
  metalOsc.frequency.exponentialRampToValueAtTime(440, now + 0.3);

  metalGain.gain.setValueAtTime(volume * 0.4, now);
  metalGain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
  metalOsc.connect(metalGain);
  metalGain.connect(ctx.destination);
  metalOsc.start(now);
  metalOsc.stop(now + 0.45);
}

/**
 * Score points reveal (arcade sparkle, positive marimba, or cartoon thud)
 */
export function synthPointsPop(type: 'perfect' | 'good' | 'zero' = 'good', volume = 0.28): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;

  if (type === 'perfect') {
    // Sparkling coin cascade
    const notes = [1318.5, 1567.98, 2093.0, 2637.0]; // E6, G6, C7, E7
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.05);

      gain.gain.setValueAtTime(volume * 0.6, now + idx * 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.05 + 0.35);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.05);
      osc.stop(now + idx * 0.05 + 0.4);
    });
  } else if (type === 'good') {
    // Warm marimba pop
    const notes = [587.33, 880]; // D5, A5
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.06);

      gain.gain.setValueAtTime(volume * 0.7, now + idx * 0.06);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.06 + 0.28);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.06);
      osc.stop(now + idx * 0.06 + 0.32);
    });
  } else {
    // Muted comic zero points thud
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(55, now + 0.2);

    gain.gain.setValueAtTime(volume * 0.45, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.25);
  }
}

/**
 * Snappy card slide sound
 */
export function synthCardSlide(volume = 0.18): void {
  synthWhoosh(volume * 0.7);
}

/**
 * Crowd cheer / synthetic applause burst
 */
export function synthApplause(volume = 0.25): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const bufferSize = Math.floor(ctx.sampleRate * 1.5);
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  // Generate shaped noise burst
  for (let i = 0; i < bufferSize; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.sin((i / bufferSize) * Math.PI);
  }

  const noise = ctx.createBufferSource();
  noise.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(1100, now);
  filter.Q.setValueAtTime(1.2, now);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(volume * 0.6, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 1.4);

  noise.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);

  noise.start(now);
  noise.stop(now + 1.45);
}

/**
 * Chunky mechanical answer lock
 */
export function synthAnswerLock(volume = 0.24): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;

  // Latch click
  const osc1 = ctx.createOscillator();
  const gain1 = ctx.createGain();
  osc1.type = 'triangle';
  osc1.frequency.setValueAtTime(1800, now);
  osc1.frequency.exponentialRampToValueAtTime(320, now + 0.04);
  gain1.gain.setValueAtTime(volume * 0.8, now);
  gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
  osc1.connect(gain1);
  gain1.connect(ctx.destination);
  osc1.start(now);
  osc1.stop(now + 0.06);

  // Heavy lock thump
  const osc2 = ctx.createOscillator();
  const gain2 = ctx.createGain();
  osc2.type = 'sine';
  osc2.frequency.setValueAtTime(260, now + 0.03);
  osc2.frequency.exponentialRampToValueAtTime(70, now + 0.12);
  gain2.gain.setValueAtTime(volume * 0.7, now + 0.03);
  gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
  osc2.connect(gain2);
  gain2.connect(ctx.destination);
  osc2.start(now + 0.03);
  osc2.stop(now + 0.15);
}

/**
 * Question appear chime riser
 */
export function synthQuestionAppear(volume = 0.3): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  synthWhoosh(volume * 0.5);

  const notes = [659.25, 830.61, 1046.5]; // E5, G#5, C6
  notes.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now + 0.1 + idx * 0.07);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(volume * 0.6, now + 0.1 + idx * 0.07);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1 + idx * 0.07 + 0.5);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + 0.1 + idx * 0.07);
    osc.stop(now + 0.1 + idx * 0.07 + 0.55);
  });
}

/**
 * Crisp typewriter key click
 */
export function synthTypewriter(volume = 0.12): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sine';
  const pitch = 2200 + Math.random() * 600;
  osc.frequency.setValueAtTime(pitch, now);
  osc.frequency.exponentialRampToValueAtTime(400, now + 0.015);

  gain.gain.setValueAtTime(volume, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.015);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.02);
}

/**
 * Unified Procedural SFX Player
 * Replaces all old recorded mp3 files with zero-latency synthesized audio
 */
export function playSynthesizedSfx(name: string, volume = 0.7): void {
  const baseVol = Math.max(0.05, Math.min(1.0, volume));
  const clean = name.toLowerCase().replace('.mp3', '');

  switch (clean) {
    case 'game_start':
      synthGameStart(baseVol * 0.6);
      break;
    case 'player_join':
      synthPlayerJoin(baseVol * 0.5);
      break;
    case 'all_ready':
      synthAllReady(baseVol * 0.55);
      break;
    case 'suspense_buildup':
      synthSuspenseBuildup(baseVol * 0.6);
      break;
    case 'percentage_reveal':
      synthPercentageReveal(baseVol * 0.8);
      break;
    case 'points_pop_perfect':
      synthPointsPop('perfect', baseVol * 0.7);
      break;
    case 'points_pop_good':
      synthPointsPop('good', baseVol * 0.6);
      break;
    case 'points_pop_zero':
      synthPointsPop('zero', baseVol * 0.5);
      break;
    case 'player_slide_in':
      synthCardSlide(baseVol * 0.4);
      break;
    case 'applause':
      synthApplause(baseVol * 0.6);
      break;
    case 'answer_lock':
      synthAnswerLock(baseVol * 0.6);
      break;
    case 'question_appear_v2':
    case 'question_appear':
      synthQuestionAppear(baseVol * 0.65);
      break;
    default:
      synthChime(baseVol * 0.4);
      break;
  }
}

