<script setup lang="ts">
import QrScanner from 'qr-scanner';
import { parseJoinScan } from '~/utils/joinLink';

QrScanner.WORKER_PATH = '/qr-scanner-worker.min.js';

const emit = defineEmits<{
  close: [];
  found: [payload: { room?: string; href?: string }];
}>();

const videoRef = ref<HTMLVideoElement | null>(null);
const fileRef = ref<HTMLInputElement | null>(null);
const cameraError = ref('');
const scanningFile = ref(false);

let scanner: QrScanner | null = null;

const stopScanner = () => {
  if (!scanner) return;
  scanner.stop();
  scanner.destroy();
  scanner = null;
};

const onDecoded = (text: string) => {
  const parsed = parseJoinScan(text);
  if (!parsed.room && !parsed.href) return;
  stopScanner();
  emit('found', parsed);
};

const startCamera = async () => {
  cameraError.value = '';
  await nextTick();
  const video = videoRef.value;
  if (!video) return;
  stopScanner();
  try {
    const hasCamera = await QrScanner.hasCamera();
    if (!hasCamera) {
      cameraError.value = 'Камера не найдена. Загрузите фото QR-кода.';
      return;
    }
    scanner = new QrScanner(
      video,
      (result) => onDecoded(result.data),
      {
        returnDetailedScanResult: true,
        highlightScanRegion: true,
        highlightCodeOutline: true,
        maxScansPerSecond: 8,
        preferredCamera: 'environment',
      },
    );
    await scanner.start();
  } catch {
    cameraError.value = 'Нет доступа к камере. На HTTP с телефона откройте фото QR.';
  }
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
  void startCamera();
});

onBeforeUnmount(() => {
  stopScanner();
});
</script>

<template>
  <div class="qr-scan" role="dialog" aria-modal="true" aria-label="Сканер QR-кода">
    <button type="button" class="qr-scan-backdrop" aria-label="Закрыть" @click="emit('close')" />
    <div class="qr-scan-sheet">
      <div class="qr-scan-head">
        <h2>Сканировать QR</h2>
        <button type="button" class="qr-scan-x" @click="emit('close')">Закрыть</button>
      </div>
      <div class="qr-scan-video-wrap">
        <video ref="videoRef" class="qr-scan-video" muted playsinline />
      </div>
      <p v-if="cameraError" class="qr-scan-error">{{ cameraError }}</p>
      <p v-else class="qr-scan-hint">Наведите камеру на код с экрана ведущего</p>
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
</template>

<style scoped>
.qr-scan {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 12px 12px max(12px, env(safe-area-inset-bottom));
}

.qr-scan-backdrop {
  position: absolute;
  inset: 0;
  border: 0;
  background: rgba(10, 18, 36, 0.62);
}

.qr-scan-sheet {
  position: relative;
  width: min(420px, 100%);
  background: #f6f9fc;
  border-radius: 24px;
  padding: 16px 16px 18px;
  color: #16385c;
  box-shadow: 0 16px 40px rgba(10, 18, 36, 0.28);
}

.qr-scan-head {
  display: flex;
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
}

.qr-scan-video-wrap {
  position: relative;
  overflow: hidden;
  border-radius: 18px;
  background: #111827;
  aspect-ratio: 3 / 4;
}

.qr-scan-video {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.qr-scan-hint,
.qr-scan-error {
  margin: 12px 4px 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.35;
}

.qr-scan-error {
  color: #c2410c;
}

.qr-scan-file {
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
