/**
 * Timeline of the "pick a topic" beat before every question. Shared by the
 * host wheel (HostTopicWheel), the phone ticker (PlayerTopicTicker) and the
 * scene sequencer in pages/index.vue, so all three land on the topic together.
 *
 *   0 ── STAGE ── wheel arrives ── spin starts ──── SPIN ──── topic locks ── HOLD ── question
 *        └──────────── INTRO ────────────┘
 */
/**
 * Cinematic opener on the host: dark studio, then the two side spotlights slam on
 * (see TOPIC_WHEEL_LIGHT_CUES_MS) before the wheel itself arrives.
 */
export const TOPIC_WHEEL_STAGE_MS = 2200;
/**
 * Spotlight hits within the stage: left beam, right beam. Cut to the opener take
 * (TOPIC_WHEEL_OPENER_TAKE): "Свет…" ≈0.12–0.88 s, "камера…" ≈1.10–1.78 s, "колесо тем!" from ≈2.28 s,
 * so the beams slam on her words and the wheel rises on "колесо тем".
 */
export const TOPIC_WHEEL_LIGHT_CUES_MS = [380, 1300] as const;
/** Wheel entrance after the stage: it rises and lands (0.7 s), turns alone on screen, the title arrives 1.5 s after the landing, then the spin. */
export const TOPIC_WHEEL_ARRIVE_MS = 3400;
export const TOPIC_WHEEL_INTRO_MS = TOPIC_WHEEL_STAGE_MS + TOPIC_WHEEL_ARRIVE_MS;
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

/**
 * Host outro at the end of HOLD: the winning card flies into the camera and fills the screen,
 * then the overlay leaves through an iris opening onto the question video.
 */
export const TOPIC_WHEEL_OUTRO_MS = 850;

/**
 * Narrator line over the wheel opens the beat at 0 ms (the lights follow her words).
 * The game's first question always uses this take: "Свет, камера… колесо тем! Посмотрим, что выпадет."
 */
export const TOPIC_WHEEL_OPENER_TAKE = 'v_mx39zl6x';
