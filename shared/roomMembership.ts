/**
 * Room codes, nicknames, and "who is actually here" rules shared by the
 * socket server and the host/player screens.
 */

/** One room stops here. The host TV and the /simulate loader both use this ceiling. */
export const MAX_PLAYERS = 100;

export const MAX_PLAYER_NAME_LENGTH = 16;

export const ROOM_CODE_LENGTH = 4;

/**
 * How long a lobby seat survives a dropped socket. A phone refresh reconnects
 * inside this window; after it the card leaves so the host is not stuck with a ghost.
 */
export const LOBBY_DROP_GRACE_MS = 20_000;

/** No 0/O or 1/I/L — those get misread off a TV. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const CONFUSABLE_GROUPS = ['0OQ', '1IL', '8B', '5S', '2Z'] as const;

export type JoinFailureReason =
  | 'not_found'
  | 'full'
  | 'name_taken'
  | 'started'
  | 'bad_name'
  | 'bad_code';

export function joinFailureMessage(reason: JoinFailureReason): string {
  switch (reason) {
    case 'not_found':
      return 'Комната не найдена';
    case 'full':
      return `Комната заполнена (${MAX_PLAYERS} игроков)`;
    case 'name_taken':
      return 'Это имя уже в игре. Выбери другое или нажми «Переподключиться»';
    case 'started':
      return 'Игра уже началась. Войти снова можно только со своим именем';
    case 'bad_name':
      return 'Введите имя: хотя бы одна буква или цифра';
    case 'bad_code':
      return 'Введите код комнаты';
  }
}

export function normalizeRoomCodeInput(raw: unknown): string {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

/** Typed code first, then lookalike swaps (8/B, 0/O, …), capped so a long string cannot explode. */
export function confusableRoomCodes(raw: unknown, limit = 48): string[] {
  const code = normalizeRoomCodeInput(raw);
  if (!code) return [];
  const options = [...code].map((ch) => {
    const group = CONFUSABLE_GROUPS.find((entry) => entry.includes(ch));
    return group ? [...new Set([ch, ...group])] : [ch];
  });
  const out: string[] = [];
  const walk = (index: number, acc: string) => {
    if (out.length >= limit) return;
    if (index === options.length) {
      out.push(acc);
      return;
    }
    for (const ch of options[index]!) {
      walk(index + 1, acc + ch);
      if (out.length >= limit) return;
    }
  };
  walk(0, '');
  return out;
}

/** Exact room wins. A mistyped lookalike matches only when exactly one live room fits. */
export function resolveRoomCode(raw: unknown, exists: (code: string) => boolean): string | null {
  const normalized = normalizeRoomCodeInput(raw);
  if (normalized.length < 3) return null;
  if (exists(normalized)) return normalized;
  const hits = confusableRoomCodes(normalized).filter((code) => code !== normalized && exists(code));
  return hits.length === 1 ? hits[0]! : null;
}

export function normalizePlayerName(raw: unknown): string | null {
  const name = String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_PLAYER_NAME_LENGTH);
  if (!name) return null;
  if (!/[\p{L}\p{N}]/u.test(name)) return null;
  return name;
}

export function samePlayerName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function isPlayerConnected(player: { connected?: boolean }): boolean {
  return player.connected !== false;
}

export function everyoneConnectedHasAnswered(
  players: { id: string; connected?: boolean }[],
  answers: Record<string, unknown>,
): boolean {
  const active = players.filter(isPlayerConnected);
  if (active.length === 0) return false;
  return active.every((player) => answers[player.id] !== undefined);
}
