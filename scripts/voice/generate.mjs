#!/usr/bin/env node
/**
 * Batch-generate narrator lines through the local voice studio API.
 *
 * For every line: POST /api/studio/synthesize (ElevenLabs → slot inbox), then
 * POST /api/studio/save (inbox → active, republishes the game's voice manifest).
 * Voice / model / API key come from the server's .env, same as the /studio page.
 *
 * Usage (dev server must be running on this machine — studio API is loopback-only):
 *   node scripts/voice/generate.mjs --dry                     # list lines + character count
 *   node scripts/voice/generate.mjs                           # generate everything
 *   node scripts/voice/generate.mjs --slot reaction_miss      # one slot (repeatable)
 *   node scripts/voice/generate.mjs --base http://localhost:3001
 *
 * A line is either a string, or { "text": "...", "pauses": [0.55, 1.0] } with a target length in
 * seconds for each [pause] tag, in order. ElevenLabs' own pauses are unreliable, so for these
 * lines every [pause] is located in the audio (nearest silence to where the text puts it) and
 * stretched to its target; the report prints where each one landed so it can be checked.
 * Optional "tempo" (e.g. 1.08) speeds the finished take up without changing pitch, to fit a scene.
 *
 * Note: Node's fetch ignores HTTP(S)_PROXY. If ElevenLabs is only reachable through a
 * VPN in proxy mode, start the dev server with NODE_USE_ENV_PROXY=1 (Node 24+), or use
 * the VPN's TUN / system-wide mode.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const values = (name) => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]] : []));

const file = values('--file')[0] || join(here, 'lines-2026-11.json');
const base = (values('--base')[0] || 'http://localhost:3000').replace(/\/$/, '');
const onlySlots = values('--slot');
const dry = flag('--dry');
// Lower stability = ElevenLabs v4 plays the [emotion] tags more expressively (0.5 is the studio default).
const stability = Number(values('--stability')[0] ?? 0.35);
const MIN_PAUSE_S = 0.5; // a [pause] shorter than this sounds like no pause at all
const PAD_PAUSE_S = 0.7; // what a too-short pause is stretched to as a last resort
const ATTEMPTS = 3;

const readEnv = (key) => {
  if (process.env[key]) return process.env[key];
  try {
    const line = readFileSync(join(root, '.env'), 'utf8').split('\n').find((l) => l.startsWith(`${key}=`));
    return line ? line.slice(key.length + 1).trim() : '';
  } catch {
    return '';
  }
};
// Same fallback as server/utils/researchAuth.ts.
const password = readEnv('RESEARCH_PASSWORD') || '2147109437287';
// Sent with every request so a dev server started before .env changed still uses the current key.
const apiKey = readEnv('ELEVENLABS_API_KEY').replace(/^["']|["']$/g, '');

const all = JSON.parse(readFileSync(file, 'utf8'));
const jobs = Object.entries(all)
  .filter(([slot]) => !slot.startsWith('_'))
  .filter(([slot]) => !onlySlots.length || onlySlots.includes(slot))
  .flatMap(([slot, lines]) => lines.map((line, i) => ({
    slot,
    text: typeof line === 'string' ? line : line.text,
    targets: typeof line === 'string' ? null : (line.pauses ?? null),
    tempo: typeof line === 'string' ? 1 : Number(line.tempo ?? 1),
    n: i + 1,
    of: lines.length,
  })));

const chars = jobs.reduce((sum, j) => sum + j.text.length, 0);
console.log(`${jobs.length} lines in ${new Set(jobs.map((j) => j.slot)).size} slots, ${chars} characters`);

if (dry) {
  for (const j of jobs) console.log(`  ${j.slot} ${j.n}/${j.of}: ${j.text}`);
  process.exit(0);
}

const post = async (path, body) => {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-research-password': password },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.data?.message || data?.message || data?.statusMessage || `HTTP ${res.status}`);
  return data;
};

const inboxClean = (slot, takeId) => join(root, 'admin', 'library', 'slots', slot, 'inbox', `${takeId}.clean.mp3`);

/** The N longest interior gaps, where N = number of [pause] tags. */
const pauseGaps = (file, n) => (n ? gapsSorted(file).slice(0, n) : []);
const gapsSorted = (file) => silences(file).sort((a, b) => b.dur - a.dur);
const silences = (file) => {
  const res = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'silencedetect=noise=-35dB:d=0.15', '-f', 'null', '-'], { encoding: 'utf8' });
  const log = res.stderr || '';
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(log);
  const total = d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : Infinity;
  const out = [];
  for (const m of log.matchAll(/silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/g)) {
    const end = Number(m[1]); const dur = Number(m[2]); const start = end - dur;
    if (start > 0.05 && end < total - 0.05) out.push({ start, end, dur });
  }
  return out;
};

/** Pitch-preserving speed change (ffmpeg atempo), in place. */
const applyTempo = (file, tempo) => {
  if (!tempo || Math.abs(tempo - 1) < 0.005) return;
  const tmp = `${file}.tempo.mp3`;
  const res = spawnSync('ffmpeg', ['-hide_banner', '-y', '-i', file, '-af', `atempo=${tempo}`, '-ar', '44100', '-ac', '1', '-b:a', '128k', tmp], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`ffmpeg tempo failed: ${res.stderr.trim().split('\n').slice(-2).join(' ')}`);
  renameSync(tmp, file);
};

/**
 * Loudness of each phrase (speech between silences), from 20 ms frames above -45 dBFS.
 * Used to flag lines where a delivery tag (e.g. [whispers]) came out too quiet to hear.
 */
const QUIET_WARN_DB = 8;
const phraseLevels = (file) => {
  const res = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 's16le', '-ac', '1', '-ar', '16000', '-'], { maxBuffer: 1 << 27 });
  if (res.status !== 0 || !res.stdout?.length) return [];
  const pcm = new Int16Array(res.stdout.buffer, res.stdout.byteOffset, Math.floor(res.stdout.length / 2));
  const sr = 16000;
  const dur = pcm.length / sr;
  const gaps = silences(file).sort((a, b) => a.start - b.start);
  const spans = [];
  let from = 0;
  for (const g of gaps) {
    spans.push([from, g.start]);
    from = g.end;
  }
  spans.push([from, dur]);
  const frame = Math.round(sr * 0.02);
  return spans
    .filter(([a, b]) => b - a >= 0.25)
    .map(([a, b]) => {
      let sum = 0;
      let n = 0;
      for (let i = Math.floor(a * sr); i + frame <= Math.min(pcm.length, Math.floor(b * sr)); i += frame) {
        let e = 0;
        for (let k = i; k < i + frame; k += 1) e += pcm[k] * pcm[k];
        const rms = Math.sqrt(e / frame) / 32768;
        if (rms > 0.0056) { sum += rms * rms; n += 1; }
      }
      return { start: a, end: b, db: n ? 10 * Math.log10(sum / n) : -90 };
    });
};

const quietWarning = (file) => {
  const levels = phraseLevels(file);
  if (levels.length < 2) return '';
  const sorted = levels.map((l) => l.db).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const quiet = levels.filter((l) => l.db < median - QUIET_WARN_DB);
  return quiet.map((l) => `⚠ quiet phrase ${l.start.toFixed(2)}–${l.end.toFixed(2)}s (${(l.db - median).toFixed(1)} dB vs rest)`).join(' ');
};

const durationOf = (file) => {
  const res = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  return Number(res.stdout.trim()) || 0;
};

/**
 * Where each [pause] tag sits in the audio: the text before the tag (tags stripped) as a share of
 * all spoken text gives an expected time inside the speech span; the nearest unused interior
 * silence is taken. Returns null when a pause can't be matched (→ regenerate).
 */
const locatePauses = (file, text) => {
  const spoken = (t) => t.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim().length;
  const parts = text.split(/\[(?:long )?pause\]/);
  if (parts.length < 2) return [];
  const total = spoken(text);
  const dur = durationOf(file);
  const gaps = silences(file);
  const lead = gaps.length && gaps[0].start < 0.3 ? gaps[0].end : 0.05;
  const span = Math.max(0.5, dur - lead - 0.1);
  const used = new Set();
  const found = [];
  let before = '';
  for (let i = 0; i < parts.length - 1; i += 1) {
    before += parts[i];
    const expected = lead + span * (spoken(before) / Math.max(1, total));
    let best = -1;
    gaps.forEach((g, k) => {
      if (used.has(k)) return;
      const mid = (g.start + g.end) / 2;
      if (best < 0 || Math.abs(mid - expected) < Math.abs((gaps[best].start + gaps[best].end) / 2 - expected)) best = k;
    });
    if (best < 0) return null;
    const g = gaps[best];
    // Too far from where the text says it should be → probably a different break.
    if (Math.abs((g.start + g.end) / 2 - expected) > Math.max(0.9, dur * 0.18)) return null;
    used.add(best);
    found.push({ ...g, expected });
  }
  return found;
};

/** Stretch gaps to their target (default PAD_PAUSE_S) by inserting silence in their middle; rewrites the file. */
const padPauses = (file, list) => {
  const cuts = list
    .map((g) => ({ ...g, target: g.target ?? PAD_PAUSE_S }))
    .filter((g) => g.dur < g.target - 0.02)
    .sort((a, b) => a.start - b.start);
  if (!cuts.length) return;
  const chain = [];
  const inputs = [];
  let from = 0;
  cuts.forEach((g, i) => {
    const mid = ((g.start + g.end) / 2).toFixed(3);
    chain.push(`[0:a]atrim=start=${from}:end=${mid},asetpts=PTS-STARTPTS[a${i}]`);
    chain.push(`anullsrc=r=44100:cl=mono,atrim=duration=${(g.target - g.dur).toFixed(3)}[s${i}]`);
    inputs.push(`[a${i}]`, `[s${i}]`);
    from = mid;
  });
  chain.push(`[0:a]atrim=start=${from},asetpts=PTS-STARTPTS[tail]`);
  inputs.push('[tail]');
  chain.push(`${inputs.join('')}concat=n=${inputs.length}:v=0:a=1[out]`);
  const tmp = `${file}.pad.mp3`;
  const res = spawnSync('ffmpeg', ['-hide_banner', '-y', '-i', file, '-filter_complex', chain.join(';'), '-map', '[out]', '-ar', '44100', '-ac', '1', '-b:a', '128k', tmp], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`ffmpeg pad failed: ${res.stderr.trim().split('\n').slice(-2).join(' ')}`);
  renameSync(tmp, file);
};

let ok = 0;
let padded = 0;
const failed = [];
// Sequential on purpose: synthesize clears the slot's inbox, so a slot can hold one pending take at a time.
for (const j of jobs) {
  const label = `${j.slot} ${j.n}/${j.of}`;
  const want = (j.text.match(/\[(?:long )?pause\]/g) || []).length;
  try {
    if (j.targets) {
      // Targeted pauses: locate every [pause], stretch each to its own length, report placements.
      if (j.targets.length !== want) throw new Error(`${want} [pause] tags but ${j.targets.length} targets`);
      let take = null;
      let found = null;
      for (let attempt = 1; attempt <= ATTEMPTS && !found; attempt += 1) {
        take = await post('/api/studio/synthesize', { slot: j.slot, text: j.text, stability, ...(apiKey ? { apiKey } : {}) });
        found = locatePauses(inboxClean(j.slot, take.takeId), j.text);
        if (!found && attempt < ATTEMPTS) console.log(`  … ${label}: couldn't place every [pause], retrying`);
      }
      if (!found) throw new Error(`couldn't place every [pause] after ${ATTEMPTS} takes`);
      const file = inboxClean(j.slot, take.takeId);
      padPauses(file, found.map((g, i) => ({ ...g, target: j.targets[i] })));
      applyTempo(file, j.tempo);
      const report = found.map((g, i) => `#${i + 1} @${g.start.toFixed(2)}s (text ≈${g.expected.toFixed(2)}s) ${g.dur.toFixed(2)}→${Math.max(g.dur, j.targets[i]).toFixed(2)}s`);
      await post('/api/studio/save', { slot: j.slot, takeId: take.takeId });
      ok += 1;
      const warn = quietWarning(file);
      console.log(`✓ ${label} (${durationOf(file).toFixed(2)}s after pauses) ${report.join(' · ')}${warn ? `\n    ${warn}` : ''}`);
      continue;
    }
    let best = null;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      const take = await post('/api/studio/synthesize', { slot: j.slot, text: j.text, stability, ...(apiKey ? { apiKey } : {}) });
      const file = inboxClean(j.slot, take.takeId);
      const found = pauseGaps(file, want);
      const shortest = want ? (found.length < want ? 0 : Math.min(...found.map((g) => g.dur))) : Infinity;
      best = { take, file, found, shortest };
      if (shortest >= MIN_PAUSE_S) break;
      if (attempt < ATTEMPTS) console.log(`  … ${label}: pause ${shortest.toFixed(2)}s, retrying`);
    }
    let note = want ? `pauses ${best.found.map((g) => g.dur.toFixed(2)).join('/')}s` : 'no pauses';
    if (best.shortest < MIN_PAUSE_S && best.found.length) {
      padPauses(best.file, best.found);
      padded += 1;
      note += ` → padded to ${PAD_PAUSE_S}s`;
    }
    await post('/api/studio/save', { slot: j.slot, takeId: best.take.takeId });
    ok += 1;
    console.log(`✓ ${label} (${(best.take.durationMs / 1000).toFixed(1)}s, ${note})`);
  } catch (err) {
    failed.push(label);
    console.error(`✗ ${label}: ${err.message}`);
    if (/API-ключ|API key|quota|credits|ECONNREFUSED|fetch failed/i.test(err.message)) {
      console.error('Stopping: this error will repeat for every line.');
      break;
    }
  }
}
if (padded) console.log(`Padded pauses in ${padded} take(s).`);
console.log(`\nDone: ${ok}/${jobs.length} saved.${failed.length ? ` Failed: ${failed.join(', ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
