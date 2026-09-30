import { assertStudioAccess } from '../../utils/studioAccess'
import { restoreVersion } from '../../utils/studioLibrary'

export default defineEventHandler(async (event) => {
  assertStudioAccess(event)
  const body = await readBody(event)
  await restoreVersion(String(body?.slot || ''), String(body?.versionId || ''))
  return { success: true }
})
