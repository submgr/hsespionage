<script setup lang="ts">
import type { AvatarSelection } from '~/utils/avatar';
import { decodeAvatarSelection } from '~/utils/avatar';

const props = withDefaults(defineProps<{
  avatar?: string;
  size?: number;
  alt?: string;
  fallbackUrl?: string;
}>(), {
  size: 80,
  alt: '',
});

const { manifest, load } = useAvatarManifest();

onMounted(() => {
  void load().catch(() => {});
});

const kit = computed<AvatarSelection | null>(() => {
  if (!manifest.value) return null;
  return decodeAvatarSelection(props.avatar, manifest.value);
});
</script>

<template>
  <AvatarComposer
    v-if="manifest && kit"
    :manifest="manifest"
    :selection="kit"
    :size="size"
  />
  <img
    v-else-if="fallbackUrl"
    :src="fallbackUrl"
    :alt="alt"
    :width="size"
    :height="size"
  >
</template>
