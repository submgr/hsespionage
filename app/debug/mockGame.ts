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

function mockPlayers(): Player[] {
  return [
    { id: 'p1', name: 'Аня', isHost: false, score: 2500, avatar: 'round|E98BAF|default|cap|none|none', currentGuess: 45 },
    { id: 'p2', name: 'Борис', isHost: false, score: 1800, avatar: 'round|A394C0|default|none|none|overear', currentGuess: 70 },
    { id: 'p3', name: 'Вика', isHost: false, score: 3200, avatar: 'round|8FCB63|default|beanie|none|none', currentGuess: 53 },
    { id: 'p4', name: 'Дима', isHost: false, score: 900, avatar: 'round|F0C85A|default|straw|none|none', currentGuess: 20 },
  ];
}

function answersFor(roundType: DebugRoundType, players: Player[]): GameState['answers'] {
  if (roundType === 'higher_lower') {
    return { p1: 'A', p2: 'B', p3: 'B', p4: 'A' };
  }
  if (roundType === 'ordering') {
    return {
      p1: [1, 0, 2],
      p2: [0, 1, 2],
      p3: [1, 2, 0],
      p4: [2, 0, 1],
    };
  }
  return { p1: 45, p2: 70, p3: 53, p4: 20 };
}

export function createMockGame(roundType: DebugRoundType = 'slider'): GameState {
  const players = mockPlayers();
  const roundIndex = roundType === 'slider' ? 0 : roundType === 'higher_lower' ? 1 : 2;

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
    answers: answersFor(roundType, players),
    confidenceWindows: {},
    timer: 18,
    previousScores: { p1: 1500, p2: 1800, p3: 2200, p4: 900 },
  };
}
