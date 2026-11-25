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
import { readFileSync } from 'node:fs';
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

let ok = 0;
const failed = [];
// Sequential on purpose: synthesize clears the slot's inbox, so a slot can hold one pending take at a time.
for (const j of jobs) {
  const label = `${j.slot} ${j.n}/${j.of}`;
  try {
    const take = await post('/api/studio/synthesize', { slot: j.slot, text: j.text });
    await post('/api/studio/save', { slot: j.slot, takeId: take.takeId });
    ok += 1;
    console.log(`✓ ${label} (${(take.durationMs / 1000).toFixed(1)}s)`);
  } catch (err) {
    failed.push(label);
    console.error(`✗ ${label}: ${err.message}`);
    if (/API-ключ|API key|quota|credits|ECONNREFUSED|fetch failed/i.test(err.message)) {
      console.error('Stopping: this error will repeat for every line.');
      break;
    }
  }
}

console.log(`\nDone: ${ok}/${jobs.length} saved.${failed.length ? ` Failed: ${failed.join(', ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
