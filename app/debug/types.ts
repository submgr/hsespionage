import type { Component } from 'vue';
import type { RoundType } from '~~/server/utils/gameState';

/** Client scenes that can be previewed from debug. */
export type DebugScene =
  | 'landing'
  | 'skin'
  | 'lobby'
  | 'game_intro'
  | 'round1_rules'
  | 'countdown'
  | 'round_intro'
  | 'question_intro'
  | 'question'
  | 'timeout_transition'
  | 'results'
  | 'round_leaderboard'
  | 'survey'
  | 'game_over';

export type DebugRoundType = Extract<RoundType, 'slider' | 'higher_lower' | 'ordering'>;

export interface ApplySceneOptions {
  roundType?: DebugRoundType;
  playerCount?: number;
  /** If true, run timed scene animations. If false, freeze a snapshot. */
  play?: boolean;
}

/**
 * Bound by the game page. New debug panels talk only to this API —
 * they should not reach into index.vue internals.
 */
export interface DebugRuntime {
  applyScene: (scene: DebugScene, opts?: ApplySceneOptions) => void;
  setHostView: (isHost: boolean) => void;
  isHostView: () => boolean;
  setReconnectPreview: (enabled: boolean) => void;
  isReconnectPreview: () => boolean;
  exitPreview: () => void;
  /** Real server match played by bots; the host steps between stages with ◀ ▶. */
  startDemo: (bots?: number) => void;
}

export interface DebugPanel {
  id: string;
  title: string;
  description?: string;
  order?: number;
  component: Component;
}
