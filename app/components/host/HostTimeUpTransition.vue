<script setup lang="ts">
/**
 * Question → results interstitial on the host, game-show style:
 *   freeze   — the question freezes, a big "ВРЕМЯ ВЫШЛО!" stamp slams on with a sunburst
 *   collapse — diagonal colour bands sweep in from the right and cover the screen
 *   black    — covered: a "А ТЕПЕРЬ — ОТВЕТ!" title card (results mount underneath)
 *   on       — the bands keep going and wipe off to the left, revealing the results
 * Phase timing is owned by beginQuestionTimeOut in pages/index.vue.
 */
const props = defineProps<{
  phase: 'idle' | 'freeze' | 'collapse' | 'black' | 'on';
  /** Big stamp text during the freeze. */
  stamp: string;
  /** Small ribbon under the stamp. */
  ribbon: string;
}>();

const BANDS = ['#ffe14d', '#ff2e8c', '#2563eb', '#0c234a'] as const;
const RAYS = 18;

const bandsState = computed(() => {
  if (props.phase === 'collapse') return 'is-in';
  if (props.phase === 'black') return 'is-covered';
  if (props.phase === 'on') return 'is-out';
  return 'is-idle';
});
</script>

<template>
  <div v-if="phase !== 'idle'" class="tu-root" aria-hidden="true">
    <!-- Freeze: stamp over the frozen question -->
    <div v-if="phase === 'freeze' || phase === 'collapse'" class="tu-freeze" :class="{ 'is-leaving': phase === 'collapse' }">
      <div class="tu-dim" />
      <div class="tu-stamp-wrap">
        <div class="tu-burst">
          <span v-for="i in RAYS" :key="i" class="tu-ray" :style="{ '--i': i - 1, '--n': RAYS }" />
        </div>
        <div class="tu-stamp">{{ stamp }}</div>
        <div class="tu-ribbon">{{ ribbon }}</div>
      </div>
    </div>

    <!-- Wipe bands -->
    <div class="tu-bands" :class="bandsState">
      <span
        v-for="(color, i) in BANDS"
        :key="color"
        class="tu-band"
        :style="{ '--c': color, '--i': i, '--r': BANDS.length - 1 - i }"
      />
      <div v-if="phase === 'black' || phase === 'on'" class="tu-card" :class="{ 'is-out': phase === 'on' }">
        <span class="tu-card-small">а теперь —</span>
        <span class="tu-card-big">ОТВЕТ!</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tu-root {
  position: fixed;
  inset: 0;
  z-index: 500;
  pointer-events: none;
  overflow: hidden;
  font-family: 'Rubik', 'Montserrat', 'Arial Black', system-ui, sans-serif;
  --navy: #0c234a;
}

/* ---------- Freeze stamp ---------- */
.tu-freeze {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
}

.tu-dim {
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at 50% 48%, rgba(12, 35, 74, 0.25) 0%, rgba(12, 35, 74, 0.72) 75%);
  animation: tu-dim-in 0.25s ease-out both;
}

.tu-stamp-wrap {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  rotate: -6deg;
  animation: tu-slam 0.42s cubic-bezier(0.2, 1.5, 0.4, 1) both;
}

.tu-freeze.is-leaving .tu-stamp-wrap {
  animation: tu-stamp-out 0.36s cubic-bezier(0.6, 0, 0.9, 0.4) both;
}

.tu-burst {
  position: absolute;
  left: 50%;
  top: 46%;
  width: 150vmax;
  height: 150vmax;
  translate: -50% -50%;
  z-index: -1;
  animation: tu-burst-in 0.5s ease-out both, tu-spin 14s linear infinite;
}

.tu-ray {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 50%;
  height: 7vmax;
  transform-origin: 0 50%;
  rotate: calc(var(--i) * 360deg / var(--n));
  translate: 0 -50%;
  background: linear-gradient(90deg, rgba(255, 225, 77, 0.55), rgba(255, 225, 77, 0) 70%);
  clip-path: polygon(0 50%, 100% 0, 100% 100%);
}

.tu-ray:nth-child(odd) {
  background: linear-gradient(90deg, rgba(255, 46, 140, 0.5), rgba(255, 46, 140, 0) 70%);
}

.tu-stamp {
  padding: 0.12em 0.42em 0.16em;
  border: 0.09em solid var(--navy);
  border-radius: 0.28em;
  background: #ff2e8c;
  color: #fff;
  font-size: clamp(3.4rem, 8vw, 8.4rem);
  font-weight: 900;
  line-height: 1;
  letter-spacing: -0.02em;
  white-space: nowrap;
  -webkit-text-stroke: 0.06em var(--navy);
  paint-order: stroke fill;
  box-shadow: 0 0.12em 0 var(--navy);
  text-shadow: 0 0.06em 0 var(--navy);
}

.tu-ribbon {
  margin-top: -0.4rem;
  padding: 0.45em 1.2em 0.5em;
  border: 0.18em solid var(--navy);
  border-radius: 999px;
  background: #ffe14d;
  color: var(--navy);
  font-size: clamp(1.3rem, 2.4vw, 2.4rem);
  font-weight: 900;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  rotate: 4deg;
  box-shadow: 0 0.22em 0 var(--navy);
  animation: tu-ribbon-in 0.38s cubic-bezier(0.2, 1.5, 0.4, 1) 0.22s both;
}

@keyframes tu-dim-in { from { opacity: 0; } }
@keyframes tu-slam {
  0% { scale: 3.2; opacity: 0; }
  55% { scale: 0.9; opacity: 1; }
  100% { scale: 1; opacity: 1; }
}
@keyframes tu-stamp-out {
  to { scale: 0.6; translate: -40vw 0; opacity: 0; }
}
@keyframes tu-burst-in { from { opacity: 0; scale: 0.4; } }
@keyframes tu-spin { to { rotate: 360deg; } }
@keyframes tu-ribbon-in {
  0% { scale: 0.2; opacity: 0; }
  100% { scale: 1; opacity: 1; }
}

/* ---------- Wipe bands ---------- */
.tu-bands {
  position: absolute;
  inset: 0;
}

.tu-band {
  position: absolute;
  top: -10vh;
  bottom: -10vh;
  left: -20vw;
  width: 140vw;
  background: var(--c);
  border-left: 1.2vw solid var(--navy);
  transform: skewX(-14deg);
  translate: 130vw 0;
  will-change: translate;
}

.tu-bands.is-in .tu-band {
  animation: tu-band-in 0.46s cubic-bezier(0.55, 0, 0.25, 1) calc(var(--i) * 70ms) both;
}

.tu-bands.is-covered .tu-band {
  translate: 0 0;
}

.tu-bands.is-out .tu-band {
  translate: 0 0;
  animation: tu-band-out 0.46s cubic-bezier(0.6, 0, 0.3, 1) calc(var(--r) * 60ms) forwards;
}

@keyframes tu-band-in {
  from { translate: 130vw 0; }
  to { translate: 0 0; }
}
@keyframes tu-band-out {
  from { translate: 0 0; }
  to { translate: -170vw 0; }
}

.tu-card {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: #fff;
  rotate: -4deg;
  animation: tu-card-in 0.34s cubic-bezier(0.2, 1.5, 0.4, 1) both;
}

.tu-card-small {
  font-size: clamp(1.4rem, 2.6vw, 2.6rem);
  font-weight: 900;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #ffffff;
  opacity: 0.85;
}

.tu-card-big {
  font-size: clamp(5rem, 13vw, 13rem);
  font-weight: 900;
  line-height: 0.95;
  letter-spacing: -0.02em;
  color: #fff;
  text-shadow: 0 0.07em 0 #ff2e8c;
}

.tu-card.is-out {
  /* Rides off with the navy band (first to leave). */
  animation: tu-card-out 0.46s cubic-bezier(0.6, 0, 0.3, 1) forwards;
}

@keyframes tu-card-out {
  from { translate: 0 0; }
  to { translate: -170vw 0; }
}

@keyframes tu-card-in {
  0% { scale: 0.3; opacity: 0; }
  100% { scale: 1; opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .tu-stamp-wrap,
  .tu-burst,
  .tu-ribbon,
  .tu-card { animation: none; }
}
</style>
