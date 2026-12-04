/**
 * Pack structure, phase gates and scene catch-up. Run with:
 *   npx jiti scripts/check-game-flow.ts
 */
import assert from 'node:assert/strict';
import { gameManager, ROUNDS } from '../server/utils/gameState.ts';
import type { Player } from '../server/utils/gameState.ts';
import {
  desiredCatchUpScene,
  isStaleLobbySnapshot,
  roundProgressLabel,
  shouldReplayRoundIntro,
} from '../app/utils/gameScenes.ts';
import { PRESETS } from '../server/data/presets.ts';
import { checkPack } from '../server/utils/packCheck.ts';

// US-02: every shipped pack passes the structure check; broken packs are refused with a reason.
for (const [id, pack] of Object.entries(PRESETS)) assert.deepEqual(checkPack(pack.questions), [], `pack ${id}`);
const goodPack = PRESETS['sci-belonging']!.questions;
assert.match(checkPack(goodPack.slice(0, 10)).join(), /нужно 11/);
assert.match(checkPack(goodPack.map((q, i) => (i === 3 ? { ...q, correctPercentage: 140 } : q))).join(), /вопрос 4/);
assert.match(checkPack(goodPack.map((q, i) => (i === 5 ? { ...q, correctPercentage: goodPack[4]!.correctPercentage } : q))).join(), /пара 5\/6/);
assert.match(checkPack(goodPack.map((q, i) => (i === 0 ? { ...q, text: ' ' } : q))).join(), /нет текста/);
assert.deepEqual(checkPack(null), ['набор пуст']);

assert.equal(roundProgressLabel('РАУНД 1', 0, 4), 'РАУНД 1 · вопрос 1 из 4');
assert.equal(roundProgressLabel('ФИНАЛ', 8, 1), 'ФИНАЛ · вопрос 1 из 1');
assert.equal(shouldReplayRoundIntro(110, 120), true);
assert.equal(shouldReplayRoundIntro(108, 120), true);
assert.equal(shouldReplayRoundIntro(107, 120), false);
assert.equal(desiredCatchUpScene('PLAYING', 'lobby'), 'question');
assert.equal(desiredCatchUpScene('PLAYING', 'question'), null);
assert.equal(desiredCatchUpScene('PLAYING', 'question_intro'), 'question');
assert.equal(desiredCatchUpScene('ROUND_INTRO', 'game_intro'), null);
assert.equal(desiredCatchUpScene('ROUND_RESULTS', 'round_intro'), null);
assert.equal(desiredCatchUpScene('ROUND_RESULTS', 'question'), 'results');
assert.equal(desiredCatchUpScene('SURVEY', 'results'), 'survey');
assert.equal(isStaleLobbySnapshot('PLAYING', 'LOBBY', true), true);
assert.equal(isStaleLobbySnapshot('LOBBY', 'LOBBY', true), false);
assert.equal(isStaleLobbySnapshot(undefined, 'LOBBY', true), false);
assert.equal(isStaleLobbySnapshot('PLAYING', 'LOBBY', false), false);

function player(id: string, name: string): Player {
  return { id, name, isHost: false, score: 0, avatar: 'default', connected: true };
}

function guessFor(room: string, playerId: string) {
  const game = gameManager.getGame(room)!;
  if (game.currentRoundType === 'higher_lower') return gameManager.submitGuess(room, playerId, 'A');
  if (game.currentRoundType === 'ordering') return gameManager.submitGuess(room, playerId, [0, 1, 2]);
  return gameManager.submitGuess(room, playerId, 40);
}

const room = gameManager.createGame('host-flow', {
  demo: true,
  demoBots: 1,
  preset: 'sci-belonging',
  condition: 'treatment',
});
assert.equal(gameManager.startGame(room), null, 'cannot start an empty lobby');

assert.equal(gameManager.joinGame(room, player('p1', 'Аня')), true);
assert.equal(gameManager.joinGame(room, player('p2', 'Боря')), true);
assert.equal(gameManager.startGame(room)?.status, 'ROUND_INTRO');
assert.equal(gameManager.startGame(room), null, 'second start must not rewind the match');
assert.equal(gameManager.getGame(room)?.status, 'ROUND_INTRO');
assert.equal(gameManager.getGame(room)?.currentRound, 0);
assert.equal(gameManager.nextQuestion(room), null);
assert.equal(gameManager.nextRound(room), null);
assert.equal(await gameManager.finishSurveyAndShowResults(room), null);
assert.equal(gameManager.submitGuess(room, 'p1', 40), false, 'no guesses during the intro');
assert.equal(gameManager.joinGame(room, player('p3', 'Вика')), false, 'new player cannot join mid-match');

assert.equal(gameManager.startRoundQuestions(room)?.status, 'PLAYING');
assert.equal(gameManager.getGame(room)?.questionReady, false);
assert.equal(gameManager.submitGuess(room, 'p1', 40), false, 'no guesses before the question is live');
assert.equal(gameManager.endRound(room), null, 'cannot reveal before the question is live');
assert.equal(gameManager.submitGuess(room, 'stranger', 10), false);

gameManager.markQuestionReady(room);
assert.equal(guessFor(room, 'p1'), true);
assert.equal(gameManager.allPlayersGuessed(room), false);
gameManager.removePlayer('p2');
assert.equal(gameManager.allPlayersGuessed(room), true, 'a dropped phone does not block the room');
assert.equal(gameManager.endRound(room)?.status, 'ROUND_RESULTS');
assert.equal(gameManager.endRound(room), null);
assert.equal(gameManager.startRoundQuestions(room)?.status, 'ROUND_RESULTS', 'late intro retry must not rewind');
const ontoNext = gameManager.nextQuestion(room);
assert.equal(ontoNext?.status, 'PLAYING');
assert.equal(ontoNext?.currentQuestionInRound, 1);
assert.equal(gameManager.nextQuestion(room), null, 'a second advance must not skip a question');

const answered = new Set<string>(['0:0']);
for (let roundIndex = 0; roundIndex < ROUNDS.length; roundIndex += 1) {
  const round = ROUNDS[roundIndex]!;
  if (roundIndex > 0) {
    assert.equal(gameManager.getGame(room)?.status, 'ROUND_INTRO');
    assert.equal(gameManager.startRoundQuestions(room)?.status, 'PLAYING');
  }
  for (let question = roundIndex === 0 ? 1 : 0; question < round.questionCount; question += 1) {
    const before = gameManager.getGame(room)!;
    assert.equal(before.status, 'PLAYING');
    assert.equal(before.currentQuestionInRound, question);
    gameManager.markQuestionReady(room);
    assert.equal(guessFor(room, 'p1'), true);
    assert.equal(gameManager.endRound(room)?.status, 'ROUND_RESULTS');
    const advanced = gameManager.nextQuestion(room);
    assert.ok(advanced);
    assert.equal(gameManager.nextQuestion(room), null, 'a second advance must not skip a question');
    answered.add(`${roundIndex}:${question}`);
    if (question < round.questionCount - 1) {
      assert.equal(advanced!.status, 'PLAYING');
      assert.equal(advanced!.currentQuestionInRound, question + 1);
    } else {
      assert.equal(advanced!.status, 'ROUND_LEADERBOARD');
    }
  }
  const roundBefore = gameManager.getGame(room)!.currentRound;
  const afterBoard = gameManager.advanceFromRoundLeaderboard(room);
  assert.equal(gameManager.advanceFromRoundLeaderboard(room), null, 'a second advance must not skip a round');
  assert.equal(gameManager.getGame(room)?.currentRound, roundBefore + 1);
  if (roundIndex < ROUNDS.length - 1) assert.equal(afterBoard?.status, 'ROUND_INTRO');
  else assert.equal(afterBoard?.status, 'SURVEY');
}

assert.equal(answered.size, ROUNDS.reduce((sum, round) => sum + round.questionCount, 0));
assert.equal(gameManager.submitSurvey(room, 'nobody', {}), false);
assert.equal(gameManager.submitSurvey(room, 'p1', {}), true);
const over = await gameManager.finishSurveyAndShowResults(room);
assert.equal(over?.status, 'GAME_OVER');
const repeat = await gameManager.finishSurveyAndShowResults(room);
assert.equal(repeat?.status, 'GAME_OVER');
assert.equal(gameManager.startGame(room), null);

console.log('game flow checks passed');
