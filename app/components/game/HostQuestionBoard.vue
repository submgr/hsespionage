<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { GameState, Player } from '~~/server/utils/gameState';
import PlayerGameAvatar from '~/components/player/GameAvatar.vue';
import { playTypewriterKey, preloadTypewriterKeys } from '~/utils/soundSynthesizer';

type KeyKind = 'char' | 'space' | 'punct' | 'enter';

interface TypingStep {
  delay: number;
  segmentIndex: number;
  charCount: number;
  sound: KeyKind;
  volume: number;
}

const props = defineProps<{
  game: GameState;
  roundName: string;
  roundEmoji: string;
  topicLabel: string;
  questionIndex: number;
  questionCount: number;
  timer: number;
  timerTotal: number;
  timerVisible: boolean;
  players: Player[];
  answers: Record<string, unknown>;
  muted?: boolean;
}>();

const TOPIC_COLOR_MAP: Record<string, string> = {
  учеба: '#2563eb',
  кампус: '#009dff',
  привычки: '#f59e0b',
  психология: '#8b5cf6',
  карьера: '#10b981',
  дружба: '#ff2e8c',
  эмоции: '#f43f5e',
  социальное: '#7c3aed',
  наука: '#06b6d4',
  технологии: '#2563eb',
  дедлайны: '#ef4444',
  поддержка: '#14b8a6',
  общее: '#ffe14d',
  сравнение: '#f59e0b',
  сортировка: '#ff2e8c',
};

const topicColor = computed(() => {
  const key = (props.topicLabel || '').trim().toLowerCase().replace(/ё/g, 'е');
  return TOPIC_COLOR_MAP[key] || '#ff2e8c';
});

const topicTextColor = computed(() =>
  topicColor.value.toLowerCase() === '#ffe14d' || topicColor.value.toLowerCase() === '#f59e0b'
    ? '#0c234a'
    : '#ffffff',
);

const stripPromptPrefix = (raw?: string) =>
  (raw || '').replace('Какой процент студентов ', '').replace(/\?$/, '');

// Ordered text targets revealed sequentially like someone typing on a computer.
const typewriterSegments = computed<string[]>(() => {
  const roundType = props.game.currentRoundType;
  if (roundType === 'slider') {
    return [(props.game.currentQuestion?.text || '').trim()];
  }
  if (roundType === 'higher_lower') {
    return [
      'Где процент студентов ВЫШЕ?',
      stripPromptPrefix(props.game.currentPair?.questionA?.text).trim(),
      stripPromptPrefix(props.game.currentPair?.questionB?.text).trim(),
    ];
  }
  if (roundType === 'ordering') {
    const items = (props.game.questionTriplet?.questions || []).map((q) =>
      stripPromptPrefix(q?.text).trim(),
    );
    return ['Расставьте от БОЛЬШЕГО процента к меньшему', ...items];
  }
  return [(props.game.currentQuestion?.text || '').trim()];
});

const questionKey = computed(() => {
  const roundType = props.game.currentRoundType || 'slider';
  if (roundType === 'slider') {
    return `slider:${props.game.currentQuestion?.id || props.questionIndex}`;
  }
  if (roundType === 'higher_lower') {
    return `hl:${props.game.currentPair?.questionA?.id || ''}:${props.game.currentPair?.questionB?.id || props.questionIndex}`;
  }
  if (roundType === 'ordering') {
    return `ord:${props.game.questionTriplet?.id || props.questionIndex}`;
  }
  return `q:${props.questionIndex}`;
});

const typedCounts = ref<number[]>([]);
const activeSegmentIndex = ref(0);
const caretVisible = ref(false);
const typingFinished = ref(true);

let activeTimers: ReturnType<typeof setTimeout>[] = [];
let runToken = 0;
let isMounted = false;
let lastSoundAt = 0;

function clearTypingTimers() {
  runToken += 1;
  for (const id of activeTimers) clearTimeout(id);
  activeTimers = [];
}

function scheduleTimeout(fn: () => void, ms: number) {
  const id = setTimeout(fn, ms);
  activeTimers.push(id);
}

function buildSegmentSteps(text: string, segmentIndex: number): TypingStep[] {
  const steps: TypingStep[] = [];
  const tokens = text.match(/\s+|\S+/g) || [];
  let count = 0;

  for (const token of tokens) {
    if (/^\s+$/.test(token)) {
      for (let i = 0; i < token.length; i += 1) {
        count += 1;
        // Brief comedic thinking beat between some words so pacing feels alive.
        const thinkGap = i === 0 && Math.random() < 0.24 ? 38 + Math.random() * 72 : 0;
        steps.push({
          delay: 24 + Math.random() * 34 + thinkGap,
          segmentIndex,
          charCount: count,
          sound: 'space',
          volume: 0.26 + Math.random() * 0.08,
        });
      }
      continue;
    }

    const cleanLen = token.replace(/[^\p{L}\p{N}]/gu, '').length || token.length;
    // Different words type at noticeably different speeds (fast short bursts vs measured long words).
    const wordFactor =
      cleanLen <= 3
        ? 0.5 + Math.random() * 0.25
        : cleanLen <= 6
          ? 0.62 + Math.random() * 0.66
          : 0.78 + Math.random() * 0.7;

    for (let i = 0; i < token.length; i += 1) {
      const ch = token[i] || '';
      count += 1;
      const isPunct = /[?!.,:;—–\-«»"()/%]/.test(ch);
      const suffixBoost = i >= 3 && cleanLen >= 7 ? 0.84 : 1;
      let delay = isPunct
        ? 36 + Math.random() * 44
        : 34 * wordFactor * suffixBoost * (0.72 + Math.random() * 0.66);

      // Occasional tiny human stumble reaching for an awkward key inside longer words.
      if (!isPunct && i > 0 && cleanLen >= 5 && Math.random() < 0.06) {
        delay += 46 + Math.random() * 68;
      }

      steps.push({
        delay,
        segmentIndex,
        charCount: count,
        sound: isPunct ? 'punct' : 'char',
        volume: isPunct ? 0.34 : 0.25 + Math.random() * 0.13,
      });
    }
  }

  return steps;
}

function playSafeKeystroke(kind: KeyKind, volume: number) {
  if (props.muted || typeof window === 'undefined') return;
  const now = performance.now();
  // Prevent high-speed burst key clicks from fuzzing together at sub-20ms spacing.
  if (kind !== 'enter' && now - lastSoundAt < 22) return;
  lastSoundAt = now;
  playTypewriterKey(kind, volume);
}

function startTypingSequence() {
  clearTypingTimers();
  const segments = typewriterSegments.value;
  typedCounts.value = segments.map(() => 0);

  if (!isMounted || typeof window === 'undefined') {
    typedCounts.value = segments.map((s) => s.length);
    typingFinished.value = true;
    caretVisible.value = false;
    return;
  }

  preloadTypewriterKeys();

  const allSteps: TypingStep[] = [];
  for (let s = 0; s < segments.length; s += 1) {
    const seg = segments[s] || '';
    if (!seg) continue;
    if (allSteps.length > 0) {
      allSteps.push({
        delay: 105 + Math.random() * 55,
        segmentIndex: s,
        charCount: 0,
        sound: 'enter',
        volume: 0.36,
      });
    }
    allSteps.push(...buildSegmentSteps(seg, s));
  }

  if (allSteps.length === 0) {
    typingFinished.value = true;
    caretVisible.value = false;
    return;
  }

  // Keep even dense 4-row ordering prompts finishing before the 3s timer pop-in.
  const MAX_TYPING_MS = 2420;
  const rawTotal = allSteps.reduce((acc, step) => acc + step.delay, 0);
  const scale = rawTotal > MAX_TYPING_MS ? MAX_TYPING_MS / rawTotal : 1;

  const firstActive = segments.findIndex((s) => s.length > 0);
  activeSegmentIndex.value = firstActive >= 0 ? firstActive : 0;
  typingFinished.value = false;
  caretVisible.value = true;

  const token = runToken;
  let elapsed = 165; // Let the card slam onto screen before the first keystroke lands.

  for (const step of allSteps) {
    elapsed += Math.max(10, step.delay * scale);
    scheduleTimeout(() => {
      if (token !== runToken) return;
      activeSegmentIndex.value = step.segmentIndex;
      if (step.charCount > 0) {
        typedCounts.value[step.segmentIndex] = step.charCount;
      }
      playSafeKeystroke(step.sound, step.volume);
    }, elapsed);
  }

  scheduleTimeout(() => {
    if (token !== runToken) return;
    typingFinished.value = true;
    scheduleTimeout(() => {
      if (token !== runToken) return;
      caretVisible.value = false;
    }, 1300);
  }, elapsed + 80);
}

const segmentText = (idx: number) => typewriterSegments.value[idx] || '';

const typedSegment = (idx: number) => {
  const full = segmentText(idx);
  const count = typedCounts.value[idx] ?? 0;
  return full.slice(0, count);
};

const showCaretAt = (idx: number) =>
  caretVisible.value && activeSegmentIndex.value === idx && segmentText(idx).length > 0;

onMounted(() => {
  isMounted = true;
  startTypingSequence();
});

watch(questionKey, () => {
  if (isMounted) startTypingSequence();
});

onBeforeUnmount(() => {
  isMounted = false;
  clearTypingTimers();
});

const compactPlayers = computed(() => props.players.length > 8);
const ultraCompactPlayers = computed(() => props.players.length > 16);

const visiblePlayers = computed(() => {
  const list = [...props.players].sort((a, b) => {
    const aDone = props.answers[a.id] !== undefined ? 1 : 0;
    const bDone = props.answers[b.id] !== undefined ? 1 : 0;
    return bDone - aDone;
  });
  return list.slice(0, 20);
});

const extraPlayersCount = computed(() => Math.max(0, props.players.length - visiblePlayers.value.length));
</script>

<template>
  <div class="hqb-shell">
    <!-- Left Column: stays clear of Vorona on the right third of the library -->
    <div class="hqb-column">
      <div class="hqb-stage">
        <!-- ROUND 1: SLIDER QUESTION -->
        <template v-if="game.currentRoundType === 'slider'">
          <Transition name="hqb-slam" mode="out-in">
            <div
              :key="game.currentQuestion?.id || game.currentQuestionInRound"
              class="hqb-board-wrap"
            >
              <!-- Angled Jackbox Header Ribbon overlapping top-left corner -->
              <div class="hqb-ribbon-row">
                <div class="hqb-ribbon-shadow">
                  <div class="hqb-round-ribbon">
                    <span>{{ roundName }}</span>
                    <span class="hqb-ribbon-sep">·</span>
                    <span class="hqb-ribbon-num">{{ questionIndex + 1 }}/{{ questionCount }}</span>
                  </div>
                </div>
                <div v-if="topicLabel" class="hqb-topic-shadow">
                  <div
                    class="hqb-topic-tag"
                    :style="{ background: topicColor, color: topicTextColor }"
                  >
                    {{ topicLabel }}
                  </div>
                </div>
              </div>

              <!-- Chamfered Polygon Jackbox Slab (matches HostLobby hl-card geometry) -->
              <div class="hqb-slab-shadow">
                <div class="hqb-slab-backing" aria-hidden="true" />
                <div class="hqb-slab">
                  <h2 class="hqb-question-text">
                    <span class="hqb-type-box">
                      <span class="hqb-type-ghost" aria-hidden="true">{{ segmentText(0) }}</span>
                      <span class="hqb-type-live">{{ typedSegment(0) }}<span v-if="showCaretAt(0)" class="hqb-caret" :class="{ 'is-idle': typingFinished }" aria-hidden="true" /></span>
                    </span>
                  </h2>
                  <div class="hqb-pink-slash" aria-hidden="true" />
                </div>
              </div>
            </div>
          </Transition>
        </template>

        <!-- ROUND 2: HIGHER / LOWER -->
        <template v-else-if="game.currentRoundType === 'higher_lower'">
          <Transition name="hqb-slam" mode="out-in">
            <div
              :key="game.currentPair?.questionA?.id || game.currentQuestionInRound"
              class="hqb-multi-wrap"
            >
              <div class="hqb-board-wrap">
                <div class="hqb-ribbon-row">
                  <div class="hqb-ribbon-shadow">
                    <div class="hqb-round-ribbon">
                      <span>{{ roundName }}</span>
                      <span class="hqb-ribbon-sep">·</span>
                      <span class="hqb-ribbon-num">{{ questionIndex + 1 }}/{{ questionCount }}</span>
                    </div>
                  </div>
                  <div v-if="topicLabel" class="hqb-topic-shadow">
                    <div
                      class="hqb-topic-tag"
                      :style="{ background: topicColor, color: topicTextColor }"
                    >
                      {{ topicLabel }}
                    </div>
                  </div>
                </div>

                <div class="hqb-slab-shadow">
                  <div class="hqb-slab-backing" aria-hidden="true" />
                  <div class="hqb-slab is-compact">
                    <h2 class="hqb-question-text is-compact">
                      <span class="hqb-type-box">
                        <span class="hqb-type-ghost" aria-hidden="true">{{ segmentText(0) }}</span>
                        <span class="hqb-type-live">{{ typedSegment(0) }}<span v-if="showCaretAt(0)" class="hqb-caret" :class="{ 'is-idle': typingFinished }" aria-hidden="true" /></span>
                      </span>
                    </h2>
                  </div>
                </div>
              </div>

              <div class="hqb-hl-grid">
                <div class="hqb-choice-shadow">
                  <div class="hqb-choice-slab is-a">
                    <div class="hqb-choice-letter is-a">А</div>
                    <p class="hqb-choice-text">
                      <span class="hqb-type-box">
                        <span class="hqb-type-ghost" aria-hidden="true">{{ segmentText(1) }}</span>
                        <span class="hqb-type-live">{{ typedSegment(1) }}<span v-if="showCaretAt(1)" class="hqb-caret" :class="{ 'is-idle': typingFinished }" aria-hidden="true" /></span>
                      </span>
                    </p>
                  </div>
                </div>

                <div class="hqb-vs-diamond" aria-hidden="true">
                  <span>VS</span>
                </div>

                <div class="hqb-choice-shadow">
                  <div class="hqb-choice-slab is-b">
                    <div class="hqb-choice-letter is-b">Б</div>
                    <p class="hqb-choice-text">
                      <span class="hqb-type-box">
                        <span class="hqb-type-ghost" aria-hidden="true">{{ segmentText(2) }}</span>
                        <span class="hqb-type-live">{{ typedSegment(2) }}<span v-if="showCaretAt(2)" class="hqb-caret" :class="{ 'is-idle': typingFinished }" aria-hidden="true" /></span>
                      </span>
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </Transition>
        </template>

        <!-- ROUND 3: ORDERING -->
        <template v-else-if="game.currentRoundType === 'ordering'">
          <Transition name="hqb-slam" mode="out-in">
            <div
              :key="game.questionTriplet?.id || game.currentQuestionInRound"
              class="hqb-multi-wrap"
            >
              <div class="hqb-board-wrap">
                <div class="hqb-ribbon-row">
                  <div class="hqb-ribbon-shadow">
                    <div class="hqb-round-ribbon">
                      <span>{{ roundName }}</span>
                      <span class="hqb-ribbon-sep">·</span>
                      <span class="hqb-ribbon-num">{{ questionIndex + 1 }}/{{ questionCount }}</span>
                    </div>
                  </div>
                  <div v-if="topicLabel" class="hqb-topic-shadow">
                    <div
                      class="hqb-topic-tag"
                      :style="{ background: topicColor, color: topicTextColor }"
                    >
                      {{ topicLabel }}
                    </div>
                  </div>
                </div>

                <div class="hqb-slab-shadow">
                  <div class="hqb-slab-backing" aria-hidden="true" />
                  <div class="hqb-slab is-compact">
                    <h2 class="hqb-question-text is-compact">
                      <span class="hqb-type-box">
                        <span class="hqb-type-ghost" aria-hidden="true">{{ segmentText(0) }}</span>
                        <span class="hqb-type-live">{{ typedSegment(0) }}<span v-if="showCaretAt(0)" class="hqb-caret" :class="{ 'is-idle': typingFinished }" aria-hidden="true" /></span>
                      </span>
                    </h2>
                  </div>
                </div>
              </div>

              <div class="hqb-order-list">
                <div
                  v-for="(q, idx) in game.questionTriplet?.questions"
                  :key="idx"
                  class="hqb-order-shadow"
                >
                  <div class="hqb-order-plank">
                    <div class="hqb-order-badge" :class="`b-${idx}`">{{ idx + 1 }}</div>
                    <span class="hqb-order-text">
                      <span class="hqb-type-box">
                        <span class="hqb-type-ghost" aria-hidden="true">{{ segmentText(idx + 1) }}</span>
                        <span class="hqb-type-live">{{ typedSegment(idx + 1) }}<span v-if="showCaretAt(idx + 1)" class="hqb-caret" :class="{ 'is-idle': typingFinished }" aria-hidden="true" /></span>
                      </span>
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </Transition>
        </template>
      </div>

      <!-- Bottom-Left Dock: Extruded Jackbox Timer Shield + HostLobby Player Squircles -->
      <div class="hqb-bottom-dock">
        <Transition name="hqb-clock-pop">
          <div
            v-if="timerVisible"
            class="hqb-timer-shadow"
            :class="{ 'is-urgent': timer <= 10, 'is-critical': timer > 0 && timer <= 5 }"
            aria-label="Таймер"
          >
            <div class="hqb-timer-backing" aria-hidden="true" />
            <div class="hqb-timer-shield">
              <span class="hqb-timer-digits">{{ timer }}</span>
            </div>
          </div>
        </Transition>

        <div
          class="hqb-players-row"
          :class="{
            'is-compact': compactPlayers,
            'is-ultra': ultraCompactPlayers,
          }"
        >
          <div
            v-for="player in visiblePlayers"
            :key="player.id"
            class="hqb-player-card"
            :class="answers[player.id] !== undefined ? 'is-ready' : 'is-waiting'"
          >
            <div v-if="answers[player.id] !== undefined" class="hqb-ready-ribbon">
              ГОТОВ!
            </div>
            <div class="hqb-player-avatar" aria-hidden="true">
              <PlayerGameAvatar
                :avatar="player.avatar"
                :alt="player.name"
                :size="ultraCompactPlayers ? 38 : compactPlayers ? 46 : 58"
              />
            </div>
            <span class="hqb-player-name">{{ player.name || 'Агент' }}</span>
          </div>
          <div v-if="extraPlayersCount > 0" class="hqb-extra-badge">
            +{{ extraPlayersCount }}
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hqb-shell {
  position: fixed;
  inset: 0;
  z-index: 30;
  display: flex;
  align-items: stretch;
  justify-content: flex-start;
  padding: 62px 3vw 3vh;
  pointer-events: none;
  font-family: 'Rubik', 'Montserrat', 'Arial Black', system-ui, sans-serif;
}

.hqb-column {
  width: 100%;
  max-width: 780px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 16px;
}

@media (min-width: 900px) {
  .hqb-column {
    width: min(58vw, 770px);
  }
}

.hqb-stage {
  margin-top: auto;
  margin-bottom: auto;
  width: 100%;
}

.hqb-board-wrap {
  position: relative;
  width: 100%;
}

/* ==================== JACKBOX ANGLED HEADER RIBBONS ==================== */
.hqb-ribbon-row {
  position: relative;
  z-index: 6;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-left: 18px;
  margin-bottom: -14px;
}

.hqb-ribbon-shadow {
  filter: drop-shadow(0 6px 0 #081530) drop-shadow(0 12px 20px rgba(8, 21, 48, 0.3));
  transform: rotate(-1.2deg);
}

.hqb-round-ribbon {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 9px 24px 10px 20px;
  background: #0c234a;
  color: #ffffff;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  clip-path: polygon(
    3% 0,
    97% 4%,
    100% 34%,
    96% 100%,
    2% 96%,
    0 46%
  );
}

.hqb-ribbon-sep {
  opacity: 0.45;
}

.hqb-ribbon-num {
  color: #ffe14d;
}

.hqb-topic-shadow {
  filter: drop-shadow(0 5px 0 #0c234a) drop-shadow(0 10px 18px rgba(12, 35, 74, 0.25));
  transform: rotate(1.6deg);
}

.hqb-topic-tag {
  padding: 8px 20px 9px;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.11em;
  text-transform: uppercase;
  clip-path: polygon(
    4% 4%,
    98% 0,
    100% 62%,
    95% 100%,
    0 95%,
    2% 38%
  );
}

/* ==================== JACKBOX CUT-POLYGON QUESTION SLAB ==================== */
.hqb-slab-shadow {
  position: relative;
  width: 100%;
  filter: drop-shadow(0 18px 34px rgba(8, 21, 48, 0.34));
}

.hqb-slab-backing {
  position: absolute;
  inset: 7px -6px -9px 8px;
  background: #ffe14d;
  clip-path: polygon(
    2.5% 0%,
    98.5% 3.5%,
    100% 15%,
    99% 96%,
    95.5% 100%,
    2% 98%,
    0% 87%,
    1% 12%
  );
  transform: rotate(0.7deg);
}

.hqb-slab {
  position: relative;
  z-index: 2;
  width: 100%;
  background: #ffffff;
  padding: 36px 40px 30px 40px;
  clip-path: polygon(
    2% 1%,
    98.5% 0%,
    100% 13%,
    98.5% 96%,
    95% 100%,
    2.5% 98.5%,
    0% 87%,
    0.8% 12%
  );
  text-align: left;
}

.hqb-slab.is-compact {
  padding: 28px 36px 22px 36px;
}

.hqb-question-text {
  margin: 0;
  color: #0c234a;
  font-size: clamp(1.75rem, 2.95vw, 2.75rem);
  font-weight: 700;
  line-height: 1.24;
  letter-spacing: -0.01em;
  text-wrap: balance;
}

.hqb-question-text.is-compact {
  font-size: clamp(1.38rem, 2.2vw, 2rem);
}

.hqb-pink-slash {
  margin-top: 14px;
  width: min(170px, 42%);
  height: 7px;
  background: #ff2e8c;
  clip-path: polygon(0 25%, 97% 0, 100% 85%, 3% 100%);
}

/* ==================== ROUND 2: HIGHER / LOWER ==================== */
.hqb-multi-wrap {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.hqb-hl-grid {
  position: relative;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  align-items: stretch;
}

@media (max-width: 640px) {
  .hqb-hl-grid {
    grid-template-columns: 1fr;
  }
}

.hqb-choice-shadow {
  filter: drop-shadow(0 8px 0 #0c234a) drop-shadow(0 16px 26px rgba(8, 21, 48, 0.25));
}

.hqb-choice-slab {
  height: 100%;
  background: #ffffff;
  padding: 18px 20px 18px 22px;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  clip-path: polygon(
    3% 2%,
    98% 0,
    100% 86%,
    96% 100%,
    2% 98%,
    0 14%
  );
}

.hqb-choice-letter {
  flex: none;
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  font-size: 22px;
  font-weight: 900;
  color: #ffffff;
  clip-path: polygon(8% 0, 96% 6%, 100% 90%, 88% 100%, 0 94%, 4% 12%);
}

.hqb-choice-letter.is-a {
  background: #2563eb;
}

.hqb-choice-letter.is-b {
  background: #ff2e8c;
}

.hqb-choice-text {
  margin: 0;
  color: #0c234a;
  font-size: clamp(1.08rem, 1.5vw, 1.42rem);
  font-weight: 700;
  line-height: 1.28;
  letter-spacing: -0.008em;
}

.hqb-vs-diamond {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%) rotate(-8deg);
  z-index: 4;
  width: 44px;
  height: 44px;
  background: #ffe14d;
  color: #0c234a;
  display: grid;
  place-items: center;
  font-size: 15px;
  font-weight: 900;
  letter-spacing: 0.04em;
  clip-path: polygon(50% 0%, 100% 48%, 50% 100%, 0% 52%);
  filter: drop-shadow(0 4px 0 #0c234a);
}

@media (max-width: 640px) {
  .hqb-vs-diamond {
    display: none;
  }
}

/* ==================== ROUND 3: ORDERING ==================== */
.hqb-order-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.hqb-order-shadow {
  filter: drop-shadow(0 6px 0 #0c234a) drop-shadow(0 12px 20px rgba(8, 21, 48, 0.22));
}

.hqb-order-plank {
  background: #ffffff;
  padding: 13px 20px 13px 22px;
  display: flex;
  align-items: center;
  gap: 14px;
  clip-path: polygon(
    1.5% 0%,
    98.5% 3%,
    100% 35%,
    98.5% 100%,
    1% 96%,
    0% 45%
  );
}

.hqb-order-badge {
  flex: none;
  width: 36px;
  height: 36px;
  display: grid;
  place-items: center;
  font-size: 19px;
  font-weight: 900;
  color: #ffffff;
  background: #7c3aed;
  clip-path: polygon(6% 0, 96% 4%, 100% 88%, 90% 100%, 2% 96%, 0 14%);
}

.hqb-order-badge.b-1 {
  background: #2563eb;
}

.hqb-order-badge.b-2 {
  background: #ff2e8c;
}

.hqb-order-text {
  color: #0c234a;
  font-size: clamp(1.04rem, 1.42vw, 1.32rem);
  font-weight: 700;
  line-height: 1.26;
  letter-spacing: -0.008em;
}

/* ==================== BOTTOM-LEFT DOCK: TIMER SHIELD + HOSTLOBBY PLAYERS ==================== */
.hqb-bottom-dock {
  display: flex;
  align-items: flex-end;
  gap: 16px;
  width: 100%;
}

.hqb-timer-shadow {
  position: relative;
  flex: none;
  width: 96px;
  height: 92px;
  filter: drop-shadow(0 12px 22px rgba(8, 21, 48, 0.38));
}

.hqb-timer-backing {
  position: absolute;
  inset: 5px -4px -5px 5px;
  background: #0c234a;
  clip-path: polygon(10% 0, 96% 5%, 100% 84%, 88% 100%, 4% 94%, 0 18%);
}

.hqb-timer-shield {
  position: relative;
  z-index: 2;
  width: 100%;
  height: 100%;
  background: #ffe14d;
  display: grid;
  place-items: center;
  clip-path: polygon(8% 2%, 95% 0, 100% 82%, 90% 98%, 2% 95%, 0 16%);
  transform: rotate(-3deg);
}

.hqb-timer-digits {
  font-family: 'Arial Black', 'Rubik', Impact, sans-serif;
  font-variant-numeric: tabular-nums;
  font-size: 46px;
  font-weight: 900;
  line-height: 1;
  letter-spacing: -0.04em;
  color: #ffffff;
  text-shadow:
    1px 1px 0 #0c234a,
    2px 2px 0 #0c234a,
    3px 3px 0 #0c234a,
    4px 4px 0 #0c234a,
    5px 5px 0 #0c234a,
    -2px -2px 0 #0c234a,
    2px -2px 0 #0c234a,
    -2px 2px 0 #0c234a;
}

.hqb-timer-shadow.is-urgent .hqb-timer-shield {
  background: #ff2e8c;
  animation: hqbTimerShake 0.55s ease-in-out infinite;
}

.hqb-timer-shadow.is-critical .hqb-timer-shield {
  background: #ef4444;
  animation: hqbTimerShake 0.26s ease-in-out infinite;
}

/* Player Squircles matching HostLobby.vue (.hl-player-card) */
.hqb-players-row {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 8px;
}

.hqb-player-card {
  --hqb-name-h: 17px;
  position: relative;
  width: 68px;
  height: 82px;
  background: #ffffff;
  border: 0;
  border-radius: 14px 14px 20px 20px;
  box-shadow: 0 8px 18px rgba(0, 8, 30, 0.28);
  color: #0c234a;
  overflow: visible;
  transition: transform 0.28s cubic-bezier(0.22, 1.35, 0.36, 1), opacity 0.25s ease, filter 0.25s ease;
}

.hqb-players-row.is-compact .hqb-player-card {
  width: 58px;
  height: 70px;
}

.hqb-players-row.is-ultra .hqb-player-card {
  width: 48px;
  height: 58px;
}

.hqb-player-card.is-waiting {
  opacity: 0.72;
  filter: saturate(0.75);
}

.hqb-player-card.is-ready {
  transform: translateY(-7px);
  box-shadow: 0 12px 24px rgba(0, 8, 30, 0.36);
}

.hqb-ready-ribbon {
  position: absolute;
  top: -10px;
  left: 50%;
  transform: translateX(-50%) rotate(-4deg);
  z-index: 4;
  padding: 2px 8px;
  background: #22c55e;
  color: #ffffff;
  font-size: 9px;
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  white-space: nowrap;
  clip-path: polygon(6% 0, 96% 4%, 100% 92%, 92% 100%, 2% 96%, 0 14%);
  filter: drop-shadow(0 2px 0 #0c234a);
}

.hqb-player-avatar {
  position: absolute;
  left: 4px;
  right: 4px;
  top: 6px;
  bottom: calc(var(--hqb-name-h) + 6px);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.hqb-player-avatar :deep(canvas),
.hqb-player-avatar :deep(img) {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.hqb-player-name {
  position: absolute;
  left: 4px;
  right: 4px;
  bottom: 5px;
  z-index: 2;
  height: var(--hqb-name-h);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 10.5px;
  font-weight: 900;
  line-height: 1;
  color: #0c234a;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.hqb-players-row.is-ultra .hqb-player-name {
  font-size: 8.5px;
}

.hqb-extra-badge {
  padding: 6px 12px;
  background: #0c234a;
  color: #ffe14d;
  font-size: 13px;
  font-weight: 900;
  clip-path: polygon(8% 0, 96% 4%, 100% 88%, 90% 100%, 2% 96%, 0 16%);
  filter: drop-shadow(0 5px 12px rgba(8, 21, 48, 0.3));
}

/* ==================== JACKBOX SLAM TRANSITIONS ==================== */
.hqb-slam-enter-active {
  transition: transform 0.36s cubic-bezier(0.22, 1.35, 0.36, 1), opacity 0.22s ease;
}
.hqb-slam-leave-active {
  transition: transform 0.16s ease-in, opacity 0.16s ease-in;
}
.hqb-slam-enter-from {
  opacity: 0;
  transform: translateY(18px) scale(0.92) rotate(-1deg);
}
.hqb-slam-leave-to {
  opacity: 0;
  transform: translateY(-10px) scale(0.96);
}

.hqb-clock-pop-enter-active {
  transition: transform 0.4s cubic-bezier(0.22, 1.45, 0.36, 1), opacity 0.22s ease;
}
.hqb-clock-pop-enter-from {
  opacity: 0;
  transform: scale(0.55) rotate(-14deg);
}

@keyframes hqbTimerShake {
  0%, 100% { transform: rotate(-3deg) scale(1); }
  25% { transform: rotate(-7deg) scale(1.07); }
  75% { transform: rotate(2deg) scale(1.07); }
}

/* ==================== TYPEWRITER TEXT REVEAL ==================== */
.hqb-type-box {
  display: inline-grid;
  grid-template-columns: minmax(0, 1fr);
  width: 100%;
  vertical-align: top;
}

.hqb-type-ghost,
.hqb-type-live {
  grid-area: 1 / 1;
  min-width: 0;
  overflow-wrap: break-word;
}

.hqb-type-ghost {
  visibility: hidden;
  user-select: none;
  pointer-events: none;
}

.hqb-caret {
  display: inline-block;
  width: 0.14em;
  height: 0.92em;
  margin-left: 0.08em;
  vertical-align: -0.09em;
  background: #ff2e8c;
  border-radius: 2px;
  box-shadow: 0 2px 0 #0c234a;
}

.hqb-caret.is-idle {
  animation: hqbCaretBlink 0.56s steps(1, end) infinite;
}

@keyframes hqbCaretBlink {
  0%, 54% { opacity: 1; }
  55%, 100% { opacity: 0; }
}
</style>
