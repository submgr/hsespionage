<script setup lang="ts">
import type { GameState } from '~~/server/utils/gameState';
import PlayerWaitSheet from '~/components/player/PlayerWaitSheet.vue';
import { shortQuestionText } from '~/utils/roundResults';

/**
 * Phone view for the non-slider rounds: round 2 (pick A or B — which percentage
 * is higher) and round 3 (order three facts from highest to lowest).
 * Round 1 uses PlayerQuestionSlider instead.
 */
defineProps<{
  game: GameState;
  round: { emoji: string; name: string; questionCount: number };
  /** 0–100, progress across all questions of the game. */
  progressPercent: number;
  hasGuessed: boolean;
  currentPlayerId: string;
  /** Round 3: question indices in the player's current order. */
  orderingItems: number[];
}>();

const emit = defineEmits<{
  choose: [choice: 'A' | 'B'];
  move: [position: number, direction: 'up' | 'down'];
  submit: [];
}>();

const cardLine = (text?: string | null) => {
  const short = shortQuestionText(text);
  if (!short) return '';
  return short.charAt(0).toUpperCase() + short.slice(1);
};
</script>

<template>
  <div class="w-full">
    <div class="choice max-w-3xl px-2 md:px-0 mx-auto">
      <div class="choice-progress">
        <div class="choice-progress-meta">
          <span>{{ round.name }}</span>
          <span>Вопрос {{ game.currentQuestionInRound + 1 }} из {{ round.questionCount }}</span>
        </div>
        <div
          class="choice-progress-track"
          role="progressbar"
          :aria-valuenow="Math.round(progressPercent)"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-label="`${round.name}, вопрос ${game.currentQuestionInRound + 1} из ${round.questionCount}`"
        >
          <div class="choice-progress-fill" :style="{ width: progressPercent + '%' }"></div>
        </div>
      </div>

      <!-- ==================== ROUND 2: HIGHER/LOWER ==================== -->
      <template v-if="game.currentRoundType === 'higher_lower'">
        <Transition name="question">
          <div v-if="!hasGuessed" class="w-full max-w-2xl mx-auto">
            <GameCardQuestion class="mb-4 md:mb-6 min-h-[90px] md:min-h-[120px]">
              <div class="text-[#0c234a] text-lg md:text-2xl font-black">
                Где процент ВЫШЕ?
              </div>
            </GameCardQuestion>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              <GameCardAnswer as="button" type="button" class="choice-answer" side="left" badge="А" badge-color="blue" clickable @click="emit('choose', 'A')">
                <div class="text-[#0c234a] text-base md:text-xl font-black leading-snug">
                  {{ cardLine(game.currentPair?.questionA?.text) }}
                </div>
              </GameCardAnswer>

              <GameCardAnswer as="button" type="button" class="choice-answer" side="right" badge="Б" badge-color="red" clickable @click="emit('choose', 'B')">
                <div class="text-[#0c234a] text-base md:text-xl font-black leading-snug">
                  {{ cardLine(game.currentPair?.questionB?.text) }}
                </div>
              </GameCardAnswer>
            </div>
            <p class="choice-stake">−200 очков, если промахнётесь</p>
          </div>
        </Transition>

        <Transition name="fade">
          <PlayerWaitSheet
            v-if="hasGuessed"
            tone="emerald"
            compact
            tight
            title="Выбор сделан!"
            title-class="text-emerald-600"
            status="Ждём остальных игроков..."
            status-dot="bg-amber-500 animate-pulse"
            status-class="mt-1"
          >
            <template #icon>
              <svg class="w-7 h-7 text-emerald-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="20 6 9 17 4 12"></polyline>
              </svg>
            </template>
            <div class="text-2xl sm:text-3xl font-black my-2 font-mono" :class="game.answers[currentPlayerId] === 'A' ? 'text-blue-600' : 'text-rose-600'">
              {{ game.answers[currentPlayerId] === 'A' ? 'ВАРИАНТ А' : 'ВАРИАНТ Б' }}
            </div>
          </PlayerWaitSheet>
        </Transition>
      </template>

      <!-- ==================== ROUND 3: ORDERING ==================== -->
      <template v-if="game.currentRoundType === 'ordering'">
        <Transition name="question">
          <div v-if="!hasGuessed" class="w-full">
            <GameCardQuestion class="mb-4 md:mb-6 min-h-[90px] md:min-h-[120px]">
              <div class="text-[#0c234a] text-lg md:text-xl font-black">
                Расставь от БОЛЬШЕГО к меньшему
              </div>
            </GameCardQuestion>
            <ol class="order-list">
              <li
                v-for="(itemIdx, position) in orderingItems"
                :key="itemIdx"
                class="order-card"
              >
                <span class="order-rank">{{ position + 1 }}</span>
                <p class="order-text">{{ cardLine(game.questionTriplet?.questions[itemIdx]?.text) }}</p>
                <div class="order-moves">
                  <button
                    type="button"
                    aria-label="Поднять выше"
                    :disabled="position === 0"
                    @click="emit('move', position, 'up')"
                  >
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M3 10.5 8 5.5l5 5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
                    </svg>
                  </button>
                  <button
                    type="button"
                    aria-label="Опустить ниже"
                    :disabled="position === orderingItems.length - 1"
                    @click="emit('move', position, 'down')"
                  >
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="M3 5.5 8 10.5l5-5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
                    </svg>
                  </button>
                </div>
              </li>
            </ol>
            <button type="button" class="choice-submit" @click="emit('submit')">
              Подтвердить порядок
            </button>
            <p class="choice-stake">+3000 очков за точный порядок</p>
          </div>
        </Transition>

        <Transition name="fade">
          <PlayerWaitSheet
            v-if="hasGuessed"
            tone="emerald"
            compact
            tight
            title="Порядок сохранён!"
            title-class="text-emerald-600"
            subtitle="Ваш ответ принят и отправлен на главный экран"
            subtitle-class="mb-3"
            status="Ждём остальных игроков..."
            status-dot="bg-amber-500 animate-pulse"
          >
            <template #icon>
              <svg class="w-7 h-7 text-emerald-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="20 6 9 17 4 12"></polyline>
              </svg>
            </template>
          </PlayerWaitSheet>
        </Transition>
      </template>
    </div>
  </div>
</template>

<style scoped>
.choice-progress {
  margin: 0 0 14px;
  padding: 10px 12px 11px;
  border-radius: 16px;
  background: rgba(246, 249, 252, 0.94);
  color: #16385c;
  box-shadow: 0 8px 22px rgba(12, 35, 74, 0.16);
}

.choice-progress-meta {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.01em;
}

.choice-progress-track {
  height: 6px;
  margin-top: 8px;
  border-radius: 999px;
  background: #d5e3f0;
  overflow: hidden;
}

.choice-progress-fill {
  height: 100%;
  border-radius: inherit;
  background: #e0509a;
  transition: width 0.45s ease;
}

.order-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.order-card {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 84px;
  padding: 12px 12px 12px 14px;
  border-radius: 20px;
  background: rgba(246, 249, 252, 0.96);
  color: #0c234a;
  box-shadow: 0 8px 22px rgba(12, 35, 74, 0.16);
}

.order-rank {
  flex: none;
  width: 28px;
  font-size: 22px;
  font-weight: 900;
  line-height: 1;
  color: #e0509a;
  font-variant-numeric: tabular-nums;
}

.order-text {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: 15px;
  font-weight: 800;
  line-height: 1.28;
}

.order-moves {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.order-moves button {
  width: 44px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 12px;
  background: #0c234a;
  color: #fff;
  cursor: pointer;
}

.order-moves button:focus-visible {
  outline: 3px solid #ffe14d;
  outline-offset: 2px;
}

.order-moves button:disabled {
  background: #d5e0ea;
  color: #8ea0b5;
  cursor: default;
}

.choice-submit {
  width: 100%;
  margin-top: 14px;
  min-height: 52px;
  border: 0;
  border-radius: 22px;
  background: #e0509a;
  color: #fff;
  font-size: 16px;
  font-weight: 800;
  cursor: pointer;
}

.choice-submit:hover {
  background: #ef6aaa;
}

.choice-submit:focus-visible {
  outline: 3px solid #0c234a;
  outline-offset: 3px;
}

.choice-submit:active {
  transform: scale(0.98);
}

.choice-stake {
  width: fit-content;
  max-width: 100%;
  margin: 12px auto 0;
  padding: 7px 12px;
  border-radius: 999px;
  background: #ffe14d;
  color: #0c234a;
  font-size: 13px;
  font-weight: 800;
  line-height: 1.3;
  text-align: center;
}
</style>
