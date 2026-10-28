/**
 * Debug unlock. The menu itself lives in components/debug/DebugMenu.vue.
 * Scene actions go through bindDebugRuntime() on the game page.
 */
export default defineNuxtPlugin(() => {
  const route = useRoute();
  if (route.query.debug === '1' || route.query.debug === 'true') {
    useDebug().unlock();
  }
});
