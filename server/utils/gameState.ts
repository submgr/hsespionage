import { QUESTIONS } from '../data/questions';
import { PRESETS } from '../data/presets';

export interface Player {
  id: string;
  name: string;
  isHost: boolean;
  score: number;
  currentGuess?: number | string | number[]; // number for slider, string for higher/lower, number[] for ordering
  avatar: string; // DiceBear avatar seed
}

export interface Question {
  text: string;
  correctPercentage: number;
  category?: string;
  level?: number; // Optional: 1=easy, 2=medium, 3=hard (for future use)
}

// Round types matching the game design
export type RoundType = 'slider' | 'higher_lower' | 'ordering' | 'confidence';

export interface Round {
  type: RoundType;
  name: string;
  emoji: string;
  description: string;
  questionCount: number;
  timerSeconds: number;
}

// Animation buffer: ~10s for question intro + reveal + delay before timer shows
const ANIMATION_BUFFER = 10;

export const ROUNDS: Round[] = [
  {
    type: 'slider',
    name: 'Разведка боем',
    emoji: '🟢',
    description: 'Угадай процент с помощью слайдера',
    questionCount: 4,
    timerSeconds: 30 + ANIMATION_BUFFER // 30s visible + animation buffer
  },
  {
    type: 'higher_lower',
    name: 'Больше или Меньше?',
    emoji: '🟡',
    description: 'Где процент выше?',
    questionCount: 2,
    timerSeconds: 15 + ANIMATION_BUFFER // 15s visible (fast round) + animation buffer
  },
  {
    type: 'ordering',
    name: 'Тройная угроза',
    emoji: '🔴',
    description: 'Расставь по порядку убывания',
    questionCount: 1,
    timerSeconds: 45 + ANIMATION_BUFFER // 45s visible + animation buffer
  }
];

// For Higher/Lower round - pairs of questions
export interface QuestionPair {
  questionA: Question;
  questionB: Question;
  correctAnswer: 'A' | 'B'; // Which one has higher percentage
}

// For Ordering round - triplets
export interface QuestionTriplet {
  questions: [Question, Question, Question];
  correctOrder: [number, number, number]; // Indices in order of highest to lowest percentage
}

export interface GameState {
  roomCode: string;
  hostId: string;
  players: Player[];
  status: 'LOBBY' | 'PLAYING' | 'ROUND_RESULTS' | 'ROUND_INTRO' | 'GAME_OVER';
  
  // Round system
  currentRound: number; // 0-3 (index into ROUNDS)
  currentRoundType: RoundType;
  currentQuestionInRound: number; // Question index within current round
  
  // Current question data (varies by round type)
  currentQuestion?: Question;
  currentPair?: QuestionPair; // For higher/lower
  currentTriplet?: QuestionTriplet; // For ordering
  
  // All prepared questions for the game
  gameQuestions: Question[];
  questionPairs: QuestionPair[];
  questionTriplet?: QuestionTriplet;
  confidenceQuestion?: Question;
  
  // Answers (format depends on round type)
  answers: Record<string, number | string | number[]>;
  
  // For confidence round - stores window size chosen by player
  confidenceWindows: Record<string, number>;
  
  timer: number;
  
  // Previous scores for calculating deltas
  previousScores: Record<string, number>;
  
  // Preset used for this game (if any)
  preset?: string;
}

export class GameManager {
  private games: Map<string, GameState> = new Map();

  createGame(hostId: string, preset?: string): string {
    const roomCode = this.generateRoomCode();
    console.log(`[GameManager] Creating game: ${roomCode} for host: ${hostId}${preset ? `, preset: ${preset}` : ''}`);
    this.games.set(roomCode, {
      roomCode,
      hostId,
      players: [],
      status: 'LOBBY',
      currentRound: 0,
      currentRoundType: 'slider',
      currentQuestionInRound: 0,
      gameQuestions: [],
      questionPairs: [],
      answers: {},
      confidenceWindows: {},
      timer: 0,
      previousScores: {},
      preset
    });
    return roomCode;
  }

  joinGame(roomCode: string, player: Player): boolean {
    const game = this.games.get(roomCode);
    if (!game) return false;
    
    if (player.id === game.hostId) {
      return true;
    }
    
    const existing = game.players.find(p => p.id === player.id);
    if (!existing) {
      game.players.push(player);
    }
    return true;
  }

  updateAvatar(roomCode: string, playerId: string, avatar: string): GameState | null {
    const game = this.games.get(roomCode);
    if (!game || game.status !== 'LOBBY') return null;
    const player = game.players.find(p => p.id === playerId);
    if (!player) return null;
    const clean = String(avatar || '').slice(0, 120);
    if (!clean) return null;
    player.avatar = clean;
    return game;
  }

  reconnectPlayer(roomCode: string, playerName: string, newSocketId: string): Player | null {
    const game = this.games.get(roomCode);
    if (!game) return null;
    
    const player = game.players.find(p => p.name === playerName);
    if (player) {
      const oldId = player.id;
      player.id = newSocketId;
      
      if (game.answers[oldId] !== undefined) {
        game.answers[newSocketId] = game.answers[oldId];
        delete game.answers[oldId];
      }
      
      return player;
    }
    return null;
  }

  getGame(roomCode: string): GameState | undefined {
    return this.games.get(roomCode);
  }

  isHost(roomCode: string, playerId: string): boolean {
    const game = this.games.get(roomCode);
    return game?.hostId === playerId;
  }

  // Prepare all questions for the game
  // Structure: 4 slider + 2 pairs (4 questions) + 1 triplet (3 questions) = 11 total
  private prepareGameQuestions(preset?: string): {
    sliderQuestions: Question[];
    pairs: QuestionPair[];
    triplet: QuestionTriplet;
  } {
    let sourceQuestions: Question[];
    
    if (preset && PRESETS[preset]) {
      // Use preset questions in exact order (no shuffling)
      sourceQuestions = [...PRESETS[preset].questions];
      console.log(`[GameManager] Using preset "${preset}" with ${sourceQuestions.length} curated questions`);
    } else {
      // Random: shuffle all questions
      sourceQuestions = [...QUESTIONS].sort(() => 0.5 - Math.random());
    }
    
    // Round 1: 4 slider questions
    const sliderQuestions = sourceQuestions.slice(0, 4);
    
    // Round 2: 2 pairs (4 questions)
    const pairQuestions = sourceQuestions.slice(4, 8);
    const pairs: QuestionPair[] = [];
    for (let i = 0; i < 2; i++) {
      const qA = pairQuestions[i * 2];
      const qB = pairQuestions[i * 2 + 1];
      pairs.push({
        questionA: qA,
        questionB: qB,
        correctAnswer: qA.correctPercentage >= qB.correctPercentage ? 'A' : 'B'
      });
    }
    
    // Round 3: 1 triplet (3 questions)
    const tripletQuestions = sourceQuestions.slice(8, 11) as [Question, Question, Question];
    const sortedIndices = [0, 1, 2].sort((a, b) => 
      tripletQuestions[b].correctPercentage - tripletQuestions[a].correctPercentage
    ) as [number, number, number];
    const triplet: QuestionTriplet = {
      questions: tripletQuestions,
      correctOrder: sortedIndices
    };
    
    return { sliderQuestions, pairs, triplet };
  }

  startGame(roomCode: string): GameState | null {
    const game = this.games.get(roomCode);
    if (!game) return null;
    
    const { sliderQuestions, pairs, triplet } = this.prepareGameQuestions(game.preset);
    
    game.gameQuestions = sliderQuestions;
    game.questionPairs = pairs;
    game.questionTriplet = triplet;
    
    // Start with Round 1
    game.currentRound = 0;
    game.currentRoundType = 'slider';
    game.currentQuestionInRound = 0;
    game.status = 'ROUND_INTRO';
    game.timer = 50; // Allows intro guide (~33s) + countdown + round intro before auto-start
    
    // Store initial scores
    game.previousScores = {};
    game.players.forEach(p => game.previousScores[p.id] = p.score);
    
    return game;
  }

  // Start the actual questions after round intro
  startRoundQuestions(roomCode: string): GameState | null {
    const game = this.games.get(roomCode);
    if (!game) return null;
    if (game.status === 'PLAYING') return game;
    
    const round = ROUNDS[game.currentRound];
    game.status = 'PLAYING';
    game.currentQuestionInRound = 0;
    game.answers = {};
    game.timer = round.timerSeconds;
    
    // Set current question based on round type
    this.setCurrentQuestion(game);
    
    return game;
  }

  private setCurrentQuestion(game: GameState): void {
    const round = ROUNDS[game.currentRound];
    
    switch (round.type) {
      case 'slider':
        game.currentQuestion = game.gameQuestions[game.currentQuestionInRound];
        break;
      case 'higher_lower':
        game.currentPair = game.questionPairs[game.currentQuestionInRound];
        game.currentQuestion = undefined;
        break;
      case 'ordering':
        game.currentQuestion = undefined;
        // currentTriplet is already set
        break;
      case 'confidence':
        game.currentQuestion = game.confidenceQuestion;
        break;
    }
  }

  submitGuess(roomCode: string, playerId: string, guess: number | string | number[], windowSize?: number): boolean {
    const game = this.games.get(roomCode);
    if (!game || game.status !== 'PLAYING') return false;
    if (playerId === game.hostId) return false;
    
    game.answers[playerId] = guess;
    
    // Store window size for confidence round
    if (game.currentRoundType === 'confidence' && windowSize !== undefined) {
      game.confidenceWindows[playerId] = windowSize;
    }
    
    const player = game.players.find(p => p.id === playerId);
    if (player) {
      player.currentGuess = guess;
    }

    return true;
  }

  allPlayersGuessed(roomCode: string): boolean {
    const game = this.games.get(roomCode);
    if (!game || game.players.length === 0) return false;
    return Object.keys(game.answers).length >= game.players.length;
  }

  endRound(roomCode: string): GameState | null {
    const game = this.games.get(roomCode);
    if (!game || game.status !== 'PLAYING') return null;

    // Store previous scores before calculating new ones
    game.previousScores = {};
    game.players.forEach(p => game.previousScores[p.id] = p.score);

    // Calculate scores based on round type
    const round = ROUNDS[game.currentRound];
    
    switch (round.type) {
      case 'slider':
        this.calculateSliderScores(game);
        break;
      case 'higher_lower':
        this.calculateHigherLowerScores(game);
        break;
      case 'ordering':
        this.calculateOrderingScores(game);
        break;
      case 'confidence':
        this.calculateConfidenceScores(game);
        break;
    }

    game.status = 'ROUND_RESULTS';
    game.timer = 60;
    return game;
  }

  private calculateSliderScores(game: GameState): void {
    const correct = game.currentQuestion!.correctPercentage;
    
    game.players.forEach(player => {
      const rawGuess = game.answers[player.id];
      if (rawGuess !== undefined) {
        const guess = Number(rawGuess);
        const diff = Math.abs(correct - guess);
        let points = 0;
        
        if (diff === 0) {
          points = 1200; // Точное попадание в яблочко!
        } else if (diff <= 3) {
          points = 1000; // Идеально (±3%)
        } else if (diff <= 8) {
          points = 800;  // Очень близко (±8%)
        } else if (diff <= 15) {
          points = 600;  // Хорошо (±15%)
        } else if (diff <= 25) {
          points = 400;  // Неплохо (±25%)
        } else if (diff <= 35) {
          points = 200;  // Тепло (±35%)
        } else if (diff <= 45) {
          points = 100;  // На радаре (±45%)
        } else {
          points = 0;    // Мимо
        }
        
        player.score += points;
      }
    });
  }

  private calculateHigherLowerScores(game: GameState): void {
    const correct = game.currentPair!.correctAnswer;
    
    game.players.forEach(player => {
      const guess = game.answers[player.id] as string;
      if (guess !== undefined) {
        if (guess === correct) {
          player.score += 1000; // Верный выбор в дуэли
        }
      }
    });
  }

  private calculateOrderingScores(game: GameState): void {
    const correctOrder = game.questionTriplet!.correctOrder;
    
    game.players.forEach(player => {
      const guess = game.answers[player.id] as number[];
      if (guess && Array.isArray(guess) && guess.length === 3) {
        let correctPositions = 0;
        for (let i = 0; i < 3; i++) {
          if (guess[i] === correctOrder[i]) correctPositions++;
        }
        
        if (correctPositions === 3) {
          player.score += 3000; // Все 3 позиции верны
        } else if (correctPositions === 1) {
          player.score += 1000; // 1 позиция верна
        }
      }
    });
  }

  private calculateConfidenceScores(game: GameState): void {
    const correct = game.confidenceQuestion!.correctPercentage;
    
    game.players.forEach(player => {
      const guess = game.answers[player.id] as number; // Center of window
      const windowSize = game.confidenceWindows[player.id] || 30; // Default wide
      
      if (guess !== undefined) {
        const minRange = guess - windowSize / 2;
        const maxRange = guess + windowSize / 2;
        
        // Check if correct answer is within the player's window
        if (correct >= minRange && correct <= maxRange) {
          // Calculate points based on window size
          // Narrower window = more points
          if (windowSize <= 5) {
            player.score += 5000; // Super narrow
          } else if (windowSize <= 10) {
            player.score += 3000;
          } else if (windowSize <= 20) {
            player.score += 2000;
          } else {
            player.score += 1000; // Wide but hit
          }
        }
        // Miss = 0 points
      }
    });
  }

  nextQuestion(roomCode: string): GameState | null {
    const game = this.games.get(roomCode);
    if (!game) return null;

    const round = ROUNDS[game.currentRound];
    game.currentQuestionInRound++;
    
    // Check if round is complete
    if (game.currentQuestionInRound >= round.questionCount) {
      // Move to next round or end game
      return this.nextRound(roomCode);
    }
    
    // Continue with next question in current round
    game.status = 'PLAYING';
    game.answers = {};
    game.players.forEach(p => p.currentGuess = undefined);
    game.timer = round.timerSeconds;
    this.setCurrentQuestion(game);
    
    return game;
  }

  nextRound(roomCode: string): GameState | null {
    const game = this.games.get(roomCode);
    if (!game) return null;

    game.currentRound++;
    
    if (game.currentRound >= ROUNDS.length) {
      // Game over!
      game.status = 'GAME_OVER';
      game.timer = 0;
    } else {
      // Show intro for next round
      game.currentRoundType = ROUNDS[game.currentRound].type;
      game.currentQuestionInRound = 0;
      game.status = 'ROUND_INTRO';
      game.timer = 12;
    }
    
    return game;
  }

  tickTimer(roomCode: string): { changed: boolean; game: GameState | null } {
    const game = this.games.get(roomCode);
    if (!game) return { changed: false, game: null };
    
    if (game.status === 'PLAYING' || game.status === 'ROUND_RESULTS' || game.status === 'ROUND_INTRO') {
      game.timer--;
      
      // Auto-start questions when round intro ends
      if (game.status === 'ROUND_INTRO' && game.timer <= 0) {
        this.startRoundQuestions(roomCode);
        return { changed: true, game };
      }
      
      // Auto-reveal when timer hits 0 during PLAYING
      if (game.status === 'PLAYING' && game.timer <= 0) {
        this.endRound(roomCode);
        return { changed: true, game };
      }
      
      // Auto-next when timer hits 0 during ROUND_RESULTS
      if (game.status === 'ROUND_RESULTS' && game.timer <= 0) {
        this.nextQuestion(roomCode);
        return { changed: true, game };
      }
      
      return { changed: true, game };
    }
    
    return { changed: false, game };
  }

  removePlayer(socketId: string) {
    for (const game of this.games.values()) {
      if (game.hostId === socketId) {
        this.games.delete(game.roomCode);
        return game.roomCode;
      }
      
      const idx = game.players.findIndex(p => p.id === socketId);
      if (idx !== -1) {
        game.players.splice(idx, 1);
        return game.roomCode;
      }
    }
    return null;
  }

  getAllGames(): Map<string, GameState> {
    return this.games;
  }

  private generateRoomCode(): string {
    return Math.random().toString(36).substring(2, 6).toUpperCase();
  }
}

// Use a global singleton to prevent state loss during HMR in dev mode
declare global {
  var _gameManager: GameManager | undefined;
}

export const gameManager = global._gameManager || new GameManager();

if (process.env.NODE_ENV === 'development') {
  global._gameManager = gameManager;
}
