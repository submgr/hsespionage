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
</script>

<template>
  <div class="w-full">
    <div class="max-w-3xl px-2 md:px-0 mx-auto">
      <!-- Progress bar -->
      <div class="mb-4 md:mb-8">
        <div class="flex justify-between text-xs md:text-sm font-bold text-purple-200 mb-1.5">
          <span>{{ round.emoji }} {{ round.name }} — Вопрос {{ game.currentQuestionInRound + 1 }}/{{ round.questionCount }}</span>
        </div>
        <div class="w-full bg-black/40 h-1.5 md:h-2 rounded-full overflow-hidden">
          <div
            class="bg-gradient-to-r from-pink-500 to-purple-500 h-full transition-all duration-500"
            :style="{ width: progressPercent + '%' }"
          ></div>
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
              <GameCardAnswer side="left" badge="A" badge-color="blue" clickable @click="emit('choose', 'A')">
                <div class="text-[#0c234a] text-base md:text-xl font-black leading-snug">
                  {{ shortQuestionText(game.currentPair?.questionA?.text) }}
                </div>
              </GameCardAnswer>

              <GameCardAnswer side="right" badge="B" badge-color="red" clickable @click="emit('choose', 'B')">
                <div class="text-[#0c234a] text-base md:text-xl font-black leading-snug">
                  {{ shortQuestionText(game.currentPair?.questionB?.text) }}
                </div>
              </GameCardAnswer>
            </div>
            <div class="text-center mt-4 text-yellow-400 text-sm font-bold animate-pulse">-200 очков за ошибку!</div>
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
              {{ game.answers[currentPlayerId] === 'A' ? 'ВАРИАНТ A' : 'ВАРИАНТ B' }}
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
            <div class="space-y-3">
              <div
                v-for="(itemIdx, position) in orderingItems"
                :key="itemIdx"
                class="game-card p-4 flex items-center gap-4"
              >
                <div class="text-3xl font-black text-yellow-400 w-8">{{ position + 1 }}.</div>
                <div class="flex-1 text-white font-bold text-lg">
                  {{ shortQuestionText(game.questionTriplet?.questions[itemIdx]?.text) }}
                </div>
                <div class="flex flex-col gap-1">
                  <button
                    @click="emit('move', position, 'up')"
                    :disabled="position === 0"
                    class="w-10 h-10 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-30 disabled:cursor-not-allowed text-white font-bold"
                  >▲</button>
                  <button
                    @click="emit('move', position, 'down')"
                    :disabled="position === 2"
                    class="w-10 h-10 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-30 disabled:cursor-not-allowed text-white font-bold"
                  >▼</button>
                </div>
              </div>
            </div>
            <button @click="emit('submit')" class="btn-jackbox btn-green w-full text-xl py-4 mt-6">
              Подтвердить порядок
            </button>
            <div class="text-center mt-3 text-yellow-400 text-sm font-bold">+3000 очков за идеальный порядок</div>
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
