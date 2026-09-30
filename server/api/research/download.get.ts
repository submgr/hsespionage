import { assertResearchAccess } from '../../utils/researchAuth';
import { getResearchFileContent } from '../../utils/s3Service';

export default defineEventHandler(async (event) => {
  assertResearchAccess(event);
  const query = getQuery(event);
  const filename = String(query.file || '');

  if (!filename) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Параметр file обязателен',
    });
  }

  const res = await getResearchFileContent(filename);
  if (!res) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Файл не найден ни в локальном бэкапе, ни в S3 хранилище',
    });
  }

  setResponseHeaders(event, {
    'Content-Type': res.contentType,
    'Content-Disposition': `attachment; filename="${encodeURIComponent(filename)}"`,
    'Content-Length': String(res.content.length),
  });

  return res.content;
});
