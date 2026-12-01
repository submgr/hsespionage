#!/usr/bin/env node
/**
 * Generate the game's sound effects with ElevenLabs Sound Effects (text → sound).
 *
 * Prompts live in scripts/sfx/prompts.json. For every key:
 *   ElevenLabs /v1/sound-generation → admin/library/sfx/raw/<key>.mp3   (untouched original)
 *   ffmpeg: trim silence, 15ms fade-out, peak-normalize to -1 dBFS → public/audio/sfx/el/<key>.mp3
 * app/utils/soundSynthesizer.ts plays public/audio/sfx/el/<key>.mp3 when it exists and falls
 * back to the procedural synth otherwise, so keys can be (re)generated one at a time.
 *
 * Uses ELEVENLABS_API_KEY from the environment or .env (same key as the voice studio).
 *
 * Usage:
 *   node scripts/sfx/generate.mjs --dry                 # list what would be generated
 *   node scripts/sfx/generate.mjs                       # generate keys that have no file yet
 *   node scripts/sfx/generate.mjs --key whoosh --force  # regenerate one key (repeatable)
 *   node scripts/sfx/generate.mjs --renorm              # re-run ffmpeg on the saved raws only
 *
 * Note: Node's fetch ignores HTTP(S)_PROXY. If ElevenLabs is only reachable through a VPN in
 * proxy mode, run with NODE_USE_ENV_PROXY=1 (Node 24+) or use the VPN's TUN mode.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const rawDir = join(root, 'admin', 'library', 'sfx', 'raw');
const outDir = join(root, 'public', 'audio', 'sfx', 'el');

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const values = (name) => args.flatMap((a, i) => (a === name && args[i + 1] ? [args[i + 1]] : []));
const onlyKeys = values('--key');
const dry = flag('--dry');
const force = flag('--force');
const renormOnly = flag('--renorm');

const readEnv = (key) => {
  if (process.env[key]) return process.env[key];
  try {
    const line = readFileSync(join(root, '.env'), 'utf8').split('\n').find((l) => l.startsWith(`${key}=`));
    return line ? line.slice(key.length + 1).trim().replace(/^["']|["']$/g, '') : '';
  } catch {
    return '';
  }
};

const prompts = JSON.parse(readFileSync(join(here, 'prompts.json'), 'utf8'));
const jobs = Object.entries(prompts)
  .filter(([key]) => !key.startsWith('_'))
  .filter(([key]) => !onlyKeys.length || onlyKeys.includes(key))
  .filter(([key]) => force || renormOnly || !existsSync(join(outDir, `${key}.mp3`)));

const unknown = onlyKeys.filter((k) => !(k in prompts));
if (unknown.length) {
  console.error(`Unknown key(s): ${unknown.join(', ')}`);
  process.exit(1);
}

console.log(`${jobs.length} sound(s) to ${renormOnly ? 're-normalize' : 'generate'}`);
if (dry) {
  for (const [key, p] of jobs) console.log(`  ${key.padEnd(20)} ${String(p.duration ?? 'auto').padEnd(5)} ${p.text}`);
  process.exit(0);
}
if (!jobs.length) process.exit(0);

mkdirSync(rawDir, { recursive: true });
mkdirSync(outDir, { recursive: true });

const apiKey = readEnv('ELEVENLABS_API_KEY');
if (!renormOnly && !apiKey) {
  console.error('ELEVENLABS_API_KEY is missing (env or .env).');
  process.exit(1);
}

const ffmpeg = (ffArgs) => spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...ffArgs], { encoding: 'utf8' });

/** Trim leading/trailing silence, tiny fade-out, peak-normalize to -1 dBFS. */
const normalize = (raw, out) => {
  const trim = 'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.005,'
    + 'areverse,silenceremove=start_periods=1:start_threshold=-55dB:start_silence=0.02,'
    + 'afade=t=in:d=0.015,areverse';
  const probe = ffmpeg(['-i', raw, '-af', `${trim},volumedetect`, '-f', 'null', '-']);
  const max = Number((probe.stderr.match(/max_volume:\s*(-?[\d.]+) dB/) || [])[1]);
  const gain = Number.isFinite(max) ? -1 - max : 0;
  const res = ffmpeg(['-y', '-i', raw, '-af', `${trim},volume=${gain.toFixed(2)}dB`,
    '-c:a', 'libmp3lame', '-b:a', '160k', '-ar', '44100', '-ac', '2', out]);
  if (res.status !== 0) throw new Error(`ffmpeg failed: ${res.stderr.slice(-400)}`);
  const dur = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { encoding: 'utf8' });
  return { gain, seconds: Number(dur.stdout.trim()) };
};

const generate = async (p) => {
  const body = {
    text: p.text,
    model_id: 'eleven_text_to_sound_v2',
    prompt_influence: typeof p.influence === 'number' ? p.influence : 0.5,
  };
  if (typeof p.duration === 'number') body.duration_seconds = Math.min(30, Math.max(0.5, p.duration));
  const res = await fetch('https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128', {
    method: 'POST',
    headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = '';
    try { detail = JSON.stringify(await res.json()); } catch { /* ignore */ }
    throw new Error(`ElevenLabs ${res.status} ${res.statusText} ${detail}`.trim());
  }
  return Buffer.from(await res.arrayBuffer());
};

let failed = 0;
for (const [key, p] of jobs) {
  const raw = join(rawDir, `${key}.mp3`);
  const out = join(outDir, `${key}.mp3`);
  try {
    if (!renormOnly) {
      writeFileSync(raw, await generate(p));
    } else if (!existsSync(raw)) {
      console.log(`  skip ${key}: no raw file`);
      continue;
    }
    const { gain, seconds } = normalize(raw, out);
    console.log(`  ok   ${key.padEnd(20)} ${seconds.toFixed(2)}s  gain ${gain >= 0 ? '+' : ''}${gain.toFixed(1)} dB`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL ${key}: ${err instanceof Error ? err.message : err}`);
  }
}
if (failed) process.exit(1);
