import { assertResearchAccess } from '../../utils/researchAuth';
import { computeResearchAnalytics } from '../../utils/researchAnalytics';
import { getAllParsedSessions } from '../../utils/s3Service';

export default defineEventHandler(async (event) => {
  assertResearchAccess(event);
  const sessions = await getAllParsedSessions();
  const analytics = computeResearchAnalytics(sessions);
  return { success: true, analytics };
});
