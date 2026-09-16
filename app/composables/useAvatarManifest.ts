import type { AvatarManifest } from '~/utils/avatar';
import { avatarSrc } from '~/utils/avatar';

let cached: Promise<AvatarManifest> | null = null;

export function useAvatarManifest() {
  const manifest = useState<AvatarManifest | null>('avatar-manifest', () => null);
  const error = useState<string | null>('avatar-manifest-error', () => null);

  const load = async () => {
    if (manifest.value) return manifest.value;
    if (!cached) {
      cached = $fetch<AvatarManifest>('/avatars/manifest.json');
    }
    try {
      manifest.value = await cached;
      error.value = null;
      return manifest.value;
    } catch (err) {
      cached = null;
      error.value = err instanceof Error ? err.message : 'Failed to load avatar manifest';
      throw err;
    }
  };

  return { manifest, error, load, avatarSrc };
}
