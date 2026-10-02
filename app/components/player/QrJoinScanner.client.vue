<script setup lang="ts">
import QrScanner from 'qr-scanner';
import { parseJoinScan } from '~/utils/joinLink';

const props = defineProps<{
  streamPromise?: Promise<MediaStream> | null;
}>();

const emit = defineEmits<{
  close: [];
  found: [payload: { room?: string; href?: string }];
}>();

const videoRef = ref<HTMLVideoElement | null>(null);
const fileRef = ref<HTMLInputElement | null>(null);
const cameraError = ref('');
const showCameraRetry = ref(false);
const starting = ref(true);
const scanningFile = ref(false);

let scanner: QrScanner | null = null;
let ownedStream: MediaStream | null = null;
let cancelled = false;
let startToken = 0;
let found = false;

const cameraConstraints: MediaStreamConstraints = {
  audio: false,
  video: { facingMode: { ideal: 'environment' } },
};

const cameraMessage = (err: unknown) => {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return 'Нет доступа к камере. Разрешите камеру для сайта или загрузите фото QR.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return 'Камера не найдена. Загрузите фото QR-кода.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Камера занята другим приложением. Загрузите фото QR-кода.';
  }
  if (name === 'NotSupportedError' || !navigator.mediaDevices?.getUserMedia) {
    return 'Камера недоступна в этом браузере. Загрузите фото QR.';
  }
  return 'Не удалось включить камеру. Загрузите фото QR-кода.';
};

const stopTracks = (stream: MediaStream | null) => {
  stream?.getTracks().forEach((track) => track.stop());
};

const stopScanner = () => {
  const current = scanner;
  const stream = ownedStream;
  scanner = null;
  ownedStream = null;
  const video = videoRef.value;
  if (video) {
    video.pause();
    video.srcObject = null;
  }
  stopTracks(stream);
  if (!current) return;
  try { current.stop(); } catch { /* already stopped */ }
  try { current.destroy(); } catch { /* video may already be gone */ }
};

const onDecoded = (text: string) => {
  if (found) return;
  const parsed = parseJoinScan(text);
  if (!parsed.room && !parsed.href) return;
  found = true;
  stopScanner();
  emit('found', parsed);
};

const startCamera = async (pending: Promise<MediaStream> | null) => {
  const token = ++startToken;
  const stale = () => cancelled || token !== startToken;
  stopScanner();
  cameraError.value = '';
  showCameraRetry.value = false;
  starting.value = true;

  try {
    await nextTick();
    const video = videoRef.value;
    if (!video || stale()) return;

    let request = pending;
    if (!request) {
      const getUserMedia = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
      if (!getUserMedia) throw new DOMException('Camera API missing', 'NotSupportedError');
      request = getUserMedia(cameraConstraints);
    }

    const stream = await request;
    if (stale()) {
      stopTracks(stream);
      return;
    }

    ownedStream = stream;
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.style.display = 'block';
    video.style.visibility = 'visible';
    video.style.opacity = '1';
    video.style.width = '100%';
    video.style.height = '100%';
    video.srcObject = stream;
    await video.play();
    if (stale()) return;

    scanner = new QrScanner(
      video,
      (result) => onDecoded(result.data),
      {
        returnDetailedScanResult: true,
        highlightScanRegion: true,
        highlightCodeOutline: true,
        maxScansPerSecond: 12,
        preferredCamera: 'environment',
      },
    );
    await scanner.start();
    if (stale()) {
      stopScanner();
    }
  } catch (err) {
    if (stale()) return;
    stopScanner();
    cameraError.value = cameraMessage(err);
    showCameraRetry.value = true;
  } finally {
    if (!stale()) starting.value = false;
  }
};

const enableCamera = () => {
  const getUserMedia = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
  if (!getUserMedia) {
    cameraError.value = 'Камера недоступна в этом браузере. Загрузите фото QR.';
    showCameraRetry.value = true;
    starting.value = false;
    return;
  }
  const pending = getUserMedia(cameraConstraints);
  pending.catch(() => {});
  void startCamera(pending);
};

const close = () => {
  cancelled = true;
  stopScanner();
  emit('close');
};

const onKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') close();
};

const scanFile = async (file: File) => {
  scanningFile.value = true;
  cameraError.value = '';
  try {
    const data = await QrScanner.scanImage(file, { returnDetailedScanResult: true });
    onDecoded(typeof data === 'string' ? data : data.data);
  } catch {
    cameraError.value = 'Не удалось прочитать QR на фото. Попробуйте ещё раз.';
  } finally {
    scanningFile.value = false;
  }
};

onMounted(() => {
  document.addEventListener('keydown', onKeydown);
  void startCamera(props.streamPromise ?? null);
});

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown);
  cancelled = true;
  stopScanner();
});
</script>

<template>
  <Teleport to="body">
  <div class="qr-scan" role="dialog" aria-modal="true" aria-label="Сканер QR-кода">
    <button type="button" class="qr-scan-backdrop" aria-label="Закрыть" @click="close" />
    <div class="qr-scan-sheet" @click.stop>
      <div class="qr-scan-head">
        <h2>Сканировать QR</h2>
        <button type="button" class="qr-scan-x" @click="close">Закрыть</button>
      </div>
      <div class="qr-scan-video-wrap">
        <video
          ref="videoRef"
          class="qr-scan-video"
          muted
          playsinline
          webkit-playsinline
          autoplay
          disablepictureinpicture
        />
      </div>
      <p v-if="cameraError" class="qr-scan-error">{{ cameraError }}</p>
      <p v-else-if="starting" class="qr-scan-hint">Включаем камеру…</p>
      <p v-else class="qr-scan-hint">Наведите камеру на код с экрана ведущего</p>
      <button v-if="showCameraRetry" type="button" class="qr-scan-file" @click="enableCamera">
        Включить камеру
      </button>
      <input
        ref="fileRef"
        type="file"
        accept="image/*"
        class="sr-only"
        @change="(e) => {
          const file = (e.target as HTMLInputElement).files?.[0];
          if (file) void scanFile(file);
          (e.target as HTMLInputElement).value = '';
        }"
      >
      <button type="button" class="qr-scan-file" :disabled="scanningFile" @click="fileRef?.click()">
        {{ scanningFile ? 'Читаем фото…' : 'Загрузить фото QR' }}
      </button>
    </div>
  </div>
  </Teleport>
</template>

<style scoped>
.qr-scan {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  overflow: hidden;
  padding: max(12px, env(safe-area-inset-top)) 12px max(12px, env(safe-area-inset-bottom));
}

.qr-scan-backdrop {
  position: absolute;
  inset: 0;
  z-index: 0;
  border: 0;
  background: rgba(10, 18, 36, 0.62);
}

.qr-scan-sheet {
  position: relative;
  z-index: 1;
  display: flex;
  flex: 0 1 auto;
  flex-direction: column;
  width: min(420px, 100%);
  max-height: 100%;
  min-height: 0;
  overflow: hidden;
  background: #f6f9fc;
  border-radius: 24px;
  padding: 16px 16px 18px;
  color: #16385c;
  box-shadow: 0 16px 40px rgba(10, 18, 36, 0.28);
}

.qr-scan-head {
  position: relative;
  z-index: 2;
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.qr-scan-head h2 {
  margin: 0;
  font-size: 20px;
  font-weight: 800;
}

.qr-scan-x {
  border: 0;
  background: transparent;
  color: #5b7390;
  font-size: 15px;
  font-weight: 700;
  min-height: 44px;
  padding: 0 4px;
}

.qr-scan-video-wrap {
  position: relative;
  z-index: 0;
  overflow: hidden;
  flex: 1 1 46dvh;
  min-height: 0;
  max-height: 46dvh;
  border-radius: 18px;
  background: #111827;
}

.qr-scan-video-wrap :deep(.scan-region-highlight) {
  pointer-events: none;
}

.qr-scan-video {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.qr-scan-hint,
.qr-scan-error {
  flex: none;
  margin: 12px 4px 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.35;
}

.qr-scan-error {
  color: #c2410c;
}

.qr-scan-file {
  flex: none;
  width: 100%;
  margin-top: 12px;
  border: 0;
  border-radius: 16px;
  background: #fff;
  color: #16385c;
  font-size: 15px;
  font-weight: 700;
  min-height: 48px;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
</style>
