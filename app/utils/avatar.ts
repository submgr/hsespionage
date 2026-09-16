export type AvatarSlot = 'face' | 'hats' | 'glasses' | 'headphones';

export interface AvatarColor {
  id: string;
  hex: string;
  label: string;
}

export interface AvatarItem {
  id: string;
  label: string;
  file: string | null;
}

export interface AvatarSlotDef {
  required: boolean;
  default: string;
  items: AvatarItem[];
}

export interface AvatarBody {
  id: string;
  label: string;
  texture: string;
  mask: string;
}

export interface AvatarPreset {
  id: string;
  body: string;
  color: string;
  face: string;
  hats: string;
  glasses: string;
  headphones: string;
}

export interface AvatarManifest {
  version: number;
  canvas: { width: number; height: number; background: string };
  alignment: {
    headCenter: [number, number];
    headRadius: number;
    safeMargin: number;
    hatBandY: number;
  };
  layerOrder: Array<'body' | AvatarSlot>;
  bodies: {
    default: string;
    shadingMode: 'multiply';
    items: AvatarBody[];
  };
  colors: AvatarColor[];
  slots: Record<AvatarSlot, AvatarSlotDef>;
  presets: AvatarPreset[];
}

export interface AvatarSelection {
  body: string;
  colorId: string;
  colorHex: string;
  face: string;
  hats: string;
  glasses: string;
  headphones: string;
}

const AVATAR_BASE = '/avatars';

export function avatarSrc(file: string) {
  return `${AVATAR_BASE}/${file}`;
}

export function findBody(manifest: AvatarManifest, id: string) {
  return manifest.bodies.items.find(item => item.id === id)
    ?? manifest.bodies.items.find(item => item.id === manifest.bodies.default)
    ?? manifest.bodies.items[0];
}

export function emptySelection(manifest: AvatarManifest): AvatarSelection {
  const color = manifest.colors[0];
  return {
    body: manifest.bodies.default,
    colorId: color?.id ?? 'pink',
    colorHex: color?.hex ?? '#E98BAF',
    face: manifest.slots.face.default,
    hats: manifest.slots.hats.default,
    glasses: manifest.slots.glasses.default,
    headphones: manifest.slots.headphones.default,
  };
}

export function selectionFromPreset(manifest: AvatarManifest, preset: AvatarPreset): AvatarSelection {
  const color = manifest.colors.find(c => c.id === preset.color) ?? manifest.colors[0];
  return {
    body: preset.body || manifest.bodies.default,
    colorId: color?.id ?? preset.color,
    colorHex: color?.hex ?? '#E98BAF',
    face: preset.face,
    hats: preset.hats,
    glasses: preset.glasses,
    headphones: preset.headphones,
  };
}

/** Compact string: body|colorHex|face|hats|glasses|headphones */
export function encodeAvatarSelection(sel: AvatarSelection) {
  const hex = sel.colorHex.replace('#', '');
  return `${sel.body}|${hex}|${sel.face}|${sel.hats}|${sel.glasses}|${sel.headphones}`;
}

export function decodeAvatarSelection(raw: string | undefined, manifest: AvatarManifest): AvatarSelection {
  const fallback = emptySelection(manifest);
  if (!raw) return fallback;
  const parts = raw.split('|');
  // v2: body|hex|face|hats|glasses|headphones
  // v1: hex|face|hats|glasses|headphones
  const looksLikeBody = manifest.bodies.items.some(item => item.id === parts[0]);
  const [body, hex, face, hats, glasses, headphones] = looksLikeBody
    ? parts
    : [fallback.body, ...parts];
  if (!hex) return fallback;
  const color = manifest.colors.find(c => c.hex.replace('#', '').toLowerCase() === hex.toLowerCase());
  return {
    body: body || fallback.body,
    colorId: color?.id ?? fallback.colorId,
    colorHex: color?.hex ?? `#${hex}`,
    face: face || fallback.face,
    hats: hats || fallback.hats,
    glasses: glasses || fallback.glasses,
    headphones: headphones || fallback.headphones,
  };
}

export function findItem(manifest: AvatarManifest, slot: AvatarSlot, id: string) {
  return manifest.slots[slot].items.find(item => item.id === id);
}
