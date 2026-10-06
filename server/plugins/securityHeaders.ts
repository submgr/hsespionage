import { applySecurityHeaders } from '../utils/securityHeaders'

export default defineNitroPlugin((nitroApp) => {
  // Early path for normal API/pages; routeRules also set the same headers.
  nitroApp.hooks.hook('request', (event) => {
    applySecurityHeaders(event)
  })
  // Cover Nuxt SSR render path where headers may be finalized later.
  nitroApp.hooks.hook('render:response', (_response, { event }) => {
    applySecurityHeaders(event)
  })
})
