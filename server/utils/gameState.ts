import { randomInt } from 'node:crypto';
import { QUESTIONS } from '../data/questions';
import { PRESETS } from '../data/presets';
import {
  MAX_PLAYERS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  normalizePlayerName,
  resolveRoomCode,
  samePlayerName,
  type JoinFailureReason,
} from '../../shared/roomMembership';
import { ROUND_INTRO_SAFETY_SECONDS } from '../../shared/matchTiming';
import {
  uploadSessionLogToS3,
  type TelemetryAction,
  type PlayerSurveyData,
  type SessionMetadata,
  type SessionEndRecord
} from './s3Service';
import { pickSillyName } from './sillyNames';
import {
  DEMO_DEFAULT_BOTS,
  DEMO_MAX_BOTS,
  buildDemoStages,
  demoBotGuess,
  demoStageIndex,
  isDemoBot,
  makeDemoBot,
  type DemoStage,
} from './demoGame';
import {
  canAdvanceFromLeaderboard,
  canAdvanceFromResults,
  canEndRound,
  canStartGame,
  canSubmitGuess,
  canSubmitSurvey,
  canTrackCta,
  livePlayersHaveAnswered,
  roundQuestionsAction,
  surveyFinishAction,
} from './phaseGate';

export interface Player {
  id: string;
  name: string;
  /** 1-based order of first join in this room (for anonymized exports). */
  joinOrder?: number;
  isHost: boolean;
  score: number;
  currentGuess?: number | string | number[]; // number for slider, string for higher/lower, number[] for ordering
  avatar: string; // DiceBear avatar seed
  connected?: boolean;
}

export interface ResearchConfig {
  condition?: 'treatment' | 'control';
  groupName?: string;
  groupType?: string;
  facilitator?: string;
  notes?: string;
  irbProtocol?: string;
}

export interface CreateGameOptions extends ResearchConfig {
  preset?: string;
  /** Demo match: bots play, the host can step between stages, nothing is exported for research. */
  demo?: boolean;
  demoBots?: number;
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
const QUESTION_LIVE_PRE_TIMER_SECONDS = 3;
const QUESTION_ENTER_SAFETY_SECONDS = 44;
const QUESTION_LOOP_SAFETY_SECONDS = 22;

// Safety fallbacks. The host screen drives these transitions when its narrator audio finishes;
// the server only steps in if the host never does (e.g. host device offline).
export { ROUND_INTRO_SAFETY_SECONDS };
export const LEADERBOARD_SAFETY_SECONDS = 120;

export const ROUNDS: Round[] = [
  {
    type: 'slider',
    name: 'Разведка боем',
    emoji: '🟢',
    description: 'Угадай процент с помощью слайдера',
    questionCount: 4,
    timerSeconds: 45 + ANIMATION_BUFFER // 45s visible (1.5× the original 30s) + animation buffer
  },
  {
    type: 'higher_lower',
    name: 'Больше или Меньше?',
    emoji: '🟡',
    description: 'Где процент выше?',
    questionCount: 2,
    timerSeconds: 30 + ANIMATION_BUFFER // 30s visible (2× the original 15s) + animation buffer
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
  hostConnected?: boolean;
  hostDisconnectedAt?: number;
  players: Player[];
  status: 'LOBBY' | 'PLAYING' | 'ROUND_RESULTS' | 'ROUND_INTRO' | 'ROUND_LEADERBOARD' | 'SURVEY' | 'GAME_OVER';
  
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
  answerTimestamps: Record<string, number>;
  questionStartTime: number;
  
  // For confidence round - stores window size chosen by player
  confidenceWindows: Record<string, number>;
  
  timer: number;
  questionReady?: boolean;
  questionWaitSafetyTicks?: number;
  
  // Previous scores for calculating deltas
  previousScores: Record<string, number>;
  
  // Preset used for this game (if any)
  preset?: string;

  // Research experiment fields (RCT)
  condition: 'treatment' | 'control';
  researchConfig?: ResearchConfig;
  startedAt?: string;
  telemetry: TelemetryAction[];
  surveyResponses: Record<string, PlayerSurveyData>;
  nextPlayerJoinOrder: number;
  surveyReady: Record<string, boolean>;
  ctaClicks: Record<string, string>;
  createdAt: number;
  lastActivityAt: number;
  gameOverAt?: number;

  /** Demo match (see server/utils/demoGame.ts). Never exported to research storage. */
  demo?: boolean;
  /** How many bots join the demo lobby (they trickle in one per second). */
  demoBots?: number;
  /** Every stage of the match in order — the client shows it on the ◀ ▶ demo bar. */
  demoStages?: DemoStage[];
}

export type JoinResult =
  | { ok: true; reclaimed: boolean; previousSocketId?: string }
  | { ok: false; reason: JoinFailureReason };

const GAME_OVER_TTL_MS = 10 * 60 * 1000;
const EMPTY_LOBBY_TTL_MS = 30 * 60 * 1000;
const STALE_ACTIVITY_TTL_MS = 60 * 60 * 1000;
export const MAX_ACTIVE_GAMES = 50;

export class GameManager {
  private games: Map<string, GameState> = new Map();

  createGame(hostId: string, options?: string | CreateGameOptions): string {
    const roomCode = this.generateRoomCode();
    const opts: CreateGameOptions = typeof options === 'string' ? { preset: options } : (options || {});
    const preset = opts.preset || (opts.condition === 'control' ? 'control-trivia' : 'sci-belonging');
    const condition: 'treatment' | 'control' = opts.condition || (preset === 'control-trivia' || preset?.includes('control') ? 'control' : 'treatment');

    console.log(`[GameManager] Creating game: ${roomCode} for host: ${hostId}, preset: ${preset} (condition: ${condition}, group: ${opts.groupName || 'none'})`);
    this.games.set(roomCode, {
      roomCode,
      hostId,
      hostConnected: true,
      players: [],
      status: 'LOBBY',
      currentRound: 0,
      currentRoundType: 'slider',
      currentQuestionInRound: 0,
      gameQuestions: [],
      questionPairs: [],
      answers: {},
      answerTimestamps: {},
      questionStartTime: 0,
      confidenceWindows: {},
      timer: 0,
      previousScores: {},
      preset,
      condition,
      researchConfig: {
        condition,
        groupName: opts.groupName,
        groupType: opts.groupType,
        facilitator: opts.facilitator,
        notes: opts.notes,
        irbProtocol: opts.irbProtocol || 'HSE-IRB-2026-RCT-01',
      },
      telemetry: [],
      surveyResponses: {},
      surveyReady: {},
      ctaClicks: {},
      nextPlayerJoinOrder: 1,
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
    });
    if (opts.demo) {
      const game = this.games.get(roomCode)!;
      game.demo = true;
      game.demoBots = Math.min(DEMO_MAX_BOTS, Math.max(1, Math.round(opts.demoBots ?? DEMO_DEFAULT_BOTS)));
      game.demoStages = buildDemoStages(ROUNDS);
    }
    return roomCode;
  }

  // ==========================================
  // DEMO MATCH (bots + stage stepping)
  // ==========================================

  /** One bot joins the demo lobby per tick, like phones scanning the QR code. */
  private tickDemoLobby(game: GameState): boolean {
    if (!game.demo || game.status !== 'LOBBY') return false;
    const bots = game.players.filter((p) => isDemoBot(p.id)).length;
    if (bots >= (game.demoBots ?? 0)) return false;
    return this.joinGame(game.roomCode, makeDemoBot(bots)).ok;
  }

  /** Bots answer at human-ish pace once the question is live on the TV. */
  private tickDemoBots(game: GameState) {
    if (!game.demo || game.status !== 'PLAYING' || game.questionReady === false) return;
    for (const player of game.players) {
      if (!isDemoBot(player.id) || game.answers[player.id] !== undefined) continue;
      if (Math.random() > 0.22) continue;
      const guess = demoBotGuess(game);
      if (guess !== null) this.submitGuess(game.roomCode, player.id, guess);
    }
  }

  private fillDemoAnswers(game: GameState) {
    for (const player of game.players) {
      if (!isDemoBot(player.id) || game.answers[player.id] !== undefined) continue;
      const guess = demoBotGuess(game);
      if (guess !== null) this.submitGuess(game.roomCode, player.id, guess);
    }
  }

  /** Exactly the transition the live game would make next from the current status. */
  private demoAdvance(game: GameState): boolean {
    switch (game.status) {
      case 'LOBBY': {
        while (game.players.filter((p) => isDemoBot(p.id)).length < (game.demoBots ?? 0)) {
          const before = game.players.length;
          const joined = this.joinGame(
            game.roomCode,
            makeDemoBot(game.players.filter((p) => isDemoBot(p.id)).length),
          );
          if (!joined.ok || game.players.length === before) break;
        }
        // Keep the same question set across back/forward jumps.
        const kept = game.gameQuestions.length
          ? { q: game.gameQuestions, pairs: game.questionPairs, triplet: game.questionTriplet }
          : null;
        this.startGame(game.roomCode);
        if (kept) {
          game.gameQuestions = kept.q;
          game.questionPairs = kept.pairs;
          game.questionTriplet = kept.triplet;
          game.currentTriplet = kept.triplet;
        }
        return true;
      }
      case 'ROUND_INTRO':
        return !!this.startRoundQuestions(game.roomCode);
      case 'PLAYING':
        game.questionReady = true;
        this.fillDemoAnswers(game);
        return !!this.endRound(game.roomCode);
      case 'ROUND_RESULTS':
        return !!this.nextQuestion(game.roomCode);
      case 'ROUND_LEADERBOARD':
        return !!this.advanceFromRoundLeaderboard(game.roomCode);
      case 'SURVEY':
        game.status = 'GAME_OVER';
        game.timer = 0;
        game.gameOverAt = Date.now();
        return true;
      default:
        return false;
    }
  }

  /**
   * Host pressed ◀ / ▶ in a demo match. Forward makes the next real transition; back rebuilds
   * the match from the lobby through the same transitions up to the previous stage.
   */
  demoStep(roomCode: string, dir: 1 | -1): GameState | null {
    const game = this.games.get(roomCode);
    if (!game?.demo || !game.demoStages) return null;
    this.touch(game);
    if (dir > 0) return this.demoAdvance(game) ? game : null;

    const target = demoStageIndex(game, game.demoStages) - 1;
    if (target < 0) return null;
    game.status = 'LOBBY';
    game.currentRound = 0;
    game.currentRoundType = ROUNDS[0]!.type;
    game.currentQuestionInRound = 0;
    game.answers = {};
    game.answerTimestamps = {};
    game.previousScores = {};
    game.telemetry = [];
    game.gameOverAt = undefined;
    game.players.forEach((p) => {
      p.score = 0;
      p.currentGuess = undefined;
    });
    let guard = 0;
    while (demoStageIndex(game, game.demoStages) < target && guard < 200) {
      if (!this.demoAdvance(game)) break;
      guard += 1;
    }
    return game;
  }

  private touch(game: GameState) {
    game.lastActivityAt = Date.now();
  }

  joinGame(roomCode: string, player: Player): JoinResult {
    const game = this.games.get(roomCode);
    if (!game) return { ok: false, reason: 'not_found' };
    this.touch(game);

    if (player.id === game.hostId) {
      game.hostConnected = true;
      game.hostDisconnectedAt = undefined;
      return { ok: true, reclaimed: true };
    }

    const name = normalizePlayerName(player.name);
    if (!name) return { ok: false, reason: 'bad_name' };
    player.name = name;
    player.avatar = String(player.avatar || 'default').slice(0, 120);

    // Same nickname reconnects a dropped seat. A second phone with that name
    // does not take over someone who is still connected.
    const existingByName = game.players.find((p) => samePlayerName(p.name, name));
    if (existingByName) {
      if (existingByName.id !== player.id && existingByName.connected !== false) {
        return { ok: false, reason: 'name_taken' };
      }
      const previousSocketId = existingByName.id;
      this.adoptSocket(game, existingByName, player.id, player.avatar);
      return {
        ok: true,
        reclaimed: true,
        previousSocketId: previousSocketId === player.id ? undefined : previousSocketId,
      };
    }

    if (game.status !== 'LOBBY') return { ok: false, reason: 'started' };
    if (game.players.length >= MAX_PLAYERS) return { ok: false, reason: 'full' };

    const existing = game.players.find((p) => p.id === player.id);
    if (!existing) {
      player.connected = true;
      player.joinOrder = game.nextPlayerJoinOrder;
      game.nextPlayerJoinOrder += 1;
      game.players.push(player);
    } else {
      existing.connected = true;
      existing.name = name;
    }
    return { ok: true, reclaimed: false };
  }

  /** Move score, answers, and survey rows onto a new socket without dropping the seat. */
  private adoptSocket(game: GameState, player: Player, newId: string, avatar?: string) {
    const oldId = player.id;
    if (oldId !== newId) {
      this.moveKeyedRecords(game, oldId, newId);
      player.id = newId;
    }
    player.connected = true;
    if (avatar && avatar !== 'default') player.avatar = avatar;
  }

  private moveKeyedRecords(game: GameState, oldId: string, newId: string) {
    if (oldId === newId) return;
    const shift = <T,>(rec: Record<string, T> | undefined) => {
      if (!rec || !Object.prototype.hasOwnProperty.call(rec, oldId)) return;
      rec[newId] = rec[oldId] as T;
      delete rec[oldId];
    };
    shift(game.answers);
    shift(game.answerTimestamps);
    shift(game.confidenceWindows);
    shift(game.surveyResponses);
    shift(game.surveyReady);
    shift(game.ctaClicks);
    shift(game.previousScores);
  }

  updateAvatar(roomCode: string, playerId: string, avatar: string): GameState | null {
    const game = this.games.get(roomCode);
    if (!game || game.status !== 'LOBBY') return null;
    const player = game.players.find(p => p.id === playerId);
    if (!player) return null;
    this.touch(game);
    const clean = String(avatar || '').slice(0, 120);
    if (!clean) return null;
    player.avatar = clean;
    return game;
  }

  renamePlayer(roomCode: string, hostId: string, playerId: string): GameState | null {
    const game = this.games.get(roomCode);
    if (!game || game.status !== 'LOBBY' || game.hostId !== hostId) return null;
    const player = game.players.find(p => p.id === playerId);
    if (!player || player.isHost) return null;
    this.touch(game);
    player.name = pickSillyName(player.name, game.players.map(p => p.name));
    return game;
  }

  reconnectPlayer(roomCode: string, playerName: string, newSocketId: string): { player: Player; previousSocketId: string } | null {
    const game = this.games.get(roomCode);
    if (!game || game.status === 'GAME_OVER') return null;

    const name = normalizePlayerName(playerName);
    if (!name) return null;
    const player = game.players.find((p) => samePlayerName(p.name, name));
    if (!player) return null;

    this.touch(game);
    const previousSocketId = player.id;
    this.adoptSocket(game, player, newSocketId);
    return { player, previousSocketId };
  }

  /** Host removes a lobby seat. In-progress seats stay so scores and the export survive. */
  kickPlayer(roomCode: string, hostId: string, playerId: string): GameState | null {
    const game = this.games.get(roomCode);
    if (!game || game.hostId !== hostId || game.status !== 'LOBBY') return null;
    if (!this.removeLobbySeat(game, playerId)) return null;
    return game;
  }

  /**
   * Player leaves on purpose.
   * Lobby: the seat is gone. Live game: they drop off the "in the room" count
   * but keep their score.
   */
  leavePlayer(roomCode: string, playerId: string): { game: GameState; removed: boolean } | null {
    const game = this.games.get(roomCode);
    if (!game || playerId === game.hostId) return null;
    const player = game.players.find((p) => p.id === playerId);
    if (!player) return null;
    this.touch(game);
    if (game.status === 'LOBBY') {
      this.removeLobbySeat(game, playerId);
      return { game, removed: true };
    }
    player.connected = false;
    return { game, removed: false };
  }

  /** Lobby grace timer: drop a seat that never came back. */
  dropDisconnectedLobbyPlayer(roomCode: string, playerId: string): boolean {
    const game = this.games.get(roomCode);
    if (!game || game.status !== 'LOBBY') return false;
    const player = game.players.find((p) => p.id === playerId);
    if (!player || player.connected !== false) return false;
    return this.removeLobbySeat(game, playerId);
  }

  private removeLobbySeat(game: GameState, playerId: string): boolean {
    const index = game.players.findIndex((p) => p.id === playerId);
    if (index < 0) return false;
    game.players.splice(index, 1);
    this.touch(game);
    return true;
  }

  getGame(roomCode: string): GameState | undefined {
    return this.games.get(roomCode);
  }

  findRoomCode(raw: unknown): string | null {
    return resolveRoomCode(raw, (code) => this.games.has(code));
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
    const connected = game.players.filter((player) => player.connected !== false).length;
    if (!canStartGame(game.status, connected)) return null;
    this.touch(game);
    
    const { sliderQuestions, pairs, triplet } = this.prepareGameQuestions(game.preset);
    
    game.gameQuestions = sliderQuestions;
    game.questionPairs = pairs;
    game.questionTriplet = triplet;
    game.currentTriplet = triplet;
    
    // Start with Round 1
    game.currentRound = 0;
    game.currentRoundType = 'slider';
    game.currentQuestionInRound = 0;
    game.status = 'ROUND_INTRO';
    // Host emits 'start-round-questions' once the rules intro + countdown + round voice finish
    // (~80s in total). This is only a fallback if the host never does.
    game.timer = ROUND_INTRO_SAFETY_SECONDS;
    game.startedAt = new Date().toISOString();
    
    // Store initial scores
    game.previousScores = {};
    game.players.forEach(p => game.previousScores[p.id] = p.score);
    
    return game;
  }

  // Start the actual questions after round intro
  startRoundQuestions(roomCode: string): GameState | null {
    const game = this.games.get(roomCode);
    if (!game) return null;
    const action = roundQuestionsAction(game.status);
    if (action === 'ignore') return null;
    // Already past the intro: tell the host where the match is, without rewinding it.
    if (action === 'confirm') return game;
    this.touch(game);

    const round = ROUNDS[game.currentRound];
    if (!round) return null;
    game.status = 'PLAYING';
    game.currentQuestionInRound = 0;
    game.answers = {};
    game.answerTimestamps = {};
    game.questionReady = false;
    game.questionWaitSafetyTicks = QUESTION_ENTER_SAFETY_SECONDS;
    game.timer = Math.max(1, round.timerSeconds - ANIMATION_BUFFER) + QUESTION_LIVE_PRE_TIMER_SECONDS;
    
    // Set current question based on round type
    this.setCurrentQuestion(game);
    
    return game;
  }

  markQuestionReady(roomCode: string): GameState | null {
    const game = this.games.get(roomCode);
    if (!game || game.status !== 'PLAYING') return null;
    this.touch(game);
    if (game.questionReady) return game;
    const round = ROUNDS[game.currentRound];
    game.questionReady = true;
    game.questionWaitSafetyTicks = undefined;
    game.questionStartTime = Date.now();
    game.timer = Math.max(1, round.timerSeconds - ANIMATION_BUFFER) + QUESTION_LIVE_PRE_TIMER_SECONDS;
    return game;
  }

  private setCurrentQuestion(game: GameState): void {
    const round = ROUNDS[game.currentRound];
    game.questionStartTime = Date.now();
    game.answerTimestamps = {};
    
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
        game.currentTriplet = game.questionTriplet;
        break;
      case 'confidence':
        game.currentQuestion = game.confidenceQuestion;
        break;
    }
  }

  submitGuess(roomCode: string, playerId: string, guess: number | string | number[], windowSize?: number): boolean {
    const game = this.games.get(roomCode);
    if (!game) return false;
    const player = game.players.find(p => p.id === playerId);
    if (!canSubmitGuess({
      status: game.status,
      questionReady: game.questionReady,
      isHostSocket: playerId === game.hostId,
      isConnectedPlayer: !!player && player.connected !== false,
    })) return false;
    this.touch(game);
    
    game.answers[playerId] = guess;
    game.answerTimestamps[playerId] = Date.now();
    
    // Store window size for confidence round
    if (game.currentRoundType === 'confidence' && windowSize !== undefined) {
      game.confidenceWindows[playerId] = windowSize;
    }
    
    if (player) {
      player.currentGuess = guess;
    }

    return true;
  }

  allPlayersGuessed(roomCode: string): boolean {
    const game = this.games.get(roomCode);
    if (!game) return false;
    return livePlayersHaveAnswered(game.players, game.answers);
  }

  endRound(roomCode: string): GameState | null {
    const game = this.games.get(roomCode);
    if (!game || !canEndRound(game.status, game.questionReady)) return null;
    this.touch(game);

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

    // Record research telemetry action for each answering player
    game.players.forEach(player => {
      const guess = game.answers[player.id];
      if (guess !== undefined) {
        const responseTime = (game.answerTimestamps[player.id] && game.questionStartTime > 0)
          ? Math.max(80, game.answerTimestamps[player.id] - game.questionStartTime)
          : undefined;

        let correctVal: number | string | number[] | undefined;
        let predictionErr: number | undefined;
        let qText: string | undefined;

        if (round.type === 'slider' && game.currentQuestion) {
          correctVal = game.currentQuestion.correctPercentage;
          predictionErr = Math.abs(game.currentQuestion.correctPercentage - Number(guess));
          qText = game.currentQuestion.text;
        } else if (round.type === 'higher_lower' && game.currentPair) {
          correctVal = game.currentPair.correctAnswer;
          predictionErr = guess === correctVal ? 0 : 1;
          qText = `${game.currentPair.questionA.text} vs ${game.currentPair.questionB.text}`;
        } else if (round.type === 'ordering' && game.questionTriplet) {
          correctVal = game.questionTriplet.correctOrder;
          qText = game.questionTriplet.questions.map(q => q.text).join(' | ');
        }

        const pointsGained = Math.max(0, player.score - (game.previousScores[player.id] || 0));

        game.telemetry.push({
          type: 'game_action',
          player_id: player.id,
          round_index: game.currentRound,
          round_type: round.type,
          question_id: `r${game.currentRound}_q${game.currentQuestionInRound}`,
          question_text: qText,
          correct_answer: correctVal,
          player_guess: guess,
          prediction_error: predictionErr,
          response_time_ms: responseTime,
          points_awarded: pointsGained,
          timestamp: new Date().toISOString()
        });
      }
    });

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
    if (!game || !canAdvanceFromResults(game.status)) return null;
    this.touch(game);

    const round = ROUNDS[game.currentRound];
    if (!round) return null;
    game.currentQuestionInRound++;
    
    // Check if round is complete
    if (game.currentQuestionInRound >= round.questionCount) {
      // Show round leaderboard before advancing!
      game.status = 'ROUND_LEADERBOARD';
      // Host advances after its scoreboard voice-over finishes (~25-40s); this is only a fallback.
      game.timer = LEADERBOARD_SAFETY_SECONDS;
      return game;
    }
    
    // Continue with next question in current round
    game.status = 'PLAYING';
    game.answers = {};
    game.players.forEach(p => p.currentGuess = undefined);
    game.questionReady = false;
    game.questionWaitSafetyTicks = QUESTION_LOOP_SAFETY_SECONDS;
    game.timer = Math.max(1, round.timerSeconds - ANIMATION_BUFFER) + QUESTION_LIVE_PRE_TIMER_SECONDS;
    this.setCurrentQuestion(game);
    
    return game;
  }

  advanceFromRoundLeaderboard(roomCode: string): GameState | null {
    return this.nextRound(roomCode);
  }

  nextRound(roomCode: string): GameState | null {
    const game = this.games.get(roomCode);
    if (!game || !canAdvanceFromLeaderboard(game.status)) return null;
    this.touch(game);

    game.currentRound++;
    
    if (game.currentRound >= ROUNDS.length) {
      // Transition to research survey before game over
      game.status = 'SURVEY';
      game.timer = 180; // 3 min timer; host can advance anytime
    } else {
      // Show intro for next round
      game.currentRoundType = ROUNDS[game.currentRound].type;
      game.currentQuestionInRound = 0;
      game.status = 'ROUND_INTRO';
      // Host emits 'start-round-questions' when the round voice intro (~29-36s) finishes; fallback only.
      game.timer = ROUND_INTRO_SAFETY_SECONDS;
    }
    
    return game;
  }

  submitSurvey(roomCode: string, playerId: string, survey: Partial<PlayerSurveyData>): boolean {
    const game = this.games.get(roomCode);
    if (!game || !canSubmitSurvey(game.status, game.players.some((player) => player.id === playerId))) return false;
    this.touch(game);

    const existing = game.surveyResponses[playerId] || {
      type: 'survey_response',
      player_id: playerId,
      submitted_at: new Date().toISOString()
    };

    game.surveyResponses[playerId] = {
      ...existing,
      ...survey,
      player_id: playerId,
      submitted_at: new Date().toISOString()
    };
    game.surveyReady[playerId] = true;
    return true;
  }

  trackCtaClick(roomCode: string, playerId: string): boolean {
    const game = this.games.get(roomCode);
    if (!game || !canTrackCta(game.status, game.players.some((player) => player.id === playerId))) return false;
    this.touch(game);
    game.ctaClicks[playerId] = new Date().toISOString();
    if (game.surveyResponses[playerId]) {
      game.surveyResponses[playerId].cta_clicked = true;
      game.surveyResponses[playerId].cta_timestamp = game.ctaClicks[playerId];
    }
    return true;
  }

  async finishSurveyAndShowResults(roomCode: string): Promise<GameState | null> {
    const game = this.games.get(roomCode);
    if (!game) return null;
    const action = surveyFinishAction(game.status);
    if (action === 'ignore') return null;
    if (action === 'confirm') return game;

    game.status = 'GAME_OVER';
    game.timer = 0;
    game.gameOverAt = Date.now();
    this.touch(game);

    // Trigger async S3 and local export (demo matches are bots — never research data)
    if (!game.demo) void this.exportSessionToS3(game);

    return game;
  }

  private buildAnonPlayerMap(game: GameState): Map<string, string> {
    const map = new Map<string, string>();
    game.players.forEach((player, index) => {
      const order = player.joinOrder ?? index + 1;
      map.set(player.id, `Anon_${order}`);
    });
    return map;
  }

  async exportSessionToS3(game: GameState): Promise<void> {
    try {
      const anonBySocketId = this.buildAnonPlayerMap(game);

      const sessionStart: SessionMetadata = {
        type: 'session_start',
        room_code: game.roomCode,
        condition: game.condition,
        preset: game.preset,
        group_name: game.researchConfig?.groupName,
        group_type: game.researchConfig?.groupType,
        facilitator: game.researchConfig?.facilitator,
        notes: game.researchConfig?.notes,
        irb_protocol: game.researchConfig?.irbProtocol || 'HSE-IRB-2026-RCT-01',
        started_at: game.startedAt || new Date().toISOString(),
        total_players: game.players.length,
        players: game.players.map((player, index) => {
          const joinOrder = player.joinOrder ?? index + 1;
          const anonId = anonBySocketId.get(player.id) || `Anon_${joinOrder}`;
          return {
            id: anonId,
            name: anonId,
            join_order: joinOrder,
            avatar: player.avatar,
            final_score: player.score,
          };
        }),
      };

      const sessionEnd: SessionEndRecord = {
        type: 'session_end',
        room_code: game.roomCode,
        finished_at: new Date().toISOString(),
        completed_surveys_count: Object.keys(game.surveyResponses).length,
        cta_clicks_count: Object.keys(game.ctaClicks).length
      };

      const anonTelemetry = game.telemetry.map((action) => ({
        ...action,
        player_id: anonBySocketId.get(action.player_id) || action.player_id,
      }));

      const anonSurveys = Object.values(game.surveyResponses).map((survey) => ({
        ...survey,
        player_id: anonBySocketId.get(survey.player_id) || survey.player_id,
      }));

      await uploadSessionLogToS3(
        game.roomCode,
        sessionStart,
        anonTelemetry,
        anonSurveys,
        sessionEnd
      );
    } catch (err) {
      console.error(`[GameManager] Failed to export session ${game.roomCode} to S3:`, err);
    }
  }

  tickTimer(roomCode: string): { changed: boolean; game: GameState | null } {
    const game = this.games.get(roomCode);
    if (!game) return { changed: false, game: null };

    if (game.demo) {
      if (this.tickDemoLobby(game)) return { changed: true, game };
      this.tickDemoBots(game);
    }
    
    if (game.status === 'PLAYING' && game.questionReady === false) {
      game.questionWaitSafetyTicks = (game.questionWaitSafetyTicks ?? QUESTION_ENTER_SAFETY_SECONDS) - 1;
      if (game.questionWaitSafetyTicks <= 0) {
        return { changed: true, game: this.markQuestionReady(roomCode) || game };
      }
      return { changed: false, game };
    }

    if (game.status === 'PLAYING' || game.status === 'ROUND_RESULTS' || game.status === 'ROUND_INTRO' || game.status === 'ROUND_LEADERBOARD' || game.status === 'SURVEY') {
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

      // Auto-advance when timer hits 0 during ROUND_LEADERBOARD
      if (game.status === 'ROUND_LEADERBOARD' && game.timer <= 0) {
        this.advanceFromRoundLeaderboard(roomCode);
        return { changed: true, game };
      }

      // Auto-finish survey when timer hits 0 during SURVEY
      if (game.status === 'SURVEY' && game.timer <= 0) {
        void this.finishSurveyAndShowResults(roomCode);
        return { changed: true, game };
      }
      
      return { changed: true, game };
    }
    
    return { changed: false, game };
  }

  /**
   * Socket dropped. The room stays up.
   * Lobby players are only removed after a grace period (see the socket plugin)
   * so a refresh can reclaim the same seat.
   */
  markSocketDisconnected(socketId: string): { roomCode: string; playerId?: string; lobbyDrop: boolean } | null {
    for (const game of this.games.values()) {
      if (game.hostId === socketId) {
        game.hostConnected = false;
        game.hostDisconnectedAt = Date.now();
        console.log(`[GameManager] Host socket ${socketId} disconnected from room ${game.roomCode}. Room preserved for reconnect.`);
        return { roomCode: game.roomCode, lobbyDrop: false };
      }

      const player = game.players.find((p) => p.id === socketId);
      if (player) {
        player.connected = false;
        const lobbyDrop = game.status === 'LOBBY' && !isDemoBot(player.id);
        console.log(`[GameManager] Player ${player.name} (${socketId}) marked disconnected in room ${game.roomCode}.`);
        return { roomCode: game.roomCode, playerId: player.id, lobbyDrop };
      }
    }
    return null;
  }

  getAllGames(): Map<string, GameState> {
    return this.games;
  }

  activeGameCount(): number {
    return this.games.size;
  }

  cleanupOldGames(): string[] {
    const now = Date.now();
    const removed: string[] = [];

    for (const [roomCode, game] of this.games) {
      const endedAt = game.gameOverAt || game.lastActivityAt;
      const finished = game.status === 'GAME_OVER' && now - endedAt >= GAME_OVER_TTL_MS;
      const emptyLobby = game.status === 'LOBBY'
        && game.players.length === 0
        && !game.hostConnected
        && now - game.createdAt >= EMPTY_LOBBY_TTL_MS;
      const stalled = game.status !== 'GAME_OVER' && now - game.lastActivityAt >= STALE_ACTIVITY_TTL_MS;

      if (finished || emptyLobby || stalled) {
        this.games.delete(roomCode);
        removed.push(roomCode);
        console.log(`[GameManager] Removed room ${roomCode} (${finished ? 'finished' : emptyLobby ? 'empty lobby' : 'stale'})`);
      }
    }

    return removed;
  }

  private generateRoomCode(): string {
    const alphabet = ROOM_CODE_ALPHABET;
    for (let attempt = 0; attempt < 32; attempt++) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
        code += alphabet[randomInt(alphabet.length)];
      }
      if (!this.games.has(code)) return code;
    }
    throw new Error('Failed to allocate a unique room code');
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
