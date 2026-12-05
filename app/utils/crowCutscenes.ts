/**
 * Narration over the Ворона (crow mascot) cutscene before a round's first question
 * (public/video/question-enter.webm). Each cue is a studio voice slot started at a point on the
 * cutscene video's own clock, so a slow load never pushes a line off its beat.
 *
 * A cue starts at `at` seconds of video time, or right after the previous cue ends (+ CROW_CUE_GAP_S),
 * whichever is later. Lines: scripts/voice/lines-crow-r1.json.
 *
 * Rounds 2–3 get their own cutscene videos (CROW_VIDEOS). Until a file exists the round falls back
 * to the round-1 video with no narration. Once a video lands, time its cues against what Ворона does
 * on screen and generate scripts/voice/lines-crow-r23.json.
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
  // Round 2, canteen (video beats: lowers the newspaper 0–2s · leans in 2–4s · pulls her glasses
  // down 5.5–7.5s · pushes them back up ~9s · leans back as the camera arcs 10–12s · newspaper up
  // ~12.5s · settled on the loop's first frame 17.9s). Takes: arrive 5.6s, check 5.3s, post 6.0s.
  1: [
    // «Так, обеденный перерыв…» over the newspaper; «…вызывает вас на батл!» as she leans in.
    { slot: 'crow_r2_arrive', at: 0.3 },
    // «Ой, смотрит прямо в глаза…» as the glasses come down.
    { slot: 'crow_r2_check', at: 6.05 },
    // «Ага, типа газету читает…» as the newspaper goes up; ends ~17.5s, before the cut to the loop.
    { slot: 'crow_r2_post', at: 11.45 },
  ],
};

/**
 * Per-round cutscene video and the question loop that follows it. Each cutscene must end on the
 * first frame of its own loop. A round uses its pair only when both files exist; otherwise it falls
 * back to the round-1 pair, so a cutscene never cuts to a loop from another scene.
 */
export const CROW_DEFAULT_VIDEO = '/video/question-enter.webm';
export const CROW_DEFAULT_LOOP = '/video/question-loop.webm';
export const CROW_VIDEOS: Partial<Record<number, string>> = {
  0: CROW_DEFAULT_VIDEO,
  // Canteen, «Батл»: face to face across the tray (0–8s), then leans back behind the newspaper
  // while the camera arcs to the three-quarter view (8–18s).
  1: '/video/crow-r2.webm',
  2: '/video/crow-r3.webm', // lecture hall (not made yet)
};
export const CROW_LOOPS: Partial<Record<number, string>> = {
  0: CROW_DEFAULT_LOOP,
  1: '/video/crow-r2-loop.webm',
  2: '/video/crow-r3-loop.webm',
};

export const crowCuesForRound = (roundIndex: number): CrowCue[] => CROW_CUTSCENES[roundIndex] ?? [];
