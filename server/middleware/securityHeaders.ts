import { applySecurityHeaders } from '../utils/securityHeaders'

export default defineEventHandler((event) => {
  applySecurityHeaders(event)
})
