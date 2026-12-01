// Run with: ./node_modules/.bin/vite-node scripts/check-room-membership.ts
import assert from 'node:assert/strict';
import {
  MAX_PLAYERS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  confusableRoomCodes,
  everyoneConnectedHasAnswered,
  joinFailureMessage,
  normalizePlayerName,
  normalizeRoomCodeInput,
  resolveRoomCode,
} from '../shared/roomMembership.ts';
import { GameManager } from '../server/utils/gameState.ts';

assert.equal(ROOM_CODE_ALPHABET.length > 20, true);
assert.equal(/[0O1IL]/.test(ROOM_CODE_ALPHABET), false);
assert.equal(ROOM_CODE_LENGTH, 4);
assert.equal(MAX_PLAYERS >= 8, true);

assert.equal(normalizeRoomCodeInput(' ab-12 '), 'AB12');
assert.equal(normalizePlayerName('  аня   петрова  '), 'аня петрова');
assert.equal(normalizePlayerName('   '), null);
assert.equal(normalizePlayerName('***'), null);
assert.equal(normalizePlayerName('И'.repeat(40))?.length, 16);

const rooms = new Set(['AB8D']);
assert.equal(resolveRoomCode('AB8D', (code) => rooms.has(code)), 'AB8D');
assert.equal(resolveRoomCode('abbd', (code) => rooms.has(code)), 'AB8D');
rooms.add('ABBD');
assert.equal(resolveRoomCode('AB8D', (code) => rooms.has(code)), 'AB8D');
assert.equal(resolveRoomCode('A88D', (code) => rooms.has(code)), null);

assert.equal(everyoneConnectedHasAnswered(
  [{ id: 'a', connected: true }, { id: 'b', connected: false }],
  { a: 10 },
), true);
assert.equal(everyoneConnectedHasAnswered(
  [{ id: 'a', connected: true }, { id: 'b', connected: true }],
  { a: 10 },
), false);
assert.equal(everyoneConnectedHasAnswered([{ id: 'a', connected: false }], {}), false);

assert.match(joinFailureMessage('full'), /100/);
assert.ok(confusableRoomCodes('AB').includes('A8'));

const games = new GameManager();
const code = games.createGame('host-1');
assert.equal(code.length, 4);
assert.equal(games.findRoomCode(code.toLowerCase()), code);
assert.equal(/[0O1IL]/.test(code), false);

const join = (id: string, name: string) => games.joinGame(code, {
  id,
  name,
  isHost: false,
  score: 0,
  avatar: 'default',
});

assert.equal(join('p1', '  Аня  ').ok, true);
assert.equal(games.getGame(code)?.players[0]?.name, 'Аня');
assert.equal(join('p2', 'аня').ok, false);
const taken = join('p2', 'аня');
assert.equal(taken.ok, false);
if (!taken.ok) assert.equal(taken.reason, 'name_taken');

const marked = games.markSocketDisconnected('p1');
assert.equal(marked?.lobbyDrop, true);
assert.equal(games.getGame(code)?.players[0]?.connected, false);
const reclaimed = join('p1b', 'Аня');
assert.equal(reclaimed.ok, true);
if (reclaimed.ok) assert.equal(reclaimed.previousSocketId, 'p1');
assert.equal(games.getGame(code)?.players.length, 1);
assert.equal(games.getGame(code)?.players[0]?.id, 'p1b');

const room = games.getGame(code)!;
room.answers.p1b = 40;
room.previousScores.p1b = 10;
room.answerTimestamps.p1b = 5;
const reconnected = games.reconnectPlayer(code, 'аня', 'p1c');
assert.ok(reconnected);
assert.equal(reconnected?.previousSocketId, 'p1b');
assert.equal(room.answers.p1c, 40);
assert.equal(room.previousScores.p1c, 10);
assert.equal(room.answerTimestamps.p1c, 5);
assert.equal(room.answers.p1b, undefined);

assert.equal(games.kickPlayer(code, 'stranger', 'p1c'), null);
assert.ok(games.kickPlayer(code, 'host-1', 'p1c'));
assert.equal(games.getGame(code)?.players.length, 0);
assert.equal(games.startGame(code), null);

for (let i = 0; i < MAX_PLAYERS; i += 1) {
  const result = join(`seat-${i}`, `Игрок ${i}`);
  assert.equal(result.ok, true, `seat ${i}`);
}
const overflow = join('overflow', 'Лишний');
assert.equal(overflow.ok, false);
if (!overflow.ok) assert.equal(overflow.reason, 'full');

const liveCode = games.createGame('host-2');
assert.equal(games.joinGame(liveCode, {
  id: 'solo',
  name: 'Боря',
  isHost: false,
  score: 0,
  avatar: 'default',
}).ok, true);
const started = games.startGame(liveCode);
assert.ok(started);
const late = games.joinGame(liveCode, {
  id: 'late',
  name: 'Вера',
  isHost: false,
  score: 0,
  avatar: 'default',
});
assert.equal(late.ok, false);
if (!late.ok) assert.equal(late.reason, 'started');
games.markSocketDisconnected('solo');
assert.equal(games.allPlayersGuessed(liveCode), false);
games.getGame(liveCode)!.players.push({
  id: 'still',
  name: 'Глеб',
  isHost: false,
  score: 0,
  avatar: 'default',
  connected: true,
});
games.getGame(liveCode)!.answers.still = 12;
assert.equal(games.allPlayersGuessed(liveCode), true);

const typed = code.replace(/8/g, 'B').replace(/B/g, '8');
if (typed !== code && !games.getGame(typed)) {
  assert.equal(games.findRoomCode(typed), code);
}

console.log('room membership checks passed');
