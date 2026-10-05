import { assertStudioAccess } from '../../utils/studioAccess'
import { listSlots } from '../../utils/studioLibrary'

export default defineEventHandler(async (event) => {
  assertStudioAccess(event)
  const listed = await listSlots()
  return {
    success: true,
    ...listed,
    elevenlabs: {
      hasKey: Boolean(process.env.ELEVENLABS_API_KEY),
      defaultVoiceId: process.env.ELEVENLABS_VOICE_ID || 'I6zym0oQZuboXWV5eRp6',
      defaultModelId: process.env.ELEVENLABS_MODEL_ID || 'eleven_v4',
      defaultLanguage: 'ru',
    },
  }
})
