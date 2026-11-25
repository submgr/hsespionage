import type { GameState, Player } from '~~/server/utils/gameState';

/**
 * Pure helpers for the per-question results screen. Shared by the results
 * view (HostRoundResults) and the reveal sequencer in pages/index.vue.
 */

type Game = GameState | null | undefined;

/** "Какой процент студентов X?" → "X" — the short form shown on answer cards. */
export const shortQuestionText = (text?: string | null) =>
  text?.replace('Какой процент студентов ', '').replace('?', '') ?? '';

/** Points a player earned on the current question (server score minus previous score). */
export const scoreDiff = (game: Game, playerId: string) => {
  if (!game) return 0;
  const currentScore = game.players.find((p: Player) => p.id === playerId)?.score || 0;
  const previousScore = game.previousScores?.[playerId] || 0;
  return currentScore - previousScore;
};

/** Results list order: whoever guessed this question best comes first. */
export const rankPlayersForResults = (game: Game): Player[] => {
  if (!game?.players) return [];
  const target = game.currentQuestion?.correctPercentage;
  const miss = (p: Player) => {
    const v = game.answers?.[p.id];
    if (game.currentRoundType !== 'slider' || typeof target !== 'number') return 0;
    return typeof v === 'number' && Number.isFinite(v) ? Math.abs(v - target) : Number.POSITIVE_INFINITY;
  };
  return [...game.players].sort((a, b) =>
    miss(a) - miss(b)
    || scoreDiff(game, b.id) - scoreDiff(game, a.id)
    || b.score - a.score,
  );
};

export const accuracyLabel = (game: Game, playerId: string) => {
  const answer = game?.answers[playerId];
  if (answer === undefined || answer === null) return 'НЕТ ОТВЕТА';
  const points = scoreDiff(game, playerId);
  const roundType = game?.currentRoundType;

  if (roundType === 'slider') {
    if (points >= 1200) return 'В ЯБЛОЧКО!';
    if (points >= 1000) return 'ИДЕАЛЬНО';
    if (points >= 800) return 'БЛИЗКО';
    if (points >= 600) return 'ХОРОШО';
    if (points >= 400) return 'НЕПЛОХО';
    if (points >= 200) return 'ТЕПЛО';
    if (points >= 100) return 'ЧУТЬ-ЧУТЬ';
    return 'МИМО';
  } else if (roundType === 'higher_lower') {
    return points > 0 ? 'ВЕРНО' : 'НЕВЕРНО';
  } else if (roundType === 'ordering') {
    if (points >= 3000) return 'ВСЁ ВЕРНО';
    if (points >= 1000) return 'ЧАСТИЧНО';
    return 'МИМО';
  }
  return '';
};

export const accuracyStampTone = (game: Game, playerId: string) => {
  const answer = game?.answers[playerId];
  if (answer === undefined || answer === null) return 'is-none';
  const points = scoreDiff(game, playerId);
  const roundType = game?.currentRoundType;
  if (roundType === 'higher_lower') return points > 0 ? 'is-great' : 'is-miss';
  if (roundType === 'ordering') {
    if (points >= 3000) return 'is-great';
    if (points >= 1000) return 'is-mid';
    return 'is-miss';
  }
  if (points >= 1000) return 'is-great';
  if (points >= 600) return 'is-good';
  if (points >= 200) return 'is-mid';
  return 'is-miss';
};

/** Player's answer formatted for the results list, depending on round type. */
export const formatPlayerAnswer = (game: Game, playerId: string) => {
  if (!game) return '—';
  const answer = game.answers[playerId];
  if (answer === undefined || answer === null) return '—';

  switch (game.currentRoundType) {
    case 'slider':
      return typeof answer === 'number' && Number.isFinite(answer) ? `${answer}%` : '—';
    case 'higher_lower':
      return answer === 'A' || answer === 'B' ? answer : '—';
    case 'ordering': {
      const guess = answer as number[];
      const correct = game.questionTriplet?.correctOrder;
      if (!guess || !correct) return '—';
      let right = 0;
      for (let i = 0; i < 3; i++) {
        if (guess[i] === correct[i]) right++;
      }
      return `${right}/3`;
    }
    default:
      return String(answer);
  }
};

/** Row sizing for the results list: roomy up to 6 players, compact beyond that. */
export const resultsBoardLayout = (playerCount: number) => {
  if (playerCount <= 6) {
    return {
      rowGap: 'gap-2.5 sm:gap-3',
      columns: '2.2rem 3.25rem minmax(0,1fr) auto auto',
      rank: 'text-base sm:text-lg',
      avatar: 'w-12 h-12 sm:w-13 sm:h-13',
      avatarSize: 48,
      name: 'text-lg sm:text-xl',
      meta: 'text-[10px] sm:text-[11px]',
      answer: 'text-sm sm:text-base',
      score: 'text-2xl sm:text-3xl',
    };
  }
  // 10 players visible at a time with generous, crisp readability.
  return {
    rowGap: 'gap-1.5',
    columns: '1.85rem 2.75rem minmax(0,1fr) auto auto',
    rank: 'text-sm',
    avatar: 'w-9 h-9 sm:w-10 sm:h-10',
    avatarSize: 38,
    name: 'text-sm sm:text-base',
    meta: 'text-[10px]',
    answer: 'text-xs sm:text-sm',
    score: 'text-lg sm:text-xl',
  };
};

/** Closest guessers and room average for a slider question. */
export const sliderRoundStats = (game: Game, target: number) => {
  if (!game || game.currentRoundType !== 'slider') return null;
  const guesses = game.players
    .map(p => ({ p, v: game.answers?.[p.id] }))
    .filter((x): x is { p: Player; v: number } => typeof x.v === 'number' && Number.isFinite(x.v));
  if (!guesses.length) return null;
  const dist = (v: number) => Math.abs(Math.round(v) - target);
  const best = Math.min(...guesses.map(x => dist(x.v)));
  const closest = guesses.filter(x => dist(x.v) === best);
  return {
    closest: closest.slice(0, 2).map(x => x.p),
    closestGuess: Math.round(closest[0]!.v),
    exact: best === 0,
    average: Math.round(guesses.reduce((sum, x) => sum + x.v, 0) / guesses.length),
  };
};

// ---------------------------------------------------------------------------
// Results pie (round 1). Everything lives in a 760×760 viewBox; avatars sit on
// rings outside the disc.
// ---------------------------------------------------------------------------

export const PIE_VB = 760;
export const PIE_C = PIE_VB / 2;
export const PIE_R = 230;
const PIE_EXPLODE = 22;
const PIE_DENSE_THRESHOLD = 12;

const pieAt = (pct: number, r: number) => {
  const a = (pct / 100) * Math.PI * 2 - Math.PI / 2;
  return { x: PIE_C + r * Math.cos(a), y: PIE_C + r * Math.sin(a) };
};

export const PIE_TICKS = [25, 50, 75].map((pct) => {
  const a = pieAt(pct, PIE_R - 14);
  const b = pieAt(pct, PIE_R - 2);
  return { pct, x1: a.x, y1: a.y, x2: b.x, y2: b.y };
});

/** Answer wedge for the current fill percentage. */
export const pieGeometry = (fillPercent: number) => {
  const pct = Math.min(100, Math.max(0, fillPercent));
  const end = pieAt(pct, PIE_R);
  const start = pieAt(0, PIE_R);
  const large = pct > 50 ? 1 : 0;
  const wedge = pct >= 99.95
    ? `M ${PIE_C} ${PIE_C - PIE_R} A ${PIE_R} ${PIE_R} 0 1 1 ${PIE_C - 0.01} ${PIE_C - PIE_R} Z`
    : `M ${PIE_C} ${PIE_C} L ${start.x} ${start.y} A ${PIE_R} ${PIE_R} 0 ${large} 1 ${end.x} ${end.y} Z`;
  // Slide the answer wedge out along its bisector once it locks.
  const mid = ((pct / 2) / 100) * Math.PI * 2 - Math.PI / 2;
  const explode = pct > 0 && pct < 99.95
    ? { x: Math.cos(mid) * PIE_EXPLODE, y: Math.sin(mid) * PIE_EXPLODE }
    : { x: 0, y: 0 };
  return { pct, wedge, tip: end, explode };
};

export type PiePin = ReturnType<typeof buildPiePins>['pins'][number];

/** Avatars around the disc at their guess angle; neighbours that would overlap move to an outer ring. */
export const buildPiePins = (game: Game, ranked: Player[]) => {
  const raw: {
    id: string;
    name: string;
    avatar?: Player['avatar'];
    guess: number;
    rankedIdx: number;
    tier: 'perfect' | 'close' | 'miss';
  }[] = [];

  if (game && game.currentRoundType === 'slider') {
    ranked.forEach((p, rankedIdx) => {
      const val = game.answers?.[p.id];
      if (typeof val !== 'number' || !Number.isFinite(val)) return;
      const diff = scoreDiff(game, p.id);
      raw.push({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        guess: Math.min(100, Math.max(0, Math.round(val))),
        rankedIdx,
        tier: diff >= 1000 ? 'perfect' : diff >= 600 ? 'close' : 'miss',
      });
    });
    raw.sort((a, b) => a.guess - b.guess);
  }

  const dense = raw.length > PIE_DENSE_THRESHOLD;
  const size = dense ? 44 : 60;
  const base = PIE_R + PIE_EXPLODE + 14 + size / 2;
  const step = size + 6;
  const rings = 3;
  const lastAngle: number[] = [];
  const pins = raw.map((pin) => {
    const angle = (pin.guess / 100) * Math.PI * 2;
    let ring = -1;
    for (let k = 0; k < rings; k++) {
      const r = base + k * step;
      const need = (size + 4) / r;
      if (lastAngle[k] === undefined || angle - lastAngle[k]! >= need) { ring = k; break; }
    }
    if (ring === -1) ring = lastAngle.indexOf(Math.min(...lastAngle));
    lastAngle[ring] = angle;
    const r = base + ring * step;
    const at = pieAt(pin.guess, r);
    return {
      ...pin,
      ring,
      leftPct: (at.x / PIE_VB) * 100,
      topPct: (at.y / PIE_VB) * 100,
      sizePct: (size / PIE_VB) * 100,
      rim: pieAt(pin.guess, PIE_R + 4),
      stemEnd: pieAt(pin.guess, r - size / 2),
    };
  });
  return { pins, dense };
};

/** Chart callout for the spotlighted player: an arc on the rim from their guess to the real answer. */
export const pieSpotlight = (pins: PiePin[], spotlightId: string | null, target: number) => {
  const pin = pins.find(p => p.id === spotlightId);
  if (!pin) return null;
  const delta = pin.guess - target;
  const r = PIE_R + PIE_EXPLODE + 8;
  const from = pieAt(pin.guess, r);
  const to = pieAt(target, r);
  const large = Math.abs(delta) > 50 ? 1 : 0;
  return {
    id: pin.id,
    delta,
    arc: delta === 0 ? '' : `M ${from.x} ${from.y} A ${r} ${r} 0 ${large} ${delta < 0 ? 1 : 0} ${to.x} ${to.y}`,
    mark: pieAt(pin.guess, PIE_R),
    center: pieAt(pin.guess, 0),
  };
};
