import { getResearchFileContent } from '../../utils/s3Service';

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const password = query.password || getHeader(event, 'x-research-password');
  const filename = String(query.file || '');

  if (password !== 'hse225') {
    throw createError({
      statusCode: 401,
      statusMessage: 'Неверный пароль доступа',
    });
  }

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
