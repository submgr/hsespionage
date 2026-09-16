import { shallowRef } from 'vue';
import type { DebugPanel, DebugRuntime } from './types';

const panels = shallowRef<DebugPanel[]>([]);
let runtime: DebugRuntime | null = null;

export function registerDebugPanel(panel: DebugPanel) {
  const next = panels.value.filter(p => p.id !== panel.id);
  next.push(panel);
  next.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  panels.value = next;
}

export function getDebugPanels() {
  return panels;
}

export function bindDebugRuntime(next: DebugRuntime | null) {
  runtime = next;
}

export function useDebugRuntime(): DebugRuntime {
  if (!runtime) {
    throw new Error('[debug] Runtime is not bound. Open debug from the game page.');
  }
  return runtime;
}

export function hasDebugRuntime() {
  return runtime !== null;
}
