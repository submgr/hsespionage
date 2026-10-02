import { assertResearchAccess } from '../../utils/researchAuth'

export default defineEventHandler((event) => {
  assertResearchAccess(event)
  return { success: true }
})
