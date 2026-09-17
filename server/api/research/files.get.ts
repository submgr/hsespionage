import { listResearchFiles } from '../../utils/s3Service';

export default defineEventHandler(async (event) => {
  const query = getQuery(event);
  const password = query.password || getHeader(event, 'x-research-password');

  if (password !== 'hse225') {
    throw createError({
      statusCode: 401,
      statusMessage: 'Неверный пароль доступа',
    });
  }

  const files = await listResearchFiles();
  return {
    success: true,
    count: files.length,
    files,
  };
});
