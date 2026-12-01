<script setup lang="ts">
const props = defineProps<{ error: { statusCode: number; message: string } }>();

const title = computed(() =>
  props.error.statusCode === 404 ? 'Страница не найдена' : 'Что-то пошло не так',
);

const copy = computed(() =>
  props.error.statusCode === 404
    ? 'Такой страницы нет. Вернитесь на главную и введите код комнаты с экрана ведущего.'
    : 'Обновите страницу. Если игра уже идёт, код комнаты снова откроет её.',
);

const handleError = () => {
  clearError({ redirect: '/' });
};
</script>

<template>
  <div class="err">
    <div class="err-bg" aria-hidden="true">
      <img src="/images/backgrounds/host_bg.jpg" alt="">
    </div>
    <div class="err-card">
      <p class="err-code">{{ error.statusCode }}</p>
      <h1>{{ title }}</h1>
      <p class="err-copy">{{ copy }}</p>
      <button type="button" class="err-go" @click="handleError">
        На главную
      </button>
    </div>
  </div>
</template>

<style scoped>
.err {
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 16px max(24px, env(safe-area-inset-bottom));
  color: #16385c;
  font-family: system-ui, -apple-system, sans-serif;
}

.err-bg {
  position: fixed;
  inset: 0;
  z-index: 0;
}

.err-bg img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center;
  transform: scale(1.06);
  filter: blur(2px);
}

.err-bg::after {
  content: '';
  position: absolute;
  inset: 0;
  background: rgba(8, 21, 48, 0.62);
}

.err-card {
  position: relative;
  z-index: 1;
  width: min(420px, 100%);
  padding: 28px 22px 22px;
  border-radius: 28px;
  background: rgba(246, 249, 252, 0.96);
  box-shadow: 0 16px 40px rgba(8, 21, 48, 0.28);
  text-align: center;
}

.err-code {
  margin: 0;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.16em;
  color: #e0509a;
}

.err-card h1 {
  margin: 8px 0 10px;
  font-size: 28px;
  line-height: 1.12;
  font-weight: 800;
  letter-spacing: -0.03em;
}

.err-copy {
  margin: 0 0 20px;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.45;
  color: #3d5673;
}

.err-go {
  width: 100%;
  min-height: 52px;
  border: 0;
  border-radius: 22px;
  background: #e0509a;
  color: #fff;
  font-size: 16px;
  font-weight: 800;
  cursor: pointer;
}

.err-go:hover {
  background: #ef6aaa;
}

.err-go:focus-visible {
  outline: 3px solid #0c234a;
  outline-offset: 3px;
}

.err-go:active {
  transform: scale(0.98);
}
</style>
