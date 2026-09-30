import { assertResearchAccess } from '../../utils/researchAuth';
import { fileInfoFromSession, getAllParsedSessions, listResearchFiles } from '../../utils/s3Service';

export default defineEventHandler(async (event) => {
  assertResearchAccess(event);
  const query = getQuery(event);
  const hydrate = String(query.hydrate || '0') === '1';

  if (!hydrate) {
    const files = await listResearchFiles();
    return { success: true, count: files.length, files };
  }

  const sessions = await getAllParsedSessions();
  const files = sessions.map(fileInfoFromSession);
  return {
    success: true,
    count: files.length,
    files,
  };
});
