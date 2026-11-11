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
    void audioCtx.resume().catch(() => { });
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
 * Urgent escalating alarm + heartbeat pulse when timer is running out (5..1 seconds).
 */
export function synthTimerUrgent(volume = 0.36, secondsLeft?: number): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const clamped = typeof secondsLeft === 'number'
    ? Math.min(5, Math.max(1, Math.round(secondsLeft)))
    : 3;
  const step = 5 - clamped; // 0 at 5s -> 4 at 1s

  const baseFreqs = [698.46, 783.99, 880.0, 987.77, 1174.66];
  const hiFreqs = [880.0, 987.77, 1108.73, 1244.51, 1479.98];
  const pulseOffsets = [
    [0, 0.14],
    [0, 0.13],
    [0, 0.22, 0.44],
    [0, 0.19, 0.38, 0.57],
    [0, 0.14, 0.28, 0.42, 0.56],
  ][step] || [0, 0.14];

  const baseFreq = baseFreqs[step] ?? 880;
  const hiFreq = hiFreqs[step] ?? 1046.5;

  // Low heartbeat thud on the downbeat
  const thudOsc = ctx.createOscillator();
  const thudGain = ctx.createGain();
  thudOsc.type = 'sine';
  thudOsc.frequency.setValueAtTime(102 + step * 7, now);
  thudOsc.frequency.exponentialRampToValueAtTime(36, now + 0.16);
  const thudVol = volume * (0.68 + step * 0.1);
  thudGain.gain.setValueAtTime(thudVol, now);
  thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
  thudOsc.connect(thudGain);
  thudGain.connect(ctx.destination);
  thudOsc.start(now);
  thudOsc.stop(now + 0.18);

  // Rising radar / quiz-show urgent pulses + crisp mechanical transient click
  pulseOffsets.forEach((offset, idx) => {
    const t = now + offset;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = step >= 3 ? 'sawtooth' : 'triangle';
    const pitchBoost = 1 + idx * 0.035;
    osc.frequency.setValueAtTime(baseFreq * pitchBoost, t);
    osc.frequency.setValueAtTime(hiFreq * pitchBoost, t + 0.035);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2400 + step * 350, t);

    const pulseVol = volume * (idx === 0 ? 0.88 : 0.68 + step * 0.04);
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(pulseVol, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.085);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.095);

    // Tight high-transient snap so the countdown cuts through music
    const tick = ctx.createOscillator();
    const tickGain = ctx.createGain();
    tick.type = 'square';
    tick.frequency.setValueAtTime(2600 + step * 240, t);
    tick.frequency.exponentialRampToValueAtTime(900, t + 0.014);
    tickGain.gain.setValueAtTime(volume * 0.24, t);
    tickGain.gain.exponentialRampToValueAtTime(0.001, t + 0.016);
    tick.connect(tickGain);
    tickGain.connect(ctx.destination);
    tick.start(t);
    tick.stop(t + 0.02);
  });
}

/**
 * Punchy game-show freeze horn + lock impact when question timer reaches 0.
 */
export function synthTimeUpBuzzer(volume = 0.42): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;

  // Sub lock punch
  const sub = ctx.createOscillator();
  const subGain = ctx.createGain();
  sub.type = 'sine';
  sub.frequency.setValueAtTime(135, now);
  sub.frequency.exponentialRampToValueAtTime(38, now + 0.34);
  subGain.gain.setValueAtTime(volume * 0.95, now);
  subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
  sub.connect(subGain);
  subGain.connect(ctx.destination);
  sub.start(now);
  sub.stop(now + 0.38);

  // Twin-brass TV stop horn
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(1900, now);
  filter.frequency.exponentialRampToValueAtTime(520, now + 0.42);
  filter.connect(ctx.destination);

  [196.0, 207.65, 293.66].forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = idx === 2 ? 'triangle' : 'sawtooth';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.88, now + 0.4);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(volume * (idx === 2 ? 0.38 : 0.28), now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    osc.connect(gain);
    gain.connect(filter);
    osc.start(now);
    osc.stop(now + 0.44);
  });
}

/**
 * Subtle escalating phosphor tick while the radial results gauge fills up.
 */
export function synthRadialStep(progress01: number, volume = 0.14): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const p = Math.min(1, Math.max(0, progress01));
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(520 + p * 780, now);
  osc.frequency.exponentialRampToValueAtTime(640 + p * 860, now + 0.025);
  gain.gain.setValueAtTime(volume * (0.65 + p * 0.35), now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.036);
}

/**
 * Crisp celebratory lock-in hit paired with the radial diagram peak.
 */
export function synthRadialLock(volume = 0.38): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const sub = ctx.createOscillator();
  const subGain = ctx.createGain();
  sub.type = 'sine';
  sub.frequency.setValueAtTime(145, now);
  sub.frequency.exponentialRampToValueAtTime(42, now + 0.28);
  subGain.gain.setValueAtTime(volume * 0.9, now);
  subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
  sub.connect(subGain);
  subGain.connect(ctx.destination);
  sub.start(now);
  sub.stop(now + 0.32);

  [523.25, 783.99, 1046.5].forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = i === 2 ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(freq, now + i * 0.02);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(volume * 0.36, now + i * 0.02 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.58);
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

/**
 * Electronic glitch burst with scanline static
 */
export function synthCrtGlitch(volume = 0.22): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const bufferSize = Math.floor(ctx.sampleRate * 0.12);
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.45));
  }

  const noise = ctx.createBufferSource();
  noise.buffer = buffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(3200, now);
  filter.frequency.exponentialRampToValueAtTime(450, now + 0.12);
  filter.Q.setValueAtTime(2.5, now);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(volume * 0.8, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

  noise.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);

  noise.start(now);
  noise.stop(now + 0.13);
}

/**
 * Authentic CRT TV power-off collapse: mechanical switch click + flyback coil discharge + sub thump
 */
export function synthCrtPowerOff(volume = 0.36): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;

  // Mechanical TV power button ka-chunk
  const snapBufSize = Math.floor(ctx.sampleRate * 0.045);
  const snapBuf = ctx.createBuffer(1, snapBufSize, ctx.sampleRate);
  const snapData = snapBuf.getChannelData(0);
  for (let i = 0; i < snapBufSize; i++) {
    snapData[i] = (Math.random() * 2 - 1) * Math.exp(-i / (snapBufSize * 0.22));
  }
  const snapSrc = ctx.createBufferSource();
  snapSrc.buffer = snapBuf;
  const snapFilter = ctx.createBiquadFilter();
  snapFilter.type = 'bandpass';
  snapFilter.frequency.setValueAtTime(1600, now);
  snapFilter.Q.setValueAtTime(1.6, now);
  const snapGain = ctx.createGain();
  snapGain.gain.setValueAtTime(volume * 0.9, now);
  snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
  snapSrc.connect(snapFilter);
  snapFilter.connect(snapGain);
  snapGain.connect(ctx.destination);
  snapSrc.start(now);
  snapSrc.stop(now + 0.05);

  // Flyback coil high-voltage discharge whine (drops from 11.8kHz down to 90Hz)
  const coilOsc = ctx.createOscillator();
  const coilGain = ctx.createGain();
  coilOsc.type = 'sine';
  coilOsc.frequency.setValueAtTime(11800, now);
  coilOsc.frequency.exponentialRampToValueAtTime(90, now + 0.42);

  coilGain.gain.setValueAtTime(volume * 0.72, now);
  coilGain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);

  coilOsc.connect(coilGain);
  coilGain.connect(ctx.destination);
  coilOsc.start(now);
  coilOsc.stop(now + 0.46);

  // Sub thump of collapsing electron beam
  const subOsc = ctx.createOscillator();
  const subGain = ctx.createGain();
  subOsc.type = 'sine';
  subOsc.frequency.setValueAtTime(125, now);
  subOsc.frequency.exponentialRampToValueAtTime(30, now + 0.36);

  subGain.gain.setValueAtTime(volume * 0.95, now);
  subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

  subOsc.connect(subGain);
  subGain.connect(ctx.destination);
  subOsc.start(now);
  subOsc.stop(now + 0.4);
}

/**
 * Deep cinematic 3D camera pan / dolly whoosh
 */
export function synthCameraDolly(volume = 0.2): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();

  osc.type = 'triangle';
  osc.frequency.setValueAtTime(75, now);
  osc.frequency.linearRampToValueAtTime(160, now + 0.25);
  osc.frequency.exponentialRampToValueAtTime(45, now + 0.6);

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(220, now);
  filter.frequency.linearRampToValueAtTime(550, now + 0.25);
  filter.frequency.exponentialRampToValueAtTime(120, now + 0.6);

  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(volume * 0.85, now + 0.2);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + 0.62);
}

/**
 * Crisp industrial relay click / switch snap for monitor power button
 */
export function synthRelayClick(volume = 0.25): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  [0, 0.035].forEach((offset, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(idx === 0 ? 1950 : 1350, now + offset);
    osc.frequency.exponentialRampToValueAtTime(320, now + offset + 0.02);

    gain.gain.setValueAtTime(volume * (idx === 0 ? 0.7 : 0.9), now + offset);
    gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.025);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now + offset);
    osc.stop(now + offset + 0.03);
  });
}

/**
 * Authentic CRT degauss & ignition: low magnetic spring coil twang + rising beam hum + beam snap
 */
export function synthCrtPowerOn(volume = 0.32): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;

  // Degauss coil resonant thump (low damped oscillating spring)
  const degaussOsc = ctx.createOscillator();
  const degaussGain = ctx.createGain();
  degaussOsc.type = 'sawtooth';
  degaussOsc.frequency.setValueAtTime(55, now);
  degaussOsc.frequency.linearRampToValueAtTime(95, now + 0.1);
  degaussOsc.frequency.exponentialRampToValueAtTime(38, now + 0.45);

  const degaussFilter = ctx.createBiquadFilter();
  degaussFilter.type = 'lowpass';
  degaussFilter.frequency.setValueAtTime(160, now);
  degaussFilter.frequency.linearRampToValueAtTime(320, now + 0.08);
  degaussFilter.frequency.exponentialRampToValueAtTime(90, now + 0.45);

  degaussGain.gain.setValueAtTime(volume * 0.9, now);
  degaussGain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);

  degaussOsc.connect(degaussFilter);
  degaussFilter.connect(degaussGain);
  degaussGain.connect(ctx.destination);

  degaussOsc.start(now);
  degaussOsc.stop(now + 0.5);

  // High-voltage electron beam charge up whine (rising from 400Hz to 11.5kHz)
  const beamOsc = ctx.createOscillator();
  const beamGain = ctx.createGain();
  beamOsc.type = 'sine';
  beamOsc.frequency.setValueAtTime(350, now + 0.06);
  beamOsc.frequency.exponentialRampToValueAtTime(11500, now + 0.35);

  beamGain.gain.setValueAtTime(0.001, now);
  beamGain.gain.linearRampToValueAtTime(volume * 0.45, now + 0.15);
  beamGain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);

  beamOsc.connect(beamGain);
  beamGain.connect(ctx.destination);

  beamOsc.start(now + 0.06);
  beamOsc.stop(now + 0.42);

  // Electric ignition crackle snap
  const snapOsc = ctx.createOscillator();
  const snapGain = ctx.createGain();
  snapOsc.type = 'triangle';
  snapOsc.frequency.setValueAtTime(2600, now + 0.03);
  snapOsc.frequency.exponentialRampToValueAtTime(400, now + 0.09);

  snapGain.gain.setValueAtTime(volume * 0.7, now + 0.03);
  snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

  snapOsc.connect(snapGain);
  snapGain.connect(ctx.destination);

  snapOsc.start(now + 0.03);
  snapOsc.stop(now + 0.11);
}

/**
 * Goofy cartoon electric zap for comic CRT shutdown
 */
export function synthComicZap(volume = 0.25): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(1400, now);
  osc.frequency.exponentialRampToValueAtTime(80, now + 0.22);

  // Rapid pitch vibrato for comic "bzzzt"
  const lfo = ctx.createOscillator();
  const lfoGain = ctx.createGain();
  lfo.frequency.setValueAtTime(45, now);
  lfoGain.gain.setValueAtTime(280, now);
  lfo.connect(osc.frequency);
  lfo.start(now);
  lfo.stop(now + 0.22);

  gain.gain.setValueAtTime(volume, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + 0.25);
}

/**
 * Cartoon cork/bubble pop for star twinkle disappearance
 */
export function synthComicPop(volume = 0.22): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(320, now);
  osc.frequency.exponentialRampToValueAtTime(1200, now + 0.04);
  osc.frequency.exponentialRampToValueAtTime(450, now + 0.09);

  gain.gain.setValueAtTime(volume, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + 0.1);
}

// ==================== TYPEWRITER / MECHANICAL KEYBOARD ====================
interface KeystrokeSlice {
  startSec: number;
  durationSec: number;
}

const TYPEWRITER_SFX_URL = '/audio/sfx/mechanical-keyboard-typing-sound-effect-hd-379363.mp3';
let typewriterBuffer: AudioBuffer | null = null;
let typewriterSlices: KeystrokeSlice[] = [];
let typewriterLoadPromise: Promise<void> | null = null;
let lastSliceIndex = -1;

function extractKeystrokeSlices(buffer: AudioBuffer): KeystrokeSlice[] {
  const data = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  const winSamples = Math.max(1, Math.floor(sr * 0.004)); // 4ms RMS window
  const peaks: number[] = [];

  for (let i = 0; i + winSamples < data.length; i += winSamples) {
    let sumSq = 0;
    for (let j = 0; j < winSamples; j++) {
      const s = data[i + j] || 0;
      sumSq += s * s;
    }
    peaks.push(Math.sqrt(sumSq / winSamples));
  }

  let globalMax = 0;
  for (const p of peaks) {
    if (p > globalMax) globalMax = p;
  }
  if (globalMax <= 0.001) return [];

  const threshold = globalMax * 0.24;
  const minGapBins = Math.ceil(0.085 / 0.004); // keep isolated clicks (>=85ms apart)
  const hitBins: number[] = [];

  for (let b = 2; b < peaks.length - 1; b++) {
    const val = peaks[b]!;
    if (val < threshold) continue;
    const prev = peaks[b - 1]!;
    const next = peaks[b + 1]!;
    if (val >= prev && val >= next) {
      const lastBin = hitBins[hitBins.length - 1];
      if (lastBin === undefined || b - lastBin >= minGapBins) {
        hitBins.push(b);
      }
    }
  }

  const slices: KeystrokeSlice[] = [];
  for (let i = 0; i < hitBins.length; i++) {
    const bin = hitBins[i]!;
    const peakSec = bin * 0.004;
    const startSec = Math.max(0, peakSec - 0.008);
    const nextPeakSec = i + 1 < hitBins.length ? hitBins[i + 1]! * 0.004 : buffer.duration;
    const available = Math.max(0.032, nextPeakSec - startSec - 0.014);
    const durationSec = Math.min(0.072, available);
    slices.push({ startSec, durationSec });
  }
  return slices;
}

export function preloadTypewriterKeys(): void {
  if (typeof window === 'undefined') return;
  if (typewriterLoadPromise) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  typewriterLoadPromise = fetch(TYPEWRITER_SFX_URL)
    .then(res => (res.ok ? res.arrayBuffer() : Promise.reject(new Error('load failed'))))
    .then(arr => ctx.decodeAudioData(arr))
    .then((decoded) => {
      typewriterBuffer = decoded;
      typewriterSlices = extractKeystrokeSlices(decoded);
    })
    .catch(() => {
      // Procedural fallback below handles playback if decoding fails or is still in flight.
    });
}

function synthKeystrokeFallback(ctx: AudioContext, kind: 'char' | 'space' | 'punct' | 'enter', volume: number): void {
  const now = ctx.currentTime;

  // Short filtered noise burst for switch click transient
  const len = Math.floor(ctx.sampleRate * (kind === 'space' ? 0.024 : 0.016));
  const noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
  const ch = noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.28));
  }
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuf;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(
    kind === 'space' ? 950 : kind === 'enter' ? 1450 : 2100 + Math.random() * 1100,
    now,
  );
  filter.Q.setValueAtTime(1.6, now);

  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(volume * (kind === 'space' ? 0.65 : 0.9), now);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.026);

  noise.connect(filter);
  filter.connect(noiseGain);
  noiseGain.connect(ctx.destination);
  noise.start(now);
  noise.stop(now + 0.03);

  // Subtle keycap bottom-out thock
  const thock = ctx.createOscillator();
  const thockGain = ctx.createGain();
  thock.type = 'triangle';
  const baseHz = kind === 'space' ? 115 : kind === 'enter' ? 140 : 165 + Math.random() * 45;
  thock.frequency.setValueAtTime(baseHz, now);
  thock.frequency.exponentialRampToValueAtTime(58, now + 0.022);
  thockGain.gain.setValueAtTime(volume * 0.48, now);
  thockGain.gain.exponentialRampToValueAtTime(0.001, now + 0.024);

  thock.connect(thockGain);
  thockGain.connect(ctx.destination);
  thock.start(now);
  thock.stop(now + 0.026);
}

/**
 * Plays a single randomized mechanical keystroke synchronized with live typing text.
 */
export function playTypewriterKey(
  kind: 'char' | 'space' | 'punct' | 'enter' = 'char',
  volume = 0.34,
): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  preloadTypewriterKeys();

  if (typewriterBuffer && typewriterSlices.length > 0) {
    let idx = Math.floor(Math.random() * typewriterSlices.length);
    if (typewriterSlices.length > 1 && idx === lastSliceIndex) {
      idx = (idx + 1 + Math.floor(Math.random() * (typewriterSlices.length - 1))) % typewriterSlices.length;
    }
    lastSliceIndex = idx;

    const slice = typewriterSlices[idx]!;
    const src = ctx.createBufferSource();
    src.buffer = typewriterBuffer;

    const rate = kind === 'space'
      ? 0.76 + Math.random() * 0.08
      : kind === 'enter'
        ? 0.84 + Math.random() * 0.06
        : kind === 'punct'
          ? 0.9 + Math.random() * 0.08
          : 0.94 + Math.random() * 0.16;
    src.playbackRate.value = rate;

    const gain = ctx.createGain();
    const now = ctx.currentTime;
    const peakGain = volume * (kind === 'space' ? 0.72 : kind === 'enter' ? 1.15 : 0.85 + Math.random() * 0.25);
    const realDuration = slice.durationSec / rate;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.003);
    gain.gain.setValueAtTime(peakGain, now + Math.max(0.004, realDuration - 0.016));
    gain.gain.exponentialRampToValueAtTime(0.001, now + realDuration);

    src.connect(gain);
    gain.connect(ctx.destination);
    src.start(now, slice.startSec, slice.durationSec);
    return;
  }

  synthKeystrokeFallback(ctx, kind, volume * 0.7);
}

