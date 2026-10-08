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

function buildPool(scenario: string, legacy: string[]): string[] {
  // Manifest still loading — never leak disabled legacy into the live pool.
  if (manifest === null) return []
  const entry = manifest[scenario]
  // Slot unknown to studio → keep hardcoded legacy as a last-resort fallback.
  if (!entry) return legacy
  const disabled = new Set(entry.disabledLegacy || [])
  const base = legacy.filter((file) => !disabled.has(file))
  const extra = Array.isArray(entry.extra)
    ? entry.extra.filter((file) => typeof file === 'string' && file.startsWith('/audio/voice/studio/'))
    : []
  return [...base, ...extra]
}

/**
 * Sync snapshot. Prefer `voicePoolAsync` before playback so disabled legacy
 * cannot win the race against the studio manifest fetch.
 */
export function voicePool(scenario: string, legacy: string[]): string[] {
  if (manifest === null) void loadVoiceCues()
  return buildPool(scenario, legacy)
}

/** Wait for the studio manifest, then return the filtered pool. */
export async function voicePoolAsync(scenario: string, legacy: string[]): Promise<string[]> {
  await loadVoiceCues()
  return buildPool(scenario, legacy)
}
