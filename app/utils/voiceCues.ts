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
    loading = fetch(`/audio/voice/studio/manifest.json?t=${Date.now()}`, { cache: 'no-store' })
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
 * Studio extras win when present.
 * Disabled legacy never returns.
 * Slots not yet in the studio manifest (or with no extras) keep their
 * hardcoded fallback so unmigrated voice lines still play.
 */
function buildPool(scenario: string, legacy: string[]): string[] {
  // Manifest still loading — never leak disabled legacy into the live pool.
  if (manifest === null) return []
  const entry = manifest[scenario]
  if (!entry) return legacy

  const extra = Array.isArray(entry.extra)
    ? entry.extra.filter((file) => typeof file === 'string' && file.startsWith('/audio/voice/studio/'))
    : []
  if (extra.length > 0) return extra

  const disabled = new Set(entry.disabledLegacy || [])
  return legacy.filter((file) => !disabled.has(file))
}

/**
 * Sync snapshot. Prefer `voicePoolAsync` before playback so disabled legacy
 * cannot win the race against the studio manifest fetch.
 */
export function voicePool(scenario: string, legacy: string[] = []): string[] {
  if (manifest === null) void loadVoiceCues()
  return buildPool(scenario, legacy)
}

/** Wait for a fresh studio manifest, then return the filtered pool. */
export async function voicePoolAsync(scenario: string, legacy: string[] = []): Promise<string[]> {
  await loadVoiceCues(true)
  return buildPool(scenario, legacy)
}
