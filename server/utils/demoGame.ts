/**
 * Demo games: a real server-side match (same GameManager transitions, timers, scoring and
 * client scenes as a live game) played by bots, so the host can watch the whole game and
 * step between its stages with ◀ ▶. Nothing here is a copy of the game flow — the stage list
 * is derived from ROUNDS and every jump goes through the real GameManager methods.
 *
 * Only type imports from gameState.ts (it imports this module for values).
 */
import type { GameState, Player, Round } from './gameState';

export type DemoStageStatus = 'LOBBY' | 'ROUND_INTRO' | 'PLAYING' | 'ROUND_RESULTS' | 'ROUND_LEADERBOARD' | 'SURVEY' | 'GAME_OVER';

export interface DemoStage {
  status: DemoStageStatus;
  /** Round index (-1 for lobby / survey / game over). */
  round: number;
  /** Question index within the round (-1 when the stage is not about one question). */
  question: number;
  label: string;
}

/** Every stage of a full match, in play order, for the given round config. */
export function buildDemoStages(rounds: Round[]): DemoStage[] {
  const stages: DemoStage[] = [{ status: 'LOBBY', round: -1, question: -1, label: 'Лобби' }];
  rounds.forEach((round, r) => {
    const tag = `Раунд ${r + 1}`;
    stages.push({ status: 'ROUND_INTRO', round: r, question: -1, label: r === 0 ? `Интро игры · ${tag}: правила` : `${tag}: правила` });
    for (let q = 0; q < round.questionCount; q += 1) {
      const qTag = `${tag} · Вопрос ${q + 1}/${round.questionCount}`;
      stages.push({ status: 'PLAYING', round: r, question: q, label: `${qTag}: тема и вопрос` });
      stages.push({ status: 'ROUND_RESULTS', round: r, question: q, label: `${qTag}: ответ` });
    }
    stages.push({ status: 'ROUND_LEADERBOARD', round: r, question: -1, label: `${tag}: итоги` });
  });
  stages.push({ status: 'SURVEY', round: -1, question: -1, label: 'Опрос' });
  stages.push({ status: 'GAME_OVER', round: -1, question: -1, label: 'Финал' });
  return stages;
}

/** Index of the stage the game is in right now (-1 if it can't be matched). */
export function demoStageIndex(game: Pick<GameState, 'status' | 'currentRound' | 'currentQuestionInRound'>, stages: DemoStage[]): number {
  return stages.findIndex((stage) => {
    if (stage.status !== game.status) return false;
    if (stage.round >= 0 && stage.round !== game.currentRound) return false;
    if (stage.question >= 0 && stage.question !== game.currentQuestionInRound) return false;
    return true;
  });
}

const BOT_NAMES = [
  'Аня', 'Борис', 'Вика', 'Дима', 'Егор', 'Жанна', 'Захар', 'Ира',
  'Костя', 'Лена', 'Макс', 'Нина', 'Олег', 'Полина', 'Рома', 'Соня',
];

// Same avatar format the phones send (see app/debug/mockGame.ts AVATAR_PRESETS).
const BOT_AVATARS = [
  'round|E98BAF|default|cap|none|none',
  'round|A394C0|default|none|none|overear',
  'round|8FCB63|default|beanie|none|none',
  'round|F0C85A|default|straw|none|none',
  'round|54B5FF|default|bandana|none|none',
  'round|FF8554|default|headphones|none|none',
  'round|7C5CFC|default|crown|none|none',
  'round|38BDF8|default|glasses|none|none',
];

export const DEMO_BOT_PREFIX = 'demo-bot-';
export const DEMO_DEFAULT_BOTS = 6;
export const DEMO_MAX_BOTS = 16;

export function isDemoBot(playerId: string) {
  return playerId.startsWith(DEMO_BOT_PREFIX);
}

export function makeDemoBot(index: number): Player {
  return {
    id: `${DEMO_BOT_PREFIX}${index + 1}`,
    name: BOT_NAMES[index % BOT_NAMES.length]!,
    isHost: false,
    score: 0,
    avatar: BOT_AVATARS[index % BOT_AVATARS.length]!,
  };
}

const randInt = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));

/**
 * A plausible answer for the current question: bots spread around the truth (some close,
 * some way off) so the results screen shows a realistic mix.
 */
export function demoBotGuess(game: GameState): number | string | number[] | null {
  switch (game.currentRoundType) {
    case 'slider':
    case 'confidence': {
      const truth = game.currentQuestion?.correctPercentage ?? 50;
      const spread = [0, 3, 8, 15, 25, 40][randInt(0, 5)]!;
      return Math.min(100, Math.max(0, truth + randInt(-spread, spread)));
    }
    case 'higher_lower': {
      const correct = game.currentPair?.correctAnswer ?? 'A';
      return Math.random() < 0.6 ? correct : correct === 'A' ? 'B' : 'A';
    }
    case 'ordering': {
      const correct = game.questionTriplet?.correctOrder ?? [0, 1, 2];
      if (Math.random() < 0.35) return [...correct];
      const order = [0, 1, 2];
      for (let i = order.length - 1; i > 0; i -= 1) {
        const j = randInt(0, i);
        [order[i], order[j]] = [order[j]!, order[i]!];
      }
      return order;
    }
    default:
      return null;
  }
}
