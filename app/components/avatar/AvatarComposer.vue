<script setup lang="ts">
import type { AvatarManifest, AvatarSelection } from '~/utils/avatar';
import { avatarSrc, findBody, findItem } from '~/utils/avatar';

const props = withDefaults(defineProps<{
  manifest: AvatarManifest;
  selection: AvatarSelection;
  showGuide?: boolean;
  size?: number;
}>(), {
  showGuide: false,
  size: 256,
});

const canvasRef = ref<HTMLCanvasElement | null>(null);
const imageCache = new Map<string, HTMLImageElement>();
let paintGen = 0;

function loadImage(src: string) {
  const hit = imageCache.get(src);
  if (hit && hit.complete && hit.naturalWidth > 0) return Promise.resolve(hit);
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      imageCache.set(src, img);
      resolve(img);
    };
    img.onerror = () => reject(new Error(`Failed to load ${src}`));
    img.src = `${src}${src.includes('?') ? '&' : '?'}v=2`;
  });
}

async function paint() {
  const token = ++paintGen;
  const canvas = canvasRef.value;
  const { manifest, selection } = props;
  if (!canvas) return;
  const { width, height } = manifest.canvas;

  const body = findBody(manifest, selection.body);
  if (!body) return;
  let mask: HTMLImageElement;
  let texture: HTMLImageElement;
  try {
    mask = await loadImage(avatarSrc(body.mask));
    texture = await loadImage(avatarSrc(body.texture));
  } catch {
    return;
  }
  const overlays: HTMLImageElement[] = [];
  for (const layer of manifest.layerOrder) {
    if (layer === 'body') continue;
    const file = findItem(manifest, layer, selection[layer])?.file;
    if (!file) continue;
    try {
      overlays.push(await loadImage(avatarSrc(file)));
    } catch {
      // skip missing accessory art so the body still paints
    }
  }
  const guide = props.showGuide
    ? await loadImage(avatarSrc('_guides/alignment.png'))
    : null;

  if (token !== paintGen) return;

  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);

  const tint = document.createElement('canvas');
  tint.width = width;
  tint.height = height;
  const tctx = tint.getContext('2d');
  if (!tctx) return;
  tctx.fillStyle = selection.colorHex;
  tctx.fillRect(0, 0, width, height);
  tctx.globalCompositeOperation = 'destination-in';
  tctx.drawImage(mask, 0, 0, width, height);

  ctx.drawImage(tint, 0, 0);
  ctx.globalCompositeOperation = 'multiply';
  ctx.drawImage(texture, 0, 0, width, height);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(mask, 0, 0, width, height);
  ctx.globalCompositeOperation = 'source-over';

  for (const overlay of overlays) {
    ctx.drawImage(overlay, 0, 0, width, height);
  }
  if (guide) ctx.drawImage(guide, 0, 0, width, height);
}

watch(
  () => [props.selection, props.showGuide, props.manifest] as const,
  () => { void paint(); },
  { deep: true },
);

onMounted(() => { void paint(); });
</script>

<template>
  <div
    class="avatar-frame"
    :style="{ width: `${size}px`, height: `${size}px` }"
  >
    <canvas
      ref="canvasRef"
      class="avatar-composer"
      :width="manifest.canvas.width"
      :height="manifest.canvas.height"
    />
  </div>
</template>

<style scoped>
.avatar-frame {
  position: relative;
  display: block;
  flex: none;
  overflow: hidden;
  line-height: 0;
  /* Keep the bitmap out of flex min-content sizing without collapsing the box. */
  contain: layout paint;
}

.avatar-composer {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  image-rendering: auto;
}
</style>
