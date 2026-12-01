<script setup lang="ts">
import gsap from 'gsap';
import type { GameState, Player } from '~~/server/utils/gameState';
import ScrollingName from '~/components/player/ScrollingName.vue';
import {
  PIE_C,
  PIE_R,
  PIE_TICKS,
  PIE_VB,
  accuracyLabel,
  accuracyStampTone,
  buildPiePins,
  formatPlayerAnswer,
  pieGeometry as buildPieGeometry,
  pieSpotlight as buildPieSpotlight,
  resultsBoardLayout,
  scoreDiff,
  shortQuestionText,
  sliderRoundStats as buildSliderRoundStats,
} from '~/utils/roundResults';

/**
 * Host results screen for one question: answer reveal on the left (pie for
 * slider, A/B cards, correct order) and the ranked player list on the right.
 * Purely presentational — the reveal sequencer in pages/index.vue drives every
 * phase through props.
 */
const props = defineProps<{
  game: GameState;
  /** Best guess first; computed by the parent because the sequencer walks it too. */
  rankedPlayers: Player[];
  topic: { label: string; color: string };
  revealReady: boolean;
  falling: boolean;
  bgGlitchOn: boolean;
  /** Slider: animated number, final answer, current wedge fill and lock state. */
  revealedPercentage: number;
  percentTarget: number;
  arcPercent: number;
  slammed: boolean;
  revealedPlayerIndex: number;
  spotlightId: string | null;
  hlRevealPhase: 'suspense' | 'showA' | 'showB' | 'winner';
  orderRevealIndex: number;
  activePointsBadge: Record<string, boolean>;
  scoreSlammed: Record<string, boolean>;
  displayScores: Record<string, number>;
}>();

const emit = defineEmits<{
  /** Cards are about to slide in — parent plays the whoosh. */
  drift: [];
}>();

const listEl = ref<HTMLElement | null>(null);
defineExpose({ listEl });

const BG_TILE_COLS = 12;
const BG_TILE_ROWS = 7;
const bgTiles = Array.from({ length: BG_TILE_COLS * BG_TILE_ROWS }, (_, i) => {
  const c = i % BG_TILE_COLS;
  const r = Math.floor(i / BG_TILE_COLS);
  const n = (c * 5 + r * 3) % 11;
  const kind = n === 0 || n === 4 ? 'dim' : n === 2 || n === 7 ? 'shift' : 'seam';
  return {
    i,
    kind,
    style: {
      '--c': String(c),
      '--r': String(r),
      '--dx': c % 2 === 0 ? '92px' : '-74px',
      '--dy': r % 2 === 0 ? '-54px' : '68px',
      animationDelay: `${((c + r * 2) % 14) * 48}ms`,
    },
  };
});

const board = computed(() => resultsBoardLayout(props.game.players?.length ?? 0));
const pieGeometry = computed(() => buildPieGeometry(props.arcPercent));
const pie = computed(() => buildPiePins(props.game, props.rankedPlayers));
const piePins = computed(() => pie.value.pins);
const pieDense = computed(() => pie.value.dense);
const pieSpotlight = computed(() => buildPieSpotlight(piePins.value, props.spotlightId, props.percentTarget));
const sliderRoundStats = computed(() => buildSliderRoundStats(props.game, props.percentTarget));

const diff = (id: string) => scoreDiff(props.game, id);
const displayScore = (id: string) =>
  props.displayScores[id] ?? props.game.players.find(p => p.id === id)?.score ?? 0;

// ---------------------------------------------------------------------------
// Drift entrance: cards power-slide in from the left, overshoot and settle.
// The slider hero instead builds up in stages (headline → pie → number).
// ---------------------------------------------------------------------------
let activeDriftTimeline: gsap.core.Timeline | null = null;

const onDriftEnter = (el: Element, done: () => void) => {
  if (activeDriftTimeline) {
    activeDriftTimeline.kill();
    activeDriftTimeline = null;
  }
  emit('drift');

  const vaultCard = el.querySelector('.rs-hero') as HTMLElement | null;
  const otherCards = el.querySelectorAll('.results-drift-card, .ss-hl-card, .ss-order-row');

  let staged: Element[] = [];
  const tl = gsap.timeline({
    onComplete: () => {
      // Clear inline transform/filter to let reactive layouts / hover stay crisp
      if (staged.length) {
        gsap.set(staged, { clearProps: 'transform,opacity,willChange' });
      }
      done();
    },
  });
  activeDriftTimeline = tl;

  if (vaultCard) {
    const head = vaultCard.querySelectorAll('.rs-kicker, .rs-question');
    const pieEl = vaultCard.querySelector('.rs-pie');
    const readout = vaultCard.querySelector('.rs-readout');
    staged = [...head, pieEl, readout].filter(Boolean) as Element[];
    gsap.set(staged, { willChange: 'transform, opacity' });
    // The CRT power-on sweep is still covering the screen for ~0.5s when this fires; build after it clears.
    const t0 = 0.5;

    tl.fromTo(head, { y: 28, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: 'power3.out', stagger: 0.09 }, t0);
    if (pieEl) {
      tl.fromTo(
        pieEl,
        { scale: 0.55, rotation: -50, opacity: 0, transformOrigin: '50% 50%' },
        { scale: 1, rotation: 0, opacity: 1, duration: 0.75, ease: 'back.out(1.5)' },
        t0 + 0.2,
      );
    }
    if (readout) {
      tl.fromTo(readout, { x: 50, opacity: 0 }, { x: 0, opacity: 1, duration: 0.45, ease: 'power3.out' }, t0 + 0.55);
    }
  } else if (otherCards.length > 0) {
    // Higher/lower pair cards or ordering rows
    gsap.set(otherCards, { transformOrigin: '50% 50%', willChange: 'transform, opacity' });
    tl.fromTo(
      otherCards,
      { x: -780, y: 50, rotation: -13, scale: 0.88, opacity: 0 },
      {
        keyframes: [
          { x: 30, y: -6, rotation: 3.5, scale: 1.02, opacity: 1, duration: 0.48, ease: 'power3.out' },
          { x: -8, y: 2, rotation: -1.2, scale: 0.99, duration: 0.2, ease: 'power1.inOut' },
          { x: 0, y: 0, rotation: 0, scale: 1, duration: 0.1, ease: 'power1.out' },
        ],
        stagger: 0.12,
      },
      0,
    );
  } else {
    // Fallback on root el
    gsap.set(el, { transformOrigin: '50% 50%', willChange: 'transform, opacity' });
    tl.fromTo(
      el,
      { x: -850, y: 60, rotation: -14, scale: 0.88, opacity: 0 },
      {
        keyframes: [
          { x: 35, y: -8, rotation: 4.2, scale: 1.025, opacity: 1, duration: 0.5, ease: 'power3.out' },
          { x: -10, y: 3, rotation: -1.4, scale: 0.99, duration: 0.2, ease: 'power1.inOut' },
          { x: 0, y: 0, rotation: 0, scale: 1, duration: 0.1, ease: 'power1.out' },
        ],
      },
      0,
    );
  }
};

const onDriftLeave = (el: Element, done: () => void) => {
  if (activeDriftTimeline) {
    activeDriftTimeline.kill();
    activeDriftTimeline = null;
  }
  gsap.to(el, { opacity: 0, scale: 0.92, y: 24, duration: 0.24, ease: 'power2.in', onComplete: done });
};

onBeforeUnmount(() => {
  activeDriftTimeline?.kill();
  activeDriftTimeline = null;
});
</script>

<template>
  <div class="results-terminal w-full flex-1 self-stretch min-h-[calc(100vh-5rem)]">
    <div class="results-screen-tilt" :class="{ 'is-falling': falling }">
      <div class="results-backdrop" :class="{ 'is-ready': revealReady }" aria-hidden="true">
        <div class="results-backdrop-blob is-a"></div>
        <div class="results-backdrop-blob is-b"></div>
        <div class="results-backdrop-grain"></div>
        <div class="results-crt-tiles" :class="{ 'is-on': bgGlitchOn }">
          <span
            v-for="tile in bgTiles"
            :key="tile.i"
            class="results-crt-tile"
            :class="tile.kind === 'seam' ? undefined : `is-${tile.kind}`"
            :style="tile.style"
          />
        </div>
      </div>
      <div class="results-screen-layout">

        <!-- LEFT: answer reveal -->
        <div class="relative z-10 flex-1 min-w-0 flex flex-col items-center justify-center">
          <Transition :css="false" @enter="onDriftEnter" @leave="onDriftLeave">
            <div v-if="revealReady" class="w-full flex flex-col items-center justify-center">

              <!-- SLIDER -->
              <template v-if="game.currentRoundType === 'slider'">
                <div class="rs-hero">
                  <div class="rs-kicker">
                    <span class="rs-kicker-dot" :style="{ background: topic.color }"></span>
                    {{ topic.label }}
                  </div>
                  <h2 class="rs-question">{{ game.currentQuestion?.text }}</h2>

                  <div class="rs-stage">
                    <div class="rs-pie" :class="{ 'is-locked': slammed, 'is-dense': pieDense }">
                      <svg :viewBox="`0 0 ${PIE_VB} ${PIE_VB}`" class="rs-pie-svg" aria-hidden="true">
                        <circle :cx="PIE_C" :cy="PIE_C" :r="PIE_R" class="rs-pie-base" />
                        <g
                          class="rs-pie-wedge-g"
                          :style="{ transform: slammed ? `translate(${pieGeometry.explode.x}px, ${pieGeometry.explode.y}px)` : 'none' }"
                        >
                          <path v-if="pieGeometry.pct > 0" :d="pieGeometry.wedge" class="rs-pie-wedge" />
                        </g>
                        <line
                          v-for="t in PIE_TICKS"
                          :key="t.pct"
                          :x1="t.x1" :y1="t.y1" :x2="t.x2" :y2="t.y2"
                          class="rs-pie-tick"
                        />
                        <circle
                          v-if="pieGeometry.pct > 0 && !slammed"
                          :cx="pieGeometry.tip.x" :cy="pieGeometry.tip.y" r="9"
                          class="rs-pie-tip"
                        />
                        <template v-if="pieSpotlight">
                          <line
                            :key="`ray-${pieSpotlight.id}`"
                            :x1="pieSpotlight.center.x" :y1="pieSpotlight.center.y"
                            :x2="pieSpotlight.mark.x" :y2="pieSpotlight.mark.y"
                            class="rs-pie-spot-ray"
                            pathLength="1"
                          />
                          <path
                            v-if="pieSpotlight.arc"
                            :key="`arc-${pieSpotlight.id}`"
                            :d="pieSpotlight.arc"
                            class="rs-pie-spot-arc"
                            pathLength="1"
                          />
                        </template>
                        <template v-for="pin in piePins" :key="`stem-${pin.id}`">
                          <line
                            v-if="slammed && revealedPlayerIndex >= pin.rankedIdx"
                            :x1="pin.rim.x" :y1="pin.rim.y" :x2="pin.stemEnd.x" :y2="pin.stemEnd.y"
                            class="rs-pie-stem"
                          />
                        </template>
                      </svg>

                      <div
                        v-for="pin in piePins"
                        :key="pin.id"
                        v-show="slammed && revealedPlayerIndex >= pin.rankedIdx"
                        class="rs-pie-pin"
                        :class="[`tier-${pin.tier}`, { 'is-spot': spotlightId === pin.id, 'is-dimmed': spotlightId && spotlightId !== pin.id, 'is-upper': pin.topPct < 42 }]"
                        :style="{ left: `${pin.leftPct}%`, top: `${pin.topPct}%`, width: `${pin.sizePct}%` }"
                      >
                        <span class="rs-pie-pin-face">
                          <PlayerGameAvatar :avatar="pin.avatar" :alt="pin.name" :size="pieDense ? 38 : 52" />
                        </span>
                        <span v-if="spotlightId === pin.id" class="rs-pie-pin-tag">
                          <b>{{ pin.guess }}%</b>
                          <i>{{ pin.guess === percentTarget ? 'в точку' : `${pin.guess > percentTarget ? '+' : '−'}${Math.abs(pin.guess - percentTarget)}` }}</i>
                        </span>
                      </div>
                    </div>

                    <div class="rs-readout">
                      <div class="rs-number" :class="{ 'is-locked': slammed }">
                        {{ revealedPercentage }}<span class="rs-number-pct">%</span>
                      </div>
                      <Transition name="rs-fade-up">
                        <dl v-if="slammed && sliderRoundStats" class="rs-stats">
                          <div v-if="sliderRoundStats.closest.length" class="rs-stat">
                            <dt>{{ sliderRoundStats.exact ? 'В точку' : 'Ближе всех' }}</dt>
                            <dd>
                              {{ sliderRoundStats.closest.map(p => p.name).join(', ') }}
                              <span class="rs-stat-dim">{{ sliderRoundStats.closestGuess }}%</span>
                            </dd>
                          </div>
                          <div class="rs-stat">
                            <dt>Среднее по залу</dt>
                            <dd>{{ sliderRoundStats.average }}%</dd>
                          </div>
                        </dl>
                      </Transition>
                    </div>
                  </div>
                </div>
              </template>

              <!-- HIGHER/LOWER -->
              <template v-if="game.currentRoundType === 'higher_lower'">
                <div class="rs-ribbon-row is-centered mb-5">
                  <div class="rs-ribbon-shadow">
                    <div class="rs-ribbon is-lg">
                      {{ hlRevealPhase === 'winner' ? 'Выше процент у…' : 'Где процент выше?' }}
                    </div>
                  </div>
                </div>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-8 max-w-5xl mx-auto w-full items-stretch px-4">
                  <Transition name="reveal-card">
                    <div v-if="hlRevealPhase !== 'suspense'" class="w-full">
                      <div
                        class="ss-hl-card"
                        :class="[
                          hlRevealPhase === 'winner' && game.currentPair?.correctAnswer === 'A' ? 'is-winner' : '',
                          hlRevealPhase === 'winner' && game.currentPair?.correctAnswer !== 'A' ? 'is-loser' : ''
                        ]"
                      >
                        <span class="rs-hl-letter">A</span>
                        <div class="rs-hl-pct">{{ game.currentPair?.questionA?.correctPercentage }}%</div>
                        <div class="rs-hl-text">{{ shortQuestionText(game.currentPair?.questionA?.text) }}</div>
                      </div>
                    </div>
                  </Transition>
                  <Transition name="reveal-card">
                    <div v-if="hlRevealPhase === 'showB' || hlRevealPhase === 'winner'" class="w-full">
                      <div
                        class="ss-hl-card"
                        :class="[
                          hlRevealPhase === 'winner' && game.currentPair?.correctAnswer === 'B' ? 'is-winner' : '',
                          hlRevealPhase === 'winner' && game.currentPair?.correctAnswer !== 'B' ? 'is-loser' : ''
                        ]"
                      >
                        <span class="rs-hl-letter">B</span>
                        <div class="rs-hl-pct">{{ game.currentPair?.questionB?.correctPercentage }}%</div>
                        <div class="rs-hl-text">{{ shortQuestionText(game.currentPair?.questionB?.text) }}</div>
                      </div>
                    </div>
                  </Transition>
                  <div v-if="hlRevealPhase === 'showA'" class="w-full">
                    <div class="ss-hl-card is-placeholder">
                      <span class="rs-hl-letter">B</span>
                      <div class="rs-hl-pct">?</div>
                    </div>
                  </div>
                </div>
              </template>

              <!-- ORDERING -->
              <template v-if="game.currentRoundType === 'ordering'">
                <div class="rs-ribbon-row is-centered mb-5">
                  <div class="rs-ribbon-shadow">
                    <div class="rs-ribbon is-lg">Правильный порядок</div>
                  </div>
                </div>
                <div class="flex flex-col gap-4 max-w-2xl w-full mx-auto px-4">
                  <TransitionGroup name="order-reveal">
                    <div
                      v-for="(qIdx, pos) in game.questionTriplet?.correctOrder"
                      :key="qIdx"
                      v-show="pos <= orderRevealIndex"
                      class="ss-order-row"
                      :class="pos === 0 ? 'is-top' : ''"
                    >
                      <div class="ss-order-rank">{{ pos + 1 }}</div>
                      <div class="rs-order-text">{{ shortQuestionText(game.questionTriplet?.questions[qIdx]?.text) }}</div>
                      <div class="ss-order-pct">{{ game.questionTriplet?.questions[qIdx]?.correctPercentage }}%</div>
                    </div>
                  </TransitionGroup>
                </div>
              </template>

            </div>
          </Transition>
        </div>

        <!-- RIGHT: this question's results, best guess first -->
        <div class="results-edge-list relative z-10 self-stretch w-full max-w-[480px] sm:max-w-[520px] lg:max-w-[556px] shrink-0 flex flex-col justify-center pointer-events-none py-2">
          <div v-show="revealedPlayerIndex >= 0" class="rs-kicker mb-1 ml-10 shrink-0">Кто угадал лучше</div>
          <div
            ref="listEl"
            class="relative z-10 min-h-0 overflow-y-auto overflow-x-hidden no-scrollbar pt-5 pb-2 px-9 flex flex-col"
            :class="rankedPlayers.length > 10 ? 'max-h-[600px]' : ''"
            :style="rankedPlayers.length > 10 ? { maskImage: 'linear-gradient(180deg, #000 0%, #000 calc(100% - 24px), transparent 100%)', WebkitMaskImage: 'linear-gradient(180deg, #000 0%, #000 calc(100% - 24px), transparent 100%)' } : {}"
          >
            <TransitionGroup name="player-reveal" tag="div" class="flex flex-col" :class="board.rowGap">
              <div
                v-for="(player, index) in rankedPlayers"
                :key="player.id"
                v-show="index <= revealedPlayerIndex"
                class="rs-row"
                :class="[
                  index === 0 && diff(player.id) > 0 ? 'is-leader' : '',
                  spotlightId === player.id ? 'is-spotlight' : '',
                  scoreSlammed[player.id] ? 'is-score-slammed' : '',
                  rankedPlayers.length > 6 ? 'is-compact' : '',
                ]"
              >
                <div class="rs-row-card grid items-center gap-x-3" :style="{ gridTemplateColumns: board.columns }">
                  <div class="rs-rank tabular-nums" :class="board.rank">{{ index + 1 }}</div>

                  <div class="rs-row-avatar shrink-0" :class="board.avatar">
                    <PlayerGameAvatar :avatar="player.avatar" :alt="player.name" :size="board.avatarSize" />
                  </div>

                  <div class="min-w-0 overflow-hidden text-left flex flex-col justify-center">
                    <div class="rs-name truncate" :class="board.name">
                      <ScrollingName :name="player.name" />
                    </div>
                    <div class="rs-verdict" :class="[board.meta, accuracyStampTone(game, player.id)]">
                      {{ accuracyLabel(game, player.id) }}
                    </div>
                  </div>

                  <span
                    class="rs-guess tabular-nums text-right whitespace-nowrap"
                    :class="[board.answer, formatPlayerAnswer(game, player.id) === '—' ? 'is-empty' : '']"
                  >
                    {{ formatPlayerAnswer(game, player.id) }}
                  </span>

                  <div class="relative flex items-center justify-end min-w-[66px] sm:min-w-[78px]">
                    <Transition name="points-badge">
                      <span
                        v-if="activePointsBadge[player.id]"
                        class="rs-points tabular-nums pointer-events-none select-none whitespace-nowrap"
                        :class="diff(player.id) >= 1000 ? 'is-jackpot' : diff(player.id) > 0 ? 'is-gain' : 'is-zero'"
                      >
                        +{{ diff(player.id) }}
                      </span>
                    </Transition>
                    <span
                      class="rs-score tabular-nums text-right whitespace-nowrap"
                      :class="[board.score, scoreSlammed[player.id] ? 'is-slammed' : '']"
                    >
                      {{ displayScore(player.id) }}
                    </span>
                  </div>
                </div>
              </div>
            </TransitionGroup>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<!-- Not scoped: moved 1:1 from pages/index.vue, where these were global. -->
<style>
/* Player reveal animation (results) — cohesive Jackbox / Guesspionage Broadcast Studio */
.results-screen-tilt {
  position: fixed;
  z-index: 5;
  inset: 0;
  transform-origin: 50% 46%;
  pointer-events: none;
}

.results-screen-tilt.is-falling {
  z-index: 8;
  box-shadow: 0 36px 90px rgba(0, 0, 0, 0.72);
}

.results-tear-black {
  position: fixed;
  inset: 0;
  z-index: 4;
  background: #000;
  pointer-events: none;
}

.results-screen-layout {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1.5rem;
  width: 100vw;
  height: 100vh;
  box-sizing: border-box;
  padding: 4.5rem 2.25rem 1.25rem 2.25rem;
}

/* ===================================================
   RESULTS SCREEN — broadcast style: no cards, type + one big chart.
   One display face (condensed italic), Rubik for small labels.
   =================================================== */
.results-terminal {
  --rs-bg: #170f3d;
  --rs-disc: #3a2a94;
  --rs-accent: #ff2e8c;
  --rs-pink: #ff2e8c;
  --rs-green: #3ddc97;
  --rs-white: #ffffff;
  --rs-dim: rgba(255, 255, 255, 0.58);
  --rs-faint: rgba(255, 255, 255, 0.14);
  --rs-display: 'Rubik', 'Montserrat', 'Arial Black', system-ui, sans-serif;
  --rs-num: 'Rubik', 'Montserrat', 'Arial Black', system-ui, sans-serif;
  --navy: #0c234a;
  --rs-yellow: #ffe14d;
  --rs-blue: #2563eb;
  font-family: 'Rubik', 'Montserrat', system-ui, sans-serif;
  color: var(--rs-white);
}

.results-backdrop {
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  overflow: hidden;
  /* Same studio blue as the topic wheel, lit from behind the chart. */
  background: radial-gradient(circle at 30% 62%, #2a5bc4 0%, #17408f 30%, #0f2c66 58%, #0a1f4a 100%);
}

/* Game-show backdrop: slow sunburst behind the chart + halftone dots in the corner. */
.results-backdrop-blob {
  position: absolute;
  pointer-events: none;
  transition: opacity 1.2s ease;
}

.results-backdrop:not(.is-ready) .results-backdrop-blob {
  opacity: 0;
}

.results-backdrop-blob.is-a {
  left: 30%;
  top: 62%;
  width: 240vmax;
  height: 240vmax;
  translate: -50% -50%;
  background: repeating-conic-gradient(from 0deg, rgba(255, 255, 255, 0.07) 0deg 6deg, transparent 6deg 15deg);
  -webkit-mask-image: radial-gradient(circle, #000 0%, transparent 42%);
  mask-image: radial-gradient(circle, #000 0%, transparent 42%);
  animation: rs-sunburst 120s linear infinite;
}

.results-backdrop-blob.is-b {
  inset: 0;
  background-image: radial-gradient(rgba(255, 255, 255, 0.12) 2.5px, transparent 3px);
  background-size: 30px 30px;
  -webkit-mask-image: linear-gradient(225deg, #000 0%, transparent 45%);
  mask-image: linear-gradient(225deg, #000 0%, transparent 45%);
}

@keyframes rs-sunburst {
  to { rotate: 360deg; }
}

.results-backdrop-grain {
  display: none;
}

/* Slam flash (fires once on lock) */
.results-crt-tiles {
  position: absolute;
  inset: 0;
  z-index: 3;
  display: grid;
  grid-template-columns: repeat(12, 1fr);
  grid-template-rows: repeat(7, 1fr);
}

.results-crt-tiles.is-on .is-dim {
  animation: tile-dim 0.64s ease both;
}

.results-crt-tiles.is-on .is-shift {
  animation: tile-shift 0.52s steps(2, end) both;
}

@keyframes tile-dim {
  0%, 100% { background-color: transparent; }
  28%, 70% { background-color: rgba(15, 10, 44, 0.45); }
}

@keyframes tile-shift {
  0%, 100% { background-color: transparent; }
  18%, 78% { background-color: rgba(255, 255, 255, 0.07); }
}

/* ---------- Shared type ---------- */
/* Sticker label: yellow pill, navy outline, hard drop shadow. */
.rs-kicker {
  position: relative;
  z-index: 2;
  display: inline-flex;
  align-self: flex-start;
  width: fit-content;
  align-items: center;
  gap: 10px;
  padding: 7px 18px 8px;
  border: 3px solid var(--navy);
  border-radius: 999px;
  background: var(--rs-yellow);
  box-shadow: 0 4px 0 var(--navy);
  font-size: 16px;
  font-weight: 900;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--navy);
  rotate: -2deg;
}

.rs-kicker-dot {
  width: 14px;
  height: 14px;
  border: 2px solid var(--navy);
  border-radius: 999px;
}

.rs-headline {
  font-family: var(--rs-display);
  font-weight: 800;
  font-size: clamp(2rem, 3vw, 3rem);
  line-height: 1;
  color: var(--rs-white);
  text-align: center;
}

/* ---------- Slider hero ---------- */
.rs-hero {
  width: min(100%, 1180px);
  padding-left: 1.5vw;
  pointer-events: none;
  text-align: left;
}

.rs-question {
  position: relative;
  z-index: 1;
  width: fit-content;
  margin: -12px 0 0;
  max-width: 30ch;
  padding: 26px 32px 24px;
  border: 5px solid var(--navy);
  border-radius: 26px;
  background: #ffffff;
  box-shadow: 0 10px 0 var(--navy);
  font-family: var(--rs-display);
  font-weight: 800;
  font-size: clamp(1.6rem, 2.3vw, 2.5rem);
  line-height: 1.15;
  letter-spacing: -0.01em;
  color: var(--navy);
  text-wrap: balance;
  rotate: -0.6deg;
}

.rs-stage {
  display: flex;
  align-items: center;
  gap: 2vw;
  margin-top: 1.5vh;
}

.rs-pie {
  position: relative;
  isolation: isolate;
  flex-shrink: 0;
  /* Shrinks on short screens so a long question + chart never run under the top bar. */
  width: clamp(300px, min(54vh, calc(100vh - 21rem)), 600px);
  aspect-ratio: 1;
  margin-left: -4%;
}

/* Ripples radiating from the chart — the screen's one background motif. */
.rs-pie::before {
  content: '';
  position: absolute;
  z-index: -1;
  left: 50%;
  top: 50%;
  width: 330%;
  aspect-ratio: 1;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  background: repeating-conic-gradient(from 0deg, rgba(255, 225, 77, 0.32) 0deg 8deg, transparent 8deg 20deg);
  -webkit-mask-image: radial-gradient(circle, #000 12%, transparent 40%);
  mask-image: radial-gradient(circle, #000 12%, transparent 40%);
  opacity: 0;
}

/* On lock a yellow sunburst bursts out behind the chart and keeps turning. */
.rs-pie.is-locked::before {
  animation: rs-burst-in 0.6s cubic-bezier(0.2, 1.4, 0.4, 1) both, rs-burst-turn 40s linear infinite;
}

@keyframes rs-burst-in {
  0% { opacity: 0; scale: 0.3; }
  100% { opacity: 1; scale: 1; }
}

@keyframes rs-burst-turn {
  to { rotate: 360deg; }
}

.rs-pie-svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
  filter: drop-shadow(0 14px 0 var(--navy));
}

.rs-pie-base {
  fill: #ffffff;
  stroke: var(--navy);
  stroke-width: 12;
}

.rs-pie-tick {
  stroke: rgba(12, 35, 74, 0.28);
  stroke-width: 5;
  stroke-linecap: round;
}

.rs-pie-wedge {
  fill: var(--rs-accent);
  stroke: var(--navy);
  stroke-width: 10;
  stroke-linejoin: round;
}

.rs-pie-wedge-g {
  transition: transform 0.45s cubic-bezier(0.2, 0.9, 0.25, 1.4);
}

.rs-pie-tip {
  fill: var(--rs-yellow);
  stroke: var(--navy);
  stroke-width: 5;
}

.rs-pie-stem {
  stroke: rgba(255, 255, 255, 0.35);
  stroke-width: 3;
  stroke-linecap: round;
}

.rs-pie-pin {
  position: absolute;
  z-index: 2;
  aspect-ratio: 1;
  transform: translate(-50%, -50%);
  animation: rs-pin-pop 0.34s cubic-bezier(0.2, 0.9, 0.3, 1.4) both;
  transition: opacity 0.3s ease;
}

.rs-pie-pin-face {
  position: absolute;
  inset: 0;
  border-radius: 999px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #e8f0ff;
  box-shadow: 0 0 0 3px var(--rs-white), 0 0 0 6px var(--navy), 0 6px 0 4px var(--navy);
  transition: transform 0.35s cubic-bezier(0.2, 0.9, 0.3, 1.4), box-shadow 0.3s ease;
}

.rs-pie-pin.tier-perfect .rs-pie-pin-face {
  box-shadow: 0 0 0 4px var(--rs-accent), 0 6px 14px rgba(0, 0, 0, 0.35);
}

.rs-pie-pin.tier-miss .rs-pie-pin-face {
  box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.45), 0 6px 14px rgba(0, 0, 0, 0.35);
}

.rs-pie.is-dense .rs-pie-pin-face { box-shadow: 0 0 0 2px var(--rs-white); }
.rs-pie.is-dense .rs-pie-pin.tier-perfect .rs-pie-pin-face { box-shadow: 0 0 0 3px var(--rs-accent); }
.rs-pie.is-dense .rs-pie-pin.tier-miss .rs-pie-pin-face { box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.45); }

/* Spotlight: the featured player's mark grows and explains itself. */
.rs-pie-pin.is-spot {
  z-index: 5;
}

.rs-pie-pin.is-spot .rs-pie-pin-face {
  transform: scale(1.55);
  box-shadow: 0 0 0 4px var(--rs-white), 0 10px 26px rgba(0, 0, 0, 0.5);
}

.rs-pie-pin.is-dimmed {
  opacity: 0.35;
}

.rs-pie-pin-tag {
  position: absolute;
  left: 50%;
  top: calc(100% + 22px);
  transform: translateX(-50%);
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 8px 16px 9px;
  border: 4px solid var(--navy);
  border-radius: 16px;
  background: var(--rs-white);
  color: var(--navy);
  white-space: nowrap;
  box-shadow: 0 6px 0 var(--navy);
  animation: rs-tag-in 0.3s cubic-bezier(0.2, 0.9, 0.3, 1.3) 0.15s both;
}

.rs-pie-pin.is-upper .rs-pie-pin-tag {
  top: auto;
  bottom: calc(100% + 22px);
}

.rs-pie-pin-tag b {
  font-family: var(--rs-num);
  font-size: 30px;
  font-weight: 800;
  letter-spacing: -0.03em;
}

.rs-pie-pin-tag i {
  font-style: normal;
  font-size: 22px;
  font-weight: 800;
  color: #db1a72;
}

@keyframes rs-tag-in {
  0% { opacity: 0; transform: translateX(-50%) scale(0.7); }
  100% { opacity: 1; transform: translateX(-50%) scale(1); }
}

.rs-pie-spot-ray {
  stroke: var(--rs-white);
  stroke-width: 5;
  stroke-linecap: round;
  stroke-dasharray: 1;
  animation: rs-draw 0.4s ease-out both;
}

.rs-pie-spot-arc {
  fill: none;
  stroke: var(--rs-white);
  stroke-width: 9;
  stroke-linecap: round;
  stroke-dasharray: 1;
  animation: rs-draw 0.55s ease-out 0.35s both;
}

@keyframes rs-draw {
  from { stroke-dashoffset: 1; }
  to { stroke-dashoffset: 0; }
}

@keyframes rs-pin-pop {
  0% { opacity: 0; transform: translate(-50%, -50%) scale(0.3); }
  100% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
}

.rs-readout {
  position: relative;
  z-index: 1;
  min-width: 0;
}

.rs-number {
  display: flex;
  align-items: flex-start;
  font-family: var(--rs-num);
  font-weight: 900;
  font-size: clamp(6.5rem, 9.6vw, 10.5rem);
  line-height: 0.9;
  letter-spacing: -0.05em;
  color: var(--rs-white);
  font-variant-numeric: tabular-nums;
  -webkit-text-stroke: 0.075em var(--navy);
  paint-order: stroke fill;
  text-shadow: 0 0.06em 0 var(--navy);
  position: relative;
  isolation: isolate;
  width: fit-content;
  transform-origin: 0% 70%;
  transition: color 0.2s ease;
}

.rs-number.is-locked {
  color: #ffffff;
  rotate: -4deg;
  animation: rs-lock 0.5s cubic-bezier(0.2, 1.6, 0.4, 1) both;
}

/* Pink starburst sticker behind the locked answer. */
.rs-number.is-locked::before {
  content: '';
  position: absolute;
  z-index: -1;
  left: 50%;
  top: 50%;
  width: 1.85em;
  aspect-ratio: 1;
  translate: -50% -46%;
  background: var(--rs-accent);
  clip-path: polygon(50.0% 0.0%, 58.0% 14.9%, 71.7% 5.0%, 72.4% 21.9%, 89.1% 18.8%, 82.4% 34.4%, 98.7% 38.9%, 86.0% 50.0%, 98.7% 61.1%, 82.4% 65.6%, 89.1% 81.2%, 72.4% 78.1%, 71.7% 95.0%, 58.0% 85.1%, 50.0% 100.0%, 42.0% 85.1%, 28.3% 95.0%, 27.6% 78.1%, 10.9% 81.2%, 17.6% 65.6%, 1.3% 61.1%, 14.0% 50.0%, 1.3% 38.9%, 17.6% 34.4%, 10.9% 18.8%, 27.6% 21.9%, 28.3% 5.0%, 42.0% 14.9%);
  animation: rs-star-in 0.5s cubic-bezier(0.2, 1.5, 0.4, 1) both, rs-burst-turn 24s linear infinite;
}

@keyframes rs-star-in {
  0% { scale: 0; }
  100% { scale: 1; }
}

.rs-number-pct {
  margin-top: 0.08em;
  margin-left: 0.03em;
  font-size: 0.42em;
}

@keyframes rs-lock {
  0% { transform: scale(1.6); }
  60% { transform: scale(0.92); }
  100% { transform: scale(1); }
}

.rs-stats {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin: 40px 0 0 0.2em;
}

.rs-stat {
  width: fit-content;
  padding: 10px 20px 12px;
  border: 4px solid var(--navy);
  border-radius: 18px;
  background: #ffffff;
  box-shadow: 0 6px 0 var(--navy);
  rotate: -1.5deg;
}

.rs-stat:nth-child(2) {
  rotate: 1.2deg;
  margin-left: 18px;
}

.rs-stat dt {
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--rs-accent);
}

.rs-stat dd {
  margin: 2px 0 0;
  font-family: var(--rs-display);
  font-weight: 900;
  font-size: clamp(1.6rem, 2.2vw, 2.3rem);
  line-height: 1.05;
  color: var(--navy);
  white-space: nowrap;
}

.rs-stat-dim {
  margin-left: 0.2em;
  color: var(--rs-accent);
}

.rs-fade-up-enter-active {
  transition: opacity 0.35s ease 0.15s, transform 0.35s cubic-bezier(0.2, 0.9, 0.3, 1) 0.15s;
}
.rs-fade-up-enter-from {
  opacity: 0;
  transform: translateY(10px);
}

/* ---------- Higher / lower + ordering (white cards read fine on the dark stage) ---------- */
.rs-ribbon-row {
  display: flex;
  align-items: center;
}
.rs-ribbon-row.is-centered { justify-content: center; }
.rs-ribbon {
  font-family: var(--rs-display);
  font-weight: 900;
  font-size: clamp(2.2rem, 3.2vw, 3.4rem);
  line-height: 1;
  color: var(--rs-white);
  -webkit-text-stroke: 0.09em var(--navy);
  paint-order: stroke fill;
  text-shadow: 0 0.08em 0 var(--navy);
  rotate: -2deg;
}

.ss-hl-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  min-height: 230px;
  padding: 30px 32px 28px;
  border: 5px solid var(--navy);
  border-radius: 24px;
  background: var(--rs-blue);
  box-shadow: 0 10px 0 var(--navy);
  color: var(--rs-white);
  text-align: left;
  transition: transform 0.35s cubic-bezier(0.2, 0.9, 0.3, 1.2), opacity 0.3s ease;
}

.ss-hl-card.is-winner {
  background: var(--rs-accent);
  color: #ffffff;
  transform: scale(1.04);
}

.ss-hl-card.is-loser {
  opacity: 0.5;
  transform: scale(0.97);
}

.ss-hl-card.is-placeholder {
  background: var(--rs-faint);
}

.rs-hl-letter {
  font-family: var(--rs-display);
  font-weight: 800;
  font-size: 22px;
  opacity: 0.7;
}

.rs-hl-pct {
  font-family: var(--rs-num);
  font-weight: 900;
  font-size: clamp(3.4rem, 5.2vw, 5rem);
  line-height: 0.9;
}

.rs-hl-text {
  font-size: clamp(1.05rem, 1.4vw, 1.35rem);
  font-weight: 700;
  line-height: 1.3;
}

.ss-order-row {
  display: flex;
  align-items: center;
  gap: 20px;
  padding: 14px 22px;
  border: 5px solid var(--navy);
  border-radius: 20px;
  background: var(--rs-blue);
  box-shadow: 0 8px 0 var(--navy);
}

.ss-order-rank {
  flex-shrink: 0;
  width: 44px;
  font-family: var(--rs-display);
  font-weight: 900;
  font-size: 40px;
  line-height: 1;
  color: var(--rs-dim);
}

.ss-order-row.is-top {
  background: var(--rs-accent);
}
.ss-order-row.is-top .ss-order-rank,
.ss-order-row.is-top .rs-order-text,
.ss-order-row.is-top .ss-order-pct {
  color: #ffffff;
}

.rs-order-text {
  flex: 1;
  text-align: left;
  color: var(--rs-white);
  font-size: clamp(1rem, 1.3vw, 1.2rem);
  font-weight: 700;
  line-height: 1.3;
}

.ss-order-pct {
  flex-shrink: 0;
  font-family: var(--rs-num);
  font-weight: 900;
  font-size: clamp(1.6rem, 2vw, 2.1rem);
  color: var(--rs-white);
}

/* ---------- Results list (white cards) ---------- */
.rs-row {
  --navy: #0c234a;
}

.rs-row-card {
  position: relative;
  isolation: isolate;
  padding: 10px 18px 10px 14px;
}

.rs-row-card::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background: #ffffff;
  border: 4px solid var(--navy);
  border-radius: 18px;
  box-shadow: 0 6px 0 var(--navy);
}

/* Hand-placed look: rows sit a little crooked, alternating. */
.rs-row:nth-child(odd) .rs-row-card { rotate: -0.7deg; }
.rs-row:nth-child(even) .rs-row-card { rotate: 0.6deg; }

/* Spotlight: one of the three best guessers gets a bigger card for a moment. */
.rs-row {
  transition: margin 0.35s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.rs-row-card {
  transform-origin: 50% 50%;
  transition: transform 0.4s cubic-bezier(0.2, 0.9, 0.3, 1.25);
}

.rs-row.is-spotlight {
  position: relative;
  z-index: 3;
  margin-block: 16px;
}

.rs-row.is-spotlight .rs-row-card {
  transform: scale(1.13);
}

.rs-row.is-compact .rs-row-card {
  padding: 6px 14px 6px 12px;
}

.rs-row.is-leader .rs-row-card::before {
  background: var(--rs-yellow);
}

.rs-row.is-leader .rs-row-card::after {
  content: '👑';
  position: absolute;
  left: -14px;
  top: -22px;
  font-size: 30px;
  rotate: -18deg;
  filter: drop-shadow(0 3px 0 var(--navy));
}

.rs-row.is-score-slammed .rs-row-card {
  animation: rs-row-bump 0.3s ease-out;
}

@keyframes rs-row-bump {
  0% { transform: translateX(0); }
  40% { transform: translateX(-6px); }
  100% { transform: translateX(0); }
}

.rs-rank {
  display: grid;
  place-items: center;
  aspect-ratio: 1;
  border-radius: 999px;
  background: var(--navy);
  font-weight: 900;
  color: #ffffff;
  text-align: center;
}

.rs-row-avatar {
  border-radius: 12px;
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 3px solid var(--navy);
  background: #e8f0ff;
}

.rs-name {
  font-weight: 800;
  line-height: 1.15;
  color: var(--navy);
}

.rs-verdict {
  margin-top: 2px;
  font-weight: 800;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  line-height: 1.1;
}

.rs-verdict.is-great { color: #db1a72; }
.rs-verdict.is-good { color: #4338ca; }
.rs-verdict.is-mid { color: #b45309; }
.rs-verdict.is-miss,
.rs-verdict.is-none { color: #8d89a6; }

.rs-guess {
  font-weight: 700;
  color: rgba(27, 17, 64, 0.55);
}

.rs-guess.is-empty {
  color: #b9b6cc;
}

.rs-score {
  font-weight: 900;
  color: var(--navy);
  display: inline-block;
}

.rs-row.is-leader .rs-rank { background: var(--rs-accent); color: #ffffff; }
.rs-row.is-leader .rs-guess { color: rgba(12, 35, 74, 0.65); }
.rs-row.is-leader .rs-row-avatar { background: #ffffff; }

.rs-score.is-slammed {
  animation: rs-score-pop 0.32s cubic-bezier(0.2, 0.9, 0.3, 1.4);
}

@keyframes rs-score-pop {
  0% { transform: scale(1); }
  45% { transform: scale(1.18); }
  100% { transform: scale(1); }
}

.rs-points {
  position: absolute;
  right: -6px;
  top: -18px;
  z-index: 30;
  padding: 3px 12px 4px;
  border: 3px solid var(--navy);
  border-radius: 999px;
  box-shadow: 0 3px 0 var(--navy);
  font-size: 17px;
  font-weight: 900;
  rotate: 6deg;
}

.rs-points.is-gain { background: var(--rs-green); color: var(--navy); }
.rs-points.is-jackpot { background: var(--rs-accent); color: #ffffff; }
.rs-points.is-zero { background: #d6dbe8; color: var(--navy); }

/* Ensure no unwanted browser vertical scrollbar tracks on results screen / host display */
body:has(.results-edge-list) {
  overflow: hidden !important;
}

/* Points Badge pop-in and float-out (Jackbox style) */
.points-badge-enter-active {
  animation: pointsBadgePop 0.42s cubic-bezier(0.175, 0.885, 0.32, 1.35) both;
}
.points-badge-leave-active {
  transition: opacity 0.4s ease-out, transform 0.4s ease-out;
}
.points-badge-leave-to {
  opacity: 0;
  transform: translateY(-8px) scale(0.9);
}

@keyframes pointsBadgePop {
  0% {
    opacity: 0;
    transform: scale(0.2) translateY(6px);
  }
  60% {
    opacity: 1;
    transform: scale(1.3) translateY(-2px);
  }
  100% {
    opacity: 1;
    transform: scale(1) translateY(0);
  }
}

.player-reveal-enter-active {
  animation: playerSlideIn 0.6s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}
.player-reveal-leave-active {
  transition: all 0.3s ease-out;
}
.player-reveal-enter-from, .player-reveal-leave-to {
  opacity: 0;
  transform: translateX(100px) scale(0.5) rotate(10deg);
}
.player-reveal-move {
  transition: transform 0.5s ease;
}

@keyframes playerSlideIn {
  0% {
    opacity: 0;
    transform: translateX(200px) scale(0.3) rotate(20deg);
  }
  50% {
    transform: translateX(-20px) scale(1.1) rotate(-5deg);
  }
  100% {
    opacity: 1;
    transform: translateX(0) scale(1) rotate(0deg);
  }
}

/* Staged card reveal for higher/lower */
.reveal-card-enter-active {
  animation: cardRevealIn 0.8s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.reveal-card-leave-active {
  transition: all 0.3s ease;
}
.reveal-card-enter-from {
  opacity: 0;
  transform: scale(0.3) rotateY(90deg);
}
@keyframes cardRevealIn {
  0% { opacity: 0; transform: scale(0.3) rotateY(90deg); }
  40% { opacity: 0.7; transform: scale(1.05) rotateY(-5deg); }
  70% { opacity: 0.9; transform: scale(0.98) rotateY(2deg); }
  100% { opacity: 1; transform: scale(1) rotateY(0); }
}

/* Ordering reveal */
.order-reveal-enter-active {
  animation: orderSlideIn 0.7s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}
.order-reveal-leave-active {
  transition: all 0.3s ease;
}
.order-reveal-move {
  transition: transform 0.5s ease;
}
@keyframes orderSlideIn {
  0% { opacity: 0; transform: translateX(60px) scale(0.8); }
  60% { opacity: 1; transform: translateX(-8px) scale(1.02); }
  100% { opacity: 1; transform: translateX(0) scale(1); }
}
</style>
