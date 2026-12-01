/**
 * Which screen matches a server phase when no cinematic is in flight.
 * The opening reel and topic wheel are allowed to run ahead of the phase;
 * everything else should catch up instead of sitting on a blank scene.
 */

export type FlowScene =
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

export type FlowStatus =
  | 'LOBBY'
  | 'PLAYING'
  | 'ROUND_RESULTS'
  | 'ROUND_INTRO'
  | 'ROUND_LEADERBOARD'
  | 'SURVEY'
  | 'GAME_OVER';

const OPENING_SCENES: readonly FlowScene[] = ['game_intro', 'countdown', 'round_intro'];

/** Null means the current scene is already a legal view of this phase. */
export function desiredCatchUpScene(status: FlowStatus, current: FlowScene): FlowScene | null {
  switch (status) {
    case 'LOBBY':
      return current === 'lobby' ? null : 'lobby';
    case 'ROUND_INTRO':
      return OPENING_SCENES.includes(current) ? null : 'round_intro';
    case 'PLAYING':
      return current === 'question' ? null : 'question';
    case 'ROUND_RESULTS':
      if (OPENING_SCENES.includes(current)) return null;
      return current === 'results' ? null : 'results';
    case 'ROUND_LEADERBOARD':
      return current === 'round_leaderboard' ? null : 'round_leaderboard';
    case 'SURVEY':
      return current === 'survey' ? null : 'survey';
    case 'GAME_OVER':
      return current === 'game_over' ? null : 'game_over';
    default:
      return null;
  }
}

/**
 * The host TV refreshed while the round-intro safety timer is still near full:
 * play the rules again. Any later refresh should open the question instead of
 * making the phones wait out the rest of the fallback.
 */
export function shouldReplayRoundIntro(timer: number, safetySeconds: number, graceSeconds = 12): boolean {
  return timer >= safetySeconds - graceSeconds;
}

export function roundProgressLabel(roundLabel: string, questionIndex: number, questionCount: number): string {
  const total = Math.max(1, questionCount);
  const n = Math.min(total, Math.max(1, questionIndex + 1));
  return `${roundLabel} · вопрос ${n} из ${total}`;
}

/** A debounced lobby snapshot that arrives after the match has started. */
export function isStaleLobbySnapshot(
  from: FlowStatus | undefined,
  to: FlowStatus,
  sameRoom: boolean,
): boolean {
  return sameRoom && to === 'LOBBY' && !!from && from !== 'LOBBY';
}
