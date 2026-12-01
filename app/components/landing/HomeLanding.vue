<script setup lang="ts">
/**
 * Player home screen: join form (name + room code / QR), reconnect tab for a
 * saved session, and the "about the game" card shown beside it on desktop.
 */
defineProps<{
  savedSession: { roomCode: string } | null;
  isReconnecting: boolean;
  reconnectErrorMsg: string;
  noteAvatars: string[];
}>();

const name = defineModel<string>('name', { required: true });
const room = defineModel<string>('room', { required: true });

const emit = defineEmits<{
  join: [];
  scan: [];
  reconnect: [];
  'dismiss-session': [];
}>();

const nameInputEl = ref<HTMLInputElement | null>(null);
const roomInputEl = ref<HTMLInputElement | null>(null);
const formError = ref('');

const focusRoom = () => {
  roomInputEl.value?.focus();
};

const submit = () => {
  const who = name.value.trim();
  const code = room.value.trim();
  if (!who) {
    formError.value = 'Напишите, как вас звать';
    nameInputEl.value?.focus();
    return;
  }
  if (code.length < 4) {
    formError.value = 'Код комнаты — четыре символа с экрана ведущего';
    roomInputEl.value?.focus();
    return;
  }
  formError.value = '';
  emit('join');
};

watch([name, room], () => {
  if (formError.value) formError.value = '';
});

defineExpose({ focusRoom });
</script>

<template>
  <div
    class="home-landing-shell"
  >
  <div
    class="home-landing w-full max-w-[400px] px-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:pb-0"
  >
    <div class="home-sheet-stack">
      <div v-if="savedSession" class="home-reconnect-wrap">
        <button
          type="button"
          :disabled="isReconnecting"
          class="home-reconnect-tab"
          @click="emit('reconnect')"
        >
          <span class="home-reconnect-tab-dot" aria-hidden="true"></span>
          <span class="home-reconnect-tab-label">
            {{ isReconnecting ? 'Подключение…' : 'Переподключиться' }}
          </span>
          <span class="home-reconnect-tab-code">{{ savedSession.roomCode }}</span>
        </button>
        <button
          type="button"
          class="home-reconnect-dismiss"
          :disabled="isReconnecting"
          @click="emit('dismiss-session')"
        >
          Скрыть
        </button>
        <p v-if="reconnectErrorMsg" class="home-reconnect-error">{{ reconnectErrorMsg }}</p>
      </div>

      <div class="home-sheet">
      <h1 class="home-title">Присоединиться к игре</h1>

      <label class="home-field" :class="{ 'is-invalid': !!formError && !name.trim() }">
        <svg class="home-field-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" stroke="currentColor" stroke-width="1.8"/>
          <path d="M4 20c1.4-3.2 4.3-5 8-5s6.6 1.8 8 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
        </svg>
        <input
          ref="nameInputEl"
          v-model="name"
          type="text"
          class="home-input"
          placeholder="Как вас звать?"
          maxlength="16"
          autocomplete="nickname"
          enterkeyhint="next"
          :aria-invalid="formError && !name.trim() ? 'true' : undefined"
          @keydown.enter.prevent="focusRoom"
        >
      </label>

      <label class="home-field" :class="{ 'is-invalid': !!formError && !!name.trim() && room.trim().length < 4 }">
        <svg class="home-field-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="8" width="18" height="11" rx="3" stroke="currentColor" stroke-width="1.8"/>
          <path d="M8 8V7a4 4 0 0 1 8 0v1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
          <circle cx="9" cy="13.5" r="1.1" fill="currentColor"/>
          <circle cx="15" cy="13.5" r="1.1" fill="currentColor"/>
        </svg>
        <input
          ref="roomInputEl"
          v-model="room"
          type="text"
          class="home-input home-input-room"
          placeholder="Код игры"
          maxlength="4"
          inputmode="text"
          autocapitalize="characters"
          autocomplete="one-time-code"
          enterkeyhint="go"
          spellcheck="false"
          :aria-invalid="formError && room.trim().length < 4 ? 'true' : undefined"
          @input="room = room.toUpperCase()"
          @keydown.enter.prevent="submit"
        >
      </label>

      <p v-if="formError" class="home-form-error" role="alert">{{ formError }}</p>

      <button type="button" class="home-go" @click="submit">
        Начать
      </button>

      <div class="home-or">
        <span>или</span>
      </div>

      <button type="button" class="home-ghost" @click="emit('scan')">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
          <path d="M8 8h3v3H8V8Zm5 0h3v3h-3V8ZM8 13h3v3H8v-3Zm5 2h1v1h-1v-1Zm2-2h1v3h-1v-3Zm-2 0h1v1h-1v-1Z" fill="currentColor"/>
        </svg>
        Сканировать QR-код
      </button>

      <div class="home-note">
        <div class="home-note-copy">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle cx="9" cy="8" r="3" stroke="currentColor" stroke-width="1.7"/>
            <circle cx="16" cy="9" r="2.4" stroke="currentColor" stroke-width="1.7"/>
            <path d="M3.5 19c.8-3 3.2-4.6 5.5-4.6s4.7 1.6 5.5 4.6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
            <path d="M14 14.6c1.6-.3 3.4.4 4.5 2.4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
          </svg>
          <span>Играйте с друзьями<br>в одной аудитории</span>
        </div>
        <div v-if="noteAvatars.length" class="home-note-birds" aria-hidden="true">
          <div
            v-for="(avatar, index) in noteAvatars"
            :key="avatar"
            class="home-note-avatar"
            :style="{ zIndex: noteAvatars.length - index }"
          >
            <PlayerGameAvatar :avatar="avatar" alt="" :size="36" />
          </div>
        </div>
      </div>

      <!-- Facilitator quick links -->
      <div style="display: none !important;" class="mt-4 pt-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
        <NuxtLink to="/create" class="hover:text-purple-700 font-bold transition-colors flex items-center gap-1">
          <span>👑 Создать комнату</span>
        </NuxtLink>
        <NuxtLink to="/admin" class="hover:text-purple-700 font-bold transition-colors flex items-center gap-1">
          <span>📊 Админка /admin</span>
        </NuxtLink>
      </div>
    </div>
    </div>
  </div>

  <aside class="home-about-card" aria-labelledby="home-about-title">
    <h2 id="home-about-title" class="home-about-title">
      Думаете, вы знаете студентов ВШЭ?
    </h2>
    <p class="home-about-lead">
      Не переживайте&nbsp;— шпионить ни&nbsp;за&nbsp;кем не&nbsp;придётся.
    </p>
    <p class="home-about-lead">
      Просто угадывайте факты, спорьте с&nbsp;друзьями и&nbsp;старайтесь оказаться ближе всех к&nbsp;правде.
    </p>
    <p class="home-about-tagline">Код комнаты&nbsp;— и&nbsp;в&nbsp;игру.</p>

    <div class="home-about-privacy">
      <svg class="home-about-privacy-icon" width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="5" y="11" width="14" height="10" rx="2.2" stroke="currentColor" stroke-width="1.75"/>
        <path d="M8 11V8a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/>
      </svg>
      <p class="home-about-privacy-text">
        Эта игра&nbsp;— часть анонимного научного исследования опыта абитуриентов.
      </p>
      <p class="home-about-privacy-text">
        Мы не&nbsp;собираем никакие личные данные. Нажимая «Начать», вы&nbsp;соглашаетесь
        на&nbsp;использование ваших ответов в&nbsp;научных целях.
      </p>
    </div>
  </aside>
  </div>
</template>

<!-- Not scoped: moved 1:1 from pages/index.vue, where these were global. -->
<style>
.home-landing-shell {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  margin-top: auto;
  padding: 0 4px max(0.5rem, env(safe-area-inset-bottom));
}

.home-about-card {
  width: 100%;
  max-width: 400px;
  margin-top: 0.75rem;
  padding: 18px 18px 16px;
  border-radius: 24px;
  color: #16385c;
  background: rgba(246, 249, 252, 0.62);
  border: 1px solid rgba(255, 255, 255, 0.72);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  box-shadow: 0 10px 32px rgba(22, 56, 92, 0.1);
}

.home-about-title {
  margin: 0 0 12px;
  font-family: 'Caveat', 'Segoe Script', cursive;
  font-size: 1.65rem;
  line-height: 1.2;
  font-weight: 700;
  letter-spacing: 0.01em;
  color: #2f6fd0;
}

.home-about-lead {
  margin: 0 0 10px;
  font-size: 14px;
  line-height: 1.48;
  font-weight: 600;
  color: #3d5673;
}

.home-about-lead:last-of-type {
  margin-bottom: 12px;
}

.home-about-tagline {
  margin: 0 0 16px;
  font-size: 14px;
  line-height: 1.4;
  font-weight: 800;
  color: #16385c;
}

.home-about-privacy {
  padding-top: 14px;
  border-top: 1px solid rgba(22, 56, 92, 0.1);
}

.home-about-privacy-icon {
  display: block;
  margin-bottom: 8px;
  color: #007aff;
}

.home-about-privacy-text {
  margin: 0 0 10px;
  font-size: 12px;
  line-height: 1.45;
  font-weight: 500;
  color: #6b7280;
}

@media (min-width: 1024px) {
  .home-landing-shell {
    padding-bottom: max(1.25rem, env(safe-area-inset-bottom));
  }

  .home-landing {
    width: min(400px, 100%);
    max-width: 400px;
    margin-inline: auto;
  }

  .home-about-card {
    position: absolute;
    left: calc(50% + 220px);
    bottom: max(1.25rem, env(safe-area-inset-bottom));
    width: 320px;
    max-width: 320px;
    margin: 0;
    padding: 20px 20px 18px;
  }

  .home-about-title {
    font-size: 1.85rem;
  }
}

@media (min-width: 1024px) and (max-width: 1180px) {
  .home-about-card {
    position: static;
    width: 100%;
    max-width: 400px;
    margin-top: 0.75rem;
  }
}

.home-sheet-stack {
  position: relative;
  display: flex;
  flex-direction: column;
}

.home-reconnect-wrap {
  position: relative;
  z-index: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.home-reconnect-tab {
  position: relative;
  z-index: 0;
  align-self: center;
  width: calc(100% - 28px);
  margin: 0 14px -14px;
  padding: 11px 16px 26px;
  border: 0;
  border-radius: 20px 20px 0 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: rgba(246, 249, 252, 0.55);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: #16385c;
  box-shadow: 0 -4px 18px rgba(22, 56, 92, 0.08);
  cursor: pointer;
  transition: background 0.15s ease, transform 0.15s ease;
}

.home-reconnect-dismiss {
  position: absolute;
  top: 8px;
  right: 22px;
  z-index: 1;
  border: 0;
  background: transparent;
  color: rgba(22, 56, 92, 0.55);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  padding: 2px 4px;
}

.home-reconnect-dismiss:disabled {
  opacity: 0.5;
  cursor: wait;
}

.home-reconnect-error {
  position: relative;
  z-index: 1;
  margin: -6px 18px 8px;
  padding: 0;
  color: #b45309;
  font-size: 12px;
  font-weight: 700;
  text-align: center;
  line-height: 1.3;
}

.home-reconnect-tab:hover:not(:disabled) {
  background: rgba(246, 249, 252, 0.72);
}

.home-reconnect-tab:active:not(:disabled) {
  transform: translateY(1px);
}

.home-reconnect-tab:disabled {
  opacity: 0.7;
  cursor: wait;
}

.home-reconnect-tab-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #10b981;
  box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.2);
  flex: none;
}

.home-reconnect-tab-label {
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.02em;
  color: #059669;
}

.home-reconnect-tab-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.14em;
  color: #5b7390;
  padding: 2px 8px;
  border-radius: 8px;
  background: rgba(22, 56, 92, 0.06);
}

.home-title {
  margin: 4px 0 18px;
  font-size: 28px;
  line-height: 1.12;
  font-weight: 800;
  letter-spacing: -0.03em;
  color: #16385c;
}

.home-field {
  display: flex;
  align-items: center;
  gap: 10px;
  background: #fff;
  border-radius: 18px;
  padding: 0 16px;
  margin-bottom: 10px;
  min-height: 52px;
  box-shadow: 0 1px 0 rgba(22, 56, 92, 0.04);
}

.home-field-icon {
  flex: none;
  color: #5b7390;
}

.home-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: #16385c;
  font-size: 16px;
  font-weight: 600;
  padding: 14px 0;
}

.home-input::placeholder {
  color: #9aadc2;
  font-weight: 500;
  letter-spacing: 0;
  text-transform: none;
}

.home-input-room {
  letter-spacing: 0.28em;
  text-transform: uppercase;
}

.home-input-room::placeholder {
  letter-spacing: 0;
  text-transform: none;
}

.home-field:focus-within {
  box-shadow: 0 0 0 3px rgba(12, 35, 74, 0.16);
}

.home-field.is-invalid {
  box-shadow: 0 0 0 3px rgba(224, 80, 154, 0.4);
}

.home-form-error {
  margin: 2px 4px 8px;
  color: #9f1239;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.35;
}

.home-go {
  width: 100%;
  margin-top: 6px;
  border: none;
  border-radius: 22px;
  background: #e0509a;
  color: #fff;
  font-size: 16px;
  font-weight: 800;
  padding: 14px 16px;
  cursor: pointer;
}

.home-go:hover {
  background: #ef6aaa;
}

.home-go:focus-visible,
.home-ghost:focus-visible,
.home-reconnect-tab:focus-visible {
  outline: 3px solid #0c234a;
  outline-offset: 3px;
}

.home-go:active {
  transform: scale(0.98);
}

.home-or {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 14px 4px;
  color: #8ea0b5;
  font-size: 14px;
  font-weight: 600;
}

.home-or::before,
.home-or::after {
  content: '';
  flex: 1;
  height: 1px;
  background: #d5e0ea;
}

.home-ghost {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 52px;
  border: none;
  border-radius: 18px;
  background: #fff;
  color: #16385c;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
}

.home-ghost:hover {
  background: #fff;
  box-shadow: inset 0 0 0 2px rgba(12, 35, 74, 0.12);
}

.home-note {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 10px;
  padding: 10px 12px 8px;
}

.home-note-copy {
  display: flex;
  align-items: center;
  gap: 10px;
  color: #7d92aa;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.25;
}

.home-note-copy svg {
  flex: none;
}

.home-note-birds {
  display: flex;
  align-items: center;
}

.home-note-avatar {
  width: 36px;
  height: 36px;
  flex: none;
  border-radius: 50%;
  border: 2px solid #fff;
  margin-left: -8px;
  background: #fff;
  overflow: hidden;
  box-shadow: 0 2px 6px rgba(22, 56, 92, 0.12);
}

.home-note-avatar:first-child {
  margin-left: 0;
}

.home-note-avatar :deep(canvas),
.home-note-avatar :deep(img) {
  display: block;
  width: 100% !important;
  height: 100% !important;
}
</style>
