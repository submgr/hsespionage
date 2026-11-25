<script setup lang="ts">
/**
 * White sheet docked to the bottom of the phone screen while the player waits
 * ("Смотри на экран!", "Выбор сделан!", round results, …).
 *
 * Slots: `icon` (an svg), default (extra content under the subtitle) and
 * `footer` (replaces the status pill).
 */
const props = withDefaults(defineProps<{
  tone: 'amber' | 'indigo' | 'sky' | 'emerald';
  title: string;
  titleClass?: string;
  subtitle?: string;
  subtitleClass?: string;
  /** Small uppercase label above the title. */
  kicker?: string;
  status?: string;
  /** Classes for the status dot, e.g. 'bg-emerald-500 animate-ping'. */
  statusDot?: string;
  statusClass?: string;
  /** Smaller icon tile (used for "answer sent" confirmations). */
  compact?: boolean;
  /** Less space between the icon and the title. */
  tight?: boolean;
}>(), {
  compact: false,
  tight: false,
});

// Full class strings (not interpolated) so Tailwind can see them.
const TONE_TILE: Record<typeof props.tone, string> = {
  amber: 'bg-amber-500/15 border border-amber-500/30 shadow-[0_4px_20px_rgba(245,158,11,0.2)]',
  indigo: 'bg-indigo-500/15 border border-indigo-500/30 shadow-[0_4px_20px_rgba(99,102,241,0.2)]',
  sky: 'bg-sky-500/15 border border-sky-500/30 shadow-[0_4px_20px_rgba(14,165,233,0.2)]',
  emerald: 'bg-emerald-500/15 border border-emerald-500/30 shadow-[0_4px_20px_rgba(16,185,129,0.2)]',
};
</script>

<template>
  <div class="mt-auto w-full max-w-[420px] mx-auto px-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
    <div class="player-info-sheet">
      <div
        class="rounded-2xl flex items-center justify-center"
        :class="[TONE_TILE[tone], compact ? 'w-14 h-14' : 'w-16 h-16', tight ? 'mb-2' : 'mb-3']"
      >
        <slot name="icon" />
      </div>
      <div v-if="kicker" class="text-xs font-extrabold uppercase tracking-wider text-indigo-600 mb-1">
        {{ kicker }}
      </div>
      <h2 class="player-info-title" :class="titleClass">{{ title }}</h2>
      <p v-if="subtitle" class="player-info-sub" :class="subtitleClass">{{ subtitle }}</p>
      <slot />
      <slot name="footer">
        <div v-if="status" class="player-status-pill" :class="statusClass">
          <span class="w-2 h-2 rounded-full" :class="statusDot"></span>
          <span>{{ status }}</span>
        </div>
      </slot>
    </div>
  </div>
</template>

<!-- Not scoped: moved 1:1 from pages/index.vue, where these were global. -->
<style>
.player-info-sheet {
  background: rgba(246, 249, 252, 0.96);
  backdrop-filter: blur(18px);
  border-radius: 28px;
  padding: 22px 20px 18px;
  color: #16385c;
  box-shadow: 0 12px 35px rgba(22, 56, 92, 0.16);
  border: 1.5px solid rgba(255, 255, 255, 0.75);
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.player-info-title {
  font-size: 22px;
  font-weight: 900;
  color: #16385c;
  margin: 0 0 6px;
  line-height: 1.18;
}

.player-info-sub {
  font-size: 14px;
  font-weight: 600;
  color: #5b7390;
  margin: 0 0 16px;
  line-height: 1.35;
}

.player-placement-card {
  background: #ffffff;
  border-radius: 20px;
  border: 1px solid rgba(22, 56, 92, 0.08);
  box-shadow: 0 4px 14px rgba(22, 56, 92, 0.05);
  padding: 14px 18px;
  width: 100%;
  margin-bottom: 14px;
}

.player-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 14px;
  background: rgba(22, 56, 92, 0.06);
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  color: #16385c;
}
</style>
