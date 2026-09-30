import { createError, getRequestHeader } from 'h3'
import { assertResearchAccess } from './researchAuth'

function requestHostName(event: Parameters<typeof getRequestHeader>[0]): string {
  const host = String(getRequestHeader(event, 'host') || '')
  if (host.startsWith('[')) {
    const end = host.indexOf(']')
    return end > 1 ? host.slice(1, end) : host
  }
  return host.split(':')[0]
}

export function assertStudioAccess(event: Parameters<typeof getRequestHeader>[0]) {
  const name = requestHostName(event)
  if (name !== 'localhost' && name !== '127.0.0.1' && name !== '::1') {
    throw createError({
      statusCode: 404,
      statusMessage: 'Not found',
      data: { message: 'Студия открывается только на localhost' },
    })
  }
  assertResearchAccess(event)
}
