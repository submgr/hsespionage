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
  /** Last question of a round: «Раунд N / ЗАВЕРШЁН» stamp, right before the screen falls onto the scoreboard. */
  roundEndLabel?: string | null;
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

// ---------------------------------------------------------------------------
// Players inside the reveal (the room watches their friends, not the data).
// ---------------------------------------------------------------------------

/** Slider: the room's bets pop onto the rim once the pie has landed, before the sweep. */
const betsIn = ref(false);
const pinRevealed = (rankedIdx: number) => props.slammed && props.revealedPlayerIndex >= rankedIdx;
const pinNear = (guess: number) => !props.slammed && props.arcPercent > 0.5 && Math.abs(props.arcPercent - guess) < 3.5;
const bestPinId = computed(() => (props.slammed ? props.rankedPlayers[0]?.id ?? null : null));

/** «Двойной агент»: who picked which dossier; Б's % counts up live, racing А's. */
const hlPct = (side: 'A' | 'B') =>
  (side === 'A' ? props.game.currentPair?.questionA : props.game.currentPair?.questionB)?.correctPercentage ?? 0;
const votersFor = (side: 'A' | 'B') => (props.game.players ?? []).filter(p => props.game.answers?.[p.id] === side);
const bCount = ref(0);
let bTween: gsap.core.Tween | null = null;
watch(() => props.hlRevealPhase, (phase) => {
  bTween?.kill();
  bTween = null;
  if (phase === 'showB') {
    const o = { v: 0 };
    bCount.value = 0;
    // Runs until the lamp swings into the music's breath (~2 s), then the stamp settles it.
    bTween = gsap.to(o, { v: hlPct('B'), duration: 1.75, ease: 'power2.inOut', onUpdate: () => { bCount.value = Math.round(o.v); } });
  } else if (phase === 'winner') {
    bCount.value = hlPct('B');
  }
}, { immediate: true });
const shownPct = (side: 'A' | 'B') => (side === 'A' ? hlPct('A') : bCount.value);
const bAhead = computed(() => props.hlRevealPhase !== 'suspense' && props.hlRevealPhase !== 'showA' && bCount.value > hlPct('A'));

/** «Шифр сейфа»: positions click in from the bottom (3rd → 1st); the biggest % comes last. */
const orderLen = computed(() => props.game.questionTriplet?.correctOrder?.length ?? 3);
const orderRowShown = (pos: number) => props.orderRevealIndex >= 0 && pos >= orderLen.value - 1 - props.orderRevealIndex;
const orderGuess = (id: string) => {
  const a = props.game.answers?.[id];
  return Array.isArray(a) ? (a as number[]) : null;
};
const rightAt = (pos: number) => {
  const want = props.game.questionTriplet?.correctOrder?.[pos];
  return (props.game.players ?? []).filter(p => orderGuess(p.id)?.[pos] === want);
};
const crackers = computed(() => {
  const order = props.game.questionTriplet?.correctOrder ?? [];
  return (props.game.players ?? []).filter(p => {
    const g = orderGuess(p.id);
    return !!g && order.length > 0 && order.every((q, i) => g[i] === q);
  });
});
const PAPERS = Array.from({ length: 14 }, (_, i) => ({
  i,
  style: {
    '--dx': `${Math.round(Math.cos((i / 14) * Math.PI * 2) * (260 + (i % 3) * 70))}px`,
    '--dy': `${Math.round(Math.sin((i / 14) * Math.PI * 2) * (170 + (i % 4) * 40) - 60)}px`,
    '--rot': `${(i % 2 ? 1 : -1) * (160 + i * 37)}deg`,
    animationDelay: `${(i % 5) * 40}ms`,
  },
}));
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
    betsIn.value = false;

    // The question card drops in from the top and bounces.
    tl.fromTo(head, { y: -260, opacity: 0 }, { y: 0, opacity: 1, duration: 0.7, ease: 'bounce.out', stagger: 0.08 }, t0);
    if (pieEl) {
      // The pie is thrown in from the bottom-left corner like a record, spinning, and slams down.
      tl.fromTo(
        pieEl,
        { x: -620, y: 460, scale: 0.35, rotation: -540, opacity: 0, transformOrigin: '50% 50%' },
        { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, duration: 0.85, ease: 'back.out(1.25)' },
        t0 + 0.25,
      );
      // Landing thud: the whole card shudders once.
      tl.to(vaultCard, { keyframes: [{ x: -9, y: 5, duration: 0.05 }, { x: 7, y: -3, duration: 0.06 }, { x: -3, y: 1, duration: 0.06 }, { x: 0, y: 0, duration: 0.08 }] }, t0 + 0.95);
      // Then the room's bets pop onto the rim.
      tl.call(() => { betsIn.value = true; }, [], t0 + 1.25);
    }
    if (readout) {
      tl.fromTo(readout, { x: 80, opacity: 0, scale: 0.6 }, { x: 0, opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(2)' }, t0 + 0.8);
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

/**
 * Slider: as each player's row files into the list, their avatar launches off the pie rim and
 * flies along an arc into the row's avatar slot (the pin stays behind as the mark of their guess).
 * The flight is a cloned pin face on a fixed layer; it tracks the row live, since the row is
 * still sliding in while the avatar flies.
 */
const flying = reactive<Record<string, boolean>>({});
const landed = reactive<Record<string, boolean>>({});
const flights = new Set<{ tween: gsap.core.Tween; ghost: HTMLElement }>();
const FLIGHT_S = 0.62;

const flyToRow = (id: string, rootEl: HTMLElement) => {
  const face = rootEl.querySelector<HTMLElement>(`[data-pin-id="${id}"] .rs-pie-pin-face`);
  const slot = () => listEl.value?.querySelector<HTMLElement>(`[data-row-id="${id}"] .rs-row-avatar`) ?? null;
  const target = slot();
  const list = listEl.value?.getBoundingClientRect();
  const from = face?.getBoundingClientRect();
  const to = target?.getBoundingClientRect();
  // Nothing to fly from/to, or the row is scrolled out of the list's window: just show it.
  if (!face || !from || !from.width || !to || !list || to.bottom < list.top || to.top > list.bottom) {
    flying[id] = false;
    return;
  }
  const base = face.offsetWidth || from.width; // layout size; the pin may be visually scaled (best guess)
  const k0 = from.width / base;
  const ghost = face.cloneNode(true) as HTMLElement;
  ghost.classList.add('rs-flight');
  // Avatars are drawn on canvases, and cloneNode doesn't copy pixels.
  const srcCanvases = face.querySelectorAll('canvas');
  ghost.querySelectorAll('canvas').forEach((c, i) => {
    const src = srcCanvases[i];
    if (src) c.getContext('2d')?.drawImage(src, 0, 0);
  });
  Object.assign(ghost.style, {
    position: 'fixed', left: '0px', top: '0px', right: 'auto', bottom: 'auto', margin: '0',
    width: `${base}px`, height: `${base}px`, transformOrigin: '50% 50%',
    transition: 'none', animation: 'none', zIndex: '80', pointerEvents: 'none',
  });
  document.body.appendChild(ghost);
  const lift = Math.min(160, 60 + Math.abs(to.left - from.left) * 0.18);
  const spin = from.left < to.left ? 360 : -360;
  const o = { t: 0 };
  const flight = {
    ghost,
    tween: gsap.to(o, {
      t: 1,
      duration: FLIGHT_S,
      ease: 'power2.inOut',
      onUpdate: () => {
        const r = slot()?.getBoundingClientRect() ?? to;
        const t = o.t;
        // The avatar inside renders at a fixed pixel size, so the ghost keeps the pin's size and scales.
        const k = (k0 + (r.width / base - k0) * t) * (1 + 0.25 * Math.sin(Math.PI * t));
        const cx = from.left + from.width / 2 + (r.left + r.width / 2 - (from.left + from.width / 2)) * t;
        const cy = from.top + from.height / 2 + (r.top + r.height / 2 - (from.top + from.height / 2)) * t - Math.sin(Math.PI * t) * lift;
        ghost.style.borderRadius = `${(base / 2) * (1 - t) + (12 / k) * t}px`;
        ghost.style.transform = `translate(${cx - base / 2}px, ${cy - base / 2}px) rotate(${spin * t}deg) scale(${k})`;
      },
      onComplete: () => {
        ghost.remove();
        flights.delete(flight);
        flying[id] = false;
        landed[id] = true;
        window.setTimeout(() => { landed[id] = false; }, 420);
      },
    }),
  };
  flights.add(flight);
};

const rootEl = ref<HTMLElement | null>(null);
watch(() => props.revealedPlayerIndex, (now, before) => {
  if (now < 0) {
    for (const k of Object.keys(flying)) delete flying[k];
    return;
  }
  if (props.game.currentRoundType !== 'slider' || !props.slammed || now <= (before ?? -1)) return;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const ids = props.rankedPlayers.slice((before ?? -1) + 1, now + 1).map(p => p.id);
  // Hide the row's own avatar in the same render the row appears in; the flight lands it.
  ids.forEach((id) => { flying[id] = true; });
  nextTick(() => {
    const el = rootEl.value;
    ids.forEach((id) => (el ? flyToRow(id, el) : (flying[id] = false)));
  });
});

onBeforeUnmount(() => {
  bTween?.kill();
  flights.forEach((f) => { f.tween.kill(); f.ghost.remove(); });
  flights.clear();
  activeDriftTimeline?.kill();
  activeDriftTimeline = null;
});
</script>

<template>
  <div ref="rootEl" class="results-terminal w-full flex-1 self-stretch min-h-[calc(100vh-5rem)]">
    <div class="results-screen-tilt" :class="{ 'is-falling': falling, 'is-round-end': !!roundEndLabel }">
      <div v-if="roundEndLabel" class="rs-round-end" aria-hidden="true">
        <div class="rs-round-end-card">
          <span>{{ roundEndLabel }}</span>
          <b>ЗАВЕРШЁН</b>
        </div>
      </div>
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

                  <div class="rs-stage" :class="{ 'is-slammed': slammed }">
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
                        v-for="(pin, pinIdx) in piePins"
                        :key="pin.id"
                        :data-pin-id="pin.id"
                        v-show="betsIn || pinRevealed(pin.rankedIdx)"
                        class="rs-pie-pin"
                        :class="[
                          pinRevealed(pin.rankedIdx) ? `tier-${pin.tier}` : 'is-bet',
                          {
                            'is-near': pinNear(pin.guess),
                            'is-best': bestPinId === pin.id,
                            'is-spot': spotlightId === pin.id,
                            'is-dimmed': spotlightId && spotlightId !== pin.id,
                            'is-upper': pin.topPct < 42,
                          },
                        ]"
                        :style="{ left: `${pin.leftPct}%`, top: `${pin.topPct}%`, width: `${pin.sizePct}%`, animationDelay: betsIn && !slammed ? `${pinIdx * 110}ms` : '0ms' }"
                      >
                        <span v-if="bestPinId === pin.id && spotlightId !== pin.id" class="rs-pie-best">
                          {{ pin.guess === percentTarget ? 'В ТОЧКУ!' : 'БЛИЖЕ ВСЕХ' }}
                        </span>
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

              <!-- HIGHER/LOWER: «Двойной агент» — two dossiers, the lamp finds the bigger % -->
              <template v-if="game.currentRoundType === 'higher_lower'">
                <div class="rs-ribbon-row is-centered mb-5">
                  <div class="rs-ribbon-shadow">
                    <div class="rs-ribbon is-lg">
                      {{ hlRevealPhase === 'winner' ? 'Двойной агент раскрыт!' : 'Кто двойной агент?' }}
                    </div>
                  </div>
                </div>
                <div
                  class="rs-dossiers grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-8 max-w-5xl mx-auto w-full items-stretch px-4"
                  :class="[`is-${hlRevealPhase}`, { 'is-b-ahead': bAhead }]"
                >
                  <div
                    v-if="hlRevealPhase === 'showB' || hlRevealPhase === 'winner'"
                    class="rs-lamp"
                    :class="hlRevealPhase === 'winner' ? (game.currentPair?.correctAnswer === 'A' ? 'is-on-a' : 'is-on-b') : 'is-searching'"
                    aria-hidden="true"
                  />
                  <template v-for="side in (['A', 'B'] as const)" :key="side">
                    <Transition :name="side === 'A' ? 'rs-throw-a' : 'rs-throw-b'">
                      <div v-if="side === 'A' ? hlRevealPhase !== 'suspense' : (hlRevealPhase === 'showB' || hlRevealPhase === 'winner')" class="w-full">
                        <div
                          class="ss-hl-card is-dossier"
                          :class="[
                            hlRevealPhase === 'winner' && game.currentPair?.correctAnswer === side ? 'is-winner' : '',
                            hlRevealPhase === 'winner' && game.currentPair?.correctAnswer !== side ? 'is-loser' : ''
                          ]"
                        >
                          <span class="rs-dossier-tab">ДОСЬЕ</span>
                          <span class="rs-hl-letter">{{ side === 'A' ? 'А' : 'Б' }}</span>
                          <div class="rs-hl-pct" :class="{ 'is-counting': side === 'B' && hlRevealPhase === 'showB', 'is-ahead': side === 'B' && bAhead }">{{ shownPct(side) }}%</div>
                          <div class="rs-hl-text">{{ shortQuestionText((side === 'A' ? game.currentPair?.questionA : game.currentPair?.questionB)?.text) }}</div>
                          <div
                            class="rs-voters"
                            :class="{
                              'is-right': hlRevealPhase === 'winner' && game.currentPair?.correctAnswer === side,
                              'is-wrong': hlRevealPhase === 'winner' && game.currentPair?.correctAnswer !== side,
                            }"
                          >
                            <span class="rs-voters-label">{{ votersFor(side).length ? 'ВЫБРАЛИ' : 'НИКТО НЕ ВЫБРАЛ' }}</span>
                            <span
                              v-for="(p, vi) in votersFor(side).slice(0, 6)"
                              :key="p.id"
                              class="rs-voter"
                              :style="{ '--i': vi }"
                            ><PlayerGameAvatar :avatar="p.avatar" :alt="p.name" :size="46" /></span>
                            <span v-if="votersFor(side).length > 6" class="rs-voter-more">+{{ votersFor(side).length - 6 }}</span>
                          </div>
                          <div
                            v-if="hlRevealPhase === 'winner' && game.currentPair?.correctAnswer === side"
                            class="rs-agent-stamp"
                          >ДВОЙНОЙ<br>АГЕНТ</div>
                        </div>
                      </div>
                    </Transition>
                    <div v-if="side === 'B' && hlRevealPhase === 'showA'" class="w-full">
                      <div class="ss-hl-card is-dossier is-placeholder">
                        <span class="rs-dossier-tab">ДОСЬЕ</span>
                        <span class="rs-hl-letter">Б</span>
                        <div class="rs-hl-pct">?</div>
                      </div>
                    </div>
                  </template>
                </div>
              </template>

              <!-- ORDERING: «Шифр сейфа» — each position clicks in, then the vault opens -->
              <template v-if="game.currentRoundType === 'ordering'">
                <div class="rs-ribbon-row is-centered mb-5">
                  <div class="rs-ribbon-shadow">
                    <div class="rs-ribbon is-lg">Код сейфа</div>
                  </div>
                </div>
                <div class="rs-vault-code flex flex-col gap-4 max-w-2xl w-full mx-auto px-4" :class="{ 'is-open': orderRevealIndex >= 3 }">
                  <div
                    v-for="(qIdx, pos) in game.questionTriplet?.correctOrder"
                    :key="qIdx"
                    class="ss-order-row is-tumbler"
                    :class="orderRowShown(pos) ? ['is-revealed', pos === 0 ? 'is-top' : ''] : 'is-locked-slot'"
                  >
                    <div class="ss-order-rank">
                      <span class="ss-order-led" />
                      {{ orderRowShown(pos) ? pos + 1 : '?' }}
                    </div>
                    <template v-if="orderRowShown(pos)">
                      <div class="rs-order-text">{{ shortQuestionText(game.questionTriplet?.questions[qIdx]?.text) }}</div>
                      <div class="rs-row-voters">
                        <span
                          v-for="(p, vi) in rightAt(pos).slice(0, 4)"
                          :key="p.id"
                          class="rs-voter is-small"
                          :style="{ '--i': vi }"
                        ><PlayerGameAvatar :avatar="p.avatar" :alt="p.name" :size="34" /></span>
                        <span v-if="rightAt(pos).length > 4" class="rs-voter-more is-small">+{{ rightAt(pos).length - 4 }}</span>
                      </div>
                      <div class="ss-order-pct">{{ game.questionTriplet?.questions[qIdx]?.correctPercentage }}%</div>
                    </template>
                    <div v-else class="rs-order-text is-hidden">· · · · · ·</div>
                  </div>
                  <!-- Space is reserved from the start, so the rows don't jump when the door opens. -->
                  <div class="rs-vault-open-wrap" :class="{ 'is-shown': orderRevealIndex >= 3 }">
                    <template v-if="orderRevealIndex >= 3">
                      <div class="rs-vault-open">🔓 СЕЙФ ОТКРЫТ</div>
                      <div class="rs-crackers">
                        <template v-if="crackers.length">
                          <span class="rs-voters-label">ВЗЛОМАЛИ ПОЛНОСТЬЮ</span>
                          <span v-for="(p, vi) in crackers.slice(0, 6)" :key="p.id" class="rs-voter is-gold" :style="{ '--i': vi }">
                            <PlayerGameAvatar :avatar="p.avatar" :alt="p.name" :size="44" />
                          </span>
                          <span v-if="crackers.length > 6" class="rs-voter-more">+{{ crackers.length - 6 }}</span>
                        </template>
                        <span v-else class="rs-voters-label">ПОЛНОСТЬЮ НЕ ВЗЛОМАЛ НИКТО 😏</span>
                      </div>
                    </template>
                  </div>
                  <div v-if="orderRevealIndex >= 3" class="rs-vault-burst" aria-hidden="true">
                    <span class="rs-vault-flash" />
                    <span v-for="paper in PAPERS" :key="paper.i" class="rs-paper" :style="paper.style" />
                  </div>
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
                :data-row-id="player.id"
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

                  <div
                    class="rs-row-avatar shrink-0"
                    :class="[board.avatar, { 'is-landed': landed[player.id] }]"
                    :style="flying[player.id] ? { visibility: 'hidden' } : undefined"
                  >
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

/* Round over: the results fall onto the scoreboard's own backdrop, not black. */
.results-tear-black.is-board {
  overflow: hidden;
}

/* «Раунд N ЗАВЕРШЁН»: slammed onto the results, then it falls away with them. */
.rs-round-end {
  position: absolute;
  inset: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(6, 12, 40, 0.42);
  animation: rs-round-end-dim 0.25s ease-out both;
  pointer-events: none;
}
.rs-round-end-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 18px 56px 22px;
  border: 6px solid var(--navy, #0b1440);
  border-radius: 22px;
  background: #ffffff;
  box-shadow: 0 14px 0 var(--navy, #0b1440), 0 30px 80px rgba(0, 0, 0, 0.45);
  rotate: -5deg;
  animation: rs-round-end-slam 0.42s cubic-bezier(0.2, 0.9, 0.3, 1.35) both;
}
.rs-round-end-card span {
  font-family: var(--rs-display);
  font-size: 30px;
  font-weight: 900;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--navy, #0b1440);
}
.rs-round-end-card b {
  font-family: var(--rs-display);
  font-size: 84px;
  line-height: 1;
  font-weight: 900;
  letter-spacing: 0.02em;
  color: var(--rs-pink, #ff2e8c);
  -webkit-text-stroke: 3px var(--navy, #0b1440);
  paint-order: stroke fill;
}
.results-screen-tilt.is-round-end:not(.is-falling) .results-screen-layout {
  animation: rs-shake 0.34s ease-out 0.3s both;
}
@keyframes rs-round-end-dim {
  from { opacity: 0; }
}
@keyframes rs-round-end-slam {
  0% { opacity: 0; transform: scale(2.6); }
  60% { opacity: 1; transform: scale(0.94); }
  100% { opacity: 1; transform: scale(1); }
}
@media (prefers-reduced-motion: reduce) {
  .rs-round-end, .rs-round-end-card, .results-screen-tilt.is-round-end .results-screen-layout { animation: none; }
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

/* ---------- «Двойной агент»: dossiers under a lamp ---------- */
.rs-dossiers {
  position: relative;
}

.ss-hl-card.is-dossier {
  background: linear-gradient(160deg, #f1d08c 0%, #e2b866 60%, #cf9f4b 100%);
  color: var(--navy);
  border-top-left-radius: 6px;
}

.ss-hl-card.is-dossier.is-winner {
  background: linear-gradient(160deg, #fff1c4 0%, #f5cf74 60%, #e6ad48 100%);
  color: var(--navy);
  transform: scale(1.05) rotate(-1deg);
  box-shadow: 0 10px 0 var(--navy), 0 0 60px rgba(255, 214, 140, 0.75);
}

.ss-hl-card.is-dossier.is-loser {
  opacity: 0.45;
  filter: saturate(0.4);
}

.ss-hl-card.is-dossier.is-placeholder {
  background: linear-gradient(160deg, #c9b07a, #a98c55);
}

.rs-dossier-tab {
  position: absolute;
  left: 18px;
  top: -30px;
  padding: 3px 16px 4px;
  border: 5px solid var(--navy);
  border-bottom: 0;
  border-radius: 12px 12px 0 0;
  background: #e2b866;
  color: #6b4a17;
  font-family: var(--rs-display);
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.16em;
}

.rs-agent-stamp {
  position: absolute;
  right: 20px;
  top: 22px;
  padding: 8px 14px;
  border: 6px solid #e11d48;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.55);
  color: #e11d48;
  font-family: var(--rs-display);
  font-size: clamp(1.3rem, 1.9vw, 1.9rem);
  font-weight: 900;
  line-height: 1;
  letter-spacing: 0.05em;
  text-align: center;
  transform: rotate(-12deg);
  animation: rs-stamp 420ms cubic-bezier(0.2, 0.9, 0.3, 1.25) both;
  pointer-events: none;
}

@keyframes rs-stamp {
  from { opacity: 0; transform: rotate(-24deg) scale(2.6); }
  to { opacity: 1; transform: rotate(-12deg) scale(1); }
}

/* The lamp: a soft cone of light that sweeps between the dossiers, then settles on the agent. */
.rs-lamp {
  position: absolute;
  top: -70vh;
  bottom: -40px;
  left: 50%;
  width: 46%;
  margin-left: -23%;
  z-index: 3;
  pointer-events: none;
  background: linear-gradient(180deg, rgba(255, 226, 160, 0.55) 0%, rgba(255, 214, 140, 0.22) 60%, rgba(255, 214, 140, 0) 100%);
  clip-path: polygon(44% 0, 56% 0, 100% 100%, 0 100%);
  filter: blur(10px);
  mix-blend-mode: screen;
  transition: left 650ms cubic-bezier(0.34, 1.35, 0.64, 1);
}

.rs-lamp.is-searching {
  animation: rs-lamp-sweep 1.2s ease-in-out infinite alternate;
}

.rs-lamp.is-on-a { left: 25%; }
.rs-lamp.is-on-b { left: 75%; }

@keyframes rs-lamp-sweep {
  from { left: 25%; }
  to { left: 75%; }
}

@media (max-width: 767px) {
  .rs-lamp { display: none; }
}

/* ---------- «Шифр сейфа»: tumblers + vault open ---------- */
.ss-order-row.is-tumbler .ss-order-rank {
  position: relative;
  display: grid;
  place-items: center;
  width: 58px;
  height: 58px;
  border-radius: 50%;
  background: radial-gradient(circle at 40% 30%, #2b3240, #11151c 80%);
  box-shadow: 0 0 0 4px #c9a14a;
  color: #fff;
  font-size: 30px;
}

.ss-order-led {
  position: absolute;
  top: -6px;
  right: -4px;
  width: 14px;
  height: 14px;
  border: 3px solid var(--navy);
  border-radius: 50%;
  background: #22c55e;
  box-shadow: 0 0 12px rgba(34, 197, 94, 0.95);
}

.rs-vault-code.is-open .ss-order-row {
  box-shadow: 0 8px 0 var(--navy), 0 0 36px rgba(255, 211, 107, 0.45);
}

.rs-vault-open {
  align-self: center;
  margin-top: 6px;
  padding: 10px 28px 12px;
  border: 5px solid var(--navy);
  border-radius: 999px;
  background: #fde047;
  box-shadow: 0 8px 0 var(--navy), 0 0 60px rgba(253, 224, 71, 0.6);
  color: var(--navy);
  font-family: var(--rs-display);
  font-size: clamp(1.6rem, 2.4vw, 2.4rem);
  font-weight: 900;
  letter-spacing: 0.06em;
  rotate: -2deg;
}

.vault-open-enter-active {
  transition: transform 520ms cubic-bezier(0.2, 0.9, 0.3, 1.4), opacity 240ms ease;
}

.vault-open-enter-from {
  opacity: 0;
  transform: scale(0.3);
}

/* ---------- Shared: players inside the reveal ---------- */
@keyframes rs-shake {
  0%, 100% { transform: translate(0, 0); }
  15% { transform: translate(-10px, 6px) rotate(-0.6deg); }
  30% { transform: translate(9px, -5px) rotate(0.5deg); }
  45% { transform: translate(-6px, 3px); }
  60% { transform: translate(4px, -2px); }
  80% { transform: translate(-2px, 1px); }
}

.rs-voters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: auto;
  padding-top: 8px;
}

.rs-voters-label {
  width: 100%;
  font-family: var(--rs-display);
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.16em;
  opacity: 0.65;
}

.rs-voter {
  display: inline-flex;
  border-radius: 999px;
  background: #e8f0ff;
  box-shadow: 0 0 0 3px var(--navy);
  line-height: 0;
  overflow: hidden;
  animation: rs-voter-pop 0.34s cubic-bezier(0.2, 0.9, 0.3, 1.4) both;
  animation-delay: calc(var(--i) * 90ms + 250ms);
}

@keyframes rs-voter-pop {
  from { transform: scale(0); }
  to { transform: scale(1); }
}

.rs-voter.is-small { box-shadow: 0 0 0 2px var(--navy); }
.rs-voter.is-gold { box-shadow: 0 0 0 3px var(--navy), 0 0 0 6px #fde047, 0 0 22px rgba(253, 224, 71, 0.8); }

.rs-voter-more {
  font-family: var(--rs-display);
  font-size: 18px;
  font-weight: 900;
}

.rs-voter-more.is-small { font-size: 14px; }

/* Right pick: they hop. Wrong pick: they slide off the folder. */
.rs-voters.is-right .rs-voter {
  animation: rs-hop 0.5s ease-in-out infinite alternate;
  animation-delay: calc(var(--i) * 80ms + 0.35s);
}

.rs-voters.is-wrong .rs-voter {
  animation: rs-fall 0.75s cubic-bezier(0.55, 0, 0.9, 0.4) forwards;
  animation-delay: calc(var(--i) * 70ms + 0.4s);
}

@keyframes rs-hop {
  from { transform: translateY(0); }
  to { transform: translateY(-12px); }
}

@keyframes rs-fall {
  0% { transform: translate(0, 0) rotate(0deg); opacity: 1; }
  25% { transform: translate(4px, -10px) rotate(-12deg); opacity: 1; }
  100% { transform: translate(30px, 160px) rotate(70deg); opacity: 0; }
}

/* ---------- Slider: bets on the rim, near-miss wobble, slam ---------- */
.rs-pie-pin.is-bet .rs-pie-pin-face {
  box-shadow: 0 0 0 3px var(--rs-white), 0 0 0 6px var(--navy), 0 6px 0 4px var(--navy);
}

.rs-pie-pin.is-near .rs-pie-pin-face {
  animation: rs-near 0.22s ease-in-out infinite alternate;
}

@keyframes rs-near {
  from { transform: scale(1.12) rotate(-9deg); }
  to { transform: scale(1.22) rotate(9deg); }
}

.rs-pie-pin.is-best { z-index: 6; }
.rs-pie-pin.is-best .rs-pie-pin-face { transform: scale(1.45); }

.rs-pie-best {
  position: absolute;
  left: 50%;
  bottom: 118%;
  z-index: 7;
  padding: 4px 10px 5px;
  border: 3px solid var(--navy);
  border-radius: 8px;
  background: #fde047;
  color: var(--navy);
  font-family: var(--rs-display);
  font-size: 15px;
  font-weight: 900;
  letter-spacing: 0.06em;
  white-space: nowrap;
  transform: translateX(-50%) rotate(-6deg);
  animation: rs-best-in 0.45s cubic-bezier(0.2, 0.9, 0.3, 1.5) 0.15s both;
}

@keyframes rs-best-in {
  from { opacity: 0; transform: translateX(-50%) rotate(-20deg) scale(2.2); }
  to { opacity: 1; transform: translateX(-50%) rotate(-6deg) scale(1); }
}

.rs-stage.is-slammed {
  animation: rs-shake 0.42s ease-out both;
}

.rs-number.is-locked {
  animation: rs-punch 0.55s cubic-bezier(0.2, 0.9, 0.3, 1.3) both;
}

@keyframes rs-punch {
  0% { transform: scale(1.9); }
  60% { transform: scale(0.94); }
  100% { transform: scale(1); }
}

/* ---------- «Двойной агент»: thrown folders, Б racing А ---------- */
.rs-throw-a-enter-active { animation: rs-throw-a 0.62s cubic-bezier(0.2, 0.9, 0.3, 1.12) both; }
.rs-throw-b-enter-active { animation: rs-throw-b 0.62s cubic-bezier(0.2, 0.9, 0.3, 1.12) both; }

@keyframes rs-throw-a {
  0% { transform: translate(-110vw, -18vh) rotate(-38deg); }
  70% { transform: translate(12px, 4px) rotate(2deg); }
  85% { transform: translate(-4px, 0) rotate(-0.8deg) scaleY(0.97); }
  100% { transform: none; }
}

@keyframes rs-throw-b {
  0% { transform: translate(110vw, -18vh) rotate(38deg); }
  70% { transform: translate(-12px, 4px) rotate(-2deg); }
  85% { transform: translate(4px, 0) rotate(0.8deg) scaleY(0.97); }
  100% { transform: none; }
}

.rs-hl-pct.is-counting {
  color: #9a3412;
}

.rs-hl-pct.is-ahead {
  color: #e11d48;
}

.rs-dossiers.is-b-ahead .ss-hl-card.is-dossier:not(.is-winner):not(.is-loser) .rs-hl-pct:not(.is-counting) {
  animation: rs-overtaken 0.4s ease-in-out;
}

@keyframes rs-overtaken {
  0%, 100% { transform: translateX(0); }
  25% { transform: translateX(-6px); }
  75% { transform: translateX(6px); }
}

.rs-dossiers.is-winner {
  animation: rs-shake 0.4s ease-out 0.3s both;
}

/* ---------- «Шифр сейфа»: locked slots, clicks, the door ---------- */
.ss-order-row.is-locked-slot {
  background: rgba(12, 35, 74, 0.55);
  border-style: dashed;
  box-shadow: none;
}

.ss-order-row.is-locked-slot .ss-order-led {
  background: #7f1d1d;
  box-shadow: 0 0 8px rgba(239, 68, 68, 0.8);
}

.ss-order-row.is-revealed {
  animation: rs-click-in 0.5s cubic-bezier(0.2, 0.9, 0.3, 1.35) both;
}

.ss-order-row.is-revealed .ss-order-rank {
  animation: rs-dial-turn 0.5s cubic-bezier(0.2, 0.9, 0.3, 1.2) both;
}

@keyframes rs-click-in {
  0% { transform: scaleY(0.2) scaleX(0.96); filter: brightness(2); }
  60% { transform: scaleY(1.08); }
  100% { transform: none; filter: none; }
}

@keyframes rs-dial-turn {
  from { rotate: -270deg; }
  to { rotate: 0deg; }
}

.rs-order-text.is-hidden {
  color: rgba(255, 255, 255, 0.35);
  letter-spacing: 0.3em;
}

.rs-row-voters {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.rs-vault-code {
  position: relative;
}

.rs-vault-code.is-open {
  animation: rs-shake 0.5s ease-out both;
}

.rs-vault-open-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  min-height: 150px;
}

.rs-vault-open-wrap.is-shown {
  animation: rs-open-in 0.52s cubic-bezier(0.2, 0.9, 0.3, 1.4) both;
}

@keyframes rs-open-in {
  from { opacity: 0; transform: scale(0.3); }
  to { opacity: 1; transform: scale(1); }
}

.rs-crackers {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  gap: 8px;
  color: var(--rs-white);
}

.rs-crackers .rs-voters-label { width: 100%; text-align: center; opacity: 0.85; }

.rs-vault-burst {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 5;
}

.rs-vault-flash {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 40px;
  height: 40px;
  margin: -20px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(255, 244, 200, 0.95), rgba(253, 224, 71, 0.5) 40%, rgba(253, 224, 71, 0) 70%);
  animation: rs-flash 0.9s ease-out forwards;
}

@keyframes rs-flash {
  0% { transform: scale(0); opacity: 1; }
  100% { transform: scale(32); opacity: 0; }
}

.rs-paper {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 34px;
  height: 44px;
  margin: -22px -17px;
  border: 2px solid rgba(107, 74, 23, 0.6);
  border-radius: 3px;
  background:
    repeating-linear-gradient(180deg, transparent 0 7px, rgba(107, 74, 23, 0.35) 7px 9px),
    #fff4d6;
  animation: rs-paper-fly 1.4s cubic-bezier(0.2, 0.7, 0.4, 1) forwards;
}

@keyframes rs-paper-fly {
  0% { transform: translate(0, 0) rotate(0deg) scale(0.4); opacity: 1; }
  70% { opacity: 1; }
  100% { transform: translate(var(--dx), var(--dy)) rotate(var(--rot)) scale(1); opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .rs-stage.is-slammed,
  .rs-dossiers.is-winner,
  .rs-vault-code.is-open,
  .rs-pie-pin.is-near .rs-pie-pin-face { animation: none; }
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
/* Round 1: the avatar flown in from the pie lands with a squash. */
.rs-row-avatar.is-landed { animation: rs-land 0.4s cubic-bezier(0.2, 0.9, 0.3, 1.4); }
@keyframes rs-land {
  0% { transform: scale(1.35, 0.75); }
  45% { transform: scale(0.88, 1.12); }
  100% { transform: scale(1); }
}
@media (prefers-reduced-motion: reduce) {
  .rs-row-avatar.is-landed { animation: none; }
}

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
