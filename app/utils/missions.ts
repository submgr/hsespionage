/**
 * Rounds 2–3 as missions deeper into the Archive (round 1 keeps its cloud reel):
 *   round index 1 → «Двойной агент»: two dossiers under a desk lamp, one hides the bigger %.
 *   round index 2 → «Шифр сейфа»: the Archive's main vault; the order of three facts is the code.
 *
 * The intro (HostMissionIntro.vue) runs on the round's music clock (seconds in the bed file,
 * public/audio/music/mission-r2|r3.mp3, started at 0:00). The music gets its big moments to itself:
 *   0 ─ lights ─ props ─ TITLE on the band entry ─ breath ─ line ─ … ─ beat on a hit ─ breath ─ line …
 * A beat's visual lands on its hit, the narrator starts MISSION_LINE_DELAY_S later (or right after
 * the previous line + MISSION_CUE_GAP_S, if that ran long). Lines: scripts/voice/lines-missions.json.
 * Hits were measured from the tracks (bar downbeats / section entries), see PLANS.md.
 */
export type MissionKind = 'dossier' | 'vault';

/** `beat`: what the screen shows while the line plays (null = title); `at`: its hit on the music clock. */
export type MissionCue = { slot: string; beat: number | null; at: number };

export type MissionStage = 'dark' | 'lit' | 'props' | 'title';

export type Mission = {
  kind: MissionKind;
  /**
   * Optional painted backdrop (room only, no props — the desk/lamp/vault are drawn in code).
   * Missing file → the coded backdrop is used.
   */
  backdrop: string;
  /** Scene build-up before the first line, on the intro's hits (music seconds). */
  lightsAt: number;
  propsAt: number;
  cues: MissionCue[];
  /**
   * Optional: Ворона on a rope (clips public/video/crow-rope-in|loop). `crowRopeAt`: music seconds
   * the descent clip starts (centre stage, in the dark); `crowSideAt`: she glides to the right edge
   * and swings there on a loop until the scene closes.
   */
  crowRopeAt?: number;
  crowSideAt?: number;
};

/** The descent clip is trimmed to start on an empty frame; Ворона enters the picture this much later. */
export const CROW_ROPE_ENTRY_S = 0.17;

/** Music alone after each hit before the narrator speaks: the cinematic breath. */
export const MISSION_LINE_DELAY_S = 1.0;
/** Minimum gap between two lines when the previous one ran past the next hit. */
export const MISSION_CUE_GAP_S = 0.35;
/** Visuals lead their hit slightly so the animation's impact (stamp, title slam) lands on it. */
export const MISSION_VISUAL_LEAD_S = 0.35;
/** Hold on the last rule after the narrator finishes. */
export const MISSION_TAIL_MS = 1200;

export const MISSIONS: Partial<Record<number, Mission>> = {
  // Secret Dossier Round, 97.6 bpm: hit 0.43 · big hit 4.86 · band enters 9.20 · bar hit 21.16 ·
  // bar 33.45 · breakdown 40.0–41.3 · re-entry 43.21.
  1: {
    kind: 'dossier',
    backdrop: '/images/missions/r2-office.jpg',
    // Cold open: the room is dark (heavy vignette) and Ворона sneaks down a rope in the centre over
    // the quiet intro. A bar before the band she glides to the side, the shadow lifts with the lamp,
    // the folders slide in, and the title lands on the band entry (beats at 97.6 bpm from 4.86).
    lightsAt: 7.93,
    propsAt: 8.55,
    crowRopeAt: 0.43 - CROW_ROPE_ENTRY_S,
    crowSideAt: 7.32,
    cues: [
      { slot: 'r2_mission_open', beat: null, at: 9.2 },
      { slot: 'r2_mission_rule1', beat: 0, at: 21.16 },
      { slot: 'r2_mission_rule2', beat: 1, at: 33.45 },
      // The stamp lands on the re-entry after the breakdown.
      { slot: 'r2_mission_rule3', beat: 2, at: 43.21 },
    ],
  },
  // Safe Dial Heist, 111.1 bpm: hit 0.43 · big hit 5.40 · band enters 9.42 · hits 21.48 / 32.28 / 44.13.
  2: {
    kind: 'vault',
    backdrop: '/images/missions/r3-vault.jpg',
    lightsAt: 0.43,
    propsAt: 5.4,
    cues: [
      { slot: 'r3_mission_open', beat: null, at: 9.42 },
      { slot: 'r3_mission_rule1', beat: 0, at: 21.48 },
      { slot: 'r3_mission_rule2', beat: 1, at: 32.28 },
      { slot: 'r3_mission_rule3', beat: 2, at: 44.13 },
    ],
  },
};

export const missionForRound = (roundIndex: number): Mission | null => MISSIONS[roundIndex] ?? null;
