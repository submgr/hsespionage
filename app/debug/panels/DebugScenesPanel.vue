<script setup lang="ts">
import { hasDebugRuntime, useDebugRuntime } from '../registry';
import type { DebugRoundType, DebugScene } from '../types';

const roundType = ref<DebugRoundType>('slider');
const playerCount = ref(4);
const play = ref(false);

const scenes: { id: DebugScene; label: string }[] = [
  { id: 'landing', label: 'Лендинг' },
  { id: 'skin', label: 'Скин' },
  { id: 'lobby', label: 'Лобби' },
  { id: 'game_intro', label: 'Интро игры' },
  { id: 'countdown', label: '3-2-1' },
  { id: 'round_intro', label: 'Раунд' },
  { id: 'question_intro', label: 'Интро вопроса' },
  { id: 'question', label: 'Вопрос' },
  { id: 'results', label: 'Результаты' },
  { id: 'round_leaderboard', label: 'Топ раунда' },
  { id: 'survey', label: 'Опросник' },
  { id: 'game_over', label: 'Финал' },
];

const apply = (scene: DebugScene) => {
  if (!hasDebugRuntime()) return;
  useDebugRuntime().applyScene(scene, { roundType: roundType.value, play: play.value, playerCount: playerCount.value });
};
</script>

<template>
  <div class="space-y-3">
    <div>
      <div class="text-[10px] font-black uppercase tracking-wider text-yellow-300 mb-1">Раунд</div>
      <div class="flex flex-wrap gap-1">
        <button
          v-for="rt in (['slider', 'higher_lower', 'ordering'] as DebugRoundType[])"
          :key="rt"
          class="px-2 py-1 rounded text-[10px] font-bold"
          :class="roundType === rt ? 'bg-yellow-400 text-black' : 'bg-white/10 hover:bg-white/20'"
          @click="roundType = rt"
        >
          {{ rt === 'slider' ? 'Слайдер' : rt === 'higher_lower' ? 'Больше/меньше' : 'Порядок' }}
        </button>
      </div>
    </div>

    <div>
      <div class="text-[10px] font-black uppercase tracking-wider text-cyan-300 mb-1">Игроков в демо</div>
      <div class="flex flex-wrap gap-1">
        <button
          v-for="cnt in [4, 8, 16, 32]"
          :key="cnt"
          class="px-2 py-1 rounded text-[10px] font-bold"
          :class="playerCount === cnt ? 'bg-cyan-400 text-black' : 'bg-white/10 hover:bg-white/20'"
          @click="playerCount = cnt"
        >
          {{ cnt }} игр.
        </button>
      </div>
    </div>

    <label class="flex items-center gap-2 text-xs text-purple-200 cursor-pointer">
      <input v-model="play" type="checkbox" class="accent-yellow-400">
      Проиграть анимацию
    </label>

    <div class="grid grid-cols-2 gap-1.5">
      <button
        v-for="scene in scenes"
        :key="scene.id"
        class="bg-white/10 hover:bg-pink-500/80 font-black text-[11px] py-2 rounded-lg transition-colors"
        @click="apply(scene.id)"
      >
        {{ scene.label }}
      </button>
    </div>
  </div>
</template>
