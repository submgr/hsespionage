#!/usr/bin/env node
/**
 * Generate round music beds with ElevenLabs Music (text → instrumental track).
 *
 * Prompts live in scripts/music/prompts.json. For every key:
 *   ElevenLabs /v1/music → admin/library/music/raw/<key>.mp3            (untouched original)
 *   ffmpeg loudnorm to -14 LUFS, 44.1 kHz stereo → public/audio/music/<key>.mp3
 *
 * Uses ELEVENLABS_API_KEY from the environment or .env (same key as the voice studio).
 *
 * Usage:
 *   node scripts/music/generate.mjs --dry                     # list what would be generated
 *   node scripts/music/generate.mjs                           # generate keys that have no file yet
 *   node scripts/music/generate.mjs --key mission-r2 --force  # regenerate one key (repeatable)
 *   node scripts/music/generate.mjs --renorm                  # re-run ffmpeg on the saved raws only
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const rawDir = join(root, 'admin', 'library', 'music', 'raw');
const outDir = join(root, 'public', 'audio', 'music');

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

if (dry) {
  for (const [key, p] of jobs) console.log(`  ${key.padEnd(14)} ${p.seconds}s  ${p.prompt}`);
  process.exit(0);
}

mkdirSync(rawDir, { recursive: true });
mkdirSync(outDir, { recursive: true });

const normalize = (key) => {
  const raw = join(rawDir, `${key}.mp3`);
  const out = join(outDir, `${key}.mp3`);
  const res = spawnSync('ffmpeg', ['-hide_banner', '-y', '-i', raw, '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11', '-ar', '44100', '-ac', '2', '-b:a', '192k', out], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`ffmpeg failed: ${res.stderr.trim().split('\n').slice(-2).join(' ')}`);
  const dur = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { encoding: 'utf8' });
  return Number(dur.stdout.trim()).toFixed(1);
};

const apiKey = readEnv('ELEVENLABS_API_KEY');
if (!renormOnly && !apiKey) {
  console.error('ELEVENLABS_API_KEY not found in env or .env');
  process.exit(1);
}

let failed = 0;
for (const [key, p] of jobs) {
  try {
    if (!renormOnly) {
      const res = await fetch('https://api.elevenlabs.io/v1/music', {
        method: 'POST',
        headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
        body: JSON.stringify({ prompt: p.prompt, music_length_ms: Math.round(p.seconds * 1000), force_instrumental: true }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
      }
      writeFileSync(join(rawDir, `${key}.mp3`), Buffer.from(await res.arrayBuffer()));
    }
    console.log(`✓ ${key} (${normalize(key)}s)`);
  } catch (err) {
    failed += 1;
    console.error(`✗ ${key}: ${err.message}`);
  }
}
process.exit(failed ? 1 : 0);
