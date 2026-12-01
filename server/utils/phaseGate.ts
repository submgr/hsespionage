/**
 * Legal match transitions. The host screen and the safety timer both ask for
 * the same step; a second ask must not skip a question or a round.
 */

export type MatchStatus =
  | 'LOBBY'
  | 'PLAYING'
  | 'ROUND_RESULTS'
  | 'ROUND_INTRO'
  | 'ROUND_LEADERBOARD'
  | 'SURVEY'
  | 'GAME_OVER';

export function canStartGame(status: MatchStatus, connectedPlayers: number): boolean {
  return status === 'LOBBY' && connectedPlayers > 0;
}

/** Start the round only from its intro. A late host retry confirms the live phase and does not rewind. */
export function roundQuestionsAction(status: MatchStatus): 'start' | 'confirm' | 'ignore' {
  if (status === 'ROUND_INTRO') return 'start';
  if (status === 'PLAYING') return 'confirm';
  if (
    status === 'ROUND_RESULTS'
    || status === 'ROUND_LEADERBOARD'
    || status === 'SURVEY'
    || status === 'GAME_OVER'
  ) {
    return 'confirm';
  }
  return 'ignore';
}

export function canSubmitGuess(opts: {
  status: MatchStatus;
  questionReady: boolean | undefined;
  isHostSocket: boolean;
  isConnectedPlayer: boolean;
}): boolean {
  if (opts.status !== 'PLAYING') return false;
  if (opts.questionReady === false) return false;
  if (opts.isHostSocket || !opts.isConnectedPlayer) return false;
  return true;
}

export function canEndRound(status: MatchStatus, questionReady: boolean | undefined): boolean {
  return status === 'PLAYING' && questionReady !== false;
}

export function canAdvanceFromResults(status: MatchStatus): boolean {
  return status === 'ROUND_RESULTS';
}

export function canAdvanceFromLeaderboard(status: MatchStatus): boolean {
  return status === 'ROUND_LEADERBOARD';
}

export function canSubmitSurvey(status: MatchStatus, isPlayer: boolean): boolean {
  return status === 'SURVEY' && isPlayer;
}

export function canTrackCta(status: MatchStatus, isPlayer: boolean): boolean {
  return isPlayer && (status === 'SURVEY' || status === 'GAME_OVER');
}

/** Finish once. A repeat returns the podium that is already on screen. */
export function surveyFinishAction(status: MatchStatus): 'finish' | 'confirm' | 'ignore' {
  if (status === 'SURVEY') return 'finish';
  if (status === 'GAME_OVER') return 'confirm';
  return 'ignore';
}

/** A dropped phone must not hold the room on the question timer. */
export function livePlayersHaveAnswered(
  players: { id: string; connected?: boolean }[],
  answers: Record<string, unknown>,
): boolean {
  const live = players.filter((player) => player.connected !== false);
  if (live.length === 0) return false;
  return live.every((player) => answers[player.id] !== undefined);
}
