import type { GameState } from '~~/server/utils/gameState';

/** Client presentation of the match. Server `status` is the source of truth; these are beats we play on top. */
export type GameScene =
  | 'lobby'
  | 'game_intro'
  | 'countdown'
  | 'round_intro'
  | 'question_intro'
  | 'question'
  | 'results'
  | 'round_leaderboard'
  | 'survey'
  | 'game_over';

export type GameSequence = 'openRound' | 'nextQuestion' | 'nextRound';

/** Ordered beats. Change this table to restage a flow without touching socket code. */
export const GAME_SEQUENCES: Record<GameSequence, GameScene[]> = {
  // First start plays the cutscene, then the round-1 explanation on the cloud loop,
  // and smoothly dissolves into the question sequence without an intrusive countdown.
  openRound: ['game_intro', 'round_intro', 'question_intro', 'question'],
  nextQuestion: ['question_intro', 'question'],
  nextRound: ['round_intro', 'question_intro', 'question'],
};

export const SCENE_HOLD_MS: Partial<Record<GameScene, number>> = {
  round_intro: 4000,
};

export function gameHasQuestion(game: GameState | null | undefined) {
  if (!game || game.status !== 'PLAYING') return false;
  if (game.currentRoundType === 'slider' || game.currentRoundType === 'confidence') {
    return !!game.currentQuestion;
  }
  if (game.currentRoundType === 'higher_lower') return !!game.currentPair;
  if (game.currentRoundType === 'ordering') return !!(game.currentTriplet || game.questionTriplet);
  return false;
}

function delay(ms: number, isCurrent: () => boolean) {
  return new Promise<void>((resolve, reject) => {
    window.setTimeout(() => {
      if (isCurrent()) resolve();
      else reject(new Error('stale'));
    }, ms);
  });
}

function waitUntil(pred: () => boolean, isCurrent: () => boolean) {
  return new Promise<void>((resolve, reject) => {
    if (!isCurrent()) {
      reject(new Error('stale'));
      return;
    }
    if (pred()) {
      resolve();
      return;
    }
    const id = window.setInterval(() => {
      if (!isCurrent()) {
        window.clearInterval(id);
        reject(new Error('stale'));
        return;
      }
      if (pred()) {
        window.clearInterval(id);
        resolve();
      }
    }, 80);
  });
}

export function useGameFlow(hooks: {
  playGameIntro?: (isCurrent: () => boolean) => Promise<void>;
  onCountdownTick?: (n: number) => void;
  /** Awaited after the 3-2-1-GO ticks so a long "go!" voice line is never cut by the round intro. */
  afterCountdown?: (isCurrent: () => boolean) => Promise<void>;
  playRoundIntro?: (isCurrent: () => boolean) => Promise<void>;
  /** Called once the round intro (voice) has finished — the host uses it to ask the server for the first question. */
  onRoundIntroDone?: () => void;
  playQuestionIntro?: (isCurrent: () => boolean) => Promise<void>;
  onEnterQuestion?: () => void;
  onEnterResults?: () => void;
  onEnterGameOver?: () => void;
}) {
  const scene = ref<GameScene>('lobby');
  let gen = 0;
  /** After reconnect we jump to a beat without a running sequence; the next phase change must advance the UI. */
  let catchUp = false;

  const isCurrent = (token: number) => token === gen;

  const cancel = () => {
    gen += 1;
  };

  const go = (next: GameScene) => {
    cancel();
    scene.value = next;
  };

  const playCountdown = async (token: number) => {
    const live = () => isCurrent(token);
    hooks.onCountdownTick?.(3);
    await delay(1800, live);
    if (!live()) return;
    hooks.onCountdownTick?.(2);
    await delay(1800, live);
    if (!live()) return;
    hooks.onCountdownTick?.(1);
    await delay(1800, live);
    if (!live()) return;
    hooks.onCountdownTick?.(0);
    await delay(1800, live);
    if (!live()) return;
    // Hold "GO!" until the narrator finishes (some takes run ~10s vs the 7.2s of ticks).
    if (hooks.afterCountdown) await hooks.afterCountdown(live);
  };

  const playSequence = async (name: GameSequence, canEnterQuestion: () => boolean) => {
    const token = ++gen;
    const live = () => isCurrent(token);
    try {
      for (const step of GAME_SEQUENCES[name]) {
        if (!live()) return;
        scene.value = step;
        if (step === 'game_intro') {
          await hooks.playGameIntro?.(live);
        } else if (step === 'countdown') {
          await playCountdown(token);
        } else if (step === 'round_intro') {
          if (hooks.playRoundIntro) {
            await hooks.playRoundIntro(live);
          } else {
            await delay(SCENE_HOLD_MS.round_intro ?? 4000, live);
          }
          if (!live()) return;
          // The voice is done: the host now asks the server to hand out the first question.
          // (Transition is driven by audio completion, not by a fixed server timer.)
          hooks.onRoundIntroDone?.();
          // Hold the round card until the server actually hands out a question,
          // otherwise the intro types a placeholder category.
          await waitUntil(canEnterQuestion, live);
        } else if (step === 'question_intro') {
          await hooks.playQuestionIntro?.(live);
        } else if (step === 'question') {
          await waitUntil(canEnterQuestion, live);
          if (!live()) return;
          hooks.onEnterQuestion?.();
        }
      }
    } catch {
      // Stale generation — a newer sequence or go() cancelled this run.
    }
  };

  const applyServerPhase = (
    prev: GameState | null | undefined,
    next: GameState,
    canEnterQuestion: () => boolean,
  ) => {
    const from = prev?.status;
    const to = next.status;

    if (to === 'GAME_OVER' && from !== 'GAME_OVER') {
      go('game_over');
      hooks.onEnterGameOver?.();
      return;
    }
    if (to === 'SURVEY' && from !== 'SURVEY') {
      go('survey');
      return;
    }
    if (to === 'ROUND_LEADERBOARD' && from !== 'ROUND_LEADERBOARD') {
      go('round_leaderboard');
      return;
    }
    if (to === 'ROUND_RESULTS' && from !== 'ROUND_RESULTS') {
      // Do not abort intros — the host is still playing narrator audio for these beats.
      if (
        scene.value === 'game_intro'
        || scene.value === 'countdown'
        || scene.value === 'round_intro'
      ) {
        return;
      }
      go('results');
      hooks.onEnterResults?.();
      return;
    }
    if (to === 'LOBBY') {
      go('lobby');
      return;
    }

    if (from === 'LOBBY' && to === 'ROUND_INTRO') {
      catchUp = false;
      void playSequence('openRound', canEnterQuestion);
      return;
    }
    if ((from === 'ROUND_RESULTS' || from === 'ROUND_LEADERBOARD') && to === 'ROUND_INTRO') {
      catchUp = false;
      void playSequence('nextRound', canEnterQuestion);
      return;
    }
    if (from === 'ROUND_RESULTS' && to === 'PLAYING') {
      catchUp = false;
      void playSequence('nextQuestion', canEnterQuestion);
      return;
    }
    if (
      from === 'PLAYING' &&
      to === 'PLAYING' &&
      prev &&
      prev.currentQuestionInRound !== next.currentQuestionInRound &&
      scene.value === 'question'
    ) {
      catchUp = false;
      void playSequence('nextQuestion', canEnterQuestion);
      return;
    }

    if (from === 'ROUND_INTRO' && to === 'PLAYING') {
      if (catchUp) {
        catchUp = false;
        go('question');
        hooks.onEnterQuestion?.();
        return;
      }
      // Active openRound/nextRound is waiting on canEnterQuestion — let it finish.
      return;
    }

    // Safety: client is behind the server (reconnect / missed packet).
    // Never replay openRound (countdown) here — that desyncs mid-match joins.
    if (to === 'ROUND_INTRO' && scene.value === 'lobby') {
      catchUp = true;
      go('round_intro');
      return;
    }
    if (to === 'PLAYING' && scene.value === 'lobby') {
      catchUp = false;
      go('question');
      hooks.onEnterQuestion?.();
    }
  };

  /** Jump to the live server beat without cinematic replay (reconnect / catch-up). */
  const syncFromServer = (game: GameState) => {
    cancel();
    catchUp = game.status === 'ROUND_INTRO' || game.status === 'PLAYING';
    switch (game.status) {
      case 'PLAYING':
        scene.value = 'question';
        hooks.onEnterQuestion?.();
        break;
      case 'ROUND_INTRO':
        scene.value = 'round_intro';
        break;
      case 'ROUND_RESULTS':
        scene.value = 'results';
        hooks.onEnterResults?.();
        break;
      case 'ROUND_LEADERBOARD':
        scene.value = 'round_leaderboard';
        break;
      case 'SURVEY':
        scene.value = 'survey';
        break;
      case 'GAME_OVER':
        scene.value = 'game_over';
        hooks.onEnterGameOver?.();
        break;
      default:
        scene.value = 'lobby';
        break;
    }
  };

  return { scene, go, cancel, playSequence, applyServerPhase, syncFromServer };
}
