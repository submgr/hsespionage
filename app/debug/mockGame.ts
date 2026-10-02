import type { GameState, Player, Question, QuestionPair, QuestionTriplet } from '~~/server/utils/gameState';
import type { DebugRoundType } from './types';

const MOCK_QUESTION: Question = {
  text: 'Какой процент студентов загружали работу в LMS за 1 минуту до дедлайна?',
  correctPercentage: 53,
  category: 'Учеба',
};

const MOCK_PAIR: QuestionPair = {
  questionA: {
    text: 'Какой процент студентов прогуливали пару, чтобы доделать домашку?',
    correctPercentage: 49,
    category: 'Сравнение',
  },
  questionB: {
    text: 'Какой процент студентов писали эссе ночью накануне сдачи?',
    correctPercentage: 74,
    category: 'Сравнение',
  },
  correctAnswer: 'B',
};

const MOCK_TRIPLET: QuestionTriplet = {
  questions: [
    { text: 'Какой процент студентов имеют хотя бы один «автомат»?', correctPercentage: 63 },
    { text: 'Какой процент студентов считают 8 из 10 отличной оценкой?', correctPercentage: 91 },
    { text: 'Какой процент студентов получали оценку ниже 4?', correctPercentage: 39 },
  ],
  correctOrder: [1, 0, 2],
};

const NAMES = [
  'Аня', 'Борис', 'Вика', 'Дима', 'Егор', 'Жанна', 'Захар', 'Ира',
  'Костя', 'Лена', 'Макс', 'Нина', 'Олег', 'Полина', 'Рома', 'Соня',
  'Тимур', 'Ульяна', 'Федя', 'Христина', 'Цвет', 'Чеслав', 'Шура', 'Щеглов',
  'Эльдар', 'Юля', 'Ярик', 'Артем', 'Влад', 'Даша', 'Кирилл', 'Миша'
];

const AVATAR_PRESETS = [
  'round|E98BAF|default|cap|none|none',
  'round|A394C0|default|none|none|overear',
  'round|8FCB63|default|beanie|none|none',
  'round|F0C85A|default|straw|none|none',
  'round|54B5FF|default|bandana|none|none',
  'round|FF8554|default|headphones|none|none',
  'round|7C5CFC|default|crown|none|none',
  'round|38BDF8|default|glasses|none|none',
];

function mockPlayers(count = 4): Player[] {
  const actualCount = Math.min(32, Math.max(2, count));
  const list: Player[] = [];
  
  for (let i = 0; i < actualCount; i++) {
    const id = `p${i + 1}`;
    const name = NAMES[i % NAMES.length] + (i >= NAMES.length ? ` ${Math.floor(i / NAMES.length) + 1}` : '');
    const avatar = AVATAR_PRESETS[i % AVATAR_PRESETS.length];
    // Baseline scores ranging from 500 to 3500
    const baseScore = 500 + ((i * 137) % 2500);
    list.push({
      id,
      name,
      isHost: false,
      score: baseScore,
      avatar,
      currentGuess: 50,
    });
  }
  return list;
}

function answersFor(roundType: DebugRoundType, players: Player[]): GameState['answers'] {
  const ans: GameState['answers'] = {};
  players.forEach((p, idx) => {
    if (roundType === 'higher_lower') {
      ans[p.id] = idx % 2 === 0 ? 'B' : 'A';
    } else if (roundType === 'ordering') {
      const orders = [[1, 0, 2], [0, 1, 2], [1, 2, 0], [2, 0, 1]];
      ans[p.id] = orders[idx % orders.length];
    } else {
      // Slider answers clustered around 53%
      const guesses = [53, 50, 58, 45, 62, 70, 39, 80, 55, 52, 48, 65, 30, 25, 90, 53];
      ans[p.id] = guesses[idx % guesses.length];
    }
  });
  return ans;
}

export function createMockGame(roundType: DebugRoundType = 'slider', count = 4): GameState {
  const players = mockPlayers(count);
  const roundIndex = roundType === 'slider' ? 0 : roundType === 'higher_lower' ? 1 : 2;
  const answers = answersFor(roundType, players);

  // Compute realistic previousScores and award new round points
  const previousScores: Record<string, number> = {};
  players.forEach((p, idx) => {
    previousScores[p.id] = p.score;
    let points = 0;
    if (roundType === 'slider') {
      const diff = Math.abs(53 - Number(answers[p.id]));
      if (diff === 0) points = 1200;
      else if (diff <= 3) points = 1000;
      else if (diff <= 8) points = 800;
      else if (diff <= 15) points = 600;
      else if (diff <= 25) points = 400;
      else if (diff <= 35) points = 200;
      else if (diff <= 45) points = 100;
      else points = 0;
    } else if (roundType === 'higher_lower') {
      points = answers[p.id] === 'B' ? 1000 : 0;
    } else {
      const order = answers[p.id] as number[];
      if (order[0] === 1 && order[1] === 0 && order[2] === 2) points = 3000;
      else if (order[0] === 1 || order[1] === 0 || order[2] === 2) points = 1000;
    }
    p.score += points;
    p.currentGuess = answers[p.id];
  });

  return {
    roomCode: 'DBG1',
    hostId: 'host-debug',
    players,
    status: 'LOBBY',
    currentRound: roundIndex,
    currentRoundType: roundType,
    currentQuestionInRound: 0,
    currentQuestion: MOCK_QUESTION,
    currentPair: MOCK_PAIR,
    currentTriplet: MOCK_TRIPLET,
    questionTriplet: MOCK_TRIPLET,
    gameQuestions: [MOCK_QUESTION],
    questionPairs: [MOCK_PAIR],
    answers,
    confidenceWindows: {},
    timer: 18,
    previousScores,
    condition: 'treatment',
    answerTimestamps: {},
    questionStartTime: 0,
    telemetry: [],
    surveyResponses: {},
    nextPlayerJoinOrder: 1,
    surveyReady: {
      p1: true,
      p2: true,
      p3: false,
    },
    ctaClicks: {},
  };
}
