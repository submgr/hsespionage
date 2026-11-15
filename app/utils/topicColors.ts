const TOPIC_COLOR_MAP: Record<string, string> = {
  учеба: '#2563eb',
  кампус: '#009dff',
  привычки: '#f59e0b',
  психология: '#8b5cf6',
  карьера: '#10b981',
  дружба: '#ff2e8c',
  эмоции: '#f43f5e',
  социальное: '#7c3aed',
  наука: '#06b6d4',
  технологии: '#2563eb',
  дедлайны: '#ef4444',
  поддержка: '#14b8a6',
  общее: '#ffe14d',
  сравнение: '#f59e0b',
  сортировка: '#ff2e8c',
};

export function topicColor(label?: string | null): string {
  const key = (label || '').trim().toLowerCase().replace(/ё/g, 'е');
  return TOPIC_COLOR_MAP[key] || '#ff2e8c';
}

/** Navy text on light topic colors, white on everything else. */
export function topicTextColor(color: string): string {
  const c = color.toLowerCase();
  return c === '#ffe14d' || c === '#f59e0b' ? '#0c234a' : '#ffffff';
}
