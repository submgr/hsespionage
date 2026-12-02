import { ref } from 'vue';
import { loadVoiceCues, voicePoolAsync } from '~/utils/voiceCues';

if (import.meta.client) void loadVoiceCues();

export interface VoicePlaybackResult {
  file: string;
  durationMs: number;
}

let activeAudio: HTMLAudioElement | null = null;
// Promise of the currently playing voice line (shared across all composable instances),
// so any screen can `await whenIdle()` before starting its own line.
let activePlayback: Promise<VoicePlaybackResult> | null = null;
let stopActivePlayback: (() => void) | null = null;

/** HTMLAudioElement.volume maxes at 1.0 — keep narrator at full output. */
const VOICE_VOLUME = 1.0;
/** Hard cap on how long we wait for a stalled file before giving up (ms). */
const VOICE_STALL_FALLBACK_MS = 90000;

// Shared reactive state (module-level) so `isPlaying` is consistent across instances.
const sharedIsPlaying = ref(false);
const sharedCurrentFile = ref<string | null>(null);

const pickRandom = <T>(arr: T[]): T | undefined => {
  if (!arr.length) return undefined;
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
   * Uses a plain HTMLAudioElement (same path as the game intro, which is audible).
   * Web Audio MediaElementSource was dropped: Chrome keeps the previous source
   * alive and the next line — round 1 intro, right after countdown_go — played silently.
   */
  const playVoice = (
    filename: string | undefined,
    options: {
      volume?: number;
      onDuck?: (ducking: boolean) => void;
    } = {}
  ): Promise<VoicePlaybackResult> => {
    if (!filename || hostOptions.isMuted?.()) {
      return Promise.resolve({ file: filename || '', durationMs: 0 });
    }

    const playback = new Promise<VoicePlaybackResult>((resolve) => {
      // Stop any existing voice track without relying on its 'pause' event
      // (that event races with the next play() and can mark the new line as "done"
      // before it has even started — which is exactly how round 1 intro went silent).
      stopActivePlayback?.();

      const cleanName = filename.startsWith('/') ? filename : `/audio/voice/${filename}`;
      const audio = new Audio(cleanName);
      audio.preload = 'auto';
      audio.volume = Math.min(1, Math.max(0, (options.volume ?? 1) * VOICE_VOLUME));
      activeAudio = audio;
      isPlaying.value = true;
      currentFile.value = filename;

      options.onDuck?.(true);

      let resolved = false;
      let stallTimer: ReturnType<typeof setTimeout> | null = null;
      let stopper: (() => void) | null = null;
      const finish = () => {
        if (resolved) return;
        resolved = true;
        if (stallTimer) clearTimeout(stallTimer);
        if (stopActivePlayback === stopper) stopActivePlayback = null;
        if (activeAudio === audio) {
          activeAudio = null;
          isPlaying.value = false;
          currentFile.value = null;
        }
        options.onDuck?.(false);
        const duration = Math.round((audio.duration || 0) * 1000);
        resolve({ file: filename, durationMs: duration });
      };

      stopper = () => {
        try {
          audio.pause();
        } catch {
          // ignore
        }
        finish();
      };
      stopActivePlayback = stopper;

      audio.addEventListener('ended', finish, { once: true });
      audio.addEventListener('error', (e) => {
        console.warn(`[useVoiceHost] Failed to play voice ${cleanName}:`, e);
        finish();
      }, { once: true });

      stallTimer = setTimeout(() => {
        if (!resolved) finish();
      }, VOICE_STALL_FALLBACK_MS);
      audio.addEventListener('loadedmetadata', () => {
        if (resolved || !Number.isFinite(audio.duration)) return;
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = setTimeout(() => {
          if (!resolved) finish();
        }, Math.round(audio.duration * 1000) + 4000);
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
    stopActivePlayback?.();
    stopActivePlayback = null;
    activeAudio = null;
    isPlaying.value = false;
    currentFile.value = null;
    onDuck?.(false);
  };

  // ==========================================
  // CONTEXTUAL VOICE HELPERS
  // ==========================================

  const playFromPool = async (scenario: string, legacy: string[], onDuck?: (d: boolean) => void) => {
    const file = pickRandom(await voicePoolAsync(scenario, legacy));
    return playVoice(file, { onDuck });
  };

  /** Any studio slot by id (no legacy files), e.g. the Ворона cutscene cues. */
  const playSlot = (scenario: string, onDuck?: (d: boolean) => void) => playFromPool(scenario, [], onDuck);

  const playStartGame = (onDuck?: (d: boolean) => void) =>
    playFromPool('start_game', ['start_game_1.mp3', 'start_game_2.mp3'], onDuck);

  const playCountdownGo = (onDuck?: (d: boolean) => void) =>
    playFromPool('countdown_go', ['countdown_go_1.mp3', 'countdown_go_2.mp3'], onDuck);

  /**
   * @param roundIndex zero-based round index (0 → round1_intro, 1 → round2_intro, 2 → round3_intro).
   * Callers previously passed a 1-based number which shifted every round by one file.
   */
  const playRoundIntro = async (roundIndex: number, onDuck?: (d: boolean) => void) => {
    const scenarios = ['round1_intro', 'round2_intro', 'round3_intro'] as const;
    const legacy = [['round1_intro.mp3'], ['round2_intro.mp3'], ['round3_intro.mp3']] as const;
    const safeIndex = Math.min(scenarios.length - 1, Math.max(0, Math.floor(roundIndex)));
    return playFromPool(scenarios[safeIndex], [...legacy[safeIndex]], onDuck);
  };

  const playQuestionStart = (roundType?: string, onDuck?: (d: boolean) => void) => {
    if (roundType === 'slider') {
      return playFromPool('question_slider', ['question_start_slider.mp3', 'question_start_1.mp3', 'question_start4.mp3'], onDuck);
    }
    if (roundType === 'higher_lower') {
      return playFromPool('question_choice', ['question_start_choice.mp3', 'question_start2.mp3', 'question_start5.mp3'], onDuck);
    }
    if (roundType === 'ordering') {
      return playFromPool('question_ordering', ['question_start_ordering.mp3', 'question_start_3.mp3', 'question_start_6.mp3'], onDuck);
    }
    return playFromPool('question_general', ['question_start_1.mp3', 'question_start4.mp3', 'question_start5.mp3'], onDuck);
  };

  /**
   * Over the topic wheel's entrance (studio slot only, no legacy files).
   * `preferTake` picks that studio take when it is in the pool (e.g. the opener for the first question).
   */
  const playTopicWheel = async (preferTake?: string, onDuck?: (d: boolean) => void) => {
    const pool = await voicePoolAsync('topic_wheel', []);
    const preferred = preferTake ? pool.find((file) => file.includes(preferTake)) : undefined;
    return playVoice(preferred ?? pickRandom(pool), { onDuck });
  };

  const playTimerHurry = (onDuck?: (d: boolean) => void) =>
    playFromPool('timer_hurry', ['timer_hurry_1.mp3', 'timer_hurry_2.mp3', 'timer_hurry_3.mp3', 'timer_hurry_4.mp3'], onDuck);

  const playAllIn = (onDuck?: (d: boolean) => void) =>
    playFromPool('all_in', ['all_in_1.mp3', 'all_in_2.mp3', 'all_in_3.mp3'], onDuck);

  const playTimesUp = (onDuck?: (d: boolean) => void) =>
    playFromPool('times_up', ['times_up_1.mp3', 'times_up_2.mp3', 'times_up_3.mp3'], onDuck);

  const playRevealSuspense = (onDuck?: (d: boolean) => void) =>
    playFromPool('reveal_suspense', [
      'reveal_suspense_1.mp3',
      'reveal_suspense_2.mp3',
      'reveal_suspense_3.mp3',
      'reveal_suspense_4.mp3',
      'reveal_suspense_5.mp3',
    ], onDuck);

  const playReaction = (
    type: 'bullseye' | 'close' | 'miss' | 'spread' | 'general',
    onDuck?: (d: boolean) => void
  ) => {
    switch (type) {
      case 'bullseye':
        return playFromPool('reaction_bullseye', ['reaction_bullseye_1.mp3', 'reaction_bullseye_2.mp3', 'reaction_bullseye_3.mp3'], onDuck);
      case 'close':
        return playFromPool('reaction_close', ['reaction_close_1.mp3', 'reaction_close_2.mp3'], onDuck);
      case 'miss':
        return playFromPool('reaction_miss', ['reaction_miss_1.mp3', 'reaction_miss_2.mp3', 'reaction_miss_3.mp3', 'reaction_miss_4.mp3'], onDuck);
      case 'spread':
        return playFromPool('reaction_spread', ['reaction_spread_1.mp3', 'reaction_spread_2.mp3'], onDuck);
      case 'general':
      default:
        return playFromPool('reaction_general', ['reaction_general_1.mp3', 'reaction_general_2.mp3', 'reaction_general_3.mp3'], onDuck);
    }
  };

  const playLeaderboardEnter = (onDuck?: (d: boolean) => void) =>
    playFromPool('leaderboard_enter', ['leaderboard_enter_1.mp3', 'leaderboard_enter_2.mp3', 'leaderboard_enter_3.mp3'], onDuck);

  const playLeaderboardComment = (leaderChanged: boolean, onDuck?: (d: boolean) => void) => {
    if (leaderChanged) {
      return playFromPool('leaderboard_new_leader', ['leaderboard_new_leader_1.mp3', 'leaderboard_new_leader_2.mp3'], onDuck);
    }
    return playFromPool('leaderboard_standing', [
      'leaderboard_leader_1.mp3',
      'leaderboard_leader_2.mp3',
      'leaderboard_trailing_1.mp3',
      'leaderboard_trailing_2.mp3',
    ], onDuck);
  };

  const playLeaderboardNextRound = (onDuck?: (d: boolean) => void) =>
    playFromPool('leaderboard_next_round', ['leaderboard_next_round_1.mp3', 'leaderboard_next_round_2.mp3'], onDuck);

  const playSurveyIntro = (onDuck?: (d: boolean) => void) =>
    playFromPool('survey_intro', ['survey_intro_1.mp3'], onDuck);

  const playSurveyWaiting = (onDuck?: (d: boolean) => void) =>
    playFromPool('survey_waiting', ['survey_waiting_1.mp3'], onDuck);

  const playSurveyDone = (onDuck?: (d: boolean) => void) =>
    playFromPool('survey_done', ['survey_done_1.mp3'], onDuck);

  const playWinnerSuspense = (onDuck?: (d: boolean) => void) =>
    playFromPool('winner_suspense', ['winner_suspense_1.mp3'], onDuck);

  const playWinnerShout = (onDuck?: (d: boolean) => void) =>
    playFromPool('winner_shout', ['winner_shout_1.mp3', 'winner_shout_2.mp3', 'winner_shout_3.mp3'], onDuck);

  const playWinnerToScoreboard = (onDuck?: (d: boolean) => void) =>
    playFromPool('winner_to_scoreboard', ['winner_to_scoreboard_1.mp3', 'winner_to_scoreboard_2.mp3'], onDuck);

  const playGameGoodbye = (onDuck?: (d: boolean) => void) =>
    playFromPool('game_goodbye', ['game_goodbye_1.mp3'], onDuck);

  const getActiveAudio = () => activeAudio;

  const fadeOutVoice = (durationMs = 1000): Promise<void> => {
    const audio = activeAudio;
    if (!audio) return Promise.resolve();
    const startVol = audio.volume;
    const startAt = performance.now();
    return new Promise((resolve) => {
      const id = window.setInterval(() => {
        const p = Math.min(1, (performance.now() - startAt) / durationMs);
        audio.volume = Math.max(0, startVol * (1 - p));
        if (p >= 1) {
          window.clearInterval(id);
          stopVoice();
          resolve();
        }
      }, 30);
    });
  };

  return {
    isPlaying,
    currentFile,
    getActiveAudio,
    fadeOutVoice,
    whenIdle,
    playVoice,
    playSlot,
    stopVoice,
    playStartGame,
    playCountdownGo,
    playRoundIntro,
    playQuestionStart,
    playTopicWheel,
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
