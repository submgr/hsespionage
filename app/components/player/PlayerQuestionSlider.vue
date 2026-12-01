<script setup lang="ts">
export type PlayerChip = {
  id: string;
  name: string;
  avatar?: string;
};

const props = defineProps<{
  questionText: string;
  progressLabel?: string;
  guessPercentage: number;
  hasGuessed: boolean;
  timer: number;
  players: PlayerChip[];
  currentPlayerId: string;
  answers: Record<string, number | string | number[]>;
}>();

const emit = defineEmits<{
  'update:guessPercentage': [value: number];
  submit: [];
  back: [];
}>();

const onSlider = (e: Event) => {
  if (props.hasGuessed) return;
  emit('update:guessPercentage', Number((e.target as HTMLInputElement).value));
};

const percentFor = (player: PlayerChip): string => {
  if (player.id === props.currentPlayerId) {
    const locked = props.answers[player.id];
    if (typeof locked === 'number') return `${locked}%`;
    return `${props.guessPercentage}%`;
  }
  const answer = props.answers[player.id];
  return typeof answer === 'number' ? `${answer}%` : '';
};
</script>

<template>
  <div class="pq">
    <button type="button" class="pq-back" aria-label="Назад" @click="emit('back')">
      <svg width="13" height="22" viewBox="0 0 13 22" fill="none">
        <path d="M11 1.5 2 11l9 9.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </button>

    <div class="pq-timer" :class="{ 'is-low': timer <= 10 }">{{ timer }}</div>

    <div class="pq-bottom">
      <div class="pq-sheet">
        <p v-if="progressLabel" class="pq-progress">{{ progressLabel }}</p>
        <p class="pq-question">{{ hasGuessed ? 'Смотри на экран' : questionText }}</p>

        <div class="pq-panel">
          <template v-if="hasGuessed">
            <div class="pq-pct">{{ guessPercentage }}%</div>
            <p class="pq-wait">Результаты показываются на главном экране</p>
          </template>

          <template v-else>
            <div class="pq-pct">{{ guessPercentage }}%</div>

            <div class="pq-slider-row">
              <span class="pq-edge">0%</span>
              <input
                type="range"
                min="0"
                max="100"
                :value="guessPercentage"
                class="pq-slider"
                aria-label="Ваш процент"
                @input="onSlider"
              >
              <span class="pq-edge pq-edge-right">100%</span>
            </div>

            <div class="pq-actions">
              <button type="button" class="pq-go" @click="emit('submit')">
                Отправить
              </button>
            </div>
          </template>
        </div>
      </div>

      <div class="pq-birds">
        <div v-for="player in players" :key="player.id" class="pq-bird">
          <PlayerGameAvatar :avatar="player.avatar" :alt="player.name" :size="46" />
          <span>{{ percentFor(player) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pq {
  position: fixed;
  inset: 0;
  z-index: 20;
  pointer-events: none;
  color: #16385c;
}

.pq-back,
.pq-timer,
.pq-bottom {
  pointer-events: auto;
}

.pq-back {
  position: absolute;
  top: max(18px, env(safe-area-inset-top));
  left: 20px;
  width: 44px;
  height: 44px;
  padding: 0;
  border: none;
  border-radius: 14px;
  background: none;
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  filter: drop-shadow(0 1px 3px rgba(22, 56, 92, 0.35));
}

.pq-back:focus-visible {
  outline: 3px solid #ffe14d;
  outline-offset: 2px;
}

.pq-timer {
  position: absolute;
  top: max(14px, env(safe-area-inset-top));
  right: 18px;
  min-width: 42px;
  height: 42px;
  padding: 0 10px;
  border: 3px solid rgba(255, 255, 255, 0.95);
  border-radius: 15px;
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 19px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-shadow: 0 1px 3px rgba(22, 56, 92, 0.3);
}

.pq-timer.is-low {
  background: #e0509a;
  border-color: #fff;
  color: #fff;
  text-shadow: none;
}

.pq-bottom {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 0 6px max(18px, env(safe-area-inset-bottom));
}

.pq-sheet {
  background: #fbf6ec;
  border: 2px solid #dfd3c0;
  border-radius: 24px;
  padding: 6px;
  box-shadow: 0 10px 30px rgba(12, 35, 74, 0.28);
}

.pq-progress {
  margin: 0;
  padding: 12px 20px 0;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #8a6a45;
}

.pq-question {
  margin: 0;
  padding: 18px 20px 16px;
  font-size: 16px;
  line-height: 1.32;
  font-weight: 800;
  letter-spacing: -0.01em;
  color: #0c234a;
}

.pq-panel {
  background: #ffffff;
  border: 1px solid #ebdccb;
  border-radius: 20px;
  padding: 16px 20px 16px;
}

.pq-pct {
  font-size: 34px;
  font-weight: 800;
  line-height: 1;
  letter-spacing: -0.035em;
  color: #16385c;
}

.pq-slider-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 14px;
}

.pq-edge {
  flex: none;
  font-size: 12px;
  font-weight: 600;
  color: #7d92aa;
}

.pq-edge-right {
  text-align: right;
}

.pq-slider {
  -webkit-appearance: none;
  appearance: none;
  flex: 1;
  min-width: 0;
  height: 7px;
  border-radius: 999px;
  background: #b7cfe4;
  outline: none;
}

.pq-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: #e0509a;
  border: 3px solid #fff;
  box-shadow: 0 1px 5px rgba(224, 80, 154, 0.4);
  cursor: pointer;
}

.pq-slider::-moz-range-thumb {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: #e0509a;
  border: 3px solid #fff;
  box-shadow: 0 1px 5px rgba(224, 80, 154, 0.4);
  cursor: pointer;
}

.pq-slider:focus-visible {
  outline: none;
}

.pq-slider:focus-visible::-webkit-slider-thumb {
  box-shadow: 0 0 0 4px rgba(12, 35, 74, 0.28);
}

.pq-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 18px;
}

.pq-go {
  min-width: 46%;
  padding: 13px 28px;
  border: none;
  border-radius: 22px;
  background: #e0509a;
  color: #fff;
  font-size: 16px;
  font-weight: 800;
  cursor: pointer;
}

.pq-go:hover:not(:disabled) {
  background: #ef6aaa;
}

.pq-go:focus-visible {
  outline: 3px solid #0c234a;
  outline-offset: 3px;
}

.pq-go:disabled {
  opacity: 0.6;
}

.pq-go:not(:disabled):active {
  transform: scale(0.98);
}

.pq-wait {
  margin: 12px 0 2px;
  font-size: 15px;
  line-height: 1.35;
  font-weight: 600;
  color: #7d92aa;
}

.pq-birds {
  display: flex;
  justify-content: space-evenly;
  align-items: flex-end;
  gap: 4px;
  margin-top: 22px;
}

.pq-bird {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.pq-bird :deep(.avatar-composer) {
  width: 46px;
  height: 46px;
  border-radius: 50%;
  background: #fff;
}

.pq-bird span {
  font-size: 13px;
  font-weight: 700;
  color: #16385c;
  font-variant-numeric: tabular-nums;
  min-height: 1em;
}
</style>
