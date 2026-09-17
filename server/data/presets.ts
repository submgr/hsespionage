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
    // High prediction error — surprising percentages that create belonging
    
    // #0: Almost everyone feels imposter syndrome → "you're not alone"
    { 
      text: "Какой процент студентов испытывали «синдром самозванца» (ощущение, что вы хуже других)?", 
      correctPercentage: 87,
      category: "Психология"
    },
    // #1: Almost everyone uses AI for learning → normalizes modern tools
    { 
      text: "Какой процент студентов использовали нейросети (ChatGPT), чтобы они объяснили им сложную тему?", 
      correctPercentage: 92,
      category: "Технологии"
    },
    // #2: Alumni love the university → positive institutional belonging
    { 
      text: "Какой процент студентов хотели бы, чтобы их дети учились в ВШЭ?", 
      correctPercentage: 82,
      category: "Общее"
    },
    // #3: Universally relatable — "we're all the same" feeling
    { 
      text: "Какой процент студентов кивали преподавателю с умным видом, хотя вообще не понимали, о чем речь?", 
      correctPercentage: 92,
      category: "Учеба"
    },

    // ============ ROUND 2: HIGHER/LOWER (2 pairs = 4 questions) ============
    // Pairs designed to surprise with which is higher
    
    // Pair 1: HSE merch (53%) vs "Everyone around me is a genius" (49%)
    // Prediction error: close numbers make it tricky; merch = campus identity & pride
    { 
      text: "Какой процент студентов имеют мерч с Вороной (символом Вышки)?", 
      correctPercentage: 53,
      category: "Кампус"
    },
    { 
      text: "Какой процент студентов считают, что вокруг них одни гении?", 
      correctPercentage: 49,
      category: "Психология"
    },
    
    // Pair 2: Cross-faculty friends (79%) vs Working alongside studies (34%)
    // Prediction error: social bonds across fields are surprisingly strong
    { 
      text: "Какой процент студентов имеют друзей с совершенно других направлений обучения?", 
      correctPercentage: 79,
      category: "Социальное"
    },
    { 
      text: "Какой процент студентов работают (или стажируются) параллельно с учебой?", 
      correctPercentage: 34,
      category: "Карьера"
    },

    // ============ ROUND 3: ORDERING (1 triplet = 3 questions) ============
    // Topics about critical thinking and engagement — hard to order correctly
    
    // Correct order: skepticism (61%) > networking (53%) > student orgs (29%)
    { 
      text: "Какой процент студентов стали скептически относиться к новостям, в которых нет ссылок на источники?", 
      correctPercentage: 61,
      category: "Привычки"
    },
    { 
      text: "Какой процент студентов знакомились с кем-то в университете ради полезных связей (нетворкинга)?", 
      correctPercentage: 53,
      category: "Социальное"
    },
    { 
      text: "Какой процент студентов состоят хотя бы в одной студенческой организации?", 
      correctPercentage: 29,
      category: "Кампус"
    },
  ],
};

export const CampusTriviaPreset: GamePreset = {
  id: 'control-trivia',
  name: 'Кампус и факты (Контроль)',
  description: 'Фактическая статистика об университете и кампусе без эмоционального контекста',
  emoji: '🏛️',
  questions: [
    // ============ ROUND 1: SLIDER (4 questions) ============
    { 
      text: "Какой процент корпусов университета оборудованы зонами для совместной работы (коворкингами)?", 
      correctPercentage: 85,
      category: "Кампус"
    },
    { 
      text: "Какой процент учебных аудиторий имеют мультимедийное проекционное оборудование?", 
      correctPercentage: 94,
      category: "Инфраструктура"
    },
    { 
      text: "Какой процент студентов регулярно пользуются цифровой университетской библиотекой?", 
      correctPercentage: 72,
      category: "Ресурсы"
    },
    { 
      text: "Какой процент студентов добираются до учебного корпуса на общественном транспорте менее чем за 45 минут?", 
      correctPercentage: 68,
      category: "Транспорт"
    },

    // ============ ROUND 2: HIGHER/LOWER (2 pairs = 4 questions) ============
    { 
      text: "Какой процент книжного фонда библиотеки составляют издания на иностранных языках?", 
      correctPercentage: 42,
      category: "Библиотека"
    },
    { 
      text: "Какой процент учебных курсов имеют онлайн-сопровождение в системе LMS?", 
      correctPercentage: 96,
      category: "Технологии"
    },
    { 
      text: "Какой процент преподавателей имеют ученую степень кандидата или доктора наук?", 
      correctPercentage: 81,
      category: "Академия"
    },
    { 
      text: "Какой процент выпускников находят работу по специальности в первые 6 месяцев?", 
      correctPercentage: 88,
      category: "Карьера"
    },

    // ============ ROUND 3: ORDERING (1 triplet = 3 questions) ============
    { 
      text: "Какой процент учебных корпусов имеют собственные столовые или кафе?", 
      correctPercentage: 91,
      category: "Инфраструктура"
    },
    { 
      text: "Какой процент студентов выбирают хотя бы один факультативный курс в семестр?", 
      correctPercentage: 64,
      category: "Учеба"
    },
    { 
      text: "Какой процент учебных материалов доступен студентам в мобильном приложении?", 
      correctPercentage: 78,
      category: "Технологии"
    },
  ],
};

// Registry of all available presets
export const PRESETS: Record<string, GamePreset> = {
  'sci-belonging': QuestionsSciPreset,
  'control-trivia': CampusTriviaPreset,
};
