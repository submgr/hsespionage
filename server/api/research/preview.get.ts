import { assertResearchAccess } from '../../utils/researchAuth';
import { fileInfoFromSession, getParsedResearchFile } from '../../utils/s3Service';

export default defineEventHandler(async (event) => {
  assertResearchAccess(event);
  const filename = String(getQuery(event).file || '');
  if (!filename) {
    throw createError({ statusCode: 400, statusMessage: 'Параметр file обязателен' });
  }

  const session = await getParsedResearchFile(filename);
  if (!session) {
    throw createError({ statusCode: 404, statusMessage: 'Файл не найден' });
  }

  return {
    success: true,
    file: fileInfoFromSession(session),
    start: session.start || null,
    end: session.end || null,
    actions: session.actions,
    surveys: session.surveys,
    records: session.records,
    parse_errors: session.parse_errors,
    raw: session.raw,
  };
});
