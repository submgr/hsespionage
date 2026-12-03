/**
 * Rounds 2–3: the narrator reacts to how the ROOM did, in the mission's own words
 * («агент раскрыт», «сейф взломан»), right after the reveal's climax hit.
 * Lines: scripts/voice/lines-reactions-r23.json. Slots with no takes yet just stay silent.
 *
 * Only the room's answers are judged here, never the survey data itself.
 */
type GameLike = {
  currentRoundType?: string;
  players?: { id: string }[];
  answers?: Record<string, unknown>;
  currentPair?: { correctAnswer?: string } | null;
  questionTriplet?: { correctOrder?: number[] } | null;
};

/** Pause after the climax hit before the narrator speaks: the music's moment comes first. */
export const OUTCOME_BREATH_MS = 1100;
/** Hold after the line, before the score list rolls in. */
export const OUTCOME_TAIL_MS = 700;

export const outcomeReactionSlot = (g: GameLike | null | undefined): string | null => {
  if (!g) return null;
  const answers = g.answers ?? {};
  const answered = (g.players ?? []).filter((p) => answers[p.id] != null);
  const n = answered.length;
  if (n === 0) return null;

  if (g.currentRoundType === 'higher_lower') {
    const want = g.currentPair?.correctAnswer;
    if (want !== 'A' && want !== 'B') return null;
    const right = answered.filter((p) => answers[p.id] === want).length;
    if (right === n) return 'r2_react_all';
    if (right === 0) return 'r2_react_none';
    if (right === 1 && n >= 3) return 'r2_react_one';
    const share = right / n;
    if (share > 0.65) return 'r2_react_most';
    if (share >= 0.35) return 'r2_react_split';
    return 'r2_react_few';
  }

  if (g.currentRoundType === 'ordering') {
    const order = g.questionTriplet?.correctOrder ?? [];
    if (!order.length) return null;
    const guess = (id: string) => (Array.isArray(answers[id]) ? (answers[id] as number[]) : []);
    const cracked = answered.filter((p) => order.every((q, i) => guess(p.id)[i] === q)).length;
    if (cracked === n) return 'r3_react_all';
    if (cracked === 1 && n >= 3) return 'r3_react_one';
    if (cracked > 0) return 'r3_react_some';
    const anyClick = answered.some((p) => order.some((q, i) => guess(p.id)[i] === q));
    return anyClick ? 'r3_react_close' : 'r3_react_none';
  }

  return null;
};
