/**
 * Timeline of the "pick a topic" beat before every question. Shared by the
 * host wheel (HostTopicWheel), the phone ticker (PlayerTopicTicker) and the
 * scene sequencer in pages/index.vue, so all three land on the topic together.
 *
 *   0 ──── INTRO ──── spin starts ──── SPIN ──── topic locks ── HOLD ── question
 */
export const TOPIC_WHEEL_INTRO_MS = 1300;
export const TOPIC_WHEEL_SPIN_MS = 5300;
export const TOPIC_WHEEL_HOLD_MS = 3400;

/** When the topic is revealed, measured from the start of the beat. */
export const TOPIC_WHEEL_LOCK_AT_MS = TOPIC_WHEEL_INTRO_MS + TOPIC_WHEEL_SPIN_MS;
/** When the beat ends and the question takes over. */
export const TOPIC_WHEEL_TOTAL_MS = TOPIC_WHEEL_LOCK_AT_MS + TOPIC_WHEEL_HOLD_MS;

/**
 * How long the host's results screen takes to fall away before the wheel
 * appears. Phones wait the same amount so their ticker stays in step with the TV.
 */
export const RESULTS_FALL_MS = 1060;
