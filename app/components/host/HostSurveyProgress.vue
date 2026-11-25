<script setup lang="ts">
import type { Player } from '~~/server/utils/gameState';
import ScrollingName from '~/components/player/ScrollingName.vue';

/** Host screen during the research survey: how many players have answered, and a button to reveal winners. */
const props = defineProps<{
  players: Player[];
  surveyReady?: Record<string, boolean>;
  finishing: boolean;
}>();

const emit = defineEmits<{ finish: [] }>();

const completedCount = computed(() => Object.values(props.surveyReady ?? {}).filter(Boolean).length);
</script>

<template>
  <div class="survey-host w-full max-w-3xl text-center px-4">
    <div class="survey-host-kicker">Финальный опрос исследования</div>
    <h1 class="survey-host-title">Перед тем как узнать победителей…</h1>
    <p class="survey-host-lead">
      Ответьте на несколько коротких вопросов на своих телефонах. Ваши ответы помогут сделать университет лучше.
    </p>

    <div class="survey-host-card">
      <div class="survey-host-count">
        <span class="survey-host-count-num">{{ completedCount }}<i>/{{ players.length }}</i></span>
        <span class="survey-host-count-label">ответили</span>
      </div>
      <div class="survey-host-bar">
        <div
          class="survey-host-bar-fill"
          :style="{ width: `${players.length ? Math.round((completedCount / players.length) * 100) : 0}%` }"
        ></div>
      </div>

      <div class="survey-host-grid custom-scrollbar">
        <div
          v-for="p in players"
          :key="p.id"
          class="survey-host-chip"
          :class="{ 'is-ready': surveyReady?.[p.id] }"
        >
          <div class="survey-host-avatar">
            <PlayerGameAvatar :avatar="p.avatar" :alt="p.name" :size="44" />
            <span v-if="surveyReady?.[p.id]" class="survey-host-check" aria-label="готов">
              <svg viewBox="0 0 12 12"><path d="M2.5 6.2 5 8.6 9.5 3.6" /></svg>
            </span>
          </div>
          <span class="survey-host-name"><ScrollingName :name="p.name" /></span>
        </div>
      </div>
    </div>

    <div class="flex justify-center">
      <button
        type="button"
        class="btn-jackbox btn-yellow px-8 py-3 text-lg sm:text-xl disabled:opacity-60 disabled:cursor-wait"
        :disabled="finishing"
        @click="emit('finish')"
      >
        {{ finishing ? 'Подводим итоги…' : 'Показать победителей' }}
      </button>
    </div>
  </div>
</template>

<!-- Not scoped: moved 1:1 from pages/index.vue, where these were global. -->
<style>
/* ---------- Survey (host): white card, same family as lobby cards ---------- */
.survey-host {
  padding-top: 3.5rem;
}

.survey-host-kicker {
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: rgba(255, 255, 255, 0.7);
}

.survey-host-title {
  margin: 10px 0 12px;
  font-size: clamp(2rem, 3.4vw, 3.4rem);
  font-weight: 800;
  line-height: 1.1;
  letter-spacing: -0.015em;
  color: #ffffff;
  text-wrap: balance;
}

.survey-host-lead {
  max-width: 34rem;
  margin: 0 auto 28px;
  font-size: clamp(1rem, 1.2vw, 1.2rem);
  font-weight: 500;
  line-height: 1.45;
  color: rgba(255, 255, 255, 0.82);
}

.survey-host-card {
  margin-bottom: 28px;
  padding: 26px 30px 24px;
  border-radius: 24px;
  background: #ffffff;
  color: #0c234a;
  box-shadow: 0 18px 40px rgba(8, 21, 48, 0.35);
  text-align: left;
}

.survey-host-count {
  display: flex;
  align-items: baseline;
  gap: 12px;
}

.survey-host-count-num {
  font-family: 'Unbounded', 'Rubik', sans-serif;
  font-size: 44px;
  font-weight: 800;
  line-height: 1;
  letter-spacing: -0.03em;
  font-variant-numeric: tabular-nums;
}

.survey-host-count-num i {
  font-style: normal;
  color: rgba(12, 35, 74, 0.35);
}

.survey-host-count-label {
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: rgba(12, 35, 74, 0.55);
}

.survey-host-bar {
  height: 12px;
  margin: 14px 0 22px;
  border-radius: 999px;
  background: #e6eaf2;
  overflow: hidden;
}

.survey-host-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: #ff2e8c;
  transition: width 0.5s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.survey-host-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(84px, 1fr));
  gap: 12px 8px;
  max-height: 17rem;
  overflow-y: auto;
}

.survey-host-chip {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  min-width: 0;
  opacity: 0.45;
  transition: opacity 0.3s ease;
}

.survey-host-chip.is-ready {
  opacity: 1;
}

.survey-host-avatar {
  position: relative;
  width: 52px;
  height: 52px;
  border-radius: 14px;
  background: #eef2f8;
  display: flex;
  align-items: center;
  justify-content: center;
}

.survey-host-check {
  position: absolute;
  top: -6px;
  right: -6px;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  background: #10b981;
  border: 2px solid #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
}

.survey-host-check svg {
  width: 10px;
  height: 10px;
  fill: none;
  stroke: #ffffff;
  stroke-width: 2.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.survey-host-name {
  width: 100%;
  overflow: hidden;
  font-size: 13px;
  font-weight: 700;
  text-align: center;
  color: #0c234a;
}
</style>
