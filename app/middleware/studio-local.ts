import { getRequestHeader } from 'h3'

function isLoopbackAddress(ip: string): boolean {
  const normalized = ip.trim().replace(/^::ffff:/i, '')
  return normalized === '127.0.0.1' || normalized === '::1' || normalized === 'localhost'
}

function lastForwardedIp(value: string): string {
  const parts = value.split(',').map((part) => part.trim()).filter(Boolean)
  return parts[parts.length - 1] || ''
}

function isLocalStudioRequest(remoteAddress: string, forwardedHeader: string): boolean {
  const peerIsLocal = !remoteAddress || isLoopbackAddress(remoteAddress)
  if (!peerIsLocal) return false
  const forwarded = lastForwardedIp(forwardedHeader)
  if (!forwarded) return true
  return isLoopbackAddress(forwarded)
}

export default defineNuxtRouteMiddleware((to) => {
  if (to.path !== '/studio') return

  if (import.meta.server) {
    const event = useRequestEvent()
    if (!event) return abortNavigation({ statusCode: 404, statusMessage: 'Not found' })
    const remoteAddress = String(event.node?.req?.socket?.remoteAddress || '')
    const forwarded = String(
      getRequestHeader(event, 'x-forwarded-for') || getRequestHeader(event, 'x-real-ip') || '',
    )
    if (!isLocalStudioRequest(remoteAddress, forwarded)) {
      return abortNavigation({ statusCode: 404, statusMessage: 'Not found' })
    }
    return
  }

  if (!isLoopbackAddress(window.location.hostname)) {
    return abortNavigation({ statusCode: 404, statusMessage: 'Not found' })
  }
})
