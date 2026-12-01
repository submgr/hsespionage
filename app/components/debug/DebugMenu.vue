<script setup lang="ts">
import { hasDebugRuntime, useDebugRuntime } from '~/debug/registry';
import type { DebugRoundType, DebugScene } from '~/debug/types';

const { unlocked, open, previewActive, toggle } = useDebug();

const roundType = ref<DebugRoundType>('slider');
const playerCount = ref(4);
const play = ref(true);
const asHost = ref(true);
const cursor = ref(0);
const listEl = ref<HTMLElement | null>(null);
let pointerMoved = false;

const rounds: { id: DebugRoundType; label: string }[] = [
  { id: 'slider', label: 'Слайдер' },
  { id: 'higher_lower', label: 'Больше/меньше' },
  { id: 'ordering', label: 'Порядок' },
];
const playerCounts = [4, 8, 16, 32];

const scenes: { id: DebugScene; label: string }[] = [
  { id: 'landing', label: 'Лендинг' },
  { id: 'skin', label: 'Скин' },
  { id: 'lobby', label: 'Лобби' },
  { id: 'game_intro', label: 'Интро игры' },
  { id: 'round1_rules', label: '☁️ Правила 1 раунда (облака)' },
  { id: 'round_intro', label: 'Раунд' },
  { id: 'question_intro', label: 'Интро вопроса' },
  { id: 'question', label: 'Вопрос' },
  { id: 'timeout_transition', label: '📺 ПЕРЕХОД: Конец вопроса → Результаты' },
  { id: 'results', label: 'Результаты' },
  { id: 'round_leaderboard', label: 'Топ раунда' },
  { id: 'survey', label: 'Опросник' },
  { id: 'game_over', label: 'Финал' },
];

/** These screens only exist on the host, so opening them switches the view. */
const hostScenes = new Set<DebugScene>([
  'results',
  'timeout_transition',
  'game_intro',
  'round1_rules',
  'round_intro',
  'question_intro',
  'round_leaderboard',
  'survey',
  'game_over',
]);

type OptionId = 'round' | 'players' | 'play' | 'screen';
type ActionId = 'demo_game' | 'after_clouds' | 'preview_timeout' | 'preview_next_q';
type Row =
  | { kind: 'option'; id: OptionId; label: string }
  | { kind: 'action'; id: ActionId; label: string }
  | { kind: 'scene'; id: DebugScene; label: string }
  | { kind: 'exit' };

const rows = computed<Row[]>(() => {
  const list: Row[] = [
    { kind: 'option', id: 'round', label: 'Раунд' },
    { kind: 'option', id: 'players', label: 'Игроки' },
    { kind: 'option', id: 'play', label: 'Анимация' },
    { kind: 'option', id: 'screen', label: 'Экран' },
    { kind: 'action', id: 'demo_game', label: '🎮 Демо: вся игра с ботами (◀ ▶ этапы)' },
    { kind: 'action', id: 'after_clouds', label: '▶ Старт после облаков (Р1: тема → вопрос 1)' },
    { kind: 'action', id: 'preview_timeout', label: '🎬 Тест: Тайм-аут (выкл → зум → вкл)' },
    { kind: 'action', id: 'preview_next_q', label: '🎬 Тест: След. вопрос' },
    ...scenes.map((scene) => ({ kind: 'scene' as const, id: scene.id, label: scene.label })),
  ];
  if (previewActive.value) list.push({ kind: 'exit' });
  return list;
});

const resultsIndex = Math.max(0, rows.value.findIndex((row) => row.kind === 'scene' && row.id === 'results'));
cursor.value = resultsIndex;

watch(rows, (list) => {
  if (cursor.value > list.length - 1) cursor.value = list.length - 1;
});

const scrollSelectionIntoView = async () => {
  await nextTick();
  listEl.value?.querySelector<HTMLElement>('[data-selected="1"]')?.scrollIntoView({ block: 'nearest' });
};

watch(open, (isOpen) => {
  if (!isOpen) return;
  pointerMoved = false;
  cursor.value = resultsIndex;
  void scrollSelectionIntoView();
});

const optionValue = (id: OptionId) => {
  if (id === 'round') return rounds.find((round) => round.id === roundType.value)?.label ?? '';
  if (id === 'players') return String(playerCount.value);
  if (id === 'play') return play.value ? 'Вкл' : 'Выкл';
  return asHost.value ? 'Хост' : 'Игрок';
};

const cycle = (id: OptionId, dir: 1 | -1) => {
  if (id === 'round') {
    const index = rounds.findIndex((round) => round.id === roundType.value);
    roundType.value = rounds[(index + dir + rounds.length) % rounds.length].id;
    return;
  }
  if (id === 'players') {
    const index = playerCounts.indexOf(playerCount.value);
    playerCount.value = playerCounts[(index + dir + playerCounts.length) % playerCounts.length];
    return;
  }
  if (id === 'play') {
    play.value = !play.value;
    return;
  }
  asHost.value = !asHost.value;
  if (hasDebugRuntime()) useDebugRuntime().setHostView(asHost.value);
};

const applyScene = (scene: DebugScene) => {
  if (!hasDebugRuntime()) return;
  const runtime = useDebugRuntime();
  if (hostScenes.has(scene)) asHost.value = true;
  runtime.setHostView(asHost.value);
  runtime.applyScene(scene, {
    roundType: roundType.value,
    playerCount: playerCount.value,
    play: play.value,
  });
  open.value = false;
};

const confirm = () => {
  const row = rows.value[cursor.value];
  if (!row) return;
  if (row.kind === 'option') {
    cycle(row.id, 1);
    return;
  }
  if (row.kind === 'action' && row.id === 'demo_game') {
    // A real server match (same flow, timers and scenes as a live game) played by bots.
    if (!hasDebugRuntime()) return;
    asHost.value = true;
    useDebugRuntime().startDemo(Math.min(16, playerCount.value));
    open.value = false;
    return;
  }
  if (row.kind === 'action' && row.id === 'after_clouds') {
    // What plays right after the round-1 clouds leave: topic wheel (tension bed from 0:00)
    // → first question with its intro video. Always round 1, animated, on the host view.
    if (!hasDebugRuntime()) return;
    asHost.value = true;
    const runtime = useDebugRuntime();
    runtime.setHostView(true);
    runtime.applyScene('question_intro', { roundType: 'slider', playerCount: playerCount.value, play: true });
    open.value = false;
    return;
  }
  if (row.kind === 'action') {
    asHost.value = true;
    if (hasDebugRuntime()) useDebugRuntime().setHostView(true);
    if (row.id === 'preview_timeout') {
      (window as any).__previewTimeOut?.();
    } else if (row.id === 'preview_next_q') {
      (window as any).__previewNextQuestion?.();
    }
    open.value = false;
    return;
  }
  if (row.kind === 'exit') {
    if (hasDebugRuntime()) useDebugRuntime().exitPreview();
    asHost.value = false;
    open.value = false;
    return;
  }
  applyScene(row.id);
};

// Keyboard moves follow the selection; mouse hover/wheel never scroll the list by themselves.
const move = (dir: 1 | -1) => {
  const count = rows.value.length;
  cursor.value = (cursor.value + dir + count) % count;
  void scrollSelectionIntoView();
};

const hoverRow = (index: number) => {
  if (pointerMoved) cursor.value = index;
};

const choose = (index: number) => {
  cursor.value = index;
  confirm();
};

const onKey = (event: KeyboardEvent) => {
  if (!unlocked.value) return;
  const tag = (event.target as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;

  if (event.code === 'Backquote' || event.key === 'F8') {
    event.preventDefault();
    toggle();
    return;
  }
  if (!open.value) return;

  if (event.key === 'Escape') {
    open.value = false;
    event.preventDefault();
    return;
  }
  if (event.key === 'ArrowDown') {
    move(1);
    event.preventDefault();
    return;
  }
  if (event.key === 'ArrowUp') {
    move(-1);
    event.preventDefault();
    return;
  }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    const row = rows.value[cursor.value];
    if (row?.kind === 'option') cycle(row.id, event.key === 'ArrowRight' ? 1 : -1);
    event.preventDefault();
    return;
  }
  if (event.key === 'Enter') {
    confirm();
    event.preventDefault();
  }
};

onMounted(() => {
  window.addEventListener('keydown', onKey);
  if (open.value) void scrollSelectionIntoView();
});
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <ClientOnly>
    <div v-if="unlocked" class="contents">
      <button
        type="button"
        class="fixed bottom-4 right-4 z-[210] w-12 h-12 rounded-full bg-yellow-400 text-black font-black border-4 border-black shadow-[4px_4px_0_0_#000] hover:scale-105 transition-transform"
        title="Меню отладки (`)"
        @click="toggle"
      >
        DBG
      </button>

      <div
        v-if="open"
        class="fixed left-4 top-4 bottom-4 z-[210] w-[min(86vw,340px)] flex flex-col text-white"
      >
        <div class="flex flex-col min-h-0 max-h-full bg-black/80 backdrop-blur-md border border-white/15 shadow-[0_16px_50px_rgba(0,0,0,0.55)]">
          <div class="shrink-0 px-4 pt-3 pb-2 border-b border-white/10">
            <div class="text-[11px] font-black tracking-[0.28em] text-yellow-300">ОТЛАДКА</div>
          </div>

          <div
            ref="listEl"
            class="debug-menu-list flex-1 min-h-0 overflow-y-auto overscroll-contain py-1"
          >
            <button
              v-for="(row, index) in rows"
              :key="row.kind === 'option' ? row.id : row.kind === 'action' ? row.id : row.kind === 'scene' ? row.id : 'exit'"
              type="button"
              class="w-full flex items-center justify-between gap-3 px-4 py-1.5 text-left text-sm font-black transition-colors"
              :class="index === cursor ? 'bg-white text-black' : 'text-white hover:bg-white/10'"
              :data-selected="index === cursor ? '1' : undefined"
              @mousemove="pointerMoved = true"
              @mouseenter="hoverRow(index)"
              @click="choose(index)"
            >
              <span>{{ row.kind === 'exit' ? 'Выйти из превью' : row.label }}</span>
              <span
                v-if="row.kind === 'option'"
                class="flex items-center gap-1.5 font-bold tabular-nums"
                :class="index === cursor ? 'text-black/80' : 'text-yellow-300'"
              >
                <span class="opacity-60">‹</span>
                {{ optionValue(row.id) }}
                <span class="opacity-60">›</span>
              </span>
            </button>
          </div>

          <div class="shrink-0 px-4 py-2 border-t border-white/10 text-[10px] font-bold tracking-wide text-white/45">
            ↑↓ выбор · ←→ опция · Enter · Esc · `
          </div>
        </div>
      </div>
    </div>
  </ClientOnly>
</template>

<style scoped>
.debug-menu-list {
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.35) transparent;
}
.debug-menu-list::-webkit-scrollbar {
  width: 6px;
}
.debug-menu-list::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.35);
}
</style>
