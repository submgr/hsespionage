<script setup lang="ts">
import type { RoundIntroFact, RoundTheme } from '~/utils/roundIntro';

/**
 * Host-only cinematic round intro: round stamp, title slam and a plaque of
 * fact slides that reinforce the narrator. Slide timing lives in the parent.
 */
const props = defineProps<{
  roomCode?: string;
  theme: RoundTheme;
  roundName: string;
  facts: RoundIntroFact[];
  slideIndex: number;
}>();

const emit = defineEmits<{
  select: [index: number];
  prev: [];
  next: [];
}>();

const activeFact = computed(() => props.facts[props.slideIndex % props.facts.length] ?? props.facts[0]!);
</script>

<template>
    <div
      class="cinematic-reveal-stage fixed inset-0 z-50 flex flex-col items-center justify-center select-none overflow-hidden"
      :style="{
        '--round-accent': theme.accentColor,
        '--round-glow': theme.glowColor,
        '--round-shadow': theme.shadowColor
      }"
    >
      <!-- 1. CINEMATIC FLASH (Screen explosion on entrance) -->
      <div class="cinematic-flash-overlay" aria-hidden="true"></div>

      <!-- 2. SHOCKWAVE EXPANSION -->
      <div class="cinematic-shockwave" aria-hidden="true"></div>

      <!-- 3. ANIMATED JACKBOX SUNBURST RAYS -->
      <div class="cinematic-sunburst" aria-hidden="true"></div>

      <!-- 4. FLOATING PARTICLES / CONFETTI -->
      <div class="cinematic-particles" aria-hidden="true">
        <span v-for="i in 18" :key="i" :class="`cinematic-particle particle-${i}`"></span>
      </div>

      <!-- 5. CINEMATIC LETTERBOX BARS (Top & Bottom TV game show frame) -->
      <div class="cinematic-letterbox-top">
        <div class="flex items-center justify-between w-full max-w-5xl px-6 py-2">
          <div class="flex items-center gap-2">
            <span class="inline-block w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse"></span>
            <span class="text-[11px] md:text-xs font-black tracking-widest text-white/70 uppercase">HSE SPIONAGE • ЭФИР</span>
          </div>
          <div class="text-[11px] md:text-xs font-bold tracking-wider text-purple-300/70 uppercase">
            КОД: <span class="font-mono text-yellow-300 font-black tracking-widest">{{ roomCode || 'GAME' }}</span>
          </div>
        </div>
      </div>

      <div class="cinematic-letterbox-bottom">
        <div class="w-full max-w-xl px-4 flex flex-col items-center gap-1.5 pb-2">
          <div class="flex justify-between w-full text-xs font-bold text-white/70 tracking-wider">
            <span class="uppercase">Приготовьтесь к раунду</span>
            <span class="text-yellow-300 font-black text-xs uppercase tracking-wider">🎙 Ведущий объясняет правила</span>
          </div>
          <!-- Cinematic hold progress bar -->
          <div class="w-full h-2.5 bg-black/60 rounded-full overflow-hidden p-0.5 border border-white/20">
            <div class="cinematic-timer-fill h-full rounded-full"></div>
          </div>
        </div>
      </div>

      <!-- 6. MAIN HERO CONTENT CONTAINER -->
      <div class="relative z-20 flex flex-col items-center text-center px-4 max-w-4xl w-full mx-auto my-auto">
        
        <!-- STAMP: ROUND NUMBER BADGE -->
        <div class="cinematic-stamp-wrapper mb-2 md:mb-4">
          <div class="cinematic-round-stamp">
            <span class="cinematic-stamp-star text-yellow-300">★</span>
            <span class="cinematic-stamp-text">{{ theme.numberLabel }} ИЗ 3</span>
            <span class="cinematic-stamp-star text-yellow-300">★</span>
            <div class="cinematic-stamp-sub">{{ theme.subtitle }}</div>
          </div>
        </div>

        <!-- EMOJI / HERO ICON PUNCH WITH GLOW AURA -->
        <div class="cinematic-icon-box relative my-1 md:my-3">
          <div class="cinematic-icon-aura" aria-hidden="true"></div>
          <div class="cinematic-icon-inner text-7xl sm:text-8xl md:text-9xl drop-shadow-2xl">
            <span class="emo">{{ theme.icon }}</span>
          </div>
        </div>

        <!-- ROUND TITLE SLAM (Chunky 3D Jackbox Typography) -->
        <div class="cinematic-title-wrapper my-2 md:my-3">
          <h1 class="cinematic-title font-black uppercase text-4xl sm:text-6xl md:text-7xl lg:text-8xl leading-none tracking-tight">
            {{ roundName }}
          </h1>
        </div>

        <!-- CHUNKY JACKBOX DYNAMIC PRESENTATION PLAQUE (VOICEOVER REINFORCEMENT) -->
        <div class="cinematic-plaque-wrapper mt-3 md:mt-4 w-full max-w-2xl">
          <div class="cinematic-plaque relative text-left">
            <div class="cinematic-plaque-highlight" aria-hidden="true"></div>

            <!-- STORIES-STYLE PROGRESS SEGMENTS (Dividing time into steps) -->
            <div class="flex items-center gap-2 mb-3">
              <button
                v-for="(fact, fIdx) in facts"
                :key="fIdx"
                type="button"
                class="relative flex-1 h-2 rounded-full overflow-hidden transition-all focus:outline-none cursor-pointer"
                :class="fIdx === slideIndex ? 'bg-white/30' : fIdx < slideIndex ? 'bg-white/80' : 'bg-white/15'"
                :title="fact.tag"
                @click="emit('select', fIdx)"
              >
                <!-- Progress filling active bar -->
                <div
                  v-if="fIdx === slideIndex"
                  :key="slideIndex"
                  class="slide-progress-fill h-full rounded-full"
                  :style="{ background: theme.accentColor }"
                ></div>
              </button>
            </div>

            <!-- HEADER: FACT TAG & BADGE -->
            <div class="flex items-center justify-between gap-2 mb-2">
              <span class="text-[11px] sm:text-xs font-black tracking-widest text-purple-200/80 uppercase">
                {{ activeFact.tag }}
              </span>

              <div class="cinematic-pill-badge !py-0.5 !px-2.5">
                <span class="text-[11px] sm:text-xs font-black uppercase tracking-wider" :style="{ color: theme.accentColor }">
                  {{ activeFact.badge }}
                </span>
              </div>
            </div>

            <!-- ACTIVE FACT PRESENTATION CONTENT (UNCLUTTERED, 1-GLANCE READING) -->
            <Transition name="fact-fade" mode="out-in">
              <div :key="slideIndex" class="py-2 flex flex-col items-center text-center">
                
                <!-- MAIN FACT HEADLINE (Clean, punchy, 4-6 words) -->
                <h2 class="text-xl sm:text-2xl md:text-3xl font-black text-white leading-snug drop-shadow-md px-2">
                  {{ activeFact.headline }}
                </h2>

                <!-- VISUAL INFOGRAPHIC REINFORCEMENT -->
                <div class="mt-4 pt-3 border-t border-white/10 w-full flex justify-center">
                  
                  <!-- 1. SLIDER VISUAL -->
                  <div v-if="activeFact.visualType === 'slider'" class="flex items-center gap-3 w-full max-w-sm px-3 py-2 bg-black/40 rounded-2xl border border-white/15 shadow-inner">
                    <span class="text-xs font-mono font-bold text-white/50">0%</span>
                    <div class="relative flex-1 h-3 bg-black/70 rounded-full border border-white/20">
                      <div class="h-full bg-gradient-to-r from-emerald-500 to-cyan-400 rounded-full" style="width: 65%;"></div>
                      <div class="absolute top-1/2 -mt-3 -ml-3 w-6 h-6 rounded-full bg-yellow-400 border-2 border-white shadow-[0_0_10px_rgba(250,204,21,0.8)] flex items-center justify-center text-[9px] font-black text-black" style="left: 65%;">
                        65%
                      </div>
                    </div>
                    <span class="text-xs font-mono font-bold text-white/50">100%</span>
                  </div>

                  <!-- 2. SURVEY VISUAL (HSE student poll) -->
                  <div v-else-if="activeFact.visualType === 'survey'" class="flex items-center justify-center gap-2 text-xs font-black">
                    <span class="px-2.5 py-1 rounded-xl bg-pink-500 text-white border border-white/60">🎓 ОТВЕТЫ</span>
                    <span class="px-2.5 py-1 rounded-xl bg-blue-500 text-white border border-white/60">☕ ЖИЗНЬ</span>
                    <span class="px-2.5 py-1 rounded-xl bg-emerald-500 text-white border border-white/60">✓ СОБРАНЫ</span>
                  </div>

                  <!-- 2a. DEVICE DELIVERY VISUAL -->
                  <div v-else-if="activeFact.visualType === 'device'" class="flex items-center justify-center gap-2 text-xs font-black">
                    <span class="px-2.5 py-1 rounded-xl bg-pink-500 text-white border border-white/60">❓ ВОПРОС</span>
                    <span class="text-yellow-300">→</span>
                    <span class="px-2.5 py-1 rounded-xl bg-yellow-400 text-black border border-white/60">📲 ТЕЛЕФОН</span>
                  </div>

                  <!-- 2b. COUNTER VISUAL (4 questions) -->
                  <div v-else-if="activeFact.visualType === 'counter'" class="flex items-center justify-center gap-2.5">
                    <div
                      v-for="q in 4"
                      :key="q"
                      class="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-b from-yellow-300 to-amber-500 text-black font-black flex flex-col items-center justify-center border-2 border-white shadow-[0_2px_0_#92400e] text-xs"
                    >
                      <span class="text-[7px] font-bold uppercase tracking-wider leading-none text-black/70">№</span>
                      <span class="text-sm font-black leading-none">{{ q }}</span>
                    </div>
                  </div>

                  <!-- 3. AB DUEL VISUAL -->
                  <div v-else-if="activeFact.visualType === 'ab'" class="flex items-center justify-center gap-3 w-full max-w-xs">
                    <div class="flex-1 py-1.5 px-3 rounded-xl bg-blue-600/90 border-2 border-blue-300 text-center text-white font-black text-xs sm:text-sm shadow-[0_3px_0_#1e3a8a]">
                      ВАРИАНТ А
                    </div>
                    <span class="text-xs font-black text-yellow-300">VS</span>
                    <div class="flex-1 py-1.5 px-3 rounded-xl bg-amber-600/90 border-2 border-amber-300 text-center text-white font-black text-xs sm:text-sm shadow-[0_3px_0_#78350f]">
                      ВАРИАНТ Б
                    </div>
                  </div>

                  <!-- 4. DUEL COUNTER (2 questions) -->
                  <div v-else-if="activeFact.visualType === 'duel'" class="flex items-center justify-center gap-3">
                    <div
                      v-for="q in 2"
                      :key="q"
                      class="px-3.5 py-1.5 rounded-xl bg-gradient-to-b from-orange-400 to-red-500 text-white font-black flex items-center gap-1.5 border-2 border-white shadow-[0_2px_0_#991b1b] text-xs"
                    >
                      <span>🔥</span>
                      <span>ДУЭЛЬ {{ q }}</span>
                    </div>
                  </div>

                  <!-- 5. ORDER STEPS VISUAL -->
                  <div v-else-if="activeFact.visualType === 'order'" class="flex items-center justify-center flex-wrap gap-2 text-xs font-black">
                    <span class="px-2.5 py-1 rounded-xl bg-rose-600 text-white border border-rose-300 shadow">1. ВЫСШИЙ %</span>
                    <span class="text-white/40">➔</span>
                    <span class="px-2.5 py-1 rounded-xl bg-amber-500 text-black border border-yellow-200 shadow">2. СРЕДНИЙ %</span>
                    <span class="text-white/40">➔</span>
                    <span class="px-2.5 py-1 rounded-xl bg-emerald-600 text-white border border-emerald-300 shadow">3. НИЗШИЙ %</span>
                  </div>

                  <!-- 6. CROWN / FINAL VISUAL -->
                  <div v-else-if="activeFact.visualType === 'crown'" class="flex items-center justify-center gap-3 py-1">
                    <span class="text-3xl animate-bounce">👑</span>
                    <span class="text-2xl animate-pulse">⚔️</span>
                    <span class="text-3xl animate-bounce" style="animation-delay: 150ms;">👑</span>
                  </div>

                  <!-- 7. SCORING BONUS VISUAL -->
                  <div v-else-if="activeFact.visualType === 'scoring'" class="flex items-center justify-center gap-2 py-1">
                    <span class="text-xl animate-bounce">⭐</span>
                    <span class="text-xl animate-bounce" style="animation-delay: 100ms;">⭐</span>
                    <span class="text-xl animate-bounce" style="animation-delay: 200ms;">⭐</span>
                  </div>

                </div>

              </div>
            </Transition>

            <!-- FOOTER CONTROLS: PREV / NEXT & STATUS -->
            <div class="flex items-center justify-between mt-2.5 pt-2 border-t border-white/10 text-[11px] text-white/50 font-bold">
              <button
                type="button"
                class="flex items-center gap-1 hover:text-white transition-colors py-0.5 px-2 -ml-2 rounded-lg hover:bg-white/10 cursor-pointer"
                @click="emit('prev')"
              >
                <span>◀</span> <span>Назад</span>
              </button>

              <div class="flex items-center gap-1 font-mono text-white/70">
                <span>Слайд</span>
                <span class="text-yellow-300 font-bold">{{ slideIndex + 1 }}</span>
                <span>/</span>
                <span>{{ facts.length }}</span>
              </div>

              <button
                type="button"
                class="flex items-center gap-1 hover:text-white transition-colors py-0.5 px-2 -mr-2 rounded-lg hover:bg-white/10 cursor-pointer"
                @click="emit('next')"
              >
                <span>Далее</span> <span>▶</span>
              </button>
            </div>

          </div>
        </div>

      </div>

    </div>
</template>

<!-- Not scoped: moved 1:1 from pages/index.vue, where these were global. -->
<style>
/* ===================================================
   CINEMATIC JACKBOX ROUND INTRO REVEAL
   =================================================== */

.cinematic-reveal-stage {
  background: radial-gradient(circle at 50% 45%, #2a1352 0%, #140728 55%, #07020e 100%);
  perspective: 1000px;
}

/* 1. Flash Overlay */
.cinematic-flash-overlay {
  position: absolute;
  inset: 0;
  z-index: 35;
  pointer-events: none;
  animation: cinematicFlash 0.75s cubic-bezier(0.1, 0.9, 0.2, 1) forwards;
}

@keyframes cinematicFlash {
  0% {
    opacity: 1;
    background: #ffffff;
  }
  25% {
    opacity: 0.9;
    background: radial-gradient(circle at 50% 50%, #ffffff 0%, var(--round-accent, #fbbf24) 60%, rgba(255,255,255,0.4) 100%);
  }
  60% {
    opacity: 0.35;
  }
  100% {
    opacity: 0;
    visibility: hidden;
  }
}

/* 2. Expanding Shockwave Ring */
.cinematic-shockwave {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 260px;
  height: 260px;
  margin-top: -130px;
  margin-left: -130px;
  border-radius: 50%;
  border: 8px solid var(--round-accent, #ec4899);
  box-shadow: 0 0 50px var(--round-glow, rgba(236, 72, 153, 0.8));
  pointer-events: none;
  z-index: 10;
  animation: shockwaveExpand 1.4s cubic-bezier(0.1, 0.8, 0.3, 1) 0.32s both;
}

@keyframes shockwaveExpand {
  0% {
    transform: scale(0.1);
    opacity: 1;
    border-width: 14px;
  }
  65% {
    opacity: 0.7;
    border-width: 5px;
  }
  100% {
    transform: scale(4.8);
    opacity: 0;
    border-width: 1px;
  }
}

/* 3. Jackbox Sunburst Rays */
.cinematic-sunburst {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 220vmax;
  height: 220vmax;
  transform: translate(-50%, -50%);
  background: repeating-conic-gradient(
    from 0deg,
    rgba(255, 255, 255, 0.04) 0deg 10deg,
    transparent 10deg 20deg
  );
  pointer-events: none;
  z-index: 5;
  animation: sunburstRotate 45s linear infinite;
}

@keyframes sunburstRotate {
  from { transform: translate(-50%, -50%) rotate(0deg); }
  to { transform: translate(-50%, -50%) rotate(360deg); }
}

/* 4. Ambient Sparkles / Confetti Particles */
.cinematic-particles {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 8;
  overflow: hidden;
}

.cinematic-particle {
  position: absolute;
  border-radius: 50%;
  animation: floatParticle 3.5s ease-in-out infinite alternate;
}

.particle-1  { width: 8px;  height: 8px;  top: 18%; left: 15%; background: #facc15; animation-delay: 0.1s; }
.particle-2  { width: 12px; height: 12px; top: 28%; right: 18%; background: #ec4899; animation-delay: 0.4s; }
.particle-3  { width: 6px;  height: 6px;  top: 65%; left: 12%; background: #38bdf8; animation-delay: 0.7s; }
.particle-4  { width: 10px; height: 10px; top: 72%; right: 14%; background: #4ade80; animation-delay: 0.2s; }
.particle-5  { width: 14px; height: 14px; top: 22%; left: 40%; background: #a855f7; animation-delay: 0.5s; opacity: 0.6; }
.particle-6  { width: 8px;  height: 8px;  top: 80%; left: 35%; background: #f43f5e; animation-delay: 0.9s; }
.particle-7  { width: 10px; height: 10px; top: 40%; left: 8%;  background: #fbbf24; animation-delay: 0.3s; }
.particle-8  { width: 12px; height: 12px; top: 45%; right: 8%; background: #06b6d4; animation-delay: 0.6s; }
.particle-9  { width: 6px;  height: 6px;  top: 85%; right: 30%; background: #e879f9; animation-delay: 0.8s; }
.particle-10 { width: 8px;  height: 8px;  top: 15%; right: 38%; background: #fb923c; animation-delay: 0.15s; }
.particle-11 { width: 10px; height: 10px; top: 55%; left: 22%; background: #34d399; animation-delay: 0.45s; }
.particle-12 { width: 7px;  height: 7px;  top: 35%; right: 25%; background: #f472b6; animation-delay: 0.75s; }
.particle-13 { width: 12px; height: 12px; top: 70%; left: 48%; background: #fef08a; animation-delay: 0.35s; }
.particle-14 { width: 6px;  height: 6px;  top: 25%; left: 28%; background: #67e8f9; animation-delay: 0.65s; }
.particle-15 { width: 9px;  height: 9px;  top: 60%; right: 22%; background: #c084fc; animation-delay: 0.25s; }
.particle-16 { width: 11px; height: 11px; top: 12%; left: 55%; background: #fdba74; animation-delay: 0.85s; }
.particle-17 { width: 7px;  height: 7px;  top: 48%; left: 38%; background: #86efac; animation-delay: 0.55s; }
.particle-18 { width: 10px; height: 10px; top: 78%; right: 42%; background: #f43f5e; animation-delay: 0.95s; }

@keyframes floatParticle {
  0% { transform: translateY(0) scale(0.8); opacity: 0.3; }
  50% { transform: translateY(-16px) scale(1.2); opacity: 0.9; }
  100% { transform: translateY(-30px) scale(0.9); opacity: 0.4; }
}

/* 5. Letterbox Bars */
.cinematic-letterbox-top {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  background: linear-gradient(180deg, rgba(0, 0, 0, 0.95) 0%, rgba(0, 0, 0, 0.75) 75%, transparent 100%);
  display: flex;
  justify-content: center;
  z-index: 30;
  animation: letterboxTopSlide 0.5s ease-out both;
}

.cinematic-letterbox-bottom {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  background: linear-gradient(0deg, rgba(0, 0, 0, 0.95) 0%, rgba(0, 0, 0, 0.8) 75%, transparent 100%);
  display: flex;
  justify-content: center;
  padding-bottom: max(0.5rem, env(safe-area-inset-bottom));
  padding-top: 1rem;
  z-index: 30;
  animation: letterboxBottomSlide 0.5s ease-out both;
}

@keyframes letterboxTopSlide {
  from { transform: translateY(-100%); opacity: 0; }
  to { transform: translateY(0); opacity: 1; }
}

@keyframes letterboxBottomSlide {
  from { transform: translateY(100%); opacity: 0; }
  to { transform: translateY(0); opacity: 1; }
}

/* Timer progress fill (4s countdown) */
.cinematic-timer-fill {
  background: linear-gradient(90deg, #ec4899 0%, #f59e0b 50%, #10b981 100%);
  box-shadow: 0 0 10px var(--round-glow, rgba(236, 72, 153, 0.8));
  animation: cinematicTimerProgress 4s linear forwards;
}

@keyframes cinematicTimerProgress {
  0% { width: 0%; }
  100% { width: 100%; }
}

/* 6. Stamp Slam Animation */
.cinematic-stamp-wrapper {
  animation: stampSlam 0.6s cubic-bezier(0.175, 0.885, 0.32, 1.35) 0.42s both;
}

.cinematic-round-stamp {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 8px 24px;
  background: linear-gradient(180deg, #3d1b6b 0%, #1d0937 100%);
  border: 3px solid var(--round-accent, #fbbf24);
  border-radius: 9999px;
  box-shadow:
    0 5px 0 var(--round-shadow, #78350f),
    0 10px 24px rgba(0, 0, 0, 0.6),
    0 0 20px var(--round-glow, rgba(251, 191, 36, 0.4));
  transform: rotate(-1.5deg);
}

.cinematic-stamp-text {
  font-size: 1rem;
  font-weight: 900;
  letter-spacing: 0.15em;
  color: #ffffff;
  text-transform: uppercase;
  text-shadow: 1px 1px 0 #000;
}

.cinematic-stamp-star {
  font-size: 0.85rem;
  margin: 0 6px;
  display: inline-block;
  vertical-align: middle;
}

.cinematic-stamp-sub {
  font-size: 0.7rem;
  font-weight: 800;
  letter-spacing: 0.2em;
  color: var(--round-accent, #fde047);
  text-transform: uppercase;
}

@keyframes stampSlam {
  0% {
    transform: translateY(-90px) scale(2.4) rotate(-10deg);
    opacity: 0;
    filter: blur(8px);
  }
  60% {
    transform: translateY(4px) scale(0.96) rotate(-1deg);
    opacity: 1;
    filter: blur(0);
  }
  100% {
    transform: translateY(0) scale(1) rotate(-1.5deg);
    opacity: 1;
  }
}

/* 7. Icon Punch Animation */
.cinematic-icon-box {
  animation: iconPunch 0.75s cubic-bezier(0.34, 1.56, 0.64, 1) 0.62s both;
}

.cinematic-icon-aura {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 140px;
  height: 140px;
  transform: translate(-50%, -50%);
  background: radial-gradient(circle, var(--round-glow, rgba(236, 72, 153, 0.6)) 0%, transparent 70%);
  border-radius: 50%;
  pointer-events: none;
  animation: pulseAura 2s ease-in-out infinite alternate;
}

@keyframes pulseAura {
  0% { transform: translate(-50%, -50%) scale(0.85); opacity: 0.6; }
  100% { transform: translate(-50%, -50%) scale(1.35); opacity: 1; }
}

@keyframes iconPunch {
  0% {
    transform: scale(3.6) rotate(-25deg);
    opacity: 0;
    filter: blur(14px);
  }
  65% {
    transform: scale(0.88) rotate(5deg);
    opacity: 1;
    filter: blur(0);
  }
  100% {
    transform: scale(1) rotate(0deg);
    opacity: 1;
  }
}

/* 8. Title Slam & 3D Typography */
.cinematic-title-wrapper {
  animation: titleDropSlam 0.7s cubic-bezier(0.175, 0.885, 0.32, 1.3) 0.82s both;
}

.cinematic-title {
  color: #ffffff;
  letter-spacing: 0.02em;
  text-shadow:
    0 2px 0 #ffffff,
    0 4px 0 var(--round-accent, #ec4899),
    0 8px 0 var(--round-shadow, #3b0764),
    0 12px 0 #120324,
    0 16px 30px rgba(0, 0, 0, 0.9),
    0 0 45px var(--round-glow, rgba(236, 72, 153, 0.7));
}

@keyframes titleDropSlam {
  0% {
    transform: scale(2.4) translateY(-50px);
    opacity: 0;
    filter: blur(12px);
  }
  60% {
    transform: scale(0.96) translateY(3px);
    opacity: 1;
    filter: blur(0);
  }
  100% {
    transform: scale(1) translateY(0);
    opacity: 1;
  }
}

/* 9. Chunky Jackbox Plaque */
.cinematic-plaque-wrapper {
  animation: plaqueSlideUp 0.65s cubic-bezier(0.175, 0.885, 0.32, 1.25) 1.05s both;
}

.cinematic-plaque {
  position: relative;
  background: linear-gradient(180deg, #3d2067 0%, #1e0d37 100%);
  border: 3px solid rgba(255, 255, 255, 0.22);
  border-top: 3px solid rgba(255, 255, 255, 0.45);
  border-radius: 24px;
  padding: 20px 24px;
  box-shadow:
    0 8px 0 #0d041a,
    0 16px 36px rgba(0, 0, 0, 0.6);
  overflow: hidden;
}

.cinematic-plaque-highlight {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 4px;
  background: linear-gradient(90deg, transparent, var(--round-accent, #ec4899), transparent);
}

.cinematic-pill-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: rgba(0, 0, 0, 0.35);
  border: 2px solid rgba(255, 255, 255, 0.15);
  padding: 6px 14px;
  border-radius: 9999px;
  box-shadow: inset 0 2px 4px rgba(0, 0, 0, 0.4);
}

@keyframes plaqueSlideUp {
  0% {
    transform: translateY(70px) scale(0.85);
    opacity: 0;
  }
  100% {
    transform: translateY(0) scale(1);
    opacity: 1;
  }
}

@media (min-width: 640px) {
  .cinematic-round-stamp {
    flex-direction: row;
    padding: 10px 28px;
    gap: 12px;
  }
  .cinematic-stamp-sub {
    border-left: 2px solid rgba(255, 255, 255, 0.2);
    padding-left: 12px;
  }
}

/* Presentation Stories Progress and Fact Transitions */
.slide-progress-fill {
  animation: slideFillAnim 5.0s linear forwards;
}

@keyframes slideFillAnim {
  0% { width: 0%; }
  100% { width: 100%; }
}

.fact-fade-enter-active {
  transition: all 0.35s cubic-bezier(0.175, 0.885, 0.32, 1.25);
}
.fact-fade-leave-active {
  transition: all 0.18s ease-in;
}
.fact-fade-enter-from {
  opacity: 0;
  transform: translateY(16px) scale(0.96);
}
.fact-fade-leave-to {
  opacity: 0;
  transform: translateY(-12px) scale(0.96);
}
</style>
