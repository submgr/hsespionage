import { assertStudioAccess } from '../../utils/studioAccess'
import { saveTake } from '../../utils/studioLibrary'

export default defineEventHandler(async (event) => {
  assertStudioAccess(event)
  const body = await readBody(event)
  await saveTake(String(body?.slot || ''), String(body?.takeId || ''))
  return { success: true }
})
