import type { GameState } from '~~/server/utils/gameState';
import {
  desiredCatchUpScene,
  isStaleLobbySnapshot,
  type FlowScene,
} from '~/utils/gameScenes';

/** Client presentation of the match. Server `status` is the source of truth; these are beats we play on top. */
export type GameScene = FlowScene;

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
  /** Token of the cinematic currently playing. Null once it finishes or is cancelled. */
  let activeSequence: number | null = null;

  const isCurrent = (token: number) => token === gen;
  const sequenceActive = () => activeSequence !== null && activeSequence === gen;

  const cancel = () => {
    gen += 1;
    activeSequence = null;
  };

  const go = (next: GameScene) => {
    cancel();
    scene.value = next;
  };

  /** Move to a scene, and fire the enter hook only when we actually arrive there. */
  const settle = (next: GameScene) => {
    if (scene.value === next) return;
    const enterQuestion = next === 'question';
    const enterResults = next === 'results';
    const enterOver = next === 'game_over';
    go(next);
    if (enterQuestion) hooks.onEnterQuestion?.();
    if (enterResults) hooks.onEnterResults?.();
    if (enterOver) hooks.onEnterGameOver?.();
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
    activeSequence = token;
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
    } finally {
      if (activeSequence === token) activeSequence = null;
    }
  };

  const reconcile = (status: GameState['status']) => {
    if (sequenceActive()) return;
    const desired = desiredCatchUpScene(status, scene.value);
    if (desired) settle(desired);
  };

  const applyServerPhase = (
    prev: GameState | null | undefined,
    next: GameState,
    canEnterQuestion: () => boolean,
  ) => {
    const from = prev?.status;
    const to = next.status;
    const sameRoom = !prev || prev.roomCode === next.roomCode;

    if (isStaleLobbySnapshot(from, to, sameRoom)) return;

    if (to === 'GAME_OVER' && from !== 'GAME_OVER') {
      settle('game_over');
      return;
    }
    if (to === 'SURVEY' && from !== 'SURVEY') {
      settle('survey');
      return;
    }
    if (to === 'LOBBY') {
      settle('lobby');
      return;
    }
    if (to === 'ROUND_LEADERBOARD' && from !== 'ROUND_LEADERBOARD') {
      settle('round_leaderboard');
      return;
    }

    if (from === 'LOBBY' && to === 'ROUND_INTRO') {
      void playSequence('openRound', canEnterQuestion);
      return;
    }
    if ((from === 'ROUND_RESULTS' || from === 'ROUND_LEADERBOARD') && to === 'ROUND_INTRO') {
      void playSequence('nextRound', canEnterQuestion);
      return;
    }
    if (
      (from === 'ROUND_RESULTS' && to === 'PLAYING')
      || (
        from === 'PLAYING'
        && to === 'PLAYING'
        && !!prev
        && (
          prev.currentQuestionInRound !== next.currentQuestionInRound
          || prev.currentRound !== next.currentRound
        )
      )
    ) {
      void playSequence('nextQuestion', canEnterQuestion);
      return;
    }

    if (to === 'ROUND_RESULTS' && from !== 'ROUND_RESULTS') {
      settle('results');
      return;
    }

    if (from === 'ROUND_INTRO' && to === 'PLAYING') {
      // The open / next-round sequence is waiting on the question. Let the wheel play.
      if (sequenceActive()) return;
      settle('question');
      return;
    }

    // Mid-match join: show the live beat, don't replay the opening countdown.
    if (to === 'ROUND_INTRO' && scene.value === 'lobby' && !sequenceActive()) {
      settle('round_intro');
      return;
    }

    reconcile(to);
  };

  /** Jump to the live server beat without cinematic replay (reconnect / catch-up). */
  const syncFromServer = (game: GameState) => {
    cancel();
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
