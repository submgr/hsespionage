export default defineNuxtRouteMiddleware((to) => {
  if (to.path !== '/studio') return
  const host = import.meta.server
    ? String(useRequestHeader('host') || '')
    : window.location.host
  const name = host.startsWith('[')
    ? host.slice(1, host.indexOf(']'))
    : host.split(':')[0]
  if (name === 'localhost' || name === '127.0.0.1' || name === '::1') return
  return abortNavigation({ statusCode: 404, statusMessage: 'Not found' })
})
