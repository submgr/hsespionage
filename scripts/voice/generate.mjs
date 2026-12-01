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
  .flatMap(([slot, lines]) => lines.map((text, i) => ({ slot, text, n: i + 1, of: lines.length })));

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

/** Stretch the given gaps to PAD_PAUSE_S by inserting silence in their middle; rewrites the file in place. */
const padPauses = (file, list) => {
  const cuts = list.filter((g) => g.dur < PAD_PAUSE_S).sort((a, b) => a.start - b.start);
  if (!cuts.length) return;
  const chain = [];
  const inputs = [];
  let from = 0;
  cuts.forEach((g, i) => {
    const mid = ((g.start + g.end) / 2).toFixed(3);
    chain.push(`[0:a]atrim=start=${from}:end=${mid},asetpts=PTS-STARTPTS[a${i}]`);
    chain.push(`anullsrc=r=44100:cl=mono,atrim=duration=${(PAD_PAUSE_S - g.dur).toFixed(3)}[s${i}]`);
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
