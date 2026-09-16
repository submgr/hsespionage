import { registerDebugPanel } from '~/debug/registry';
import DebugScenesPanel from '~/debug/panels/DebugScenesPanel.vue';
import DebugViewPanel from '~/debug/panels/DebugViewPanel.vue';

/**
 * Register debug panels here.
 * To add a new panel later: create a Vue file in app/debug/panels
 * and call registerDebugPanel() below.
 */
export default defineNuxtPlugin(() => {
  registerDebugPanel({
    id: 'scenes',
    title: 'Сцены',
    description: 'Превью экранов без живой комнаты',
    order: 10,
    component: DebugScenesPanel,
  });

  registerDebugPanel({
    id: 'view',
    title: 'Экран',
    description: 'Хост vs игрок (фон)',
    order: 20,
    component: DebugViewPanel,
  });

  const route = useRoute();
  if (route.query.debug === '1' || route.query.debug === 'true') {
    useDebug().unlock();
  }
});
