export const RESEARCH_PASSWORD = process.env.RESEARCH_PASSWORD || '2147109437287';

export function assertResearchAccess(event: Parameters<typeof getHeader>[0]) {
  const query = getQuery(event);
  const password = String(query.password || getHeader(event, 'x-research-password') || '');
  if (password !== RESEARCH_PASSWORD) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Неверный пароль доступа',
    });
  }
}
