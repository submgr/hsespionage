import { createError, getRequestHeader } from 'h3'
import { assertResearchAccess } from './researchAuth'

function isLoopbackAddress(ip: string): boolean {
  const normalized = ip.trim().replace(/^::ffff:/, '')
  return normalized === '127.0.0.1' || normalized === '::1' || normalized === 'localhost'
}

function lastForwardedIp(value: string): string {
  const parts = value.split(',').map((part) => part.trim()).filter(Boolean)
  return parts[parts.length - 1] || ''
}

export function isLocalStudioRequest(remoteAddress: string, forwardedHeader: string): boolean {
  const peerIsLocal = !remoteAddress || isLoopbackAddress(remoteAddress)
  if (!peerIsLocal) return false
  const forwarded = lastForwardedIp(forwardedHeader)
  if (!forwarded) return true
  return isLoopbackAddress(forwarded)
}

export function assertStudioAccess(event: Parameters<typeof getRequestHeader>[0]) {
  const nodeEvent = event as Parameters<typeof getRequestHeader>[0] & {
    node?: { req?: { socket?: { remoteAddress?: string } } }
  }
  const remoteAddress = String(nodeEvent.node?.req?.socket?.remoteAddress || '')
  const forwarded = String(getRequestHeader(event, 'x-forwarded-for') || getRequestHeader(event, 'x-real-ip') || '')

  if (!isLocalStudioRequest(remoteAddress, forwarded)) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Not found',
    })
  }

  assertResearchAccess(event)
}
