import { assertResearchAccess } from '../../utils/researchAuth';
import { computeResearchAnalytics, toCsv } from '../../utils/researchAnalytics';
import { getAllParsedSessions } from '../../utils/s3Service';

export default defineEventHandler(async (event) => {
  assertResearchAccess(event);
  const kind = String(getQuery(event).kind || 'players');
  const sessions = await getAllParsedSessions();
  const analytics = computeResearchAnalytics(sessions);

  let rows: Array<Record<string, unknown>> = [];
  if (kind === 'sessions') {
    rows = sessions.map(s => ({
      filename: s.filename,
      source: s.source,
      room_code: s.start?.room_code,
      condition: s.start?.condition,
      group_name: s.start?.group_name,
      group_type: s.start?.group_type,
      facilitator: s.start?.facilitator,
      started_at: s.start?.started_at,
      finished_at: s.end?.finished_at,
      total_players: s.start?.total_players,
      surveys: s.surveys.length,
      actions: s.actions.length,
      cta: s.end?.cta_clicks_count ?? s.surveys.filter(x => x.cta_clicked).length,
    }));
  } else if (kind === 'surveys') {
    rows = sessions.flatMap(s => s.surveys.map(sv => ({
      filename: s.filename,
      room_code: s.start?.room_code,
      condition: s.start?.condition,
      group_name: s.start?.group_name,
      group_type: s.start?.group_type,
      ...sv,
    })));
  } else if (kind === 'actions') {
    rows = sessions.flatMap(s => s.actions.map(a => ({
      filename: s.filename,
      room_code: s.start?.room_code,
      condition: s.start?.condition,
      group_name: s.start?.group_name,
      ...a,
      correct_answer: JSON.stringify(a.correct_answer ?? ''),
      player_guess: JSON.stringify(a.player_guess ?? ''),
    })));
  } else {
    rows = analytics.player_outcomes as unknown as Array<Record<string, unknown>>;
  }

  const csv = toCsv(rows);
  const name = `hse_research_${kind}_${new Date().toISOString().slice(0, 10)}.csv`;
  setResponseHeaders(event, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${name}"`,
  });
  return csv;
});
