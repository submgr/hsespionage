import { assertStudioAccess } from '../../utils/studioAccess'
import { deleteVersion, parkVariation, setLegacyEnabled } from '../../utils/studioLibrary'

export default defineEventHandler(async (event) => {
  assertStudioAccess(event)
  const body = await readBody(event)
  const slot = String(body?.slot || '')
  if (typeof body?.legacy === 'string') {
    await setLegacyEnabled(slot, body.legacy, body.enabled !== false)
    return { success: true }
  }
  const versionId = String(body?.versionId || '')
  if (body?.purge) {
    await deleteVersion(slot, versionId)
    return { success: true }
  }
  await parkVariation(slot, versionId)
  return { success: true }
})
