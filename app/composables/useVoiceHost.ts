import { ref } from 'vue';
import { loadVoiceCues, voicePool } from '~/utils/voiceCues';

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

  const playStartGame = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(voicePool('start_game', ['start_game_1.mp3', 'start_game_2.mp3']));
    return playVoice(file, { onDuck });
  };

  const playCountdownGo = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(voicePool('countdown_go', ['countdown_go_1.mp3', 'countdown_go_2.mp3']));
    return playVoice(file, { onDuck });
  };

  /**
   * @param roundIndex zero-based round index (0 → round1_intro, 1 → round2_intro, 2 → round3_intro).
   * Callers previously passed a 1-based number which shifted every round by one file.
   */
  const playRoundIntro = (roundIndex: number, onDuck?: (d: boolean) => void) => {
    const pools = [
      voicePool('round1_intro', ['round1_intro.mp3']),
      voicePool('round2_intro', ['round2_intro.mp3']),
      voicePool('round3_intro', ['round3_intro.mp3']),
    ];
    const safeIndex = Math.min(pools.length - 1, Math.max(0, Math.floor(roundIndex)));
    return playVoice(pickRandom(pools[safeIndex] ?? pools[0]), { onDuck });
  };

  const playQuestionStart = (roundType?: string, onDuck?: (d: boolean) => void) => {
    if (roundType === 'slider') {
      return playVoice(pickRandom(voicePool('question_slider', ['question_start_slider.mp3', 'question_start_1.mp3', 'question_start4.mp3'])), { onDuck });
    }
    if (roundType === 'higher_lower') {
      return playVoice(pickRandom(voicePool('question_choice', ['question_start_choice.mp3', 'question_start2.mp3', 'question_start5.mp3'])), { onDuck });
    }
    if (roundType === 'ordering') {
      return playVoice(pickRandom(voicePool('question_ordering', ['question_start_ordering.mp3', 'question_start_3.mp3', 'question_start_6.mp3'])), { onDuck });
    }
    return playVoice(pickRandom(voicePool('question_general', ['question_start_1.mp3', 'question_start4.mp3', 'question_start5.mp3'])), { onDuck });
  };

  const playTimerHurry = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(voicePool('timer_hurry', ['timer_hurry_1.mp3', 'timer_hurry_2.mp3', 'timer_hurry_3.mp3', 'timer_hurry_4.mp3']));
    return playVoice(file, { onDuck });
  };

  const playAllIn = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(voicePool('all_in', ['all_in_1.mp3', 'all_in_2.mp3', 'all_in_3.mp3']));
    return playVoice(file, { onDuck });
  };

  const playTimesUp = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(voicePool('times_up', ['times_up_1.mp3', 'times_up_2.mp3', 'times_up_3.mp3']));
    return playVoice(file, { onDuck });
  };

  const playRevealSuspense = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(voicePool('reveal_suspense', [
      'reveal_suspense_1.mp3',
      'reveal_suspense_2.mp3',
      'reveal_suspense_3.mp3',
      'reveal_suspense_4.mp3',
      'reveal_suspense_5.mp3',
    ]));
    return playVoice(file, { onDuck });
  };

  const playReaction = (
    type: 'bullseye' | 'close' | 'miss' | 'spread' | 'general',
    onDuck?: (d: boolean) => void
  ) => {
    let pool: string[];
    switch (type) {
      case 'bullseye':
        pool = voicePool('reaction_bullseye', ['reaction_bullseye_1.mp3', 'reaction_bullseye_2.mp3', 'reaction_bullseye_3.mp3']);
        break;
      case 'close':
        pool = voicePool('reaction_close', ['reaction_close_1.mp3', 'reaction_close_2.mp3']);
        break;
      case 'miss':
        pool = voicePool('reaction_miss', ['reaction_miss_1.mp3', 'reaction_miss_2.mp3', 'reaction_miss_3.mp3', 'reaction_miss_4.mp3']);
        break;
      case 'spread':
        pool = voicePool('reaction_spread', ['reaction_spread_1.mp3', 'reaction_spread_2.mp3']);
        break;
      case 'general':
      default:
        pool = voicePool('reaction_general', ['reaction_general_1.mp3', 'reaction_general_2.mp3', 'reaction_general_3.mp3']);
        break;
    }
    return playVoice(pickRandom(pool), { onDuck });
  };

  const playLeaderboardEnter = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(voicePool('leaderboard_enter', ['leaderboard_enter_1.mp3', 'leaderboard_enter_2.mp3', 'leaderboard_enter_3.mp3']));
    return playVoice(file, { onDuck });
  };

  const playLeaderboardComment = (leaderChanged: boolean, onDuck?: (d: boolean) => void) => {
    if (leaderChanged) {
      return playVoice(pickRandom(voicePool('leaderboard_new_leader', ['leaderboard_new_leader_1.mp3', 'leaderboard_new_leader_2.mp3'])), { onDuck });
    }
    return playVoice(pickRandom(voicePool('leaderboard_standing', [
      'leaderboard_leader_1.mp3',
      'leaderboard_leader_2.mp3',
      'leaderboard_trailing_1.mp3',
      'leaderboard_trailing_2.mp3',
    ])), { onDuck });
  };

  const playLeaderboardNextRound = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(voicePool('leaderboard_next_round', ['leaderboard_next_round_1.mp3', 'leaderboard_next_round_2.mp3']));
    return playVoice(file, { onDuck });
  };

  const playSurveyIntro = (onDuck?: (d: boolean) => void) => {
    return playVoice(pickRandom(voicePool('survey_intro', ['survey_intro_1.mp3'])), { onDuck });
  };

  const playSurveyWaiting = (onDuck?: (d: boolean) => void) => {
    return playVoice(pickRandom(voicePool('survey_waiting', ['survey_waiting_1.mp3'])), { onDuck });
  };

  const playSurveyDone = (onDuck?: (d: boolean) => void) => {
    return playVoice(pickRandom(voicePool('survey_done', ['survey_done_1.mp3'])), { onDuck });
  };

  const playWinnerSuspense = (onDuck?: (d: boolean) => void) => {
    return playVoice(pickRandom(voicePool('winner_suspense', ['winner_suspense_1.mp3'])), { onDuck });
  };

  const playWinnerShout = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(voicePool('winner_shout', ['winner_shout_1.mp3', 'winner_shout_2.mp3', 'winner_shout_3.mp3']));
    return playVoice(file, { onDuck });
  };

  const playWinnerToScoreboard = (onDuck?: (d: boolean) => void) => {
    const file = pickRandom(voicePool('winner_to_scoreboard', ['winner_to_scoreboard_1.mp3', 'winner_to_scoreboard_2.mp3']));
    return playVoice(file, { onDuck });
  };

  const playGameGoodbye = (onDuck?: (d: boolean) => void) => {
    return playVoice(pickRandom(voicePool('game_goodbye', ['game_goodbye_1.mp3'])), { onDuck });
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
