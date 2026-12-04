/**
 * Structure check for a question pack before a room is created on it (US-02).
 * A match takes 11 questions strictly in order: [0..3] slider, [4..7] two pairs, [8..10] one triplet.
 * Ties inside a pair or the triplet would make the «right» answer arbitrary, so they are rejected.
 */
export const PACK_SIZE = 11;

type PackQuestion = { text?: unknown; correctPercentage?: unknown };

export function checkPack(questions: readonly PackQuestion[] | undefined | null): string[] {
  const errors: string[] = [];
  if (!Array.isArray(questions)) return ['набор пуст'];
  if (questions.length !== PACK_SIZE) errors.push(`нужно ${PACK_SIZE} вопросов, в наборе ${questions.length}`);

  questions.forEach((q, i) => {
    if (typeof q?.text !== 'string' || !q.text.trim()) errors.push(`вопрос ${i + 1}: нет текста`);
    const p = q?.correctPercentage;
    if (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 100) {
      errors.push(`вопрос ${i + 1}: процент должен быть числом 0–100`);
    }
  });
  if (errors.length) return errors;

  const pct = (i: number) => questions[i]!.correctPercentage as number;
  for (const [a, b] of [[4, 5], [6, 7]] as const) {
    if (pct(a) === pct(b)) errors.push(`пара ${a + 1}/${b + 1}: одинаковые проценты — ответ неоднозначен`);
  }
  if (new Set([pct(8), pct(9), pct(10)]).size < 3) errors.push('тройка 9–11: проценты должны различаться');
  return errors;
}
