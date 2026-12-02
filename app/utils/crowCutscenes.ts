/**
 * Narration over the Ворона (crow mascot) cutscene before a round's first question
 * (public/video/question-enter.webm). Each cue is a studio voice slot started at a point on the
 * cutscene video's own clock, so a slow load never pushes a line off its beat.
 *
 * A cue starts at `at` seconds of video time, or right after the previous cue ends (+ CROW_CUE_GAP_S),
 * whichever is later. Lines: scripts/voice/lines-crow-r1.json.
 *
 * Only round 1 has its cutscene narrated for now; rounds 2–3 will get their own videos and cues.
 */
export type CrowCue = { slot: string; at: number };

export const CROW_CUE_GAP_S = 0.15;

export const CROW_CUTSCENES: Partial<Record<number, CrowCue[]>> = {
  // Round 1 (video beats: walks in ~1s · face fills the frame ~6s · taps the lens 7.5–9.5s ·
  // pulls back ~11.5s · turns away ~14s · sits in the armchair 18s).
  0: [
    // «…любит подходить… поближе» lands on the lens tap.
    { slot: 'crow_r1_arrive', at: 0.12 },
    // «Сделайте умное лицо…» + 1s stare; «Сойдёт.» as she turns away.
    { slot: 'crow_r1_check', at: 8.15 },
    // «…любимое кресло» as she drops into it, the pause under the thump.
    { slot: 'crow_r1_post', at: 16.1 },
  ],
};

export const crowCuesForRound = (roundIndex: number): CrowCue[] => CROW_CUTSCENES[roundIndex] ?? [];
