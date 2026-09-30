import type {
  ParsedSession,
  PlayerSurveyData,
  TelemetryAction,
} from './s3Service';

export interface StatCell {
  n: number;
  mean: number | null;
  sd: number | null;
}

export interface ScaleCompare {
  key: string;
  label: string;
  range: [number, number];
  treatment: StatCell;
  control: StatCell;
  mean_diff: number | null;
  cohens_d: number | null;
  histogram: {
    treatment: Record<string, number>;
    control: Record<string, number>;
  };
}

function mean(values: number[]): number | null {
  if (!values.length) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function sd(values: number[]): number | null {
  if (values.length < 2) return null;
  const m = mean(values)!;
  const variance = values.reduce((acc, v) => acc + (v - m) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function cell(values: number[]): StatCell {
  return { n: values.length, mean: mean(values), sd: sd(values) };
}

function cohensD(a: number[], b: number[]): number | null {
  if (a.length < 2 || b.length < 2) return null;
  const m1 = mean(a)!;
  const m2 = mean(b)!;
  const s1 = sd(a)!;
  const s2 = sd(b)!;
  const pooled = Math.sqrt(((a.length - 1) * s1 ** 2 + (b.length - 1) * s2 ** 2) / (a.length + b.length - 2));
  if (!pooled) return null;
  return (m1 - m2) / pooled;
}

function hist(values: number[], min: number, max: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (let i = min; i <= max; i++) out[String(i)] = 0;
  for (const v of values) {
    const k = String(Math.round(v));
    if (k in out) out[k] += 1;
    else out[k] = 1;
  }
  return out;
}

const SURVEY_SCALES: Array<{ key: keyof PlayerSurveyData; label: string; range: [number, number] }> = [
  { key: 'retrospective_doubt', label: 'Сомнения в своих силах до игры', range: [1, 5] },
  { key: 'belonging_succeed', label: '«Люди вроде меня могут преуспеть»', range: [1, 5] },
  { key: 'belonging_fit', label: '«Смогу вписаться в сообщество»', range: [1, 5] },
  { key: 'imposter_fear', label: 'Страх самозванца', range: [1, 5] },
  { key: 'identity_threat', label: 'Угроза социальной идентичности', range: [1, 5] },
  { key: 'ios_overlap', label: 'Близость к университету (IOS)', range: [1, 7] },
  { key: 'intent_to_apply', label: 'Намерение подать заявку в ВШЭ', range: [1, 10] },
];

function conditionOf(session: ParsedSession): 'treatment' | 'control' {
  return session.start?.condition === 'control' ? 'control' : 'treatment';
}

function bump(map: Record<string, number>, key: string, n = 1) {
  map[key] = (map[key] || 0) + n;
}

function numeric(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
}

export function computeResearchAnalytics(sessions: ParsedSession[]) {
  const byConditionSessions = { treatment: 0, control: 0 };
  const byGroupType: Record<string, number> = {};
  const byFacilitator: Record<string, number> = {};
  const byDay: Record<string, { treatment: number; control: number }> = {};
  const sources = { local: 0, s3: 0, both: 0 };

  let playersTotal = 0;
  let surveysTotal = 0;
  let ctaTotal = 0;
  let actionsTotal = 0;

  const surveysByCondition: Record<'treatment' | 'control', PlayerSurveyData[]> = {
    treatment: [],
    control: [],
  };
  const actionsByCondition: Record<'treatment' | 'control', TelemetryAction[]> = {
    treatment: [],
    control: [],
  };

  const age: Record<string, Record<string, number>> = {
    treatment: {},
    control: {},
  };
  const gender: Record<string, Record<string, number>> = {
    treatment: {},
    control: {},
  };

  const roundStats: Record<string, { n: number; pe: number[]; rt: number[]; pts: number[] }> = {};
  const questionStats: Record<string, { n: number; pe: number[]; round_type: string; condition: string }> = {};

  const playerOutcomes: Array<{
    session: string;
    room: string;
    condition: string;
    group: string;
    player_id: string;
    final_score: number | null;
    survey: boolean;
    cta: boolean;
    mean_prediction_error: number | null;
    mean_response_ms: number | null;
    belonging_succeed?: number;
    belonging_fit?: number;
    imposter_fear?: number;
    identity_threat?: number;
    retrospective_doubt?: number;
    ios_overlap?: number;
    intent_to_apply?: number;
    age_category?: string;
    gender?: string;
  }> = [];

  for (const session of sessions) {
    sources[session.source] += 1;
    const cond = conditionOf(session);
    byConditionSessions[cond] += 1;
    bump(byGroupType, session.start?.group_type || 'не указан');
    bump(byFacilitator, session.start?.facilitator || 'не указан');

    const day = (session.start?.started_at || session.updated_at || '').slice(0, 10) || 'unknown';
    if (!byDay[day]) byDay[day] = { treatment: 0, control: 0 };
    byDay[day][cond] += 1;

    const nPlayers = session.start?.total_players ?? session.start?.players?.length ?? 0;
    playersTotal += nPlayers;
    surveysTotal += session.surveys.length;
    ctaTotal += session.surveys.filter(s => s.cta_clicked).length || session.end?.cta_clicks_count || 0;
    actionsTotal += session.actions.length;

    surveysByCondition[cond].push(...session.surveys);
    actionsByCondition[cond].push(...session.actions);

    for (const s of session.surveys) {
      bump(age[cond], s.age_category || 'не указано');
      bump(gender[cond], s.gender || 'не указано');
    }

    for (const a of session.actions) {
      const rtKey = a.round_type || 'unknown';
      if (!roundStats[rtKey]) roundStats[rtKey] = { n: 0, pe: [], rt: [], pts: [] };
      roundStats[rtKey].n += 1;
      if (typeof a.prediction_error === 'number') roundStats[rtKey].pe.push(a.prediction_error);
      if (typeof a.response_time_ms === 'number') roundStats[rtKey].rt.push(a.response_time_ms);
      if (typeof a.points_awarded === 'number') roundStats[rtKey].pts.push(a.points_awarded);

      const qKey = `${cond} | ${a.round_type || '?'} | ${(a.question_text || a.question_id || 'q').slice(0, 80)}`;
      if (!questionStats[qKey]) {
        questionStats[qKey] = { n: 0, pe: [], round_type: a.round_type || '?', condition: cond };
      }
      questionStats[qKey].n += 1;
      if (typeof a.prediction_error === 'number') questionStats[qKey].pe.push(a.prediction_error);
    }

    const peByPlayer: Record<string, number[]> = {};
    const rtByPlayer: Record<string, number[]> = {};
    for (const a of session.actions) {
      if (!peByPlayer[a.player_id]) peByPlayer[a.player_id] = [];
      if (!rtByPlayer[a.player_id]) rtByPlayer[a.player_id] = [];
      if (typeof a.prediction_error === 'number') peByPlayer[a.player_id].push(a.prediction_error);
      if (typeof a.response_time_ms === 'number') rtByPlayer[a.player_id].push(a.response_time_ms);
    }

    const surveyByPlayer = new Map(session.surveys.map(s => [s.player_id, s]));
    const players = session.start?.players?.length
      ? session.start.players
      : Array.from(new Set([
          ...session.actions.map(a => a.player_id),
          ...session.surveys.map(s => s.player_id),
        ])).map(id => ({ id, name: id, avatar: '', final_score: 0 }));

    for (const p of players) {
      const survey = surveyByPlayer.get(p.id);
      playerOutcomes.push({
        session: session.filename,
        room: session.start?.room_code || session.filename,
        condition: cond,
        group: session.start?.group_name || '',
        player_id: p.id,
        final_score: typeof p.final_score === 'number' ? p.final_score : null,
        survey: !!survey,
        cta: !!survey?.cta_clicked,
        mean_prediction_error: mean(peByPlayer[p.id] || []),
        mean_response_ms: mean(rtByPlayer[p.id] || []),
        belonging_succeed: survey?.belonging_succeed,
        belonging_fit: survey?.belonging_fit,
        imposter_fear: survey?.imposter_fear,
        identity_threat: survey?.identity_threat,
        retrospective_doubt: survey?.retrospective_doubt,
        ios_overlap: survey?.ios_overlap,
        intent_to_apply: survey?.intent_to_apply,
        age_category: survey?.age_category,
        gender: survey?.gender,
      });
    }
  }

  const scales: ScaleCompare[] = SURVEY_SCALES.map((scale) => {
    const tVals = surveysByCondition.treatment
      .map(s => numeric(s[scale.key]))
      .filter((v): v is number => v !== null);
    const cVals = surveysByCondition.control
      .map(s => numeric(s[scale.key]))
      .filter((v): v is number => v !== null);
    const t = cell(tVals);
    const c = cell(cVals);
    return {
      key: String(scale.key),
      label: scale.label,
      range: scale.range,
      treatment: t,
      control: c,
      mean_diff: t.mean !== null && c.mean !== null ? t.mean - c.mean : null,
      cohens_d: cohensD(tVals, cVals),
      histogram: {
        treatment: hist(tVals, scale.range[0], scale.range[1]),
        control: hist(cVals, scale.range[0], scale.range[1]),
      },
    };
  });

  const gameplayByCondition = (['treatment', 'control'] as const).map((cond) => {
    const acts = actionsByCondition[cond];
    const pe = acts.map(a => a.prediction_error).filter((v): v is number => typeof v === 'number');
    const rt = acts.map(a => a.response_time_ms).filter((v): v is number => typeof v === 'number');
    const pts = acts.map(a => a.points_awarded).filter((v): v is number => typeof v === 'number');
    return {
      condition: cond,
      n_actions: acts.length,
      prediction_error: cell(pe),
      response_time_ms: cell(rt),
      points: cell(pts),
    };
  });

  const hardestQuestions = Object.entries(questionStats)
    .map(([label, v]) => ({
      label,
      n: v.n,
      round_type: v.round_type,
      condition: v.condition,
      mean_prediction_error: mean(v.pe),
    }))
    .filter(q => q.mean_prediction_error !== null && q.n >= 2)
    .sort((a, b) => (b.mean_prediction_error || 0) - (a.mean_prediction_error || 0))
    .slice(0, 12);

  const surveyRate = playersTotal ? surveysTotal / playersTotal : 0;
  const ctaRateAmongSurveys = surveysTotal ? ctaTotal / surveysTotal : 0;

  const surveyCompletionByCondition = (['treatment', 'control'] as const).map((cond) => {
    const rows = playerOutcomes.filter(p => p.condition === cond);
    const surveyed = rows.filter(p => p.survey).length;
    const cta = rows.filter(p => p.cta).length;
    return {
      condition: cond,
      players: rows.length,
      surveys: surveyed,
      survey_rate: rows.length ? surveyed / rows.length : 0,
      cta,
      cta_rate: surveyed ? cta / surveyed : 0,
    };
  });

  return {
    generated_at: new Date().toISOString(),
    session_count: sessions.length,
    sources,
    sessions: {
      total: sessions.length,
      by_condition: byConditionSessions,
      by_group_type: byGroupType,
      by_facilitator: byFacilitator,
      by_day: Object.fromEntries(Object.entries(byDay).sort(([a], [b]) => a.localeCompare(b))),
      players_total: playersTotal,
      surveys_total: surveysTotal,
      cta_total: ctaTotal,
      actions_total: actionsTotal,
      survey_rate: surveyRate,
      cta_rate_among_surveys: ctaRateAmongSurveys,
    },
    rct: {
      note: 'Сравнение treatment (нормализация самозванца) vs control (факты кампуса) по post-game опросу. Cohen’s d: положительный = выше в treatment.',
      survey_completion: surveyCompletionByCondition,
      scales,
    },
    demographics: { age, gender },
    gameplay: {
      by_condition: gameplayByCondition,
      by_round_type: Object.fromEntries(
        Object.entries(roundStats).map(([k, v]) => [
          k,
          {
            n: v.n,
            prediction_error: cell(v.pe),
            response_time_ms: cell(v.rt),
            points: cell(v.pts),
          },
        ]),
      ),
      hardest_questions: hardestQuestions,
    },
    player_outcomes: playerOutcomes,
  };
}

export function toCsv(rows: Array<Record<string, unknown>>): string {
  if (!rows.length) return '';
  const keys = Array.from(new Set(rows.flatMap(r => Object.keys(r))));
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  return [keys.join(','), ...rows.map(r => keys.map(k => esc(r[k])).join(','))].join('\n');
}
