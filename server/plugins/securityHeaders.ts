import { SECURITY_HEADERS } from '../utils/securityHeaders'

function applySecurityHeaders(event: Parameters<typeof setHeader>[0]) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    setHeader(event, name, value)
  }
}

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('beforeResponse', (event) => {
    applySecurityHeaders(event)
  })
  nitroApp.hooks.hook('render:response', (_response, { event }) => {
    applySecurityHeaders(event)
  })
  nitroApp.hooks.hook('error', (_error, { event }) => {
    if (event) applySecurityHeaders(event)
  })
})
