# Google Veo — раунд 2 «Очная ставка» (столовая)

Режим: **Frames to Video** (первый + последний кадр), 16:9, 1080p, 8 с.
Кадры: B = `r2-canteen-loop-v4b.png` (лицом к лицу), A = `r2-canteen-loop-v6a.png` (три четверти, фон под вопросами).

Порядок:
1. Клип 1 → вырезать последний кадр (я сделаю: `ffmpeg -sseof -0.05 -i clip1.mp4 -frames:v 1 clip1-last.png`).
2. Клип 2: первый кадр = последний кадр клипа 1, последний = A.
3. Петля: первый = последний = A.
Готовые mp4 кладите в `TEMP_FILES/gen/` — склею, обрежу, проверю стыки и петлю.

---

## Клип 1 — «Очная ставка» (первый кадр: B, последний кадр — не задавать)

```
Stylized 3D animated film, bright warm university canteen in the evening: white ceiling with curved ring LED lights, round white columns, white tables, light-wood chairs, TV menu screens over the serving line, plants in wooden planters. A few university students eat at distant tables, softly out of focus, staying seated.

A plump grey crow mascot in pink sunglasses and a beige spy trench coat sits in a lime-green armchair at a white canteen table, facing the camera across a metal tray with a glass of tea and a golden pirozhok. The camera is the person sitting opposite her: this is an interrogation, face to face.

0–2 s: she reads the newspaper, then slowly lowers it and side-eyes the camera over the top, suspicious.
2–4 s: she folds the newspaper, puts it down, leans forward on the table toward the camera and stares straight into the lens.
4–6 s: with one wing she slowly slides the tray with the pirozhok toward the camera, as if to say "talk".
6–8 s: she pulls her pink sunglasses down her beak with a wingtip, raises one eyebrow and holds the stare.

Static camera at seated eye level, slight slow push-in. Expressive, comedic, character animation in the style of a modern animated feature. Audio: quiet canteen ambience, distant cutlery clinks, newspaper rustle, tray sliding on the table. No speech, no music.
```

Negative prompt:
```
text, subtitles, captions, logos, watermark, people walking through the frame, extra wings, extra limbs, deformed beak, camera shake, cuts, scene change, speech, music
```

---

## Клип 2 — откидывается в кресло (первый кадр: последний кадр клипа 1, последний кадр: A)

```
Same stylized 3D animated scene, same canteen, same crow, same table, tray, tea and pirozhok.

The crow pushes her pink sunglasses back up her beak with a satisfied smirk, leans back into her lime-green armchair, picks the newspaper back up and raises it, peeking over it at the students in the background.
Meanwhile the camera smoothly arcs to the left and pulls back a little, ending in a three-quarter view from the front-left with the crow in the right half of the frame and the canteen stretching into depth on the left.

One continuous smooth camera move, no cuts. Background students stay seated and calm, softly out of focus. Audio: canteen ambience, armchair creak, newspaper rustle. No speech, no music.
```

Negative prompt: как у клипа 1.

---

## Петля под вопросами (первый кадр: A, последний кадр: A)

```
Same stylized 3D animated scene. Seamless loop: the last frame is identical to the first.

The crow sits in her lime-green armchair holding the newspaper, peeking over it. She slowly lowers the newspaper a little, her eyes behind the pink sunglasses dart from one student to another, she gives a tiny sly smirk, then slowly raises the newspaper back to exactly the starting position. Gentle breathing, a small head tilt.

Locked-off static camera, no camera movement at all. Background students stay seated, minimal motion, softly out of focus; nobody walks or enters the frame. Calm, subtle, ambient motion only. Audio: none needed (quiet room tone).
```

Negative prompt:
```
camera movement, zoom, pan, cuts, people walking, people entering or leaving, text, subtitles, logos, watermark, extra limbs, deformed beak, speech, music
```
