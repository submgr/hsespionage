import { assertStudioAccess } from '../../utils/studioAccess'
import { listSlots } from '../../utils/studioLibrary'

export default defineEventHandler(async (event) => {
  assertStudioAccess(event)
  const listed = await listSlots()
  return { success: true, ...listed }
})
