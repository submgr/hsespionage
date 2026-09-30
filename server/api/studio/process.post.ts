import { assertStudioAccess } from '../../utils/studioAccess'
import { parseOptions, reprocessTake } from '../../utils/studioLibrary'

export default defineEventHandler(async (event) => {
  assertStudioAccess(event)
  const body = await readBody(event)
  const result = await reprocessTake(String(body?.slot || ''), String(body?.takeId || ''), parseOptions(body?.options))
  return { success: true, ...result }
})
