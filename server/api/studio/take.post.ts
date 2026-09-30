import { assertStudioAccess } from '../../utils/studioAccess'
import { parseOptions, storeTake } from '../../utils/studioLibrary'

function extensionFor(mime: string, filename: string): string {
  const name = filename.toLowerCase()
  if (mime.includes('wav') || name.endsWith('.wav')) return '.wav'
  if (mime.includes('mp4') || name.endsWith('.m4a') || name.endsWith('.mp4')) return '.m4a'
  if (mime.includes('ogg') || name.endsWith('.ogg')) return '.ogg'
  if (mime.includes('mpeg') || name.endsWith('.mp3')) return '.mp3'
  return '.webm'
}

export default defineEventHandler(async (event) => {
  assertStudioAccess(event)
  const declared = Number(getRequestHeader(event, 'content-length') || 0)
  if (declared > 32 * 1024 * 1024) {
    throw createError({ statusCode: 413, statusMessage: 'Запись больше 32 МБ', data: { message: 'Запись больше 32 МБ' } })
  }
  const parts = await readMultipartFormData(event)
  if (!parts?.length) {
    throw createError({ statusCode: 400, statusMessage: 'Нет записи', data: { message: 'Нет записи' } })
  }
  const slot = parts.find((part) => part.name === 'slot')?.data?.toString('utf8') || ''
  const optionsRaw = parts.find((part) => part.name === 'options')?.data?.toString('utf8') || '{}'
  const file = parts.find((part) => part.name === 'file')
  if (!file?.data?.byteLength) {
    throw createError({ statusCode: 400, statusMessage: 'Файл записи пустой', data: { message: 'Файл записи пустой' } })
  }
  let options: ReturnType<typeof parseOptions>
  try {
    options = parseOptions(JSON.parse(optionsRaw))
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Настройки обработки сломаны', data: { message: 'Настройки обработки сломаны' } })
  }
  const saved = await storeTake(slot, file.data, extensionFor(file.type || '', file.filename || ''), options)
  return { success: true, ...saved }
})
