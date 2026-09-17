<script setup lang="ts">
import { ref, computed } from 'vue';
import { synthTap, synthChime } from '~/utils/soundSynthesizer';

export interface SurveyAnswers {
  retrospective_doubt?: number;
  belonging_succeed?: number;
  belonging_fit?: number;
  imposter_fear?: number;
  identity_threat?: number;
  ios_overlap?: number;
  intent_to_apply?: number;
  age_category?: string;
  gender?: string;
}

const props = defineProps<{
  isReady?: boolean;
}>();

const emit = defineEmits<{
  submit: [answers: SurveyAnswers];
  ctaClick: [];
}>();

const currentStep = ref(0);
const ctaClicked = ref(false);

const answers = ref<SurveyAnswers>({
  retrospective_doubt: undefined,
  belonging_succeed: undefined,
  belonging_fit: undefined,
  imposter_fear: undefined,
  identity_threat: undefined,
  ios_overlap: 3, // Default to a visible slight overlap
  intent_to_apply: 8,
  age_category: undefined,
  gender: undefined,
});

// 7 questions total
const TOTAL_STEPS = 7;

const questions = [
  {
    step: 0,
    type: 'likert',
    key: 'retrospective_doubt' as const,
    question: 'Вспомните начало экскурсии: насколько сильно вы сомневались в своих силах преуспеть в университете до этой игры?',
    labels: [
      'Совсем не сомневался(лась)',
      'Слабо сомневался(лась)',
      'Умеренно / Средне',
      'Сильно сомневался(лась)',
      'Очень сильно сомневался(лась)',
    ],
  },
  {
    step: 1,
    type: 'likert',
    key: 'belonging_succeed' as const,
    question: '«Люди вроде меня могут добиться успеха в этом университете»',
    labels: [
      'Полностью не согласен',
      'Скорее не согласен',
      'Затрудняюсь ответить',
      'Скорее согласен',
      'Полностью согласен',
    ],
  },
  {
    step: 2,
    type: 'likert',
    key: 'belonging_fit' as const,
    question: '«Я уверен(а), что смогу вписаться в студенческое сообщество этого университета»',
    labels: [
      'Полностью не согласен',
      'Скорее не согласен',
      'Затрудняюсь ответить',
      'Скорее согласен',
      'Полностью согласен',
    ],
  },
  {
    step: 3,
    type: 'likert',
    key: 'imposter_fear' as const,
    question: '«Боюсь, если поступлю, окружающие поймут, что я не такой умный(ая), как кажусь»',
    labels: [
      'Полностью не согласен',
      'Скорее не согласен',
      'Затрудняюсь ответить',
      'Скорее согласен',
      'Полностью согласен',
    ],
  },
  {
    step: 4,
    type: 'likert',
    key: 'identity_threat' as const,
    question: '«Беспокоюсь, что в случае неудачи люди подумают: «Ну, от таких, как он/она, другого и не ждали»»',
    labels: [
      'Полностью не согласен',
      'Скорее не согласен',
      'Затрудняюсь ответить',
      'Скорее согласен',
      'Полностью согласен',
    ],
  },
  {
    step: 5,
    type: 'ios',
    key: 'ios_overlap' as const,
    question: 'Насколько близко вы чувствуете себя к университету прямо сейчас?',
  },
  {
    step: 6,
    type: 'final_intent',
    key: 'intent_to_apply' as const,
    question: 'Оцените, насколько бы вы хотели подать заявку на поступление в ВШЭ:',
  },
];

const currentQuestion = computed(() => {
  if (currentStep.value >= TOTAL_STEPS) return null;
  return questions[currentStep.value];
});

const isStepValid = computed(() => {
  if (currentStep.value === 0) return answers.value.retrospective_doubt !== undefined;
  if (currentStep.value === 1) return answers.value.belonging_succeed !== undefined;
  if (currentStep.value === 2) return answers.value.belonging_fit !== undefined;
  if (currentStep.value === 3) return answers.value.imposter_fear !== undefined;
  if (currentStep.value === 4) return answers.value.identity_threat !== undefined;
  if (currentStep.value === 5) return answers.value.ios_overlap !== undefined;
  if (currentStep.value === 6) {
    return answers.value.age_category !== undefined && answers.value.gender !== undefined;
  }
  return true;
});

const selectLikert = (key: keyof SurveyAnswers, val: number) => {
  (answers.value as any)[key] = val;
  synthTap(0.18);
  // Automatically advance to next step after a tiny tactile delay
  window.setTimeout(() => {
    nextStep();
  }, 180);
};

const nextStep = () => {
  if (currentStep.value < TOTAL_STEPS - 1) {
    currentStep.value++;
    synthTap(0.12);
  } else if (currentStep.value === TOTAL_STEPS - 1) {
    // Finished survey!
    currentStep.value = TOTAL_STEPS;
    synthChime(0.28);
    emit('submit', { ...answers.value });
  }
};

const prevStep = () => {
  if (currentStep.value > 0) {
    currentStep.value--;
  }
};

const onCtaClick = () => {
  ctaClicked.value = true;
  emit('ctaClick');
  window.open('https://ba.hse.ru/', '_blank');
};

const iosDescriptions = [
  '1 — Совсем отдельно (нет связи)',
  '2 — Небольшое сближение',
  '3 — Легкая связь',
  '4 — Заметная связь',
  '5 — Тесная связь',
  '6 — Очень близкая связь',
  '7 — Полное слияние (чувствую себя частью)',
];
</script>

<template>
  <div class="survey-root">
    <div class="survey-sheet">
      
      <!-- SEGMENTED PROGRESS BAR (Top of card) -->
      <div class="survey-segments-wrapper">
        <div class="survey-segments">
          <div
            v-for="s in TOTAL_STEPS"
            :key="s"
            class="survey-segment"
            :class="{
              'is-completed': s - 1 < currentStep,
              'is-current': s - 1 === currentStep,
              'is-empty': s - 1 > currentStep
            }"
          ></div>
        </div>
        <div class="survey-step-caption">
          <span v-if="currentStep < TOTAL_STEPS">Вопрос {{ currentStep + 1 }} из {{ TOTAL_STEPS }}</span>
          <span v-else class="text-emerald-600 font-bold">Опрос завершён</span>
        </div>
      </div>

      <!-- QUESTION CONTAINER -->
      <div v-if="currentQuestion" class="survey-panel">
        <h3 class="survey-title">{{ currentQuestion.question }}</h3>

        <!-- 1. LIKERT SCALE (1 to 5) -->
        <div v-if="currentQuestion.type === 'likert'" class="likert-container">
          <div class="likert-buttons">
            <button
              v-for="n in 5"
              :key="n"
              type="button"
              class="likert-btn"
              :class="{ 'is-selected': (answers as any)[currentQuestion.key] === n }"
              @click="selectLikert(currentQuestion.key, n)"
            >
              <span class="likert-num">{{ n }}</span>
              <span class="likert-label">{{ currentQuestion.labels?.[n - 1] }}</span>
            </button>
          </div>
        </div>

        <!-- 2. INTERACTIVE IOS SCALE (Large tactile overlapping circles) -->
        <div v-else-if="currentQuestion.type === 'ios'" class="ios-interactive-container">
          
          <!-- Visual Circle Stage -->
          <div class="ios-stage">
            <svg viewBox="0 0 300 130" class="ios-stage-svg">
              <defs>
                <linearGradient id="meGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.85" />
                  <stop offset="100%" stop-color="#0284c7" stop-opacity="0.85" />
                </linearGradient>
                <linearGradient id="hseGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stop-color="#c084fc" stop-opacity="0.85" />
                  <stop offset="100%" stop-color="#7e22ce" stop-opacity="0.85" />
                </linearGradient>
                <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
                  <feDropShadow dx="0" dy="4" stdDeviation="4" flood-opacity="0.2"/>
                </filter>
              </defs>

              <!-- University circle (Stationary on the right) -->
              <circle
                cx="185"
                cy="65"
                r="46"
                fill="url(#hseGrad)"
                stroke="#ffffff"
                stroke-width="3"
                filter="url(#glow)"
              />
              <text x="185" y="71" font-size="14" font-weight="900" fill="#ffffff" text-anchor="middle" letter-spacing="0.05em">ВШЭ</text>

              <!-- "Me" circle (Interactive, slides rightwards towards HSE) -->
              <!-- Distance between centers ranges from 120px (step 1) down to 0px (step 7) -->
              <circle
                :cx="185 - ((7 - (answers.ios_overlap || 1)) * 20)"
                cy="65"
                r="46"
                fill="url(#meGrad)"
                stroke="#ffffff"
                stroke-width="3"
                filter="url(#glow)"
                class="transition-all duration-150"
              />
              <text
                :x="185 - ((7 - (answers.ios_overlap || 1)) * 20)"
                y="71"
                font-size="14"
                font-weight="900"
                fill="#ffffff"
                text-anchor="middle"
                class="transition-all duration-150"
              >Я</text>
            </svg>
          </div>

          <!-- Tactile Slider for IOS -->
          <div class="ios-slider-box">
            <div class="ios-slider-row">
              <span class="ios-edge">Отдельно</span>
              <input
                type="range"
                min="1"
                max="7"
                step="1"
                v-model.number="answers.ios_overlap"
                class="pq-slider ios-slider"
              />
              <span class="ios-edge ios-edge-right">Слияние</span>
            </div>

            <!-- Discrete tick dots -->
            <div class="ios-ticks">
              <button
                v-for="tick in 7"
                :key="tick"
                type="button"
                class="ios-tick"
                :class="{ 'is-active': answers.ios_overlap === tick }"
                @click="answers.ios_overlap = tick"
              >
                {{ tick }}
              </button>
            </div>

            <!-- Dynamic State Description -->
            <div class="ios-desc-badge">
              {{ iosDescriptions[(answers.ios_overlap || 1) - 1] }}
            </div>
          </div>

          <!-- Confirm button -->
          <div class="survey-actions">
            <button
              type="button"
              class="pq-go"
              @click="nextStep"
            >
              Подтвердить выбор →
            </button>
          </div>
        </div>

        <!-- 3. INTENT + DEMOGRAPHICS (Step 6) -->
        <div v-else-if="currentQuestion.type === 'final_intent'" class="final-step-container">
          
          <!-- Slider: Intent to apply (1-10) -->
          <div class="intent-box">
            <div class="intent-header">
              <span class="intent-label">Шкала желания (1–10):</span>
              <span class="intent-value">{{ answers.intent_to_apply }} / 10</span>
            </div>
            <div class="pq-slider-row">
              <span class="pq-edge">1</span>
              <input
                type="range"
                min="1"
                max="10"
                v-model.number="answers.intent_to_apply"
                class="pq-slider"
              />
              <span class="pq-edge pq-edge-right">10</span>
            </div>
          </div>

          <!-- Age chips -->
          <div class="chips-group">
            <span class="chips-label">Ваш возраст:</span>
            <div class="chips-row">
              <button
                v-for="age in ['<15', '15', '16', '17', '18+']"
                :key="age"
                type="button"
                class="chip-btn"
                :class="{ 'is-active': answers.age_category === age }"
                @click="answers.age_category = age"
              >
                {{ age }}
              </button>
            </div>
          </div>

          <!-- Gender chips -->
          <div class="chips-group">
            <span class="chips-label">Ваш пол:</span>
            <div class="chips-row">
              <button
                type="button"
                class="chip-btn"
                :class="{ 'is-active': answers.gender === 'male' }"
                @click="answers.gender = 'male'"
              >
                Парень
              </button>
              <button
                type="button"
                class="chip-btn"
                :class="{ 'is-active': answers.gender === 'female' }"
                @click="answers.gender = 'female'"
              >
                Девушка
              </button>
              <button
                type="button"
                class="chip-btn"
                :class="{ 'is-active': answers.gender === 'dont_know' }"
                @click="answers.gender = 'dont_know'"
              >
                Не знаю
              </button>
            </div>
          </div>

          <!-- Submit button -->
          <div class="survey-actions">
            <button
              type="button"
              class="pq-go"
              :disabled="!isStepValid"
              @click="nextStep"
            >
              Завершить опрос
            </button>
          </div>
        </div>

        <!-- Back button (if > step 0) -->
        <div v-if="currentStep > 0 && currentQuestion.type !== 'final_intent'" class="survey-nav">
          <button type="button" class="survey-back-btn" @click="prevStep">
            ← Назад
          </button>
        </div>
      </div>

      <!-- READY SCREEN (When all questions are answered) -->
      <div v-else class="survey-ready-panel">
        <div class="ready-icon">🎉</div>
        <h3 class="ready-title">Ответы сохранены!</h3>
        <p class="ready-desc">Вы готовы к оглашению результатов. Смотрите на экран ведущего!</p>
        
        <div class="ready-status-badge">
          <span class="pulse-dot"></span>
          <span>Ожидаем завершения остальных игроков</span>
        </div>

        <!-- Research CTA (Behavioral Proxy Micro-conversion) -->
        <div class="cta-card">
          <div class="cta-header">
            <span class="cta-icon">🎓</span>
            <div class="cta-text">
              <div class="cta-title">Поступаешь в Вышку?</div>
              <div class="cta-sub">Узнавай первым об олимпиадах, днях открытых дверей и проходных баллах:</div>
            </div>
          </div>
          <button
            type="button"
            class="cta-btn"
            :class="{ 'is-clicked': ctaClicked }"
            @click="onCtaClick"
          >
            <span v-if="!ctaClicked">Подписаться на рассылку абитуриента ↗</span>
            <span v-else class="text-emerald-700 font-bold">✓ Ссылка открыта (Успешно)</span>
          </button>
        </div>
      </div>

    </div>
  </div>
</template>

<style scoped>
.survey-root {
  width: 100%;
  max-width: 440px;
  margin: 0 auto;
  padding: 8px 12px;
  pointer-events: auto;
}

.survey-sheet {
  background: #fbf6ec;
  border: 2px solid #dfd3c0;
  border-radius: 26px;
  padding: 12px;
  box-shadow: 0 12px 35px rgba(12, 35, 74, 0.28);
}

/* Segmented progress bar */
.survey-segments-wrapper {
  margin-bottom: 12px;
  padding: 4px 6px;
}

.survey-segments {
  display: flex;
  gap: 5px;
  width: 100%;
  height: 6px;
}

.survey-segment {
  flex: 1;
  border-radius: 999px;
  background: #d8cabe;
  transition: all 0.3s ease;
}

.survey-segment.is-completed {
  background: #10b981;
}

.survey-segment.is-current {
  background: #e0509a;
  box-shadow: 0 0 8px rgba(224, 80, 154, 0.6);
}

.survey-step-caption {
  margin-top: 6px;
  font-size: 11px;
  font-weight: 700;
  color: #7d92aa;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  display: flex;
  justify-content: space-between;
}

/* Question panel */
.survey-panel {
  background: #ffffff;
  border: 1px solid #ebdccb;
  border-radius: 20px;
  padding: 18px 16px 16px;
}

.survey-title {
  margin: 0 0 18px 0;
  font-size: 16px;
  line-height: 1.35;
  font-weight: 800;
  color: #0c234a;
}

/* Likert buttons */
.likert-buttons {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.likert-btn {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 11px 14px;
  background: #faf6f0;
  border: 1.5px solid #ebdccb;
  border-radius: 14px;
  color: #16385c;
  text-align: left;
  transition: all 0.15s ease;
  cursor: pointer;
}

.likert-btn:hover {
  background: #f4ecdf;
  border-color: #d1bda6;
}

.likert-btn:active,
.likert-btn.is-selected {
  background: #e0509a;
  border-color: #c93b84;
  color: #ffffff;
  transform: scale(0.99);
}

.likert-num {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.07);
  font-size: 13px;
  font-weight: 900;
  flex-shrink: 0;
}

.likert-btn.is-selected .likert-num {
  background: rgba(255, 255, 255, 0.25);
  color: #ffffff;
}

.likert-label {
  font-size: 13px;
  font-weight: 700;
  line-height: 1.25;
}

/* Interactive IOS Scale */
.ios-interactive-container {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ios-stage {
  background: #0f0728;
  border-radius: 18px;
  padding: 12px 8px;
  display: flex;
  justify-content: center;
  align-items: center;
  border: 2px solid #3b206b;
  box-shadow: inset 0 2px 10px rgba(0, 0, 0, 0.5);
}

.ios-stage-svg {
  width: 100%;
  max-width: 280px;
  height: 115px;
}

.ios-slider-box {
  background: #fcf9f5;
  border: 1px solid #ebdccb;
  border-radius: 16px;
  padding: 12px 14px 10px;
}

.ios-slider-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}

.ios-edge {
  font-size: 11px;
  font-weight: 700;
  color: #7d92aa;
  flex-shrink: 0;
}

.ios-edge-right {
  text-align: right;
}

.ios-slider {
  flex: 1;
}

.ios-ticks {
  display: flex;
  justify-content: space-between;
  margin-top: 4px;
  padding: 0 4px;
}

.ios-tick {
  background: none;
  border: none;
  font-size: 11px;
  font-weight: 800;
  color: #9ca3af;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 6px;
  transition: all 0.15s ease;
}

.ios-tick.is-active {
  color: #e0509a;
  background: rgba(224, 80, 154, 0.12);
  font-size: 12px;
}

.ios-desc-badge {
  margin-top: 10px;
  padding: 7px 12px;
  border-radius: 10px;
  background: #f3e8ff;
  border: 1px solid #e9d5ff;
  color: #6b21a8;
  font-size: 12px;
  font-weight: 800;
  text-align: center;
}

/* Intent & demographics */
.final-step-container {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.intent-box {
  background: #faf6f0;
  border: 1.5px solid #ebdccb;
  border-radius: 14px;
  padding: 12px 14px;
}

.intent-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

.intent-label {
  font-size: 12px;
  font-weight: 700;
  color: #4b5563;
}

.intent-value {
  font-size: 14px;
  font-weight: 900;
  color: #16385c;
}

.pq-slider-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.pq-edge {
  font-size: 11px;
  font-weight: 700;
  color: #9ca3af;
}

.pq-slider {
  -webkit-appearance: none;
  appearance: none;
  flex: 1;
  height: 6px;
  border-radius: 999px;
  background: #d1d5db;
  outline: none;
}

.pq-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: #e0509a;
  border: 2px solid #fff;
  cursor: pointer;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.3);
}

.chips-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.chips-label {
  font-size: 11px;
  font-weight: 700;
  color: #4b5563;
  text-transform: uppercase;
  letter-spacing: 0.03em;
}

.chips-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.chip-btn {
  padding: 6px 12px;
  font-size: 12px;
  font-weight: 700;
  border-radius: 10px;
  border: 1.5px solid #d1d5db;
  background: #f9fafb;
  color: #374151;
  cursor: pointer;
  transition: all 0.15s ease;
}

.chip-btn.is-active {
  background: #e0509a;
  border-color: #c93b84;
  color: #ffffff;
}

.survey-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 6px;
}

.pq-go {
  width: 100%;
  padding: 12px;
  border: none;
  border-radius: 16px;
  background: #e0509a;
  color: #fff;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.15s ease;
}

.pq-go:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.pq-go:not(:disabled):active {
  transform: scale(0.98);
}

.survey-nav {
  margin-top: 12px;
  display: flex;
  justify-content: flex-start;
}

.survey-back-btn {
  background: none;
  border: none;
  font-size: 12px;
  font-weight: 700;
  color: #7d92aa;
  cursor: pointer;
  padding: 4px;
}

.survey-back-btn:hover {
  color: #16385c;
}

/* Ready panel */
.survey-ready-panel {
  background: #ffffff;
  border: 1px solid #ebdccb;
  border-radius: 20px;
  padding: 24px 16px;
  text-align: center;
}

.ready-icon {
  font-size: 42px;
  margin-bottom: 8px;
}

.ready-title {
  margin: 0 0 6px 0;
  font-size: 20px;
  font-weight: 900;
  color: #10b981;
}

.ready-desc {
  margin: 0 0 16px 0;
  font-size: 13px;
  font-weight: 600;
  color: #4b5563;
  line-height: 1.35;
}

.ready-status-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  padding: 6px 14px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 800;
  color: #065f46;
  margin-bottom: 20px;
}

.pulse-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #10b981;
  animation: ping 1.5s cubic-bezier(0, 0, 0.2, 1) infinite;
}

/* CTA card */
.cta-card {
  background: #f5f3ff;
  border: 1.5px solid #ddd6fe;
  border-radius: 16px;
  padding: 14px 12px;
  text-align: left;
}

.cta-header {
  display: flex;
  gap: 10px;
  margin-bottom: 12px;
}

.cta-icon {
  font-size: 24px;
}

.cta-title {
  font-size: 13px;
  font-weight: 800;
  color: #5b21b6;
  margin-bottom: 2px;
}

.cta-sub {
  font-size: 11px;
  color: #6b7280;
  line-height: 1.3;
}

.cta-btn {
  width: 100%;
  padding: 10px 14px;
  border: none;
  border-radius: 12px;
  background: #7c3aed;
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.2s ease;
  text-align: center;
}

.cta-btn:hover {
  background: #6d28d9;
}

.cta-btn.is-clicked {
  background: #d1fae5;
  border: 1px solid #6ee7b7;
}
</style>
