const normalize = (label?: string | null) => (label || '').trim().toLowerCase().replace(/ё/g, 'е');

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

const TOPIC_ICON_MAP: Record<string, string> = {
  учеба: '🎓',
  кампус: '🏛️',
  привычки: '☕',
  психология: '🧠',
  карьера: '💼',
  дружба: '🤝',
  эмоции: '💭',
  социальное: '🎭',
  наука: '🔬',
  технологии: '💻',
  дедлайны: '⏰',
  поддержка: '🫶',
  общее: '✨',
  сравнение: '⚖️',
  сортировка: '🪜',
};

/** Topics shown as decoys on the topic wheel (host) and the topic ticker (phones). */
export const TOPIC_WHEEL_LABELS = [
  'Учёба', 'Кампус', 'Привычки', 'Психология', 'Карьера', 'Дружба', 'Эмоции',
  'Социальное', 'Наука', 'Технологии', 'Дедлайны', 'Поддержка', 'Общее',
] as const;

export function topicKey(label?: string | null): string {
  return normalize(label);
}

export function topicColor(label?: string | null): string {
  return TOPIC_COLOR_MAP[normalize(label)] || '#ff2e8c';
}

export function topicIcon(label?: string | null): string {
  return TOPIC_ICON_MAP[normalize(label)] || '🎯';
}

/** Navy text on light topic colors, white on everything else. */
export function topicTextColor(color: string): string {
  const c = color.toLowerCase();
  return c === '#ffe14d' || c === '#f59e0b' ? '#0c234a' : '#ffffff';
}
