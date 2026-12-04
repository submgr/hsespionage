# PLANS — ВШЭшпионаж

Shared working notes: what's planned, what's waiting on media, and the music map.

## Waiting on media

| File | What | Status |
|---|---|---|
| `public/images/missions/r2-office.jpg` | Painted backdrop, round 2: night office wall with an arched window and cork board (no desk: the dossiers are pinned to the wall in code). Original: `admin/library/r2-office-original.png`. Fills the screen anchored left, nothing pinned to it, so it can be swapped freely. | ✅ in place (2026-12-04) |
| `public/images/missions/r3-vault.jpg` | Painted backdrop, round 3: vault room with a blank-fronted safe (dials/wheel/key drawn onto its door in code; lightning flashes in the glass roof). Original: `admin/library/r3-vault-original.png`. If the picture is replaced, re-measure the door rectangle (see `.mi-set.is-photo .mi-vault` in `HostMissionIntro.vue`). | ✅ in place (2026-12-04) |
| `public/video/crow-r2.webm` | Crow cutscene before round 2's first question: Ворона with two dossiers, peeks into one, sits in the armchair. Ends on the first frame of `question-loop.webm`. | needed |
| `public/video/crow-r3.webm` | Same for round 3: golden key, lowers her glasses and winks, armchair. | needed |
| `public/video/crow-glasses.webm` | Ending: Ворона takes off her pink glasses and holds them out to the camera. Must end with the glasses big and centred in frame (the coded glasses take off from there). | optional; coded fallback works |

When a crow video lands: time Ворона's lines to what she actually does (`app/utils/crowCutscenes.ts`), then generate `scripts/voice/lines-crow-r23.json`. These lines are deliberately not generated yet.

## Cutscene music idea: «The Reveal 2»

The user's favourite sneaky track, kept for a future cutscene: `admin/library/music/suno/The Reveal 2.m4a`.

- 42 s long, 65.9 BPM, slow and sneaky.
- Structure: quiet opening (dip at 2–5 s), the band enters at 5.5 s, a steady sneak through ~30 s, a short dip at 30.75 s, and the ending at 38.5–42 s.
- Best fit: under `crow-r2` (Ворона sneaking in with the dossiers). Generate the video around ~40 s, or use 5.5–38.5 s.
- Could also work as a one-off "the Archive is watching" sting before the survey.

## Music map (Suno, 1970s-funk game-show family)

Originals are in `admin/library/music/suno/`. The game copies in `public/audio/music/` are gain-matched to the round-1 tracks (≈ −14.9 LUFS; plain gain, no dynamics, so the hit times stay exact). Times below are seconds in the file.

### `mission-r2.mp3` ← «Secret Dossier Round» (97.6 BPM)
- **Intro and wheel:** hit 0.43 · big hit 4.86 · **band enters 9.20** · bar hits 21.16 / 33.45 · breakdown 40.0–41.3 · **re-entry 43.21**.
- **Loop:** 105.74 → 14.78 (37 bars).
- **Used by:** the mission intro (title on 9.20, stamp on 43.21) and every round-2 wheel (restarted so 9.20 lands on the topic lock).

### `mission-r3.mp3` ← «Safe Dial Heist» (111.1 BPM)
- **Intro:** hit 0.43 · big hit 5.40 · **band enters 9.42** · hits 21.48 / 32.28 / 44.13.
- **Later:** breakdowns 70.5→76.5, 96.25→102.25, 126.5→132.25.
- **Loop:** 113.76 → 18.88 (44 bars).

### `reveal-r2.mp3` ← «The Reveal» (97.7 BPM, the same tempo as the round)
- **Starts at 24.3** on the time-up stamp.
- **Reveal hits:** dossiers on 34.28 / 36.74, breath at 38.75, **stamp on 39.03**.
- **Later:** near-silent break at 60.5–61.3, big drop at 64.14.
- **Loop:** 66.20 → 46.56 (8 bars).

### `reveal-r3.mp3` ← «Grand Reveal» (111 BPM)
- **Starts at 45.41.**
- **Reveal hits:** kick ramp from 53.5, **tumblers on 54.04 / 56.20 / 58.35**, **vault opens on the release at 60.50**.
- **Later:** a celebration groove follows, then a break at 88 s and a second drop at **91.43**.
- **Loop:** 97.70 → 63.20 (16 bars).
- **Idea:** the part after 1:00 (especially the 91.43 drop) would suit the **final winner / glasses** moment. Currently that moment uses the stock winner sting.

### How the game uses these numbers
- `app/utils/missions.ts`: mission intro cues on the bed clock.
- `REVEAL_BEDS` in `app/pages/index.vue`: start points, reveal cues and loops.
- `ROUND_BEDS` in `app/pages/index.vue`: loops and `wheelEntryAt`.
- `attachPreciseLoop`: loops land within ~5 ms.

### Re-measuring a new track
Scripts are in `scripts/music/analysis/`. Run them with `python3 -I`; they need numpy and ffmpeg.

- `sections.py FILE`: where the arrangement changes (entries, breakdowns).
- `hits.py FILE from to`: exact hit times in a window.
- `tempo.py FILE from to`: BPM and beat phase.
- `loopfind.py FILE e1 e2 f1 f2`: seamless loop points (the 4 s after each point sound alike).
- `envelope.py FILE [step]`: coarse loudness over time.

## Done recently
- Round 2 intro: Ворона drops in on a rope at the top right (`public/video/crow-rope-in|loop.webm|.mov`, green screen keyed with `scripts/video/keygreen.py`; originals in `admin/library/video/`). The descent starts at 12.9 s on the music, so she drops in on the narrator's pause and is hanging still by «шпионы»; then the swing loops until the iris closes. To key a new green-screen clip: `python3 -I scripts/video/keygreen.py IN.mp4 public/video/NAME [--from S]` → `NAME.webm` (VP9 + alpha, Chrome/Edge/Firefox) and `NAME.mov` (HEVC + alpha, Safari).
- Rounds 2–3: the narrator reacts to how the room did, 1.1 s after the stamp / vault-open hit (`app/utils/revealReactions.ts`, lines in `scripts/voice/lines-reactions-r23.json`, 11 slots × 2 takes). It replaces the generic post-list reaction for that question. Round 1 keeps the generic one.
- Round 1: as each row files into the list, the player's avatar arcs off the pie rim into it (`flyToRow` in `HostRoundResults.vue`).

## Ideas / later
- Ending: score the glasses gift with the Grand Reveal tail (see above), or a dedicated Suno sting.
- Tint the topic wheel per round (round 2 warm noir, round 3 steel/gold).
- The winner's phone could show «Ворона отдала тебе свои очки!».
