/**
 * End-to-end check over real Socket.IO: one host + N phones play a full match
 * (4 slider → 2 «Двойной агент» → 1 «Шифр сейфа» → survey → GAME_OVER) against a running server.
 *
 *   RESEARCH_PASSWORD=… node scripts/e2e/play-match.mjs --url http://localhost:3000 \
 *       --dataset A --out docs/prototype/tests/evidence/run-A.json
 *
 * Data sets (different preset, condition, roster and answers):
 *   A — preset sci-belonging, condition treatment, 2 players
 *   B — preset control-trivia, condition control, 3 players
 *
 * Edge checks on the first question (risk T1 — client state vs. authoritative server):
 *   E1 a repeated answer replaces the first one; the room still holds one answer per player;
 *   E2 an answer sent after the reveal is ignored;
 *   E3 a phone that drops and reconnects by name gets the current snapshot back (same scene, same score);
 *   E4 create-game with a wrong password is refused;
 *   E5 create-game on an unknown question pack is refused (pack check, US-02).
 * The script exits 1 if any check fails. Rooms are tagged groupName "E2E-TEST".
 *
 *   --quick    stop after the edge checks on question 1 (the match never reaches GAME_OVER,
 *              so nothing is exported — safe against the production stand)
 *   --extra N  add N more phones with generated answers (load: --extra 40 → 42 phones)
 */
import { io } from 'socket.io-client';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const URL = arg('url', 'http://localhost:3000');
const DATASET = arg('dataset', 'A');
const OUT = arg('out', null);
const PASSWORD = process.env.RESEARCH_PASSWORD;
if (!PASSWORD) { console.error('RESEARCH_PASSWORD is not set'); process.exit(2); }

const DATASETS = {
  A: {
    preset: 'sci-belonging', condition: 'treatment',
    players: ['Аня', 'Борис'],
    slider: [35, 62], pick: ['A', 'B'], order: [[0, 1, 2], [2, 1, 0]],
  },
  B: {
    preset: 'control-trivia', condition: 'control',
    players: ['Вика', 'Гоша', 'Дина'],
    slider: [10, 50, 90], pick: ['B', 'B', 'A'], order: [[1, 0, 2], [0, 2, 1], [2, 0, 1]],
  },
};
const QUICK = process.argv.includes('--quick');
const EXTRA = Number(arg('extra', 0));
const ds = DATASETS[DATASET];
if (!ds) { console.error(`unknown dataset ${DATASET}`); process.exit(2); }
// --extra N: more phones with generated answers (load runs).
for (let i = 0; i < EXTRA; i += 1) {
  ds.players.push(`Агент ${i + 1}`);
  ds.slider.push((i * 37) % 100);
  ds.pick.push(i % 3 ? 'A' : 'B');
  ds.order.push([[0, 1, 2], [1, 2, 0], [2, 0, 1]][i % 3]);
}

const results = [];
const check = (id, ok, detail) => {
  results.push({ id, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} — ${detail}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const connect = () => new Promise((resolve, reject) => {
  const s = io(URL, { path: '/socket.io/', transports: ['websocket'], forceNew: true, reconnection: false });
  s.once('connect', () => resolve(s));
  s.once('connect_error', reject);
});
const once = (s, ev, ms = 5000) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`timeout waiting for ${ev}`)), ms);
  s.once(ev, (v) => { clearTimeout(t); resolve(v); });
});
const pct = (xs, p) => {
  if (!xs.length) return null;
  const a = [...xs].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.ceil((p / 100) * a.length) - 1)];
};

const t0 = Date.now();

// E4 — wrong password
{
  const s = await connect();
  s.emit('create-game', { password: 'wrong-password', preset: ds.preset, condition: ds.condition });
  const err = await once(s, 'error').catch(() => null);
  check('E4', typeof err === 'string' && /пароль/i.test(err), `wrong password refused: ${err}`);
  s.disconnect();
}

// E5 — unknown pack is refused before a room exists (US-02)
{
  const s = await connect();
  s.emit('create-game', { password: PASSWORD, preset: 'no-such-pack', condition: ds.condition });
  const err = await once(s, 'error').catch(() => null);
  check('E5', typeof err === 'string' && /не найден/.test(err), `unknown pack refused: ${err}`);
  s.disconnect();
}

// Host creates the room
const host = await connect();
let game = null;
host.on('update-game', (g) => { game = g; });
const createdAt = Date.now();
host.emit('create-game', {
  password: PASSWORD, preset: ds.preset, condition: ds.condition,
  groupName: 'E2E-TEST', facilitator: 'e2e script',
});
game = await once(host, 'update-game');
const room = game.roomCode;
const createMs = Date.now() - createdAt;
check('M-room', /^[A-Z0-9]{4}$/.test(room) && game.status === 'LOBBY', `room ${room} created in ${createMs} ms, status ${game.status}`);

// Phones join
const phones = [];
const joinMs = [];
for (const [i, name] of ds.players.entries()) {
  const s = await connect();
  const started = Date.now();
  s.emit('join-game', { roomCode: room, name, avatar: `e2e-${i}` });
  await once(s, 'host-mode');
  joinMs.push(Date.now() - started);
  phones.push({ s, name, idx: i });
}
await sleep(600); // lobby broadcast is debounced
check('M-join', game.players.length === ds.players.length,
  `${game.players.length}/${ds.players.length} players in lobby, join ack ${Math.max(...joinMs)} ms max`);

// Latency probe: submit-guess → the host sees the answer in update-game
const answerLatency = [];
const waitHostSees = (id, started) => new Promise((resolve) => {
  const onUpd = (g) => {
    if (g.answers && g.answers[id] !== undefined) {
      host.off('update-game', onUpd);
      answerLatency.push(Date.now() - started);
      resolve(g);
    }
  };
  host.on('update-game', onUpd);
});

const guessFor = (g, i) => {
  if (g.currentRoundType === 'higher_lower') return ds.pick[i];
  if (g.currentRoundType === 'ordering') return ds.order[i];
  return ds.slider[i] + g.currentQuestionInRound;
};

const done = new Set();
const firstTime = (key) => (done.has(key) ? false : (done.add(key), true));
let edgeDone = false;
let finished = false;
let questionsPlayed = 0;

async function runEdgeChecks() {
  // E1 — repeated answer: still one answer per player, the last one wins
  const p = phones[0];
  const id = p.s.id;
  const firstAnswers = Object.keys(game.answers).length;
  p.s.emit('submit-guess', { roomCode: room, guess: 77 });
  await sleep(300);
  check('E1', game.answers[id] === 77 && Object.keys(game.answers).length === firstAnswers,
    `repeat answer → answers=${Object.keys(game.answers).length} (players ${ds.players.length}), stored ${game.answers[id]}`);

  // reveal
  host.emit('reveal-round', room);
  await sleep(400);
  const revealed = game.status;

  // E2 — late answer after the reveal
  const before = JSON.stringify(game.answers);
  p.s.emit('submit-guess', { roomCode: room, guess: 5 });
  await sleep(300);
  check('E2', revealed === 'ROUND_RESULTS' && JSON.stringify(game.answers) === before,
    `answer after reveal ignored (status ${game.status})`);

  // E3 — drop + reconnect by name
  const q = phones[phones.length - 1];
  const scoreBefore = game.players.find((x) => x.name === q.name)?.score;
  q.s.disconnect();
  await sleep(300);
  const droppedFlag = game.players.find((x) => x.name === q.name)?.connected;
  const ns = await connect();
  const started = Date.now();
  ns.emit('reconnect-player', { roomCode: room, playerName: q.name });
  const res = await once(ns, 'reconnect-success').catch(() => null);
  const rMs = Date.now() - started;
  q.s = ns;
  attachPhone(q);
  const me = res?.player;
  check('E3', !!res && res.game.status === 'ROUND_RESULTS' && res.game.roomCode === room
    && me?.score === scoreBefore && me?.id === ns.id,
    `dropped (connected=${droppedFlag}) → reconnect-success in ${rMs} ms, scene ${res?.game?.status}, score ${me?.score} (was ${scoreBefore})`);
  edgeDone = true;
}

function attachPhone(p) {
  p.s.on('update-game', (g) => {
    if (g.status === 'SURVEY' && firstTime(`survey:${p.name}`)) {
      p.s.emit('submit-survey', { roomCode: room, survey: { duration_ms: 1000, intent_to_apply: 5 + p.idx } });
    }
  });
}
phones.forEach(attachPhone);

async function step() {
  const g = game;
  const key = `${g.currentRound}:${g.currentQuestionInRound}`;
  if (g.status === 'ROUND_INTRO' && firstTime(`intro:${g.currentRound}`)) {
    host.emit('start-round-questions', room);
  } else if (g.status === 'PLAYING' && !g.questionReady && firstTime(`live:${key}`)) {
    host.emit('question-live', room);
  } else if (g.status === 'PLAYING' && g.questionReady && firstTime(`answer:${key}`)) {
    questionsPlayed += 1;
    for (const p of phones) {
      const started = Date.now();
      const seen = waitHostSees(p.s.id, started);
      p.s.emit('submit-guess', { roomCode: room, guess: guessFor(g, p.idx) });
      await seen;
    }
    if (!edgeDone) {
      await runEdgeChecks();
      if (QUICK) finished = true;
    } else host.emit('reveal-round', room);
  } else if (g.status === 'ROUND_RESULTS' && firstTime(`next:${key}`)) {
    await sleep(100);
    host.emit('next-question', room);
  } else if (g.status === 'ROUND_LEADERBOARD' && firstTime(`board:${g.currentRound}`)) {
    host.emit('advance-round-leaderboard', room);
  } else if (g.status === 'SURVEY') {
    const ready = Object.keys(g.surveyReady || {}).length;
    if (ready >= phones.length && firstTime('finish')) host.emit('finish-survey-and-show-results', room);
  } else if (g.status === 'GAME_OVER') {
    finished = true;
  }
}

host.emit('start-game', room);
const deadline = Date.now() + 60000;
let lastSeen = null;
while (!finished && Date.now() < deadline) {
  if (game !== lastSeen) { lastSeen = game; await step(); }
  await sleep(50);
}
if (QUICK) {
  check('M-quick', finished && questionsPlayed === 1, `stopped after question 1 at ${game.status} (no export)`);
} else {
check('M-match', finished && questionsPlayed === 7,
  `match reached ${game.status} after ${questionsPlayed} questions`);
const board = [...game.players].sort((a, b) => b.score - a.score).map((p) => `${p.name}:${p.score}`);
check('M-board', game.players.every((p) => Number.isFinite(p.score)) && game.players.some((p) => p.score > 0),
  `final board ${board.join(', ')}`);

// Results are written locally (data/sessions) and to S3 when credentials are set
await sleep(800);
const dir = path.resolve('data/sessions');
const file = fs.existsSync(dir) ? fs.readdirSync(dir).find((f) => f.includes(`_${room}_`)) : null;
let savedLines = 0;
let anonymized = false;
let tagged = false;
if (file) {
  const lines = fs.readFileSync(path.join(dir, file), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  savedLines = lines.length;
  const start = lines.find((l) => l.type === 'session_start');
  tagged = start?.group_name === 'E2E-TEST';
  anonymized = !!start && start.players.every((p) => /^Anon_\d+$/.test(p.name))
    && !ds.players.some((n) => JSON.stringify(lines).includes(n));
}
check('M-save', !!file && savedLines > 0 && anonymized && tagged,
  file ? `session log ${file}: ${savedLines} records, names anonymized=${anonymized}, group=E2E-TEST ${tagged}` : 'no session log found (server not local?)');
var sessionFile = file;
}

const report = {
  dataset: DATASET,
  url: URL,
  room,
  preset: ds.preset,
  condition: ds.condition,
  players: ds.players.length,
  finished_at: new Date().toISOString(),
  duration_ms: Date.now() - t0,
  latency_ms: {
    create_room: createMs,
    join_max: Math.max(...joinMs),
    answer_to_host_p50: pct(answerLatency, 50),
    answer_to_host_p95: pct(answerLatency, 95),
    answer_samples: answerLatency.length,
  },
  session_file: typeof sessionFile === 'string' ? sessionFile : null,
  checks: results,
  status: results.every((r) => r.ok) ? 'pass' : 'fail',
};
console.log(JSON.stringify(report.latency_ms));
console.log(`STATUS ${report.status}`);
if (OUT) {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n');
}
host.disconnect();
phones.forEach((p) => p.s.disconnect());
process.exit(report.status === 'pass' ? 0 : 1);
