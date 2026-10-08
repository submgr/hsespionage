export interface VoiceCueEntry {
  extra: string[]
  disabledLegacy: string[]
}

let manifest: Record<string, VoiceCueEntry> | null = null
let loading: Promise<void> | null = null

export function loadVoiceCues(force = false): Promise<void> {
  if (!import.meta.client) return Promise.resolve()
  if (force) {
    loading = null
    manifest = null
  }
  if (!loading) {
    loading = fetch('/audio/voice/studio/manifest.json', { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : {}))
      .then((data) => {
        manifest = data && typeof data === 'object' && !Array.isArray(data) ? data : {}
      })
      .catch(() => {
        manifest = {}
      })
  }
  return loading
}

/**
 * Studio takes that are still on, plus legacy lines that were not switched off.
 * Never falls back to a disabled legacy-only pool — if everything is off, return [].
 */
export function voicePool(scenario: string, legacy: string[]): string[] {
  const entry = manifest?.[scenario]
  if (!entry) return legacy
  const disabled = new Set(entry.disabledLegacy || [])
  const base = legacy.filter((file) => !disabled.has(file))
  const extra = Array.isArray(entry.extra)
    ? entry.extra.filter((file) => typeof file === 'string' && file.startsWith('/audio/voice/studio/'))
    : []
  return [...base, ...extra]
}
