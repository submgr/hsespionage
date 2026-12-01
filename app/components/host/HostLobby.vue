<script setup lang="ts">
import QRCode from 'qrcode';
import type { Player } from '~~/server/utils/gameState';
import { joinHostLabel, joinPageUrl } from '~/utils/joinLink';
import { MAX_PLAYERS } from '~~/shared/roomMembership';

const props = defineProps<{
  roomCode: string;
  players: Player[];
}>();

const emit = defineEmits<{
  start: [];
  rename: [playerId: string];
  kick: [playerId: string];
}>();

const lastClickAt = new Map<string, number>();

const onPlayerClick = (playerId: string) => {
  const now = Date.now();
  const previous = lastClickAt.get(playerId) || 0;
  if (now - previous < 450) {
    lastClickAt.delete(playerId);
    emit('rename', playerId);
    return;
  }
  lastClickAt.set(playerId, now);
};

const requestUrl = useRequestURL();
const pageOrigin = ref(requestUrl.origin);

onMounted(() => {
  pageOrigin.value = window.location.origin;
});

const joinUrl = computed(() => joinPageUrl(pageOrigin.value, props.roomCode));
const joinHost = computed(() => joinHostLabel(pageOrigin.value));
const qrSrc = ref('');
const onlineCount = computed(() => props.players.filter((player) => player.connected !== false).length);
const canStart = computed(() => onlineCount.value >= 1);
const rosterLabel = computed(() => {
  if (onlineCount.value === props.players.length) {
    return `Агенты в игре · ${props.players.length} из ${MAX_PLAYERS}`;
  }
  return `В сети ${onlineCount.value} · всего ${props.players.length} из ${MAX_PLAYERS}`;
});

watch(joinUrl, async (url) => {
  qrSrc.value = await QRCode.toDataURL(url, {
    width: 280,
    margin: 1,
    color: { dark: '#0c234a', light: '#ffffff' },
  });
}, { immediate: true });
</script>

<template>
  <div class="hl">
    <section class="hl-panel">
      <!-- Game Logo at the top -->
      <div class="hl-logo-row">
        <div
          class="hl-logo"
          role="img"
          aria-label="ВШЭшпионаж"
        />
      </div>

      <!-- Main Info Card with beveled / chamfered corners -->
      <div class="hl-card-wrap">
        <div class="hl-card">
          <div class="hl-card-left">
            <div class="hl-sub-label">ЗАЙДИТЕ НА</div>
            <div class="hl-url">{{ joinHost }}</div>
            <div class="hl-pink-bar" />

            <div class="hl-sub-label hl-code-label">КОД КОМНАТЫ</div>
            <div class="hl-code" :aria-label="roomCode">
              <span
                v-for="(symbol, index) in roomCode"
                :key="`${symbol}-${index}`"
                aria-hidden="true"
                :style="{ animationDelay: `${index * 150}ms` }"
              >{{ symbol }}</span>
            </div>
          </div>

          <div class="hl-card-right">
            <div class="hl-qr-frame">
              <img v-if="qrSrc" :src="qrSrc" alt="QR-код комнаты">
            </div>
          </div>
        </div>
      </div>

      <!-- Agents header -->
      <div class="hl-agents-label">
        {{ rosterLabel }}
      </div>

      <!-- Player Cards Row: Tall white squircle cards -->
      <div class="hl-players-row">
        <div v-if="!players.length" class="hl-empty">
          <p class="hl-empty-title">Пока никого нет</p>
          <p class="hl-empty-copy">Покажите код или QR — игроки появятся в этом ряду.</p>
        </div>
        <div
          v-for="player in players"
          :key="player.id"
          class="hl-player-card"
          :class="{ 'is-offline': player.connected === false }"
          role="button"
          tabindex="0"
          :title="`Двойной клик — другое имя: ${player.name || 'Агент'}`"
          @click="onPlayerClick(player.id)"
          @keydown.enter.prevent="emit('rename', player.id)"
        >
          <button
            type="button"
            class="hl-kick"
            :aria-label="`Убрать из комнаты: ${player.name || 'Агент'}`"
            @click.stop="emit('kick', player.id)"
          >
            ×
          </button>
          <span v-if="player.connected === false" class="hl-offline-dot" title="Нет связи" />
          <div class="hl-player-avatar" aria-hidden="true">
            <PlayerGameAvatar
              :avatar="player.avatar"
              :alt="player.name || 'Агент'"
              :size="64"
            />
          </div>
          <span class="hl-player-name">{{ player.name || 'Агент' }}</span>
        </div>

      </div>
      <p v-if="players.length" class="hl-hint">Двойной клик — новое имя. Крестик — убрать из комнаты.</p>

      <!-- Bottom Button / Bar: Hexagonal with pointed chevron ends -->
      <button
        type="button"
        class="hl-action-bar"
        :class="{ 'is-clickable': canStart }"
        :disabled="!canStart"
        @click="canStart && emit('start')"
      >
        <span class="hl-status-dot" />
        <span class="hl-action-text">
          {{ canStart ? 'НАЧАТЬ ИГРУ' : (players.length ? 'ЖДЁМ СВЯЗИ...' : 'ЖДЁМ ИГРОКОВ') }}
        </span>
      </button>
    </section>
  </div>
</template>

<style scoped>
.hl {
  position: fixed;
  inset: 0;
  z-index: 25;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  padding: 3vh 2.4vw 3vh 54%;
  box-sizing: border-box;
  pointer-events: auto;
}

.hl-panel {
  container-type: inline-size;
  width: 100%;
  max-width: 600px;
  min-height: 88vh;
  display: flex;
  flex-direction: column;
}

.hl-logo-row {
  display: flex;
  align-items: flex-start;
  margin-bottom: 8px;
}

.hl-logo {
  width: min(72%, 340px);
  aspect-ratio: 673 / 475;
  background: url('/images/graphics/logo_lobby.png?v=2') left center / contain no-repeat;
}

.hl-card-wrap {
  position: fixed;
  left: 2.5vw;
  bottom: 3vh;
  z-index: 2;
  width: 45vw;
  max-width: 500px;
  filter: drop-shadow(0 16px 32px rgba(0, 10, 36, 0.45));
}

.hl-card {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 18px 20px;
  background: #ffffff;
  min-height: 190px;
  padding: 24px 22px 22px 34px;
  color: #0c234a;
  box-sizing: border-box;
  clip-path: polygon(
    7% 0,
    96% 5%,
    100% 12%,
    100% 92%,
    96% 100%,
    7% 100%,
    0 90%,
    0 10%
  );
}

.hl-card-left {
  min-width: 0;
}

.hl-sub-label {
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.12em;
  color: #0c234a;
  text-transform: uppercase;
}

.hl-url {
  margin-top: 4px;
  font-size: clamp(18px, 5.4cqi, 36px);
  font-weight: 900;
  line-height: 1.05;
  letter-spacing: -0.03em;
  color: #0c234a;
  text-transform: uppercase;
  overflow-wrap: anywhere;
}

.hl-pink-bar {
  height: 6px;
  width: min(240px, 100%);
  background: #ff3b8d;
  border-radius: 999px;
  margin-top: 7px;
}

.hl-code-label {
  margin-top: 16px;
}

.hl-code {
  display: flex;
  align-items: flex-end;
  font-size: clamp(48px, 13cqi, 72px);
  font-weight: 900;
  line-height: 0.92;
  letter-spacing: -0.04em;
  color: #0c234a;
  text-transform: uppercase;
  margin-top: 2px;
}

.hl-code span {
  display: inline-block;
  animation: code-hop 2.4s cubic-bezier(0.3, 0.7, 0.35, 1) infinite;
  transform-origin: center bottom;
}

@keyframes code-hop {
  0%, 7%, 18%, 100% {
    transform: translateY(0) scale(1);
  }
  11% {
    transform: translateY(-12px) scale(1.06);
  }
  15% {
    transform: translateY(1px) scale(0.98);
  }
}

.hl-card-right {
  align-self: center;
}

.hl-qr-frame {
  width: clamp(104px, 22cqi, 126px);
  height: clamp(104px, 22cqi, 126px);
  padding: 7px;
  border: 3px solid #0c234a;
  border-radius: 14px;
  background: #ffffff;
  box-sizing: border-box;
}

.hl-qr-frame img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

/* 3. Agents in game status */
.hl-agents-label {
  margin: auto 0 8px;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: #ffffff;
  text-shadow: 0 2px 6px rgba(0, 0, 0, 0.5);
}

/* 4. Player Cards: White rounded squircle containers */
.hl-players-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  min-height: 116px;
  max-height: min(232px, 28vh);
  overflow-y: auto;
  align-content: flex-start;
}

.hl-empty {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-height: 140px;
  padding: 8px 4px 12px;
  color: #fff;
}

.hl-empty-title {
  margin: 0;
  font-size: 22px;
  font-weight: 900;
  letter-spacing: -0.02em;
}

.hl-empty-copy {
  margin: 6px 0 0;
  max-width: 34ch;
  font-size: 14px;
  font-weight: 650;
  line-height: 1.4;
  color: rgba(255, 255, 255, 0.84);
}

.hl-player-card {
  --hl-name-h: 18px;
  position: relative;
  flex: 0 0 calc((100% - 32px) / 5);
  min-width: 68px;
  height: 108px;
  background: #ffffff;
  border: 0;
  border-radius: 16px 16px 22px 22px;
  padding: 0;
  box-shadow: 0 8px 18px rgba(0, 8, 30, 0.28);
  box-sizing: border-box;
  cursor: pointer;
  user-select: none;
  font: inherit;
  color: #0c234a;
  overflow: hidden;
  -webkit-appearance: none;
  appearance: none;
}

.hl-player-card.is-offline {
  opacity: 0.55;
}

.hl-player-card:hover {
  transform: translateY(-2px);
}

.hl-kick {
  position: absolute;
  top: 2px;
  right: 2px;
  z-index: 3;
  width: 18px;
  height: 18px;
  border: 0;
  border-radius: 999px;
  padding: 0;
  background: #0c234a;
  color: #ffffff;
  font-size: 14px;
  font-weight: 900;
  line-height: 18px;
  cursor: pointer;
}

.hl-kick:hover {
  background: #ff3b8d;
}

.hl-offline-dot {
  position: absolute;
  top: 6px;
  left: 6px;
  z-index: 3;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #94a3b8;
  box-shadow: 0 0 0 2px #ffffff;
}

.hl-hint {
  margin: 6px 0 0;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: rgba(255, 255, 255, 0.82);
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
}

.hl-player-card:active {
  transform: translateY(0) scale(0.98);
}

.hl-player-avatar {
  position: absolute;
  left: 4px;
  right: 4px;
  top: 6px;
  bottom: calc(var(--hl-name-h) + 8px);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  pointer-events: none;
}

.hl-player-avatar :deep(.avatar-frame) {
  max-width: 100%;
  max-height: 100%;
}

.hl-player-avatar :deep(canvas),
.hl-player-avatar :deep(img) {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.hl-player-name {
  position: absolute;
  left: 4px;
  right: 4px;
  bottom: 6px;
  z-index: 2;
  height: var(--hl-name-h);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 900;
  line-height: 1;
  color: #0c234a;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 5. Bottom Action Bar: Hexagonal shape with pointed ends */
.hl-action-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  width: 100%;
  height: 60px;
  margin-top: 10px;
  border: none;
  background: #9bb8ea;
  color: #0c234a;
  font-size: 16px;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  clip-path: polygon(
    3% 0,
    96% 0,
    100% 28%,
    97% 100%,
    2% 100%,
    0 52%
  );
  box-sizing: border-box;
  transition: all 0.2s ease;
  cursor: default;
}

.hl-action-bar.is-clickable {
  cursor: pointer;
  background: #a8c4fa;
}

.hl-action-bar.is-clickable:hover {
  background: #bad3ff;
  filter: drop-shadow(0 4px 14px rgba(148, 175, 234, 0.5));
}

.hl-action-bar.is-clickable:active {
  transform: scale(0.99);
}

.hl-status-dot {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #ff2e8c;
  box-shadow: 0 0 10px rgba(255, 46, 140, 0.85);
  animation: pulse-dot 1.6s infinite ease-in-out;
}

@keyframes pulse-dot {
  0%, 100% {
    transform: scale(1);
    opacity: 1;
  }
  50% {
    transform: scale(1.25);
    opacity: 0.8;
  }
}

@media (max-width: 1100px) {
  .hl {
    padding: 24px;
    justify-content: center;
    background: #06193d;
  }

  .hl-panel {
    max-width: 100%;
  }
}
</style>
