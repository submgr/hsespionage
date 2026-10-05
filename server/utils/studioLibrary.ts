import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import net from 'node:net'
import { createError } from 'h3'
import { join, resolve, sep } from 'node:path'

const ROOT = resolve(process.cwd(), 'admin')
const LIBRARY = join(ROOT, 'library')
const CATALOG_PATH = join(ROOT, 'catalog.json')
const MANIFEST_PATH = join(LIBRARY, 'manifest.json')
const SCRIPT_PATH = join(ROOT, 'process_audio.py')
const PUBLIC_VOICE = resolve(process.cwd(), 'public/audio/voice/studio')
const PUBLIC_MANIFEST = join(PUBLIC_VOICE, 'manifest.json')
export const STUDIO_PORT = 47632
const MAX_UPLOAD = 32 * 1024 * 1024
const MAX_ACTIVE = 40

export interface LegacyLine {
  src: string
  label: string
}

export interface SoundSlot {
  id: string
  group: string
  title: string
  hint: string
  maxSeconds: number
  legacy: LegacyLine[]
}

export interface ProcessOptions {
  denoise: boolean
  denoiseDb: number
  highpass: boolean
  presence: boolean
  compress: boolean
  trim: boolean
  trimStart: number
  trimEnd: number
  normalize: boolean
}

export interface VariationEntry {
  id: string
  createdAt: string
  durationMs: number
}

interface ScenarioState {
  active: VariationEntry[]
  archived: VariationEntry[]
  disabledLegacy: string[]
}

interface LibraryManifest {
  scenarios: Record<string, ScenarioState>
}

interface CatalogFile {
  cueMs?: number
  noiseSec?: number
  headSec?: number
  slots: SoundSlot[]
}

export interface ListedLegacy extends LegacyLine {
  enabled: boolean
}

export interface ListedSlot extends SoundSlot {
  legacy: ListedLegacy[]
  variations: VariationEntry[]
  archived: VariationEntry[]
}

function fail(statusCode: number, message: string): never {
  throw createError({ statusCode, statusMessage: message, data: { message } })
}

function bin(name: string): string {
  const folders = [...(process.env.PATH || '').split(':'), '/opt/homebrew/bin', '/usr/local/bin']
  for (const folder of folders) {
    if (!folder) continue
    const full = join(folder, name)
    if (existsSync(full)) return full
  }
  return name
}

function assertToken(value: string, pattern: RegExp, message: string): string {
  if (!pattern.test(value)) fail(400, message)
  return value
}

function slotDir(slot: string): string {
  return join(LIBRARY, 'slots', slot)
}

function inboxDir(slot: string): string {
  return join(slotDir(slot), 'inbox')
}

function activeFile(slot: string, id: string): string {
  return join(slotDir(slot), 'active', `${id}.mp3`)
}

function archivedFile(slot: string, id: string): string {
  return join(slotDir(slot), 'archived', `${id}.mp3`)
}

function publicFile(slot: string, id: string): string {
  return join(PUBLIC_VOICE, slot, `${id}.mp3`)
}

function insideLibrary(path: string): string {
  const resolved = resolve(path)
  const root = resolve(LIBRARY)
  if (resolved !== root && !resolved.startsWith(root + sep)) fail(400, 'Некорректный путь')
  return resolved
}

async function readCatalog(): Promise<CatalogFile> {
  const raw = await readFile(CATALOG_PATH, 'utf8')
  const data = JSON.parse(raw) as CatalogFile
  if (!data || !Array.isArray(data.slots)) fail(500, 'Сломан admin/catalog.json')
  return data
}

export async function captureTiming(): Promise<{ cueMs: number; noiseSec: number; headSec: number }> {
  const catalog = await readCatalog()
  return {
    cueMs: catalog.cueMs ?? 650,
    noiseSec: catalog.noiseSec ?? 0.35,
    headSec: catalog.headSec ?? 0.5,
  }
}

async function knownSlot(slot: string): Promise<SoundSlot> {
  assertToken(slot, /^[a-z0-9_]+$/, 'Неизвестная реплика')
  const catalog = await readCatalog()
  const found = catalog.slots.find((item) => item.id === slot)
  if (!found) fail(404, 'Такой реплики нет в каталоге')
  return found
}

async function readManifest(): Promise<LibraryManifest> {
  try {
    const raw = await readFile(MANIFEST_PATH, 'utf8')
    const data = JSON.parse(raw) as LibraryManifest
    if (!data.scenarios || typeof data.scenarios !== 'object') return { scenarios: {} }
    return data
  } catch (error: unknown) {
    const code = (error as { code?: string })?.code
    if (code === 'ENOENT') return { scenarios: {} }
    fail(500, 'Не читается admin/library/manifest.json')
  }
}

async function writeManifest(manifest: LibraryManifest): Promise<void> {
  await mkdir(LIBRARY, { recursive: true })
  await writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
}

function ensureState(manifest: LibraryManifest, slot: string): ScenarioState {
  if (!manifest.scenarios[slot]) {
    manifest.scenarios[slot] = { active: [], archived: [], disabledLegacy: [] }
  }
  const state = manifest.scenarios[slot]
  if (!Array.isArray(state.active)) state.active = []
  if (!Array.isArray(state.archived)) state.archived = []
  if (!Array.isArray(state.disabledLegacy)) state.disabledLegacy = []
  return state
}

function parseProcessorOutput(out: string, err: string): { durationMs: number; warnings: string[] } {
  const line = out.trim().split('\n').filter(Boolean).pop() || ''
  let parsed: { ok?: boolean; error?: string; durationMs?: number; warnings?: string[] }
  try {
    parsed = JSON.parse(line)
  } catch {
    throw new Error(err.trim() || out.trim() || 'Обработчик звука ничего не вернул')
  }
  if (!parsed.ok) throw new Error(parsed.error || err.trim() || 'Не удалось обработать звук')
  return {
    durationMs: parsed.durationMs || 0,
    warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
  }
}

function runViaDaemon(args: string[]): Promise<{ durationMs: number; warnings: string[] }> {
  return new Promise((resolveRun, reject) => {
    const socket = net.connect(STUDIO_PORT, '127.0.0.1')
    let buf = ''
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new Error('Обработка заняла слишком много времени'))
    }, 90_000)
    const failConn = () => {
      clearTimeout(timer)
      reject(new Error('studio-daemon-down'))
    }
    socket.on('error', failConn)
    socket.on('connect', () => {
      socket.write(`${JSON.stringify({ args })}\n`)
    })
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8')
      if (!buf.includes('\n')) return
      clearTimeout(timer)
      socket.end()
      try {
        resolveRun(parseProcessorOutput(buf, ''))
      } catch (error) {
        reject(error)
      }
    })
  })
}

function runViaSpawn(args: string[]): Promise<{ durationMs: number; warnings: string[] }> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(bin('python3'), ['-u', SCRIPT_PATH, ...args], { cwd: process.cwd() })
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error('Обработка заняла слишком много времени'))
    }, 90_000)
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { err += chunk })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', () => {
      clearTimeout(timer)
      try {
        resolveRun(parseProcessorOutput(out, err))
      } catch (error) {
        reject(error)
      }
    })
  })
}

async function runPython(args: string[]): Promise<{ durationMs: number; warnings: string[] }> {
  try {
    return await runViaDaemon(args)
  } catch (error) {
    if (error instanceof Error && error.message === 'studio-daemon-down') return runViaSpawn(args)
    throw error
  }
}

export function parseOptions(input: unknown): ProcessOptions {
  const src = input && typeof input === 'object' ? input as Record<string, unknown> : {}
  const db = Number(src.denoiseDb)
  return {
    denoise: src.denoise !== false,
    denoiseDb: Number.isFinite(db) ? Math.min(30, Math.max(0, db)) : 12,
    highpass: src.highpass !== false,
    presence: src.presence === true,
    compress: src.compress !== false,
    trim: src.trim !== false,
    trimStart: finiteSeconds(src.trimStart),
    trimEnd: finiteSeconds(src.trimEnd),
    normalize: true,
  }
}

function finiteSeconds(value: unknown): number {
  const seconds = Number(value)
  if (!Number.isFinite(seconds) || seconds <= 0) return 0
  return Math.min(600, seconds)
}

function pythonArgs(src: string, dst: string, options: ProcessOptions | null, timing: { noiseSec: number; headSec: number }, dry: boolean): string[] {
  const args = [src, dst, '--head', String(timing.headSec), '--noise', String(timing.noiseSec)]
  if (dry || !options) {
    args.push('--dry')
    return args
  }
  if (options.denoise && options.denoiseDb > 0) args.push('--denoise-db', String(options.denoiseDb))
  if (options.highpass) args.push('--highpass')
  if (options.presence) args.push('--presence')
  if (options.compress) args.push('--compress')
  const manualCrop = options.trimEnd > options.trimStart + 0.05
  if (options.trim && !manualCrop) args.push('--trim')
  if (manualCrop) args.push('--crop-start', options.trimStart.toFixed(3), '--crop-end', options.trimEnd.toFixed(3))
  args.push('--normalize')
  return args
}

export async function listSlots(): Promise<{ cueMs: number; slots: ListedSlot[] }> {
  const catalog = await readCatalog()
  const manifest = await readManifest()
  const slots: ListedSlot[] = []
  for (const slot of catalog.slots) {
    const state = manifest.scenarios[slot.id]
    const disabled = new Set(state?.disabledLegacy || [])
    const variations = (state?.active || []).filter((entry) => existsSync(activeFile(slot.id, entry.id)))
    const archived = (state?.archived || []).filter((entry) => existsSync(archivedFile(slot.id, entry.id)))
    slots.push({
      ...slot,
      legacy: (slot.legacy || []).map((line) => ({ ...line, enabled: !disabled.has(line.src) })),
      variations,
      archived,
    })
  }
  return { cueMs: catalog.cueMs ?? 650, slots }
}

export async function audioPath(slot: string, source: string, id = '', variant = 'clean'): Promise<string> {
  await knownSlot(slot)
  if (source === 'active') {
    const versionId = assertToken(id, /^v_[a-z0-9]+$/, 'Некорректный вариант')
    return insideLibrary(activeFile(slot, versionId))
  }
  if (source === 'archived') {
    const versionId = assertToken(id, /^v_[a-z0-9]+$/, 'Некорректный вариант')
    return insideLibrary(archivedFile(slot, versionId))
  }
  if (source === 'take') {
    const takeId = assertToken(id, /^t_[a-z0-9]+$/, 'Некорректный дубль')
    const name = variant === 'raw' ? `${takeId}.raw.mp3` : `${takeId}.clean.mp3`
    return insideLibrary(join(inboxDir(slot), name))
  }
  fail(400, 'Неизвестный источник звука')
}

async function clearInbox(slot: string): Promise<void> {
  const dir = inboxDir(slot)
  if (!existsSync(dir)) return
  const files = await readdir(dir)
  await Promise.all(files.map((file) => unlink(join(dir, file)).catch(() => {})))
}

export async function storeTake(slot: string, bytes: Buffer, ext: string, options: ProcessOptions): Promise<{ takeId: string; durationMs: number; rawDurationMs: number; warnings: string[] }> {
  await knownSlot(slot)
  if (!bytes.byteLength) fail(400, 'Пустая запись')
  if (bytes.byteLength > MAX_UPLOAD) fail(400, 'Запись больше 32 МБ')
  const takeId = `t_${Date.now().toString(36)}`
  const dir = inboxDir(slot)
  await mkdir(dir, { recursive: true })
  await clearInbox(slot)
  const source = join(dir, `${takeId}.source${ext}`)
  const raw = join(dir, `${takeId}.raw.mp3`)
  const clean = join(dir, `${takeId}.clean.mp3`)
  await writeFile(source, bytes)
  const timing = await captureTiming()
  try {
    const rawResult = await runPython(pythonArgs(source, raw, null, timing, true))
    const cleanResult = await runPython(pythonArgs(source, clean, options, timing, false))
    return {
      takeId,
      durationMs: cleanResult.durationMs,
      rawDurationMs: rawResult.durationMs,
      warnings: cleanResult.warnings,
    }
  } catch (error) {
    fail(400, error instanceof Error ? error.message : 'Не удалось обработать запись')
  }
}

export async function reprocessTake(slot: string, takeId: string, options: ProcessOptions): Promise<{ durationMs: number; warnings: string[] }> {
  await knownSlot(slot)
  assertToken(takeId, /^t_[a-z0-9]+$/, 'Некорректный дубль')
  const dir = inboxDir(slot)
  const files = existsSync(dir) ? await readdir(dir) : []
  const sourceName = files.find((file) => file.startsWith(`${takeId}.source`))
  if (!sourceName) fail(404, 'Дубль уже не лежит в студии. Запиши ещё раз.')
  const clean = join(dir, `${takeId}.clean.mp3`)
  const isSynthesized = existsSync(join(dir, `${takeId}.meta.json`))
  const timing = isSynthesized ? { noiseSec: 0, headSec: 0 } : await captureTiming()
  const effectiveOptions = isSynthesized ? { ...options, denoise: false, denoiseDb: 0 } : options
  try {
    return await runPython(pythonArgs(join(dir, sourceName), clean, effectiveOptions, timing, false))
  } catch (error) {
    fail(400, error instanceof Error ? error.message : 'Не удалось обработать запись')
  }
}

export async function storeSynthesizedTake(
  slot: string,
  bytes: Buffer,
  meta?: { text?: string; voiceId?: string; modelId?: string },
): Promise<{ takeId: string; durationMs: number; rawDurationMs: number; warnings: string[] }> {
  await knownSlot(slot)
  if (!bytes.byteLength) fail(400, 'Пустая запись')
  if (bytes.byteLength > MAX_UPLOAD) fail(400, 'Запись больше 32 МБ')
  const takeId = `t_${Date.now().toString(36)}`
  const dir = inboxDir(slot)
  await mkdir(dir, { recursive: true })
  await clearInbox(slot)
  const source = join(dir, `${takeId}.source.mp3`)
  const raw = join(dir, `${takeId}.raw.mp3`)
  const clean = join(dir, `${takeId}.clean.mp3`)
  const metaFile = join(dir, `${takeId}.meta.json`)
  await writeFile(source, bytes)
  await writeFile(raw, bytes)
  await writeFile(clean, bytes)
  if (meta) {
    await writeFile(metaFile, JSON.stringify({ ...meta, createdAt: new Date().toISOString() }, null, 2), 'utf8')
  }
  const durationMs = await probeMs(clean)
  return {
    takeId,
    durationMs,
    rawDurationMs: durationMs,
    warnings: [],
  }
}

async function publishGame(manifest: LibraryManifest): Promise<void> {
  const catalog = await readCatalog()
  const out: Record<string, { extra: string[]; disabledLegacy: string[] }> = {}
  for (const slot of catalog.slots) {
    const state = manifest.scenarios[slot.id]
    if (!state) continue
    const extra = state.active
      .filter((entry) => existsSync(publicFile(slot.id, entry.id)))
      .map((entry) => `/audio/voice/studio/${slot.id}/${entry.id}.mp3`)
    const disabledLegacy = state.disabledLegacy.filter((src) => slot.legacy.some((line) => line.src === src))
    if (!extra.length && !disabledLegacy.length) continue
    out[slot.id] = { extra, disabledLegacy }
  }
  await mkdir(PUBLIC_VOICE, { recursive: true })
  await writeFile(PUBLIC_MANIFEST, `${JSON.stringify(out, null, 2)}\n`, 'utf8')
}

async function trimArchived(slot: string, state: ScenarioState): Promise<void> {
  while (state.archived.length > MAX_ACTIVE) {
    const old = state.archived.pop()
    if (!old) break
    await unlink(archivedFile(slot, old.id)).catch(() => {})
  }
}

export async function saveTake(slot: string, takeId: string): Promise<void> {
  await knownSlot(slot)
  assertToken(takeId, /^t_[a-z0-9]+$/, 'Некорректный дубль')
  const clean = insideLibrary(join(inboxDir(slot), `${takeId}.clean.mp3`))
  if (!existsSync(clean)) fail(404, 'Обработанный дубль не найден. Запиши ещё раз.')
  const manifest = await readManifest()
  const state = ensureState(manifest, slot)
  if (state.active.length >= MAX_ACTIVE) fail(400, `Уже ${MAX_ACTIVE} вариантов в игре. Убери лишний, потом добавляй.`)
  const versionId = `v_${Date.now().toString(36)}`
  await mkdir(join(slotDir(slot), 'active'), { recursive: true })
  await mkdir(join(PUBLIC_VOICE, slot), { recursive: true })
  await copyFile(clean, activeFile(slot, versionId))
  await copyFile(clean, publicFile(slot, versionId))
  state.active.unshift({
    id: versionId,
    createdAt: new Date().toISOString(),
    durationMs: await probeMs(activeFile(slot, versionId)),
  })
  await writeManifest(manifest)
  await publishGame(manifest)
}

function probeMs(file: string): Promise<number> {
  return new Promise((resolveProbe) => {
    const child = spawn(bin('ffprobe'), [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=nw=1:nk=1',
      file,
    ])
    let out = ''
    child.stdout.on('data', (chunk) => { out += chunk })
    child.on('close', () => {
      const value = Number(out.trim())
      resolveProbe(Number.isFinite(value) ? Math.round(value * 1000) : 0)
    })
    child.on('error', () => resolveProbe(0))
  })
}

export async function restoreVersion(slot: string, versionId: string): Promise<void> {
  await knownSlot(slot)
  assertToken(versionId, /^v_[a-z0-9]+$/, 'Некорректный вариант')
  const source = archivedFile(slot, versionId)
  if (!existsSync(source)) fail(404, 'Этого варианта уже нет на диске')
  const manifest = await readManifest()
  const state = ensureState(manifest, slot)
  const entry = state.archived.find((item) => item.id === versionId)
  if (!entry) fail(404, 'Вариант не в архиве')
  if (state.active.length >= MAX_ACTIVE) fail(400, `Уже ${MAX_ACTIVE} вариантов в игре.`)
  await mkdir(join(slotDir(slot), 'active'), { recursive: true })
  await mkdir(join(PUBLIC_VOICE, slot), { recursive: true })
  await copyFile(source, activeFile(slot, versionId))
  await copyFile(source, publicFile(slot, versionId))
  state.archived = state.archived.filter((item) => item.id !== versionId)
  state.active.unshift(entry)
  await unlink(source).catch(() => {})
  await writeManifest(manifest)
  await publishGame(manifest)
}

export async function parkVariation(slot: string, versionId: string): Promise<void> {
  await knownSlot(slot)
  assertToken(versionId, /^v_[a-z0-9]+$/, 'Некорректный вариант')
  const manifest = await readManifest()
  const state = ensureState(manifest, slot)
  const entry = state.active.find((item) => item.id === versionId)
  if (!entry) fail(404, 'Этого варианта нет в игре')
  await mkdir(join(slotDir(slot), 'archived'), { recursive: true })
  if (existsSync(activeFile(slot, versionId))) {
    await copyFile(activeFile(slot, versionId), archivedFile(slot, versionId))
    await unlink(activeFile(slot, versionId)).catch(() => {})
  }
  await unlink(publicFile(slot, versionId)).catch(() => {})
  state.active = state.active.filter((item) => item.id !== versionId)
  state.archived.unshift(entry)
  await trimArchived(slot, state)
  await writeManifest(manifest)
  await publishGame(manifest)
}

export async function deleteVersion(slot: string, versionId: string): Promise<void> {
  await knownSlot(slot)
  assertToken(versionId, /^v_[a-z0-9]+$/, 'Некорректный вариант')
  const manifest = await readManifest()
  const state = ensureState(manifest, slot)
  const known = state.active.some((entry) => entry.id === versionId) || state.archived.some((entry) => entry.id === versionId)
  if (!known) fail(404, 'Такой записи нет')
  state.active = state.active.filter((entry) => entry.id !== versionId)
  state.archived = state.archived.filter((entry) => entry.id !== versionId)
  await writeManifest(manifest)
  await unlink(activeFile(slot, versionId)).catch(() => {})
  await unlink(archivedFile(slot, versionId)).catch(() => {})
  await unlink(publicFile(slot, versionId)).catch(() => {})
  await publishGame(manifest)
}

export async function setLegacyEnabled(slot: string, src: string, enabled: boolean): Promise<void> {
  const known = await knownSlot(slot)
  if (!known.legacy.some((line) => line.src === src)) fail(404, 'Такой старой записи нет')
  const manifest = await readManifest()
  const state = ensureState(manifest, slot)
  state.disabledLegacy = state.disabledLegacy.filter((item) => item !== src)
  if (!enabled) state.disabledLegacy.push(src)
  await writeManifest(manifest)
  await publishGame(manifest)
}
