import type { Question } from '../utils/gameState';

/**
 * QuestionsSciPreset — «Принадлежность через ошибку предсказания»
 * 
 * Подобранные вопросы, которые помогают абитуриентам (prospective students)
 * почувствовать принадлежность к университетскому сообществу через
 * механизм prediction error: ответ оказывается неожиданным и создаёт
 * ощущение «я такой же, как они» или «этот университет — моё место».
 * 
 * Структура: 11 вопросов строго по порядку:
 *   [0..3]  — Раунд 1 (Slider, 4 вопроса)
 *   [4..7]  — Раунд 2 (Higher/Lower, 2 пары = 4 вопроса)
 *   [8..10] — Раунд 3 (Ordering, 1 тройка = 3 вопроса)
 */
export interface GamePreset {
  id: string;
  name: string;
  description: string;
  emoji: string;
  questions: Question[];
}

export const QuestionsSciPreset: GamePreset = {
  id: 'sci-belonging',
  name: 'Наука принадлежности',
  description: 'Вопросы, которые создают ощущение «я свой» через неожиданные ответы (prediction error)',
  emoji: '🧪',
  questions: [
    // ============ ROUND 1: SLIDER (4 questions) ============
    // High prediction error — surprising percentages that normalize self-doubt and foster social belonging
    
    // #0: Imposter syndrome normalization
    { 
      text: "Какой процент первокурсников Вышки признались, что в первый месяц учёбы испытывали страх, что они «не дотягивают» до остальных?", 
      correctPercentage: 86,
      category: "Психология"
    },
    // #1: Universally relatable academic behavior
    { 
      text: "Какой процент студентов хотя бы раз кивали преподавателю на паре с умным видом, совершенно не понимая, о чём идёт речь?", 
      correctPercentage: 93,
      category: "Учёба"
    },
    // #2: Peer solidarity & support
    { 
      text: "Какой процент студентов отметили, что без помощи, поддержки и конспектов однокурсников они бы не пережили сессию?", 
      correctPercentage: 88,
      category: "Дружба"
    },
    // #3: Normalizing session anxiety
    { 
      text: "Какой процент первокурсников признались, что панически боялись вылететь на своей самой первой зимней сессии?", 
      correctPercentage: 81,
      category: "Эмоции"
    },

    // ============ ROUND 2: HIGHER/LOWER (2 pairs = 4 questions) ============
    // Carefully paired contrasts between belonging/community and perceived isolation
    
    // Pair 1: Merch & belonging (64%) vs Belief that everyone else is a genius (48%)
    { 
      text: "Какой процент студентов Вышки имеют хотя бы одну вещь с фирменной Вороной (худи, стикерпак, шоппер)?", 
      correctPercentage: 64,
      category: "Кампус"
    },
    { 
      text: "Какой процент студентов считают, что вокруг них учатся одни сплошные гении, которые всё успевают?", 
      correctPercentage: 48,
      category: "Психология"
    },
    
    // Pair 2: Cross-faculty friendships (79%) vs Full-time working alongside studies (24%)
    { 
      text: "Какой процент студентов находят близких друзей с совершенно других факультетов и направлений?", 
      correctPercentage: 79,
      category: "Социальное"
    },
    { 
      text: "Какой процент студентов работают на полный рабочий день параллельно с очной учёбой?", 
      correctPercentage: 24,
      category: "Карьера"
    },

    // ============ ROUND 3: ORDERING (1 triplet = 3 questions) ============
    // Relatable habits and student engagement in descending order: 84% > 68% > 19%
    { 
      text: "Какой процент студентов обращаются за советом и помощью к кураторам-старшекурсникам в первый месяц?", 
      correctPercentage: 84,
      category: "Поддержка"
    },
    { 
      text: "Какой процент студентов завели привычку проверять первоисточники и критически относиться к новостям?", 
      correctPercentage: 68,
      category: "Привычки"
    },
    { 
      text: "Какой процент студентов регулярно готовятся к дедлайнам за две недели до сдачи, а не в последнюю ночь?", 
      correctPercentage: 19,
      category: "Прокрастинация"
    },
  ],
};

export const CampusTriviaPreset: GamePreset = {
  id: 'control-trivia',
  name: 'Факты о кампусе (Контроль)',
  description: 'Фактическая статистика об университете и кампусе без эмоционального контекста',
  emoji: '🏛️',
  questions: [
    // ============ ROUND 1: SLIDER (4 questions) ============
    // Engaging, authentic campus navigation and student lifestyle facts (neutral to self-worth)
    { 
      text: "Какой процент первокурсников признались, что в первую неделю заблудились в переходах комплекса на Покровке?", 
      correctPercentage: 78,
      category: "Навигация"
    },
    { 
      text: "Какой процент студентов покупают кофе в кампусах Вышки или кофейнях рядом как минимум 2 раза в день?", 
      correctPercentage: 63,
      category: "Кампус"
    },
    { 
      text: "Какой процент учебных и научных материалов студенты ВШЭ читают в электронном виде через цифровую библиотеку?", 
      correctPercentage: 89,
      category: "Ресурсы"
    },
    { 
      text: "Какой процент студентов добираются до учебных корпусов на общественном транспорте (метро, МЦК, трамваи)?", 
      correctPercentage: 91,
      category: "Город"
    },

    // ============ ROUND 2: HIGHER/LOWER (2 pairs = 4 questions) ============
    // Pair 1: Group projects in Atrium (82%) vs 24/7 overnight study spaces (44%)
    { 
      text: "Какой процент студентов хотя бы раз готовили групповой проект в Атриуме на Покровке?", 
      correctPercentage: 82,
      category: "Проекты"
    },
    { 
      text: "Какой процент студентов пользовались зонами самоподготовки 24/7 ночью во время зачётной недели?", 
      correctPercentage: 44,
      category: "Инфраструктура"
    },

    // Pair 2: English exam high grade (67%) vs Olympiad BVI entrants (31%)
    { 
      text: "Какой процент студентов бакалавриата сдают независимый экзамен по английскому языку на 8+ баллов?", 
      correctPercentage: 67,
      category: "Языки"
    },
    { 
      text: "Какой процент абитуриентов поступают на топовые программы Вышки по олимпиадам без вступительных испытаний (БВИ)?", 
      correctPercentage: 31,
      category: "Абитуриенты"
    },

    // ============ ROUND 3: ORDERING (1 triplet = 3 questions) ============
    // Campus infrastructure stats in descending order: 94% > 76% > 38%
    { 
      text: "Какой процент учебных аудиторий на Покровском бульваре оборудованы климат-контролем и мультимедиа?", 
      correctPercentage: 94,
      category: "Технологии"
    },
    { 
      text: "Какой процент студентов регулярно пользуются мобильным приложением HSE App для расписания?", 
      correctPercentage: 76,
      category: "Приложения"
    },
    { 
      text: "Какой процент иногородних студентов живут в студенческих городках и общежитиях Вышки?", 
      correctPercentage: 38,
      category: "Общежития"
    },
  ],
};

// Registry of all available presets
export const PRESETS: Record<string, GamePreset> = {
  'sci-belonging': QuestionsSciPreset,
  'control-trivia': CampusTriviaPreset,
};
