import { createReadStream, existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { sendStream, setHeader } from 'h3'
import { assertStudioAccess } from '../../utils/studioAccess'
import { audioPath } from '../../utils/studioLibrary'

export default defineEventHandler(async (event) => {
  assertStudioAccess(event)
  const query = getQuery(event)
  const slot = String(query.slot || '')
  const source = String(query.source || 'current')
  const id = String(query.id || '')
  const variant = String(query.variant || 'clean')
  const path = await audioPath(slot, source, id, variant)
  if (!existsSync(path)) {
    throw createError({ statusCode: 404, statusMessage: 'Файл не найден', data: { message: 'Файл не найден' } })
  }
  const info = await stat(path)
  setHeader(event, 'content-type', path.endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav')
  setHeader(event, 'content-length', info.size)
  setHeader(event, 'cache-control', 'no-store')
  return sendStream(event, createReadStream(path))
})
