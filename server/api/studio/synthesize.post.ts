import { assertStudioAccess } from '../../utils/studioAccess'
import { storeSynthesizedTake } from '../../utils/studioLibrary'

interface SynthesizeRequestBody {
  slot: string
  text: string
  voiceId?: string
  modelId?: string
  languageCode?: string
  apiKey?: string
  stability?: number
  similarityBoost?: number
}

export default defineEventHandler(async (event) => {
  assertStudioAccess(event)
  const body = (await readBody(event)) as SynthesizeRequestBody | undefined
  if (!body) {
    throw createError({ statusCode: 400, statusMessage: 'Нет данных', data: { message: 'Нет данных' } })
  }

  const slot = String(body.slot || '').trim()
  const text = String(body.text || '').trim()
  if (!slot) {
    throw createError({ statusCode: 400, statusMessage: 'Не указан слот озвучки', data: { message: 'Не указан слот озвучки' } })
  }
  if (!text) {
    throw createError({ statusCode: 400, statusMessage: 'Введи текст для озвучки', data: { message: 'Введи текст для озвучки' } })
  }

  const apiKey = String(body.apiKey || process.env.ELEVENLABS_API_KEY || '').trim()
  if (!apiKey) {
    throw createError({
      statusCode: 400,
      statusMessage: 'ElevenLabs API key не найден',
      data: { message: 'ElevenLabs API key не найден. Укажи его в .env или в форме.' },
    })
  }

  const voiceId = String(body.voiceId || process.env.ELEVENLABS_VOICE_ID || 'I6zym0oQZuboXWV5eRp6').trim()
  const modelId = String(body.modelId || process.env.ELEVENLABS_MODEL_ID || 'eleven_v4').trim()
  const languageCode = String(body.languageCode || 'ru').trim()

  const voiceSettings: Record<string, number> = {}
  if (typeof body.stability === 'number' && Number.isFinite(body.stability)) {
    voiceSettings.stability = Math.max(0, Math.min(1, body.stability))
  } else {
    voiceSettings.stability = 0.5
  }
  if (typeof body.similarityBoost === 'number' && Number.isFinite(body.similarityBoost)) {
    voiceSettings.similarity_boost = Math.max(0, Math.min(1, body.similarityBoost))
  } else {
    voiceSettings.similarity_boost = 0.75
  }

  const payload: Record<string, unknown> = {
    text,
    model_id: modelId,
    language_code: languageCode,
    voice_settings: voiceSettings,
  }

  let response: Response
  try {
    response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify(payload),
    })
  } catch (fetchErr: unknown) {
    const msg = fetchErr instanceof Error ? fetchErr.message : 'Ошибка сети при обращении к ElevenLabs'
    throw createError({ statusCode: 502, statusMessage: msg, data: { message: msg } })
  }

  if (!response.ok) {
    let detail = `ElevenLabs вернул ошибку ${response.status} (${response.statusText})`
    try {
      const errJson = (await response.json()) as { detail?: { message?: string } | string; message?: string }
      if (typeof errJson?.detail === 'string') {
        detail = errJson.detail
      } else if (errJson?.detail?.message) {
        detail = errJson.detail.message
      } else if (errJson?.message) {
        detail = errJson.message
      }
    } catch {
      // Keep default detail
    }
    // Never forward EL 401/403 as research-password failure — studio UI logs out on 401.
    const statusCode = response.status === 401 || response.status === 403 ? 502 : response.status
    if (response.status === 401 || response.status === 403) {
      detail = `ElevenLabs отклонил API-ключ или доступ (${response.status}): ${detail}`
    }
    throw createError({ statusCode, statusMessage: detail, data: { message: detail } })
  }

  const arrayBuffer = await response.arrayBuffer()
  const buffer = Buffer.from(arrayBuffer)
  if (!buffer.length) {
    throw createError({ statusCode: 502, statusMessage: 'Пустой ответ от ElevenLabs', data: { message: 'Пустой ответ от ElevenLabs' } })
  }

  const result = await storeSynthesizedTake(slot, buffer, {
    text,
    voiceId,
    modelId,
  })

  return {
    success: true,
    ...result,
    text,
    voiceId,
    modelId,
  }
})
