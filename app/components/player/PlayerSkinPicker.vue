<script setup lang="ts">
import type { AvatarManifest, AvatarSelection, AvatarSlot } from '~/utils/avatar';
import { emptySelection, selectionFromPreset } from '~/utils/avatar';

const props = withDefaults(defineProps<{
  manifest: AvatarManifest;
  playerName: string;
  lobby?: boolean;
}>(), {
  lobby: false,
});

const selection = defineModel<AvatarSelection | null>({ required: true });
const current = computed(() => selection.value);

const emit = defineEmits<{
  back: [];
  confirm: [];
}>();

const SLOT_LABELS: Record<AvatarSlot, string> = {
  face: 'Лицо',
  hats: 'Шляпа',
  glasses: 'Очки',
  headphones: 'Наушники',
};

const ITEM_LABELS: Record<string, string> = {
  none: 'Нет',
  default: 'Обычное',
  cap: 'Кепка',
  beanie: 'Шапка',
  straw: 'Солома',
  flower: 'Цветок',
  sunglasses: 'Очки',
  overear: 'Наушники',
};

const accessorySlots = computed(() =>
  (['hats', 'glasses', 'headphones'] as AvatarSlot[]).map(id => ({
    id,
    label: SLOT_LABELS[id],
    items: props.manifest.slots[id].items,
  })),
);

const itemLabel = (id: string, fallback: string) => ITEM_LABELS[id] || fallback;

const setColor = (id: string) => {
  if (!selection.value) return;
  const color = props.manifest.colors.find(c => c.id === id);
  if (!color) return;
  selection.value = { ...selection.value, colorId: color.id, colorHex: color.hex };
};

const setSlot = (slot: AvatarSlot, id: string) => {
  if (!selection.value) return;
  selection.value = { ...selection.value, [slot]: id };
};

const randomize = () => {
  const presets = props.manifest.presets;
  const preset = presets[Math.floor(Math.random() * presets.length)];
  selection.value = preset
    ? selectionFromPreset(props.manifest, preset)
    : emptySelection(props.manifest);
};
</script>

<template>
  <div class="home-sheet skin-sheet" :class="{ 'is-lobby': lobby }">
    <h1 class="home-title skin-title">{{ lobby ? 'Твой персонаж' : 'Создай персонажа' }}</h1>
    <p v-if="lobby" class="skin-wait">Вы в комнате. Смотрите на большой экран — ведущий запускает игру.</p>
    <p v-if="!lobby" class="skin-lede">
      {{ playerName || 'Игрок' }}, выбери цвет и аксессуары
    </p>

    <div class="skin-preview-row">
      <div class="skin-preview">
        <AvatarComposer v-if="current" :manifest="manifest" :selection="current" :size="lobby ? 72 : 128" />
      </div>
      <button type="button" class="home-ghost skin-random" @click="randomize">
        Случайный
      </button>
    </div>

    <div class="skin-panel">
      <div class="skin-label">Цвет</div>
      <div class="skin-swatches">
        <button
          v-for="color in manifest.colors"
          :key="color.id"
          type="button"
          class="skin-swatch"
          :class="{ 'is-on': current?.colorId === color.id }"
          :style="{ backgroundColor: color.hex }"
          :aria-label="color.label"
          @click="setColor(color.id)"
        />
      </div>

      <div v-for="slot in accessorySlots" :key="slot.id" class="skin-slot">
        <div class="skin-label">{{ slot.label }}</div>
        <div class="skin-pills">
          <button
            v-for="item in slot.items"
            :key="item.id"
            type="button"
            class="skin-pill"
            :class="{ 'is-on': current?.[slot.id] === item.id }"
            @click="setSlot(slot.id, item.id)"
          >
            {{ itemLabel(item.id, item.label) }}
          </button>
        </div>
      </div>
    </div>

    <button v-if="!lobby" type="button" class="home-go" @click="emit('confirm')">
      Играть
    </button>
  </div>
</template>

<style scoped>
.skin-sheet {
  padding: 14px 16px 10px;
}

.skin-sheet.is-lobby {
  padding: 18px 14px 8px;
}

.skin-title {
  margin: 0 0 10px;
}

.skin-wait {
  margin: -4px 0 10px;
  color: #3d5673;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.35;
}

.skin-sheet.is-lobby .skin-title {
  margin: 0 0 8px;
  font-size: 20px;
  line-height: 1.15;
}

.skin-lede {
  margin: 0 0 12px;
  color: #7d92aa;
  font-size: 14px;
  font-weight: 600;
}

.skin-preview-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}

.skin-sheet.is-lobby .skin-preview-row {
  margin-bottom: 8px;
  gap: 8px;
}

.skin-preview {
  width: 128px;
  height: 128px;
  flex: none;
  overflow: hidden;
  border-radius: 28px;
  background: #fff;
  box-shadow: 0 1px 0 rgba(22, 56, 92, 0.04);
}

.skin-sheet.is-lobby .skin-preview {
  width: 72px;
  height: 72px;
  border-radius: 18px;
}

.skin-preview :deep(.avatar-composer) {
  width: 128px !important;
  height: 128px !important;
}

.skin-sheet.is-lobby .skin-preview :deep(.avatar-composer) {
  width: 72px !important;
  height: 72px !important;
}

.skin-random {
  flex: 1;
  min-height: 48px;
}

.skin-sheet.is-lobby .skin-random {
  min-height: 40px;
  font-size: 14px;
}

.skin-panel {
  background: #fff;
  border-radius: 20px;
  padding: 14px 14px 10px;
  margin-bottom: 4px;
}

.skin-sheet.is-lobby .skin-panel {
  border-radius: 16px;
  padding: 10px 10px 8px;
}

.skin-label {
  margin: 0 0 8px;
  color: #7d92aa;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.skin-sheet.is-lobby .skin-label {
  margin: 0 0 5px;
  font-size: 10px;
}

.skin-slot {
  margin-top: 12px;
}

.skin-sheet.is-lobby .skin-slot {
  margin-top: 8px;
}

.skin-swatches {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.skin-sheet.is-lobby .skin-swatches {
  gap: 6px;
}

.skin-swatch {
  width: 28px;
  height: 28px;
  padding: 0;
  border: 2px solid transparent;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px rgba(22, 56, 92, 0.08);
}

.skin-sheet.is-lobby .skin-swatch {
  width: 24px;
  height: 24px;
}

.skin-swatch.is-on {
  border-color: #16385c;
  box-shadow: 0 0 0 3px rgba(22, 56, 92, 0.12);
}

.skin-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.skin-sheet.is-lobby .skin-pills {
  gap: 5px;
}

.skin-pill {
  border: none;
  border-radius: 999px;
  background: #eef3f8;
  color: #16385c;
  font-size: 12px;
  font-weight: 700;
  padding: 7px 11px;
}

.skin-sheet.is-lobby .skin-pill {
  font-size: 11px;
  padding: 5px 9px;
}

.skin-pill.is-on {
  background: #e0509a;
  color: #fff;
}
</style>
