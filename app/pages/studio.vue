<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { synthCountBeep } from '~/utils/soundSynthesizer'
import { DEMO_PHRASE, getSlotSuggestions } from '~/utils/studioSuggestions'

definePageMeta({ layout: false, middleware: ['studio-local'] })

interface VariationEntry {
  id: string
  createdAt: string
  durationMs: number
}

interface LegacyLine {
  src: string
  label: string
  enabled: boolean
}

interface SoundSlot {
  id: string
  group: string
  title: string
  hint: string
  maxSeconds: number
  legacy: LegacyLine[]
  variations: VariationEntry[]
  archived: VariationEntry[]
}

type Phase = 'idle' | 'countdown' | 'quiet' | 'recording' | 'uploading' | 'synthesizing' | 'review'

const passwordInput = ref('')
const savedPassword = ref('')
const isAuthenticated = ref(false)
const errorMsg = ref('')
const notice = ref('')
const isLoading = ref(false)
const slots = ref<SoundSlot[]>([])
const cueMs = ref(650)
const selectedId = ref('')
const mics = ref<MediaDeviceInfo[]>([])
const micId = ref('')
const micReady = ref(false)
const micError = ref('')
const level = ref(0)
const phase = ref<Phase>('idle')
const count = ref(3)
const quietProgress = ref(0)
const elapsedMs = ref(0)
const takeId = ref('')
const takeSlot = ref('')
const takeSource = ref<'mic' | 'elevenlabs'>('elevenlabs')
const lastSynthesizedText = ref('')
const warnings = ref<string[]>([])
const cleanMs = ref(0)
const bust = ref(0)
const busy = ref(false)
const historyOpen = ref(false)
const rawMs = ref(0)
const cropStart = ref(0)
const cropEnd = ref(0)
const rawAudio = ref<HTMLAudioElement | null>(null)
let trimDrag: 'start' | 'end' | null = null
let trimMoved = false
let reprocessAgain = false
const rawCanvas = ref<HTMLCanvasElement | null>(null)
const cleanCanvas = ref<HTMLCanvasElement | null>(null)
const cleanAudio = ref<HTMLAudioElement | null>(null)

// ElevenLabs state
const studioMode = ref<'elevenlabs' | 'mic'>('elevenlabs')
const ttsText = ref('')
const ttsVoiceId = ref('I6zym0oQZuboXWV5eRp6')
const ttsModelId = ref('eleven_v4')
const ttsLanguage = ref('ru')
const ttsApiKey = ref('')
const ttsStability = ref(0.5)
const ttsSimilarity = ref(0.75)
const hasEnvApiKey = ref(false)
const showTtsSettings = ref(false)

const options = reactive({
  denoise: true,
  denoiseDb: 12,
  highpass: true,
  presence: false,
  compress: true,
  trim: true,
})

let micStream: MediaStream | null = null
let meterCtx: AudioContext | null = null
let meterAnalyser: AnalyserNode | null = null
let meterRaf = 0
let recorder: MediaRecorder | null = null
let recordChunks: Blob[] = []
let ignoreStop = false
let runToken = 0
let cueTimer = 0
let maxTimer = 0
let tickTimer = 0
let quietTimer = 0

const authHeaders = () => ({ 'x-research-password': savedPassword.value })

const selected = computed(() => slots.value.find((slot) => slot.id === selectedId.value) || null)

const grouped = computed(() => {
  const order: string[] = []
  const map = new Map<string, SoundSlot[]>()
  for (const slot of slots.value) {
    if (!map.has(slot.group)) {
      map.set(slot.group, [])
      order.push(slot.group)
    }
    map.get(slot.group)!.push(slot)
  }
  return order.map((group) => ({ group, items: map.get(group)! }))
})

const locked = computed(() => phase.value === 'countdown' || phase.value === 'quiet' || phase.value === 'recording' || phase.value === 'uploading' || phase.value === 'synthesizing')
const currentSuggestions = computed(() => (selected.value ? getSlotSuggestions(selected.value.id) : []))

function applySuggestion(text: string) {
  ttsText.value = text
  notice.value = ''
}

function insertDemo() {
  ttsText.value = DEMO_PHRASE
  notice.value = ''
}

function resetReview() {
  phase.value = 'idle'
  takeId.value = ''
  takeSlot.value = ''
  warnings.value = []
}
const rawSeconds = computed(() => (rawMs.value > 0 ? rawMs.value / 1000 : 0))
const cropLeftPct = computed(() => (rawSeconds.value > 0 ? (cropStart.value / rawSeconds.value) * 100 : 0))
const cropRightPct = computed(() => (rawSeconds.value > 0 ? (cropEnd.value / rawSeconds.value) * 100 : 100))
const cropCustom = computed(() => rawSeconds.value > 0.2 && (cropStart.value > 0.03 || cropEnd.value < rawSeconds.value - 0.03))
const cropLabel = computed(() => {
  if (rawSeconds.value <= 0) return 'Потяни края, чтобы обрезать'
  if (!cropCustom.value) return `Вся запись · ${rawSeconds.value.toFixed(1)} с`
  const span = Math.max(0, cropEnd.value - cropStart.value)
  return `${cropStart.value.toFixed(1)}–${cropEnd.value.toFixed(1)} с · останется ${span.toFixed(1)} с`
})

const formatMs = (ms: number | null | undefined) => {
  if (!ms) return '—'
  return `${(ms / 1000).toFixed(1)} с`
}

const formatDate = (iso: string) => {
  try {
    return new Date(iso).toLocaleString('ru-RU', {
      day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
    })
  } catch {
    return iso
  }
}

function explain(error: unknown): string {
  const err = error as { data?: { message?: string }; statusCode?: number; statusMessage?: string; message?: string }
  const message = err?.data?.message || err?.statusMessage || err?.message || 'Что-то пошло не так'
  // Only kick to login on our research-auth 401, not on upstream API failures.
  const looksLikePasswordFail =
    err?.statusCode === 401 && /парол|password|доступ/i.test(String(message))
  if (looksLikePasswordFail) {
    isAuthenticated.value = false
    return 'Неверный пароль'
  }
  return message
}

const poolCount = (slot: SoundSlot) => slot.legacy.filter((line) => line.enabled).length + slot.variations.length
const historyCount = (slot: SoundSlot) => slot.legacy.length + slot.variations.length + slot.archived.length

function takePayload() {
  return {
    ...options,
    trim: options.trim && !cropCustom.value,
    trimStart: cropCustom.value ? Number(cropStart.value.toFixed(3)) : 0,
    trimEnd: cropCustom.value ? Number(cropEnd.value.toFixed(3)) : 0,
  }
}

function resetCrop() {
  cropStart.value = 0
  cropEnd.value = 0
  rawMs.value = 0
}

function pointToSeconds(event: PointerEvent) {
  const box = event.currentTarget as HTMLElement
  const rect = box.getBoundingClientRect()
  const ratio = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0
  return Math.min(rawSeconds.value, Math.max(0, ratio * rawSeconds.value))
}

function onTrimDown(event: PointerEvent) {
  if (rawSeconds.value <= 0 || locked.value) return
  const box = event.currentTarget as HTMLElement
  const rect = box.getBoundingClientRect()
  const x = event.clientX - rect.left
  const startX = (cropStart.value / rawSeconds.value) * rect.width
  const endX = (cropEnd.value / rawSeconds.value) * rect.width
  const nearStart = Math.abs(x - startX) <= 18
  const nearEnd = Math.abs(x - endX) <= 18
  if (nearStart && nearEnd) trimDrag = Math.abs(x - startX) <= Math.abs(x - endX) ? 'start' : 'end'
  else if (nearStart) trimDrag = 'start'
  else if (nearEnd) trimDrag = 'end'
  else return
  trimMoved = false
  box.setPointerCapture(event.pointerId)
}

function onTrimMove(event: PointerEvent) {
  if (!trimDrag || rawSeconds.value <= 0) return
  const seconds = pointToSeconds(event)
  const gap = 0.2
  trimMoved = true
  if (trimDrag === 'start') cropStart.value = Math.min(seconds, cropEnd.value - gap)
  else cropEnd.value = Math.max(seconds, cropStart.value + gap)
}

function onTrimUp() {
  const moved = trimMoved
  trimDrag = null
  trimMoved = false
  if (moved) void reprocess()
}

function resetEdges() {
  if (rawSeconds.value <= 0) return
  cropStart.value = 0
  cropEnd.value = rawSeconds.value
  void reprocess()
}

function audioUrl(source: 'active' | 'archived' | 'take', id = '', variant: 'raw' | 'clean' = 'clean') {
  const query = new URLSearchParams({
    password: savedPassword.value,
    slot: source === 'take' ? takeSlot.value : selectedId.value,
    source,
    variant,
    t: String(bust.value),
  })
  if (id) query.set('id', id)
  return `/api/studio/audio?${query}`
}

async function fetchSlots() {
  isLoading.value = true
  errorMsg.value = ''
  try {
    const res = await $fetch<{
      success: boolean
      cueMs: number
      slots: SoundSlot[]
      elevenlabs?: {
        hasKey: boolean
        defaultVoiceId: string
        defaultModelId: string
        defaultLanguage: string
      }
    }>('/api/studio/slots', {
      headers: authHeaders(),
    })
    slots.value = res.slots || []
    cueMs.value = res.cueMs || 650
    if (res.elevenlabs) {
      hasEnvApiKey.value = Boolean(res.elevenlabs.hasKey)
      if (res.elevenlabs.defaultVoiceId) ttsVoiceId.value = res.elevenlabs.defaultVoiceId
      if (res.elevenlabs.defaultModelId) ttsModelId.value = res.elevenlabs.defaultModelId
      if (res.elevenlabs.defaultLanguage) ttsLanguage.value = res.elevenlabs.defaultLanguage
    }
    if (!selectedId.value || !slots.value.some((slot) => slot.id === selectedId.value)) {
      selectedId.value = slots.value[0]?.id || ''
    }
    if (selectedId.value && !ttsText.value) {
      const suggestions = getSlotSuggestions(selectedId.value)
      if (suggestions.length > 0) {
        ttsText.value = suggestions[0]
      }
    }
    isAuthenticated.value = true
  } catch (error) {
    errorMsg.value = explain(error)
  } finally {
    isLoading.value = false
  }
}

async function submitPassword() {
  savedPassword.value = passwordInput.value
  await fetchSlots()
  if (isAuthenticated.value && typeof sessionStorage !== 'undefined') {
    sessionStorage.setItem('hse_research_pwd', savedPassword.value)
  }
}

function logout() {
  isAuthenticated.value = false
  savedPassword.value = ''
  passwordInput.value = ''
  sessionStorage.removeItem('hse_research_pwd')
  stopMic()
}

function selectSlot(id: string) {
  if (locked.value) return
  if (phase.value === 'review' && takeId.value && takeSlot.value !== id) {
    const ok = window.confirm('Несохранённый дубль пропадёт из студии. Переключить звук?')
    if (!ok) return
    phase.value = 'idle'
    takeId.value = ''
  }
  if (selectedId.value !== id) historyOpen.value = false
  selectedId.value = id
  notice.value = ''
  errorMsg.value = ''
  const suggestions = getSlotSuggestions(id)
  if (suggestions.length > 0) {
    ttsText.value = suggestions[0]
  }
}

function silencePlayers() {
  document.querySelectorAll('audio').forEach((node) => {
    const audio = node as HTMLAudioElement
    audio.pause()
    try { audio.currentTime = 0 } catch { /* not ready */ }
  })
}

function stopMeter() {
  if (meterRaf) cancelAnimationFrame(meterRaf)
  meterRaf = 0
  meterAnalyser = null
  if (meterCtx) void meterCtx.close().catch(() => {})
  meterCtx = null
}

function stopMic() {
  abortTake(false)
  micStream?.getTracks().forEach((track) => track.stop())
  micStream = null
  micReady.value = false
  level.value = 0
  stopMeter()
}

function watchLevel() {
  const analyser = meterAnalyser
  if (!analyser) return
  const data = new Uint8Array(analyser.fftSize)
  const loop = () => {
    if (!meterAnalyser) return
    meterAnalyser.getByteTimeDomainData(data)
    let sum = 0
    for (const value of data) {
      const sample = (value - 128) / 128
      sum += sample * sample
    }
    level.value = Math.min(1, Math.sqrt(sum / data.length) * 4.2)
    meterRaf = requestAnimationFrame(loop)
  }
  loop()
}

async function openMic(deviceId = micId.value) {
  micError.value = ''
  stopMic()
  try {
    const audio: MediaTrackConstraints = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    }
    if (deviceId) audio.deviceId = { exact: deviceId }
    micStream = await navigator.mediaDevices.getUserMedia({ audio })
    const devices = await navigator.mediaDevices.enumerateDevices()
    mics.value = devices.filter((device) => device.kind === 'audioinput')
    const current = micStream.getAudioTracks()[0]?.getSettings().deviceId || ''
    micId.value = current || mics.value[0]?.deviceId || ''
    meterCtx = new AudioContext()
    if (meterCtx.state === 'suspended') await meterCtx.resume()
    const source = meterCtx.createMediaStreamSource(micStream)
    meterAnalyser = meterCtx.createAnalyser()
    meterAnalyser.fftSize = 1024
    source.connect(meterAnalyser)
    micReady.value = true
    watchLevel()
  } catch (error) {
    const name = (error as { name?: string })?.name
    if (name === 'NotAllowedError') micError.value = 'Браузер не дал доступ к микрофону.'
    else if (name === 'NotFoundError') micError.value = 'Микрофон не найден.'
    else micError.value = 'Не удалось открыть микрофон.'
    stopMic()
  }
}

function clearTimers() {
  if (cueTimer) clearTimeout(cueTimer)
  if (maxTimer) clearTimeout(maxTimer)
  if (tickTimer) clearInterval(tickTimer)
  if (quietTimer) clearInterval(quietTimer)
  cueTimer = 0
  maxTimer = 0
  tickTimer = 0
  quietTimer = 0
}

function abortTake(backToIdle = true) {
  runToken += 1
  clearTimers()
  if (recorder && recorder.state !== 'inactive') {
    ignoreStop = true
    recorder.stop()
  }
  recorder = null
  recordChunks = []
  if (!backToIdle) return
  phase.value = takeId.value ? 'review' : 'idle'
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function beginCountdown() {
  if (!selected.value) return
  if (!micStream) {
    errorMsg.value = 'Сначала включи микрофон.'
    return
  }
  errorMsg.value = ''
  notice.value = ''
  silencePlayers()
  const token = ++runToken
  phase.value = 'countdown'
  for (const step of [3, 2, 1]) {
    count.value = step
    synthCountBeep(false, 0.16)
    await wait(1000)
    if (token !== runToken) return
  }
  synthCountBeep(true, 0.2)
  await wait(380)
  if (token !== runToken) return
  startRecorder(token)
}

function startRecorder(token: number) {
  if (!micStream || token !== runToken) return
  recordChunks = []
  ignoreStop = false
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((type) => MediaRecorder.isTypeSupported(type)) || ''
  try {
    recorder = new MediaRecorder(micStream, mime ? { mimeType: mime, audioBitsPerSecond: 128000 } : undefined)
  } catch {
    phase.value = 'idle'
    errorMsg.value = 'Этот браузер не смог начать запись.'
    return
  }
  recorder.ondataavailable = (event) => {
    if (event.data.size) recordChunks.push(event.data)
  }
  recorder.onstop = () => {
    const blob = new Blob(recordChunks, { type: recorder?.mimeType || mime || 'audio/webm' })
    recordChunks = []
    recorder = null
    if (ignoreStop) {
      ignoreStop = false
      return
    }
    void uploadTake(blob)
  }
  recorder.start(200)
  phase.value = 'quiet'
  quietProgress.value = 0
  const started = performance.now()
  quietTimer = window.setInterval(() => {
    quietProgress.value = Math.min(100, ((performance.now() - started) / cueMs.value) * 100)
  }, 40)
  cueTimer = window.setTimeout(() => {
    if (token !== runToken) return
    if (quietTimer) clearInterval(quietTimer)
    quietProgress.value = 100
    phase.value = 'recording'
    elapsedMs.value = 0
    const recordStarted = performance.now()
    tickTimer = window.setInterval(() => {
      elapsedMs.value = performance.now() - recordStarted
    }, 80)
    maxTimer = window.setTimeout(() => {
      if (token === runToken) stopRecording()
    }, (selected.value?.maxSeconds || 6) * 1000)
  }, cueMs.value)
}

function stopRecording() {
  if (phase.value === 'quiet' || phase.value === 'countdown') {
    abortTake()
    return
  }
  if (phase.value !== 'recording') return
  const tooShort = elapsedMs.value < 120
  clearTimers()
  if (tooShort) {
    ignoreStop = true
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    phase.value = takeId.value ? 'review' : 'idle'
    errorMsg.value = 'Слишком коротко. Дождись красной надписи и тогда издавай звук.'
    return
  }
  phase.value = 'uploading'
  if (recorder && recorder.state !== 'inactive') recorder.stop()
  else phase.value = 'idle'
}

async function uploadTake(blob: Blob) {
  if (!selected.value) return
  phase.value = 'uploading'
  takeSource.value = 'mic'
  try {
    const form = new FormData()
    form.set('slot', selected.value.id)
    form.set('file', blob, blob.type.includes('mp4') ? 'take.m4a' : 'take.webm')
    resetCrop()
    form.set('options', JSON.stringify(takePayload()))
    const result = await $fetch<{ takeId: string; durationMs: number; rawDurationMs?: number; warnings?: string[] }>('/api/studio/take', {
      method: 'POST',
      body: form,
      headers: authHeaders(),
    })
    takeId.value = result.takeId
    takeSlot.value = selected.value.id
    warnings.value = result.warnings || []
    cleanMs.value = result.durationMs
    rawMs.value = result.rawDurationMs || 0
    cropStart.value = 0
    cropEnd.value = rawMs.value > 0 ? rawMs.value / 1000 : 0
    bust.value += 1
    phase.value = 'review'
  } catch (error) {
    phase.value = 'idle'
    errorMsg.value = explain(error)
  }
}

async function synthesizeTake() {
  if (!selected.value || !ttsText.value.trim() || locked.value) return
  errorMsg.value = ''
  notice.value = ''
  silencePlayers()
  phase.value = 'synthesizing'
  takeSource.value = 'elevenlabs'
  try {
    const result = await $fetch<{
      success: boolean
      takeId: string
      durationMs: number
      rawDurationMs?: number
      warnings?: string[]
      text?: string
    }>('/api/studio/synthesize', {
      method: 'POST',
      headers: authHeaders(),
      body: {
        slot: selected.value.id,
        text: ttsText.value.trim(),
        voiceId: ttsVoiceId.value || undefined,
        modelId: ttsModelId.value || undefined,
        languageCode: ttsLanguage.value || undefined,
        apiKey: ttsApiKey.value || undefined,
        stability: ttsStability.value,
        similarityBoost: ttsSimilarity.value,
      },
    })
    takeId.value = result.takeId
    takeSlot.value = selected.value.id
    warnings.value = result.warnings || []
    cleanMs.value = result.durationMs
    rawMs.value = result.rawDurationMs || result.durationMs || 0
    cropStart.value = 0
    cropEnd.value = rawMs.value > 0 ? rawMs.value / 1000 : 0
    lastSynthesizedText.value = ttsText.value.trim()
    bust.value += 1
    phase.value = 'review'
    notice.value = 'Фраза успешно озвучена через Eleven v4! Послушай качество ниже и добавь в игру.'
  } catch (error) {
    phase.value = 'idle'
    errorMsg.value = explain(error)
  }
}

async function reprocess() {
  if (!takeId.value || !takeSlot.value) return
  if (busy.value) {
    reprocessAgain = true
    return
  }
  busy.value = true
  errorMsg.value = ''
  try {
    const result = await $fetch<{ durationMs: number; warnings?: string[] }>('/api/studio/process', {
      method: 'POST',
      headers: authHeaders(),
      body: { slot: takeSlot.value, takeId: takeId.value, options: takePayload() },
    })
    warnings.value = result.warnings || []
    cleanMs.value = result.durationMs
    bust.value += 1
    await nextTick()
    void paintWave(audioUrl('take', takeId.value, 'clean'), cleanCanvas.value)
    void cleanAudio.value?.play().catch(() => {})
  } catch (error) {
    errorMsg.value = explain(error)
  } finally {
    busy.value = false
    if (reprocessAgain) {
      reprocessAgain = false
      void reprocess()
    }
  }
}

async function saveCurrent() {
  if (!takeId.value || !takeSlot.value) return
  busy.value = true
  errorMsg.value = ''
  try {
    await $fetch('/api/studio/save', {
      method: 'POST',
      headers: authHeaders(),
      body: { slot: takeSlot.value, takeId: takeId.value },
    })
    const slotId = takeSlot.value
    takeId.value = ''
    phase.value = 'idle'
    notice.value = 'Вариант добавлен. Игра берёт его наравне с остальными включёнными.'
    bust.value += 1
    await fetchSlots()
    selectedId.value = slotId
  } catch (error) {
    errorMsg.value = explain(error)
  } finally {
    busy.value = false
  }
}

async function restore(versionId: string) {
  if (!selected.value) return
  busy.value = true
  errorMsg.value = ''
  try {
    await $fetch('/api/studio/restore', {
      method: 'POST',
      headers: authHeaders(),
      body: { slot: selected.value.id, versionId },
    })
    notice.value = 'Вариант снова в игре, вместе с остальными.'
    bust.value += 1
    await fetchSlots()
  } catch (error) {
    errorMsg.value = explain(error)
  } finally {
    busy.value = false
  }
}

async function parkVariation(versionId: string) {
  if (!selected.value) return
  busy.value = true
  errorMsg.value = ''
  try {
    await $fetch('/api/studio/remove', {
      method: 'POST',
      headers: authHeaders(),
      body: { slot: selected.value.id, versionId },
    })
    notice.value = 'Убрал из игры. Можно вернуть из архива.'
    bust.value += 1
    await fetchSlots()
  } catch (error) {
    errorMsg.value = explain(error)
  } finally {
    busy.value = false
  }
}

async function deleteTake(versionId: string) {
  if (!selected.value) return
  if (!window.confirm('Удалить эту запись? Вернуть её будет нельзя.')) return
  busy.value = true
  errorMsg.value = ''
  try {
    await $fetch('/api/studio/remove', {
      method: 'POST',
      headers: authHeaders(),
      body: { slot: selected.value.id, versionId, purge: true },
    })
    notice.value = 'Запись удалена.'
    bust.value += 1
    await fetchSlots()
  } catch (error) {
    errorMsg.value = explain(error)
  } finally {
    busy.value = false
  }
}

async function deleteLegacy(line: LegacyLine) {
  if (!selected.value || !line.enabled) return
  if (!window.confirm('Убрать эту запись из игры? Файл проекта останется, но ведущий её больше не скажет.')) return
  await toggleLegacy(line)
}

async function toggleLegacy(line: LegacyLine) {
  if (!selected.value) return
  busy.value = true
  errorMsg.value = ''
  try {
    await $fetch('/api/studio/remove', {
      method: 'POST',
      headers: authHeaders(),
      body: { slot: selected.value.id, legacy: line.src, enabled: !line.enabled },
    })
    bust.value += 1
    await fetchSlots()
  } catch (error) {
    errorMsg.value = explain(error)
  } finally {
    busy.value = false
  }
}

async function paintWave(url: string, canvas: HTMLCanvasElement | null): Promise<number> {
  if (!canvas) return 0
  try {
    const response = await fetch(url)
    if (!response.ok) return 0
    const bytes = await response.arrayBuffer()
    const ctx = new AudioContext()
    try {
      const audio = await ctx.decodeAudioData(bytes.slice(0))
      const data = audio.getChannelData(0)
      const duration = audio.duration || 0
      const width = Math.max(1, Math.floor(canvas.clientWidth * window.devicePixelRatio))
      const height = Math.max(1, Math.floor((canvas.clientHeight || 64) * window.devicePixelRatio))
      canvas.width = width
      canvas.height = height
      const pen = canvas.getContext('2d')
      if (!pen) return 0
      pen.clearRect(0, 0, width, height)
      pen.strokeStyle = '#facc15'
      pen.lineWidth = Math.max(1, window.devicePixelRatio)
      pen.beginPath()
      const step = Math.max(1, Math.floor(data.length / width))
      for (let x = 0; x < width; x++) {
        let min = 1
        let max = -1
        const start = x * step
        for (let i = 0; i < step; i++) {
          const value = data[start + i] || 0
          if (value < min) min = value
          if (value > max) max = value
        }
        pen.moveTo(x + 0.5, ((1 - max) * height) / 2)
        pen.lineTo(x + 0.5, ((1 - min) * height) / 2)
      }
      pen.stroke()
      return duration
    } finally {
      await ctx.close()
    }
  } catch {
    // Waveform is optional.
  }
  return 0
}

function onKey(event: KeyboardEvent) {
  if (event.code !== 'Space') return
  const target = event.target as HTMLElement | null
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return
  if (phase.value === 'recording') {
    event.preventDefault()
    stopRecording()
  }
}

watch(phase, async (value) => {
  if (value !== 'review' || !takeId.value) return
  await nextTick()
  const seconds = await paintWave(audioUrl('take', takeId.value, 'raw'), rawCanvas.value)
  if (seconds > 0) {
    rawMs.value = Math.round(seconds * 1000)
    cropStart.value = 0
    cropEnd.value = seconds
  }
  void paintWave(audioUrl('take', takeId.value, 'clean'), cleanCanvas.value)
  void cleanAudio.value?.play().catch(() => {})
})

watch(options, () => {
  if (typeof sessionStorage === 'undefined') return
  sessionStorage.setItem('hse_studio_fx', JSON.stringify(options))
}, { deep: true })

onMounted(() => {
  window.addEventListener('keydown', onKey)
  try {
    const savedFx = sessionStorage.getItem('hse_studio_fx')
    if (savedFx) Object.assign(options, JSON.parse(savedFx))
  } catch { /* keep defaults */ }
  const cached = sessionStorage.getItem('hse_research_pwd')
  if (cached) {
    passwordInput.value = cached
    savedPassword.value = cached
    void fetchSlots()
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  stopMic()
})
</script>

<template>
  <div class="min-h-screen text-white font-sans bg-[#0a0515] p-4 sm:p-6 md:p-8">
    <div class="max-w-6xl mx-auto">
      <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-6 border-b border-white/10 mb-6">
        <div class="flex items-center gap-3">
          <NuxtLink to="/" class="hover:opacity-80 transition-opacity">
            <img src="~/assets/images/logo.png" alt="ВШЭшпионаж" class="h-10 sm:h-12 w-auto object-contain" />
          </NuxtLink>
          <div>
            <h1 class="text-xl sm:text-2xl font-black">Студия ведущего</h1>
            <p class="text-xs sm:text-sm text-purple-300">Реплики ведущего. Все включённые варианты играют в игре.</p>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <NuxtLink to="/admin" class="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-xs font-bold">Админка</NuxtLink>
          <NuxtLink to="/" class="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-xs font-bold">В игру</NuxtLink>
        </div>
      </div>

      <div v-if="!isAuthenticated" class="max-w-md mx-auto my-16">
        <div class="game-card p-6 sm:p-8 text-center border-2 border-purple-500/40">
          <div class="w-16 h-16 rounded-2xl bg-yellow-400/20 border-2 border-yellow-400/50 flex items-center justify-center text-3xl mx-auto mb-4">🎙️</div>
          <h2 class="text-2xl font-black mb-2">Вход в студию</h2>
          <p class="text-sm text-purple-200 mb-6">Тот же пароль, что у админки исследования.</p>
          <form class="space-y-4" @submit.prevent="submitPassword">
            <input
              v-model="passwordInput"
              type="password"
              placeholder="Пароль доступа"
              class="w-full px-4 py-3 rounded-xl bg-black/40 border-2 border-white/20 text-white font-mono text-center text-lg focus:border-yellow-400 focus:outline-none"
              autofocus
            />
            <div v-if="errorMsg" class="text-sm font-bold text-red-300 bg-red-500/15 py-2 px-3 rounded-lg">{{ errorMsg }}</div>
            <button type="submit" :disabled="isLoading" class="w-full py-3 rounded-xl bg-yellow-400 text-black font-black text-base disabled:opacity-60">
              {{ isLoading ? 'Проверка...' : 'Открыть студию' }}
            </button>
          </form>
        </div>
      </div>

      <div v-else class="grid lg:grid-cols-[280px_minmax(0,1fr)] gap-4">
        <aside class="space-y-4 max-h-[82vh] overflow-y-auto pr-1">
          <div v-for="group in grouped" :key="group.group" class="space-y-2">
            <div class="text-[11px] font-black uppercase tracking-wider text-white/40 px-1">{{ group.group }}</div>
            <button
              v-for="slot in group.items"
              :key="slot.id"
              type="button"
              class="w-full text-left px-3 py-2.5 rounded-xl border transition-colors disabled:opacity-50"
              :class="slot.id === selectedId ? 'bg-yellow-400 text-black border-yellow-300' : 'bg-white/5 border-white/10 hover:bg-white/10'"
              :disabled="locked"
              @click="selectSlot(slot.id)"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-sm">{{ slot.title }}</span>
                <span class="text-[10px] font-black uppercase" :class="slot.id === selectedId ? 'text-black/60' : 'text-white/40'">
                  {{ poolCount(slot) }}
                </span>
              </div>
            </button>
          </div>
          <button type="button" class="text-xs font-bold text-red-300 px-1" @click="logout">Выйти</button>
        </aside>

        <section v-if="selected" class="space-y-4">
          <div class="game-card border border-white/10 p-4 sm:p-5">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 class="text-2xl font-black">{{ selected.title }}</h2>
                <p class="text-sm text-purple-200 mt-1">{{ selected.hint }}</p>
              </div>
              <div class="flex items-center gap-2">
                <div class="text-xs font-bold text-white/50">до {{ selected.maxSeconds }} с</div>
                <button
                  type="button"
                  class="px-3 py-1.5 rounded-lg text-xs font-black"
                  :class="historyOpen ? 'bg-yellow-400 text-black' : 'bg-white/10 hover:bg-white/20'"
                  @click="historyOpen = !historyOpen"
                >
                  История · {{ historyCount(selected) }}
                </button>
              </div>
            </div>

            <div v-if="historyOpen" class="mt-4 space-y-2 p-3 rounded-xl bg-black/40 border border-white/10">
              <div class="text-xs font-black uppercase tracking-wide text-white/50">Все записи этой реплики</div>
              <div v-for="line in selected.legacy" :key="`h-${line.src}`" class="p-3 rounded-xl bg-black/30 border border-white/10">
                <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div class="text-xs text-white/60">Уже было · {{ line.label }} · {{ line.enabled ? 'в игре' : 'выключена' }}</div>
                  <button type="button" class="px-2.5 py-1 rounded-lg bg-red-500/80 text-xs font-black disabled:opacity-40" :disabled="busy || locked || !line.enabled" @click="deleteLegacy(line)">Удалить</button>
                </div>
                <audio :key="`h-${line.src}-${bust}`" :src="line.src.startsWith('/') ? line.src : `/audio/voice/${line.src}`" controls class="w-full" />
              </div>
              <div v-for="entry in selected.variations" :key="`h-${entry.id}`" class="p-3 rounded-xl bg-black/30 border border-yellow-400/30">
                <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div class="text-xs text-yellow-100/80">В игре · {{ formatDate(entry.createdAt) }} · {{ formatMs(entry.durationMs) }}</div>
                  <button type="button" class="px-2.5 py-1 rounded-lg bg-red-500/80 text-xs font-black disabled:opacity-40" :disabled="busy || locked" @click="deleteTake(entry.id)">Удалить</button>
                </div>
                <audio :key="`hv-${entry.id}-${bust}`" :src="audioUrl('active', entry.id)" controls class="w-full" />
              </div>
              <div v-for="entry in selected.archived" :key="`ha-${entry.id}`" class="p-3 rounded-xl bg-white/5 border border-white/10">
                <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div class="text-xs text-white/60">Не в игре · {{ formatDate(entry.createdAt) }} · {{ formatMs(entry.durationMs) }}</div>
                  <div class="flex gap-2">
                    <button type="button" class="px-2.5 py-1 rounded-lg bg-yellow-400 text-black text-xs font-black disabled:opacity-50" :disabled="busy || locked" @click="restore(entry.id)">Вернуть</button>
                    <button type="button" class="px-2.5 py-1 rounded-lg bg-red-500/80 text-xs font-black disabled:opacity-40" :disabled="busy || locked" @click="deleteTake(entry.id)">Удалить</button>
                  </div>
                </div>
                <audio :key="`ha-${entry.id}-${bust}`" :src="audioUrl('archived', entry.id)" controls class="w-full" />
              </div>
              <p v-if="!historyCount(selected)" class="text-sm text-white/40">Записей пока нет.</p>
            </div>

            <div class="mt-4 space-y-2">
              <div class="text-xs font-black uppercase tracking-wide text-white/50">В игре · {{ poolCount(selected) }}</div>
              <p class="text-xs text-white/45">Игра случайно берёт любой включённый вариант. Новые записи добавляются, старые не затираются.</p>
              <div v-for="line in selected.legacy" :key="line.src" class="p-3 rounded-xl bg-black/30 border border-white/10">
                <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div class="text-xs text-white/60">Уже было · {{ line.label }}</div>
                  <div class="flex gap-2">
                    <button type="button" class="px-2.5 py-1 rounded-lg text-xs font-black disabled:opacity-50" :class="line.enabled ? 'bg-yellow-400 text-black' : 'bg-white/10'" :disabled="busy || locked" @click="toggleLegacy(line)">
                      {{ line.enabled ? 'В игре' : 'Выключен' }}
                    </button>
                    <button type="button" class="px-2.5 py-1 rounded-lg bg-red-500/80 text-xs font-black disabled:opacity-40" :disabled="busy || locked || !line.enabled" @click="deleteLegacy(line)">Удалить</button>
                  </div>
                </div>
                <audio :key="`${line.src}-${bust}`" :src="line.src.startsWith('/') ? line.src : `/audio/voice/${line.src}`" controls class="w-full" />
              </div>
              <div v-for="entry in selected.variations" :key="entry.id" class="p-3 rounded-xl bg-black/30 border border-yellow-400/30">
                <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div class="text-xs text-yellow-100/80">Новый · {{ formatDate(entry.createdAt) }} · {{ formatMs(entry.durationMs) }}</div>
                  <div class="flex gap-2">
                    <button type="button" class="px-2.5 py-1 rounded-lg bg-white/10 text-xs font-bold disabled:opacity-50" :disabled="busy || locked" @click="parkVariation(entry.id)">Убрать</button>
                    <button type="button" class="px-2.5 py-1 rounded-lg bg-red-500/80 text-xs font-black disabled:opacity-40" :disabled="busy || locked" @click="deleteTake(entry.id)">Удалить</button>
                  </div>
                </div>
                <audio :key="`${entry.id}-${bust}`" :src="audioUrl('active', entry.id)" controls class="w-full" />
              </div>
              <p v-if="!selected.legacy.length && !selected.variations.length" class="text-sm text-white/40">Пока нечего играть.</p>
            </div>

          </div>

          <div class="game-card border border-white/10 p-4 sm:p-5 space-y-4">
            <!-- Mode Switcher Tabs -->
            <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
              <div class="flex gap-2 p-1 bg-black/40 rounded-xl border border-white/10">
                <button
                  type="button"
                  class="px-4 py-2 rounded-lg text-xs sm:text-sm font-black transition-colors flex items-center gap-2"
                  :class="studioMode === 'elevenlabs' ? 'bg-yellow-400 text-black' : 'text-white/70 hover:text-white'"
                  :disabled="locked"
                  @click="studioMode = 'elevenlabs'"
                >
                  <span>⚡</span> Озвучка ElevenLabs (v4)
                </button>
                <button
                  type="button"
                  class="px-4 py-2 rounded-lg text-xs sm:text-sm font-black transition-colors flex items-center gap-2"
                  :class="studioMode === 'mic' ? 'bg-yellow-400 text-black' : 'text-white/70 hover:text-white'"
                  :disabled="locked"
                  @click="studioMode = 'mic'"
                >
                  <span>🎙️</span> Запись с микрофона
                </button>
              </div>

              <div v-if="studioMode === 'elevenlabs'" class="flex items-center gap-2">
                <span class="text-xs px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 font-mono font-bold border border-emerald-500/30 flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  Eleven v4 · RU
                </span>
                <button
                  type="button"
                  class="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold text-white/80"
                  @click="showTtsSettings = !showTtsSettings"
                >
                  ⚙️ {{ showTtsSettings ? 'Скрыть параметры' : 'Параметры голоса' }}
                </button>
              </div>
            </div>

            <!-- ElevenLabs Mode -->
            <div v-if="studioMode === 'elevenlabs'" class="space-y-4">
              <div>
                <h3 class="text-lg font-black flex items-center gap-2">
                  <span>⚡</span> Генерация реплики
                </h3>
                <p class="text-sm text-purple-200 mt-0.5">
                  Введи фразу или выбери готовый вариант. Генерируй по одной записи — слушай качество, если нравится — добавляй в игру.
                </p>
              </div>

              <!-- Suggested Phrases Chips -->
              <div v-if="currentSuggestions.length" class="space-y-1.5">
                <div class="text-xs font-bold uppercase tracking-wider text-white/50 flex items-center justify-between">
                  <span>Подсказки для слота «{{ selected.title }}»:</span>
                  <button
                    type="button"
                    class="text-yellow-300 hover:underline text-[11px] font-bold"
                    @click="insertDemo"
                  >
                    + демо-фраза
                  </button>
                </div>
                <div class="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pr-1">
                  <button
                    v-for="(suggestion, sIdx) in currentSuggestions"
                    :key="sIdx"
                    type="button"
                    class="text-left text-xs px-3 py-1.5 rounded-lg bg-white/5 hover:bg-yellow-400/20 hover:border-yellow-400/40 border border-white/10 text-white/90 transition-colors"
                    :disabled="locked"
                    @click="applySuggestion(suggestion)"
                  >
                    «{{ suggestion }}»
                  </button>
                </div>
              </div>

              <!-- Textarea -->
              <div class="space-y-1.5">
                <div class="flex items-center justify-between text-xs text-white/50 px-1">
                  <label for="tts-input" class="font-bold text-white/80">Текст реплики ведущего:</label>
                  <span>{{ ttsText.length }} симв.</span>
                </div>
                <textarea
                  id="tts-input"
                  v-model="ttsText"
                  rows="3"
                  placeholder="Введи текст фразы ведущего..."
                  class="w-full px-4 py-3 rounded-xl bg-black/40 border-2 border-white/20 text-white text-base focus:border-yellow-400 focus:outline-none resize-y placeholder-white/30"
                  :disabled="locked"
                />
              </div>

              <!-- Advanced Settings Drawer -->
              <div v-if="showTtsSettings" class="p-3.5 rounded-xl bg-black/40 border border-white/15 space-y-3 text-xs">
                <div class="font-bold text-white/80 uppercase tracking-wider text-[11px]">Параметры ElevenLabs</div>
                <div class="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label class="block text-white/60 mb-1 font-bold">Voice ID</label>
                    <input
                      v-model="ttsVoiceId"
                      type="text"
                      placeholder="I6zym0oQZuboXWV5eRp6"
                      class="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/20 font-mono text-white text-xs"
                      :disabled="locked"
                    />
                  </div>
                  <div>
                    <label class="block text-white/60 mb-1 font-bold">Модель</label>
                    <select
                      v-model="ttsModelId"
                      class="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/20 text-white text-xs"
                      :disabled="locked"
                    >
                      <option value="eleven_v4">Eleven v4 (быстрая и живая, рекомендуется)</option>
                      <option value="eleven_multilingual_v2">Eleven Multilingual v2</option>
                      <option value="eleven_turbo_v2_5">Eleven Turbo v2.5</option>
                    </select>
                  </div>
                  <div>
                    <label class="block text-white/60 mb-1 font-bold">Язык</label>
                    <input
                      v-model="ttsLanguage"
                      type="text"
                      placeholder="ru"
                      class="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/20 font-mono text-white text-xs"
                      :disabled="locked"
                    />
                  </div>
                  <div>
                    <label class="block text-white/60 mb-1 font-bold">API Key (из .env по умолчанию)</label>
                    <input
                      v-model="ttsApiKey"
                      type="password"
                      :placeholder="hasEnvApiKey ? 'Используется ключ из .env' : 'sk_...'"
                      class="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/20 font-mono text-white text-xs"
                      :disabled="locked"
                    />
                  </div>
                </div>
                <div class="grid sm:grid-cols-2 gap-3 pt-1">
                  <label class="flex items-center gap-3 bg-black/30 px-3 py-2 rounded-lg">
                    <span class="text-white/70 shrink-0 font-bold">Stability:</span>
                    <input v-model.number="ttsStability" type="range" min="0" max="1" step="0.05" class="w-full accent-yellow-400" :disabled="locked" />
                    <span class="font-mono w-10 text-right">{{ ttsStability }}</span>
                  </label>
                  <label class="flex items-center gap-3 bg-black/30 px-3 py-2 rounded-lg">
                    <span class="text-white/70 shrink-0 font-bold">Similarity:</span>
                    <input v-model.number="ttsSimilarity" type="range" min="0" max="1" step="0.05" class="w-full accent-yellow-400" :disabled="locked" />
                    <span class="font-mono w-10 text-right">{{ ttsSimilarity }}</span>
                  </label>
                </div>
              </div>

              <!-- Generating Indicator -->
              <div v-if="phase === 'synthesizing'" class="py-4 text-center space-y-2">
                <div class="inline-flex items-center gap-3 px-5 py-3 rounded-2xl bg-yellow-400/20 border border-yellow-400/50 text-yellow-300 font-bold">
                  <span class="w-4 h-4 rounded-full border-2 border-yellow-400 border-t-transparent animate-spin" />
                  Генерирую озвучку через Eleven v4...
                </div>
              </div>

              <!-- Main Action Buttons -->
              <div v-else class="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  class="px-5 py-3 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-black font-black disabled:opacity-40 flex items-center gap-2 transition-all shadow-lg shadow-yellow-400/20"
                  :disabled="!ttsText.trim() || locked || busy"
                  @click="synthesizeTake"
                >
                  <span>⚡</span>
                  Озвучить фразу (Eleven v4)
                </button>

                <button
                  type="button"
                  class="px-4 py-3 rounded-xl bg-white/10 hover:bg-white/20 font-bold text-sm text-white/80"
                  :disabled="locked"
                  @click="insertDemo"
                >
                  ✨ Вставить демо-фразу
                </button>

                <button
                  v-if="ttsText"
                  type="button"
                  class="px-3 py-3 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-white/50 hover:text-white"
                  :disabled="locked"
                  @click="ttsText = ''"
                >
                  Очистить
                </button>
              </div>
            </div>

            <!-- Mic Mode Content -->
            <div v-else-if="studioMode === 'mic'" class="space-y-4">
              <div>
                <h3 class="text-lg font-black">Запись с микрофона</h3>
                <p class="text-sm text-purple-200 mt-1">
                  Таймер 3…2…1, потом короткая тишина (с неё снимается шум комнаты), потом красная надпись — и можно звук.
                </p>
              </div>

              <div class="flex flex-col sm:flex-row gap-3">
                <button type="button" class="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-sm font-bold" :disabled="locked" @click="openMic(micId)">
                  {{ micReady ? 'Обновить микрофон' : 'Включить микрофон' }}
                </button>
                <select
                  v-model="micId"
                  class="flex-1 px-3 py-2 rounded-xl bg-black/40 border border-white/15 text-sm disabled:opacity-50"
                  :disabled="!mics.length || locked"
                  @change="openMic(micId)"
                >
                  <option v-if="!mics.length" value="">Сначала разреши доступ</option>
                  <option v-for="(mic, index) in mics" :key="mic.deviceId" :value="mic.deviceId">
                    {{ mic.label || `Микрофон ${index + 1}` }}
                  </option>
                </select>
              </div>
              <p v-if="micError" class="text-sm font-bold text-red-300">{{ micError }}</p>

              <div class="h-3 rounded-full bg-black/40 overflow-hidden border border-white/10">
                <div class="h-full bg-emerald-400 transition-[width] duration-75" :style="{ width: `${Math.round(level * 100)}%` }" />
              </div>

              <div class="grid sm:grid-cols-2 gap-2 text-sm">
                <label class="flex items-center gap-2 px-3 py-2 rounded-xl bg-black/30">
                  <input v-model="options.denoise" type="checkbox" class="accent-yellow-400" :disabled="locked" />
                  Убрать фоновый шум
                </label>
                <label class="flex items-center gap-3 px-3 py-2 rounded-xl bg-black/30">
                  <span class="text-white/70 shrink-0">Сила</span>
                  <input v-model.number="options.denoiseDb" type="range" min="4" max="24" step="1" class="w-full accent-yellow-400" :disabled="locked || !options.denoise" />
                  <span class="w-8 text-right font-mono text-xs">{{ options.denoiseDb }}</span>
                </label>
                <label class="flex items-center gap-2 px-3 py-2 rounded-xl bg-black/30">
                  <input v-model="options.highpass" type="checkbox" class="accent-yellow-400" :disabled="locked" />
                  Срезать гул снизу
                </label>
                <label class="flex items-center gap-2 px-3 py-2 rounded-xl bg-black/30">
                  <input v-model="options.presence" type="checkbox" class="accent-yellow-400" :disabled="locked" />
                  Сделать яснее
                </label>
                <label class="flex items-center gap-2 px-3 py-2 rounded-xl bg-black/30">
                  <input v-model="options.compress" type="checkbox" class="accent-yellow-400" :disabled="locked" />
                  Выровнять удары
                </label>
                <label class="flex items-center gap-2 px-3 py-2 rounded-xl bg-black/30">
                  <input v-model="options.trim" type="checkbox" class="accent-yellow-400" :disabled="locked" />
                  Срезать тишину только в начале и в конце
                </label>
                <p class="sm:col-span-2 text-xs text-white/50 px-1">Громкость выравнивается сама, к одному уровню речи.</p>
              </div>

              <div v-if="phase === 'countdown'" class="py-6 text-center">
                <div class="text-8xl font-black text-yellow-300 leading-none">{{ count }}</div>
                <button type="button" class="mt-4 text-sm font-bold text-white/60" @click="abortTake()">Отмена</button>
              </div>

              <div v-else-if="phase === 'quiet'" class="py-4">
                <div class="text-2xl font-black text-sky-200">Тишина</div>
                <p class="text-sm text-white/60 mt-1">Не издавай звук — снимаю шум комнаты.</p>
                <div class="mt-3 h-2 rounded-full bg-white/10 overflow-hidden">
                  <div class="h-full bg-sky-300" :style="{ width: `${quietProgress}%` }" />
                </div>
                <button type="button" class="mt-3 text-sm font-bold text-white/60" @click="abortTake()">Отмена</button>
              </div>

              <div v-else-if="phase === 'recording'" class="py-4">
                <div class="flex items-center gap-3">
                  <span class="rec-dot w-3 h-3 rounded-full bg-red-500" />
                  <div class="text-3xl font-black text-red-300">Запись</div>
                </div>
                <p class="text-sm text-white/60 mt-1">{{ (elapsedMs / 1000).toFixed(1) }} / {{ selected.maxSeconds }} с · пробел останавливает</p>
                <div class="mt-4 flex gap-2">
                  <button type="button" class="px-5 py-3 rounded-xl bg-red-500 text-white font-black" @click="stopRecording">Стоп</button>
                  <button type="button" class="px-4 py-3 rounded-xl bg-white/10 font-bold" @click="abortTake()">Отменить</button>
                </div>
              </div>

              <div v-else-if="phase === 'uploading'" class="py-6 text-lg font-black text-yellow-200">Обрабатываю…</div>

              <div v-else class="flex flex-wrap gap-2">
                <button type="button" class="px-5 py-3 rounded-xl bg-red-500 hover:bg-red-400 text-white font-black disabled:opacity-40" :disabled="!micReady" @click="beginCountdown">
                  Запись · 3 2 1
                </button>
              </div>
            </div>

            <!-- Review Section (common to both ElevenLabs and Mic) -->
            <div v-if="phase === 'review'" class="space-y-3 pt-3 border-t border-white/10">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-black uppercase tracking-wider text-yellow-300 flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full bg-yellow-400" />
                  {{ takeSource === 'elevenlabs' ? 'Проверка сгенерированного дубля' : 'Проверка записи' }}
                </span>
                <span class="text-xs font-bold text-white/60">
                  {{ formatMs(cleanMs) }}
                </span>
              </div>

              <div v-if="takeSource === 'elevenlabs' && lastSynthesizedText" class="p-3 rounded-xl bg-black/40 border border-yellow-400/30 text-xs space-y-1">
                <div class="text-[10px] uppercase font-bold text-yellow-400/70 tracking-wider">Озвученный текст:</div>
                <div class="text-white text-sm font-medium">«{{ lastSynthesizedText }}»</div>
              </div>

              <div class="grid md:grid-cols-2 gap-3">
                <div class="p-3 rounded-xl bg-black/30">
                  <div class="flex items-center justify-between gap-2 mb-2">
                    <div class="text-xs font-black uppercase text-white/50">Исходная волна</div>
                    <div class="flex items-center gap-2">
                      <button v-if="cropCustom" type="button" class="text-[11px] font-bold text-white/50 hover:text-white" :disabled="busy" @click="resetEdges">На всю</button>
                      <div class="text-[11px] font-bold text-yellow-200/80">{{ cropLabel }}</div>
                    </div>
                  </div>
                  <div
                    class="relative h-20 mb-2 touch-none select-none"
                    @pointerdown="onTrimDown"
                    @pointermove="onTrimMove"
                    @pointerup="onTrimUp"
                    @pointercancel="onTrimUp"
                  >
                    <canvas ref="rawCanvas" class="absolute inset-0 w-full h-full pointer-events-none" />
                    <div class="absolute inset-y-0 left-0 bg-black/70 pointer-events-none" :style="{ width: `${cropLeftPct}%` }" />
                    <div class="absolute inset-y-0 right-0 bg-black/70 pointer-events-none" :style="{ width: `${100 - cropRightPct}%` }" />
                    <div
                      class="absolute inset-y-0 border-y-2 border-yellow-400 pointer-events-none"
                      :style="{ left: `${cropLeftPct}%`, width: `${Math.max(0, cropRightPct - cropLeftPct)}%` }"
                    />
                    <div class="trim-handle" :style="{ left: `${cropLeftPct}%` }" />
                    <div class="trim-handle" :style="{ left: `${cropRightPct}%` }" />
                  </div>
                  <p class="text-[11px] text-white/45 mb-2">Потяни жёлтые края, чтобы укоротить или подрезать паузу.</p>
                  <audio ref="rawAudio" :key="`raw-${takeId}-${bust}`" :src="audioUrl('take', takeId, 'raw')" controls class="w-full" />
                </div>

                <div class="p-3 rounded-xl bg-black/30 border border-yellow-400/30">
                  <div class="text-xs font-black uppercase text-yellow-200/80 mb-2">Слушать результат · {{ formatMs(cleanMs) }}</div>
                  <canvas ref="cleanCanvas" class="w-full h-16 mb-2" />
                  <audio ref="cleanAudio" :key="`clean-${takeId}-${bust}`" :src="audioUrl('take', takeId, 'clean')" controls class="w-full" />
                </div>
              </div>

              <p v-for="warning in warnings" :key="warning" class="text-xs text-amber-200">{{ warning }}</p>

              <div class="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  class="px-5 py-3 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-black font-black disabled:opacity-50 transition-all shadow-lg shadow-yellow-400/20"
                  :disabled="busy"
                  @click="saveCurrent"
                >
                  ✓ Добавить вариант в игру
                </button>

                <button
                  v-if="cropCustom"
                  type="button"
                  class="px-4 py-3 rounded-xl bg-white/10 hover:bg-white/20 font-bold disabled:opacity-50"
                  :disabled="busy"
                  @click="reprocess"
                >
                  Применить обрезку
                </button>

                <button
                  v-if="takeSource === 'elevenlabs'"
                  type="button"
                  class="px-4 py-3 rounded-xl bg-white/10 hover:bg-white/20 font-bold disabled:opacity-50 text-white/90"
                  :disabled="busy"
                  @click="resetReview"
                >
                  Изменить текст / сгенерировать заново
                </button>

                <button
                  v-else
                  type="button"
                  class="px-4 py-3 rounded-xl bg-red-500/80 font-black disabled:opacity-50"
                  :disabled="busy || !micReady"
                  @click="beginCountdown"
                >
                  Ещё раз · 3 2 1
                </button>
              </div>
              <p class="text-xs text-white/45">
                Каждый добавленный вариант становится равноправным в пуле этой реплики. Ведущий в игре будет случайно выбирать между ними.
              </p>
            </div>

            <div v-if="errorMsg" class="text-sm font-bold text-red-300 bg-red-500/15 py-2 px-3 rounded-lg">{{ errorMsg }}</div>
            <div v-if="notice" class="text-sm font-bold text-emerald-200 bg-emerald-500/15 py-2 px-3 rounded-lg">{{ notice }}</div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.game-card {
  background: linear-gradient(180deg, #1a1040 0%, #0d0a20 100%);
  border-radius: 1.5rem;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
}
.trim-handle {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 12px;
  margin-left: -6px;
  border-radius: 4px;
  background: #facc15;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45);
  pointer-events: none;
}
.trim-handle::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 2px;
  height: 16px;
  transform: translate(-50%, -50%);
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.45);
}
.rec-dot {
  animation: rec-pulse 1s ease-in-out infinite;
}
@keyframes rec-pulse {
  50% { opacity: 0.35; }
}
audio {
  height: 36px;
}
</style>
