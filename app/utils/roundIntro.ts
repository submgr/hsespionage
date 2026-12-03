/**
 * Static content for the host round-intro screen: per-round colour theme and
 * the fact slides that reinforce the narrator while the rules are explained.
 */

export interface RoundIntroFact {
  tag: string;
  badge: string;
  headline: string;
  icon: string;
  visualType: 'survey' | 'device' | 'slider' | 'counter' | 'scoring' | 'ab' | 'duel' | 'order' | 'crown';
}

export type RoundTheme = ReturnType<typeof roundTheme>;

export const roundTheme = (roundIdx: number) => {
  switch (roundIdx) {
    case 0:
      return {
        numberLabel: 'РАУНД 1',
        subtitle: 'РАЗМИНКА И ИНТУИЦИЯ',
        gradient: 'from-emerald-400 via-teal-300 to-cyan-400',
        titleColor: '#34d399',
        accentColor: '#10b981',
        shadowColor: '#064e3b',
        glowColor: 'rgba(16, 185, 129, 0.7)',
        icon: '🎯',
        typeLabel: 'ОЦЕНКА ПРОЦЕНТА',
      };
    case 1:
      return {
        numberLabel: 'РАУНД 2',
        subtitle: 'МИССИЯ: ДОСЬЕ',
        gradient: 'from-amber-300 via-yellow-300 to-orange-400',
        titleColor: '#fbbf24',
        accentColor: '#f59e0b',
        shadowColor: '#78350f',
        glowColor: 'rgba(245, 158, 11, 0.7)',
        icon: '🕵️',
        typeLabel: 'А ИЛИ Б',
      };
    case 2:
    default:
      return {
        numberLabel: 'ФИНАЛ',
        subtitle: 'МИССИЯ: СЕЙФ',
        gradient: 'from-rose-400 via-pink-400 to-red-500',
        titleColor: '#f43f5e',
        accentColor: '#e11d48',
        shadowColor: '#881337',
        glowColor: 'rgba(244, 63, 94, 0.8)',
        icon: '🔐',
        typeLabel: 'КОД ИЗ 3 ФАКТОВ',
      };
  }
};

// Presentation facts to reinforce host voiceover during round intro (minimalist, 1-glance reading)
export const ROUND_FACTS: RoundIntroFact[][] = [
  // Round 0: slider (Разведка боем)
  [
    {
      tag: 'ОПРОС ВШЭ',
      badge: 'СТУДЕНТЫ',
      headline: 'Мы спросили студентов Вышки об их учёбе и жизни',
      icon: '🎓',
      visualType: 'survey',
    },
    {
      tag: 'НА ЭКРАН',
      badge: 'ТЕЛЕФОН',
      headline: 'Те же самые вопросы придут прямо на ваши телефоны',
      icon: '📲',
      visualType: 'device',
    },
    {
      tag: 'СЛАЙДЕР',
      badge: '0–100%',
      headline: 'Двигай слайдер — угадай, какой % студентов ответил так',
      icon: '🎚️',
      visualType: 'slider',
    },
    {
      tag: 'ТОЧНОСТЬ',
      badge: 'ОЧКИ',
      headline: 'Чем ближе к правде — тем больше очков за знание Вышки',
      icon: '⭐',
      visualType: 'scoring',
    },
  ],
  // Round 1: higher_lower — «Двойной агент» (HostMissionIntro, kind 'dossier')
  [
    {
      tag: 'ЦЕЛЬ',
      badge: 'А ИЛИ Б',
      headline: 'В каком досье процент выше? Это и есть двойной агент',
      icon: '🕵️',
      visualType: 'ab',
    },
    {
      tag: 'ФОРМАТ',
      badge: '2 ПАРЫ',
      headline: 'Всего две пары досье — каждая ошибка на виду',
      icon: '📁',
      visualType: 'duel',
    },
    {
      tag: 'НАГРАДА',
      badge: '1000 ОЧКОВ',
      headline: 'Раскрыли агента — забираете 1000 очков',
      icon: '⚡',
      visualType: 'scoring',
    },
  ],
  // Round 2: ordering — «Шифр сейфа», the final (HostMissionIntro, kind 'vault')
  [
    {
      tag: 'КОД',
      badge: '3 ФАКТА',
      headline: 'Расставьте 3 факта от большего процента к меньшему',
      icon: '🔐',
      visualType: 'order',
    },
    {
      tag: 'ФИНАЛ',
      badge: '1 ВОПРОС',
      headline: 'Один вопрос решает всё — время для камбэка',
      icon: '🗝️',
      visualType: 'crown',
    },
    {
      tag: 'НАГРАДА',
      badge: 'ДО 3000',
      headline: 'Все три позиции — 3000 очков, одна — 1000',
      icon: '🏆',
      visualType: 'scoring',
    },
  ],
];
