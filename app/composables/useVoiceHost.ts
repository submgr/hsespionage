import { ref } from 'vue';

export interface VoicePlaybackResult {
  file: string;
  durationMs: number;
}

let activeAudio: HTMLAudioElement | null = null;
// Promise of the currently playing voice line (shared across all composable instances),
// so any screen can `await whenIdle()` before starting its own line.
let activePlayback: Promise<VoicePlaybackResult> | null = null;
let voiceCtx: AudioContext | null = null;
let roomImpulseBuffer: AudioBuffer | null = null;

/** Narrator gain: +21% (was +10%, bumped another 10% per request). */
const VOICE_GAIN = 1.21;
/** Hard cap on how long we wait for a stalled file before giving up (ms). */
const VOICE_STALL_FALLBACK_MS = 45000;

// Shared reactive state (module-level) so `isPlaying` is consistent across instances.
const sharedIsPlaying = ref(false);
const sharedCurrentFile = ref<string | null>(null);

function getVoiceAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!voiceCtx) {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (AudioContextClass) {
      voiceCtx = new AudioContextClass();
    }
  }
  if (voiceCtx && voiceCtx.state === 'suspended') {
    void voiceCtx.resume().catch(() => {});
  }
  return voiceCtx;
}

function getRoomImpulse(ctx: AudioContext): AudioBuffer {
  if (roomImpulseBuffer) return roomImpulseBuffer;
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * 0.38);
  const buffer = ctx.createBuffer(2, length, rate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  const taps = [
    { delay: Math.floor(rate * 0.016), amp: 0.6 },
    { delay: Math.floor(rate * 0.027), amp: 0.45 },
    { delay: Math.floor(rate * 0.041), amp: 0.35 },
    { delay: Math.floor(rate * 0.058), amp: 0.25 },
  ];

  for (let i = 0; i < length; i++) {
    const t = i / length;
    const decay = Math.exp(-t * 8.5);
    left[i] = (Math.random() * 2 - 1) * decay * 0.4;
    right[i] = (Math.random() * 2 - 1) * decay * 0.4;
  }

  for (const tap of taps) {
    if (tap.delay < length) {
      left[tap.delay] += tap.amp * 0.5;
      right[tap.delay + 4] += tap.amp * 0.45;
    }
  }

  roomImpulseBuffer = buffer;
  return buffer;
}

const pickRandom = <T>(arr: T[]): T => {
  return arr[Math.floor(Math.random() * arr.length)];
};

export interface VoiceHostOptions {
  /** When true, voice lines resolve immediately without playing (e.g. host muted / player device). */
  isMuted?: () => boolean;
}

export function useVoiceHost(hostOptions: VoiceHostOptions = {}) {
  const isPlaying = sharedIsPlaying;
  const currentFile = sharedCurrentFile;

  /**
   * Resolves once no voice line is playing. Bounded: never hangs longer than the
   * current file's own duration + a small margin (see the stall guard in playVoice).
   */
  const whenIdle = (): Promise<void> => {
    if (!activePlayback) return Promise.resolve();
    // Loop: a new line may have been queued while we waited for the previous one.
    return activePlayback.then(() => whenIdle());
  };

  /**
   * Plays a voice track and returns a Promise that resolves when playback completes.
   * Ensures the caller can await audio completion before advancing phases!
   * Applies broadcast gain boost and 3% subtle studio room ambience.
   */
  const playVoice = (
    filename: string,
    options: {
      volume?: number;
      onDuck?: (ducking: boolean) => void;
    } = {}
  ): Promise<VoicePlaybackResult> => {
    if (hostOptions.isMuted?.()) {
      return Promise.resolve({ file: filename, durationMs: 0 });
    }

    const playback = new Promise<VoicePlaybackResult>((resolve) => {
      // Stop any existing voice track
      if (activeAudio) {
        try {
          activeAudio.pause();
          activeAudio.currentTime = 0;
        } catch {
          // ignore
        }
        activeAudio = null;
      }

      const cleanName = filename.startsWith('/') ? filename : `/audio/voice/${filename}`;
      const audio = new Audio(cleanName);
      activeAudio = audio;
      isPlaying.value = true;
      currentFile.value = filename;

      const baseVol = options.volume ?? 1.0;
      const targetVol = baseVol * VOICE_GAIN;

      // Wire 3% room ambience via Web Audio API if available
      const ctx = getVoiceAudioContext();
      if (ctx) {
        try {
          const source = ctx.createMediaElementSource(audio);

          // Direct signal with 10% boost
          const dryGain = ctx.createGain();
          dryGain.gain.setValueAtTime(targetVol, ctx.currentTime);

          // 3% studio room reverb reflection
          const convolver = ctx.createConvolver();
          convolver.buffer = getRoomImpulse(ctx);

          const wetGain = ctx.createGain();
          wetGain.gain.setValueAtTime(targetVol * 0.035, ctx.currentTime);

          const lowpass = ctx.createBiquadFilter();
          lowpass.type = 'lowpass';
          lowpass.frequency.setValueAtTime(3200, ctx.currentTime);

          source.connect(dryGain);
          dryGain.connect(ctx.destination);

          source.connect(convolver);
          convolver.connect(lowpass);
          lowpass.connect(wetGain);
          wetGain.connect(ctx.destination);
        } catch {
          audio.volume = Math.min(1.0, targetVol);
        }
      } else {
        audio.volume = Math.min(1.0, targetVol);
      }

      options.onDuck?.(true);

      let resolved = false;
      let stallTimer: ReturnType<typeof setTimeout> | null = null;
      const finish = () => {
        if (resolved) return;
        resolved = true;
        if (stallTimer) clearTimeout(stallTimer);
        // Only clear shared state if we are still the active line
        // (a newer line may have already replaced us).
        if (activeAudio === audio) {
          activeAudio = null;
          isPlaying.value = false;
          currentFile.value = null;
        }
        options.onDuck?.(false);
        const duration = Math.round((audio.duration || 0) * 1000);
        resolve({ file: filename, durationMs: duration });
      };

      audio.addEventListener('ended', finish, { once: true });
      audio.addEventListener('error', (e) => {
        console.warn(`[useVoiceHost] Failed to play voice ${cleanName}:`, e);
        finish();
      }, { once: true });
      // If we were interrupted by a newer line (pause + reset), resolve so awaiting callers continue.
      audio.addEventListener('pause', () => {
        if (activeAudio !== audio && !audio.ended) finish();
      });

      // Stall guard: never hang the game flow longer than the file itself (+3s margin).
      stallTimer = setTimeout(() => {
        if (!resolved) finish();
      }, VOICE_STALL_FALLBACK_MS);
      audio.addEventListener('loadedmetadata', () => {
        if (resolved || !Number.isFinite(audio.duration)) return;
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = setTimeout(() => {
          if (!resolved) finish();
        }, Math.round(audio.duration * 1000) + 3000);
      }, { once: true });

      audio.play().catch((err) => {
        console.warn(`[useVoiceHost] Audio play blocked/failed for ${cleanName}:`, err);
        finish();
      });
    });

    activePlayback = playback;
    void playback.then(() => {
      if (activePlayback === playback) activePlayback = null;
    });
    return playback;
  };

  const stopVoice = (onDuck?: (ducking: boolean) => void) => {
    if (activeAudio) {
      try {
        activeAudio.pause();
        activeAudio.currentTime = 0;
      } catch {
        // ignore
      }
      activeAudio = null;
    }
    isPlaying.value = false;
    currentFile.value = null;
    onDuck?.(false);
  };

  // ==========================================
  // CONTEXTUAL VOICE HELPERS
  // ==========================================

  const playStartGame = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(['start_game_1.mp3', 'start_game_2.mp3']);
    return playVoice(file, { onDuck });
  };

  const playCountdownGo = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(['countdown_go_1.mp3', 'countdown_go_2.mp3']);
    return playVoice(file, { onDuck });
  };

  /**
   * @param roundIndex zero-based round index (0 → round1_intro, 1 → round2_intro, 2 → round3_intro).
   * Callers previously passed a 1-based number which shifted every round by one file.
   */
  const playRoundIntro = (roundIndex: number, onDuck?: (d: boolean) => void) => {
    const files = ['round1_intro.mp3', 'round2_intro.mp3', 'round3_intro.mp3'];
    const safeIndex = Math.min(files.length - 1, Math.max(0, Math.floor(roundIndex)));
    return playVoice(files[safeIndex] ?? 'round1_intro.mp3', { onDuck });
  };

  const playQuestionStart = (roundType?: string, onDuck?: (d: boolean) => void) => {
    if (roundType === 'slider') {
      return playVoice(pickRandom(['question_start_slider.mp3', 'question_start_1.mp3', 'question_start4.mp3']), { onDuck });
    }
    if (roundType === 'higher_lower') {
      return playVoice(pickRandom(['question_start_choice.mp3', 'question_start2.mp3', 'question_start5.mp3']), { onDuck });
    }
    if (roundType === 'ordering') {
      return playVoice(pickRandom(['question_start_ordering.mp3', 'question_start_3.mp3', 'question_start_6.mp3']), { onDuck });
    }
    return playVoice(pickRandom(['question_start_1.mp3', 'question_start4.mp3', 'question_start5.mp3']), { onDuck });
  };

  const playTimerHurry = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(['timer_hurry_1.mp3', 'timer_hurry_2.mp3', 'timer_hurry_3.mp3', 'timer_hurry_4.mp3']);
    return playVoice(file, { onDuck });
  };

  const playAllIn = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(['all_in_1.mp3', 'all_in_2.mp3', 'all_in_3.mp3']);
    return playVoice(file, { onDuck });
  };

  const playTimesUp = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(['times_up_1.mp3', 'times_up_2.mp3', 'times_up_3.mp3']);
    return playVoice(file, { onDuck });
  };

  const playRevealSuspense = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom([
      'reveal_suspense_1.mp3',
      'reveal_suspense_2.mp3',
      'reveal_suspense_3.mp3',
      'reveal_suspense_4.mp3',
      'reveal_suspense_5.mp3',
    ]);
    return playVoice(file, { onDuck });
  };

  const playReaction = (
    type: 'bullseye' | 'close' | 'miss' | 'spread' | 'general',
    onDuck?: (d: boolean) => void
  ) => {
    let pool: string[];
    switch (type) {
      case 'bullseye':
        pool = ['reaction_bullseye_1.mp3', 'reaction_bullseye_2.mp3', 'reaction_bullseye_3.mp3'];
        break;
      case 'close':
        pool = ['reaction_close_1.mp3', 'reaction_close_2.mp3'];
        break;
      case 'miss':
        pool = ['reaction_miss_1.mp3', 'reaction_miss_2.mp3', 'reaction_miss_3.mp3', 'reaction_miss_4.mp3'];
        break;
      case 'spread':
        pool = ['reaction_spread_1.mp3', 'reaction_spread_2.mp3'];
        break;
      case 'general':
      default:
        pool = ['reaction_general_1.mp3', 'reaction_general_2.mp3', 'reaction_general_3.mp3'];
        break;
    }
    return playVoice(pickRandom(pool), { onDuck });
  };

  const playLeaderboardEnter = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(['leaderboard_enter_1.mp3', 'leaderboard_enter_2.mp3', 'leaderboard_enter_3.mp3']);
    return playVoice(file, { onDuck });
  };

  const playLeaderboardComment = (leaderChanged: boolean, onDuck?: (d: boolean) => void) => {
    if (leaderChanged) {
      return playVoice(pickRandom(['leaderboard_new_leader_1.mp3', 'leaderboard_new_leader_2.mp3']), { onDuck });
    }
    const pool = [
      'leaderboard_leader_1.mp3',
      'leaderboard_leader_2.mp3',
      'leaderboard_trailing_1.mp3',
      'leaderboard_trailing_2.mp3',
    ];
    return playVoice(pickRandom(pool), { onDuck });
  };

  const playLeaderboardNextRound = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(['leaderboard_next_round_1.mp3', 'leaderboard_next_round_2.mp3']);
    return playVoice(file, { onDuck });
  };

  const playSurveyIntro = (onDuck?: (d: boolean) => void) => {
    return playVoice('survey_intro_1.mp3', { onDuck });
  };

  const playSurveyWaiting = (onDuck?: (d: boolean) => void) => {
    return playVoice('survey_waiting_1.mp3', { onDuck });
  };

  const playSurveyDone = (onDuck?: (d: boolean) => void) => {
    return playVoice('survey_done_1.mp3', { onDuck });
  };

  const playWinnerSuspense = (onDuck?: (d: boolean) => void) => {
    return playVoice('winner_suspense_1.mp3', { onDuck });
  };

  const playWinnerShout = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(['winner_shout_1.mp3', 'winner_shout_2.mp3', 'winner_shout_3.mp3']);
    return playVoice(file, { onDuck });
  };

  const playWinnerToScoreboard = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(['winner_to_scoreboard_1.mp3', 'winner_to_scoreboard_2.mp3']);
    return playVoice(file, { onDuck });
  };

  const playGameGoodbye = (onDuck?: (d: boolean) => void) => {
    return playVoice('game_goodbye_1.mp3', { onDuck });
  };

  return {
    isPlaying,
    currentFile,
    whenIdle,
    playVoice,
    stopVoice,
    playStartGame,
    playCountdownGo,
    playRoundIntro,
    playQuestionStart,
    playTimerHurry,
    playAllIn,
    playTimesUp,
    playRevealSuspense,
    playReaction,
    playLeaderboardEnter,
    playLeaderboardComment,
    playLeaderboardNextRound,
    playSurveyIntro,
    playSurveyWaiting,
    playSurveyDone,
    playWinnerSuspense,
    playWinnerShout,
    playWinnerToScoreboard,
    playGameGoodbye,
  };
}
