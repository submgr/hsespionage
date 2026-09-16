export const joinPageUrl = (origin: string, roomCode: string) => {
  const url = new URL('/', origin);
  url.searchParams.set('room', roomCode);
  return url.href;
};

export const joinHostLabel = (origin: string) => {
  try {
    const url = new URL(origin);
    return url.port ? `${url.hostname}:${url.port}` : url.hostname;
  } catch {
    return origin.replace(/^https?:\/\//, '');
  }
};

export const parseJoinScan = (text: string): { room?: string; href?: string } => {
  const raw = text.trim();
  if (!raw) return {};

  const takeRoom = (value: string | null | undefined) => {
    const room = value?.trim().toUpperCase();
    return room && /^[A-Z0-9]{3,8}$/.test(room) ? room : undefined;
  };

  try {
    const url = new URL(raw);
    return {
      href: url.href,
      room: takeRoom(url.searchParams.get('room') || url.searchParams.get('code')),
    };
  } catch {
    // not a full URL
  }

  const queryMatch = raw.match(/[?&](?:room|code)=([A-Za-z0-9]{3,8})/i);
  if (queryMatch) return { room: takeRoom(queryMatch[1]) };

  const compact = raw.replace(/[^A-Za-z0-9]/g, '');
  return { room: takeRoom(compact) };
};
