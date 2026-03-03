<script setup lang="ts">
import type { GameState, Player, Question, RoundType, QuestionPair, QuestionTriplet, ROUNDS } from '~/server/utils/gameState';

const { $socket } = useNuxtApp();
const socket = $socket;

// Round definitions (matches server)
const ROUND_INFO = [
  { type: 'slider' as RoundType, name: 'Разведка боем', emoji: '🟢', description: 'Угадай процент с помощью слайдера', questionCount: 4 },
  { type: 'higher_lower' as RoundType, name: 'Больше или Меньше?', emoji: '🟡', description: 'Где процент выше?', questionCount: 2 },
  { type: 'ordering' as RoundType, name: 'Тройная угроза', emoji: '🔴', description: 'Расставь по порядку убывания', questionCount: 1 },
];

// State
const name = ref('');
const roomInput = ref('');
const errorMsg = ref('');
const game = ref<GameState | null>(null);
const currentPlayerId = ref<string>('');
const isHostMode = ref(false); // Spectator host mode
const isReconnecting = ref(false);

// ============ HOST-ONLY DISPLAY SETTINGS ============
// When true: Results reveal, floating avatars, timer, and other non-answering UI
// are only shown on the host screen. Players only see their input controls.
// This keeps players focused and makes the host screen the "main stage".
// Set to false if you want players to see all game activity on their devices.
const mainActivitiesOnlyOnHost = true;

// Players don't need audio - host device plays all sounds for the room
const audioEnabledForPlayers = false;

// Round-specific state
const higherLowerChoice = ref<'A' | 'B' | null>(null);
const orderingItems = ref<number[]>([0, 1, 2]); // Indices of questions in current order
const confidenceCenter = ref(50);
const confidenceWindowSize = ref(20); // Default 20% window

// Session storage helpers
const saveSession = (data: { roomCode: string; playerName?: string; avatar?: string; isHost: boolean }) => {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('hse-game-session', JSON.stringify(data));
  }
};

const loadSession = () => {
  if (typeof localStorage !== 'undefined') {
    const saved = localStorage.getItem('hse-game-session');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        return null;
      }
    }
  }
  return null;
};

const clearSession = () => {
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem('hse-game-session');
  }
};

// Avatar selection - OFFLINE with DiceBear (traditional avataaars style)
import { createAvatar } from '@dicebear/core';
import { avataaars } from '@dicebear/collection';

const selectedAvatar = ref('');
const showAvatarSelect = ref(false);

// Avatar customization options (avataaars style)
const avatarOptions = ref({
  backgroundColor: '48dbfb',
  eyes: 'default',
  mouth: 'smile'
});

// Vibrant contrast colors
const backgroundColors = ['ff6b6b', 'feca57', '48dbfb', '1dd1a1', 'ff9ff3', '5f27cd', 'ee5a24', '009432', '0652DD', 'e84393', '00cec9', 'fdcb6e'];

// Eyes with Russian labels (avataaars style)
const eyeOptions = [
  { value: 'default', label: 'Обычные' },
  { value: 'happy', label: 'Счастливые' },
  { value: 'wink', label: 'Подмиг' },
  { value: 'surprised', label: 'Удивлённые' },
  { value: 'squint', label: 'Прищур' },
  { value: 'hearts', label: 'Сердечки' },
  { value: 'cry', label: 'Слёзы' },
  { value: 'side', label: 'Вбок' },
  { value: 'close', label: 'Закрытые' },
  { value: 'eyeRoll', label: 'Закатить' },
  { value: 'winkWacky', label: 'Дурашка' },
];

// Mouth with Russian labels (avataaars style)
const mouthOptions = [
  { value: 'smile', label: 'Улыбка' },
  { value: 'default', label: 'Обычный' },
  { value: 'serious', label: 'Серьёзный' },
  { value: 'twinkle', label: 'Хитрый' },
  { value: 'tongue', label: 'Язык' },
  { value: 'grimace', label: 'Гримаса' },
  { value: 'eating', label: 'Ест' },
  { value: 'vomit', label: 'Тошнит' },
  { value: 'screamOpen', label: 'Крик' },
];

// Generate avatar SVG locally (OFFLINE!) - avataaars style
const generateAvatarSvg = (options: { backgroundColor?: string; eyes?: string; mouth?: string; seed?: string }) => {
  const avatar = createAvatar(avataaars, {
    seed: options.seed || 'default',
    backgroundColor: [options.backgroundColor || '48dbfb'],
    eyes: [options.eyes || 'default'] as any,
    mouth: [options.mouth || 'smile'] as any,
  });
  return avatar.toDataUri();
};

// Current avatar preview
const currentAvatarSvg = computed(() => {
  return generateAvatarSvg({
    ...avatarOptions.value,
    seed: selectedAvatar.value || 'preview'
  });
});

// Generate avatar URL for a player (from stored options string)
const getAvatarUrl = (avatarData: string | undefined, _style?: string) => {
  if (!avatarData) {
    return generateAvatarSvg({ seed: 'default' });
  }
  
  // Parse avatar data: "seed|bgColor|eyes|mouth"
  const parts = avatarData.split('|');
  return generateAvatarSvg({
    seed: parts[0] || 'default',
    backgroundColor: parts[1] || 'b6e3f4',
    eyes: parts[2] || 'cute',
    mouth: parts[3] || 'lilSmile'
  });
};

// Randomize avatar parts
const randomizeAvatar = () => {
  avatarOptions.value.backgroundColor = backgroundColors[Math.floor(Math.random() * backgroundColors.length)] || 'b6e3f4';
  const randomEye = eyeOptions[Math.floor(Math.random() * eyeOptions.length)];
  const randomMouth = mouthOptions[Math.floor(Math.random() * mouthOptions.length)];
  avatarOptions.value.eyes = randomEye?.value || 'bulging';
  avatarOptions.value.mouth = randomMouth?.value || 'smile01';
  selectedAvatar.value = Math.random().toString(36).substring(7);
};

// Game Inputs
const guessPercentage = ref(50);
const hasGuessed = ref(false);

// ============ SCENE SYSTEM ============
// Only ONE scene active at a time - no overlaps!
type Scene = 
  | 'lobby'           // Waiting for players
  | 'countdown'       // 3, 2, 1, GO!
  | 'round_intro'     // Show round name/emoji
  | 'question_intro'  // "База знаний 2.0" typing
  | 'question'        // Show question + input
  | 'results'         // Show answers + scores
  | 'game_over';      // Final standings

const currentScene = ref<Scene>('lobby');

// Scene-specific state
const countdownNumber = ref(3);
const typedText = ref('');
const categoryText = ref('');
const revealedPercentage = ref(0);
const resultsPhase = ref<'percentage' | 'players' | 'points'>('percentage');
const revealedPlayerIndex = ref(-1);
const resultsRevealReady = ref(false);
// Staged reveal for higher/lower and ordering
const hlRevealPhase = ref<'suspense' | 'showA' | 'showB' | 'winner'>('suspense');
const orderRevealIndex = ref(-1);
const showPointsFor = ref<string[]>([]);
const showFinalScoreFor = ref<string[]>([]);
const timer = ref(30);

// Legacy refs for compatibility (will remove later)
const showQuestion = computed(() => currentScene.value === 'question');
const showIntro = computed(() => currentScene.value === 'question_intro');
const showCountdown = computed(() => currentScene.value === 'countdown');
const showReveal = computed(() => currentScene.value === 'results');

// Floating avatars - who answered vs who is waiting
const answeredPlayers = computed(() => {
  if (!game.value || game.value.status !== 'PLAYING') return [];
  return game.value.players.filter((p: Player) => game.value!.answers[p.id] !== undefined);
});

const waitingPlayers = computed(() => {
  if (!game.value || game.value.status !== 'PLAYING') return [];
  return game.value.players.filter((p: Player) => game.value!.answers[p.id] === undefined);
});

// Audio system
const isMuted = ref(false);
const musicStarted = ref(false);
const currentTrack = ref<'lobby' | 'intense'>('lobby');
const lobbyMusic = ref<HTMLAudioElement | null>(null);
const intenseMusic = ref<HTMLAudioElement | null>(null);

const initAudio = () => {
  if (lobbyMusic.value) return; // Already initialized
  
  lobbyMusic.value = new Audio('/audio/music/Campus Spy Shuffle.mp3');
  intenseMusic.value = new Audio('/audio/music/Campus Cipher Sprint.mp3');
  
  lobbyMusic.value.loop = true;
  intenseMusic.value.loop = true;
  
  lobbyMusic.value.volume = 0.4;
  intenseMusic.value.volume = 0.5;
};

const startMusic = () => {
  // No audio for players when mainActivitiesOnlyOnHost is true
  if (!isHostMode.value && !audioEnabledForPlayers) return;
  if (musicStarted.value) return;
  initAudio();
  musicStarted.value = true;
  playTrack('lobby');
};

const playTrack = (track: 'lobby' | 'intense') => {
  if (!lobbyMusic.value || !intenseMusic.value) return;
  
  currentTrack.value = track;
  
  if (track === 'lobby') {
    intenseMusic.value.pause();
    intenseMusic.value.currentTime = 0;
    if (!isMuted.value) {
      lobbyMusic.value.play().catch(() => {});
    }
  } else {
    lobbyMusic.value.pause();
    lobbyMusic.value.currentTime = 0;
    if (!isMuted.value) {
      intenseMusic.value.play().catch(() => {});
    }
  }
};

const toggleMute = () => {
  isMuted.value = !isMuted.value;
  
  if (!lobbyMusic.value || !intenseMusic.value) return;
  
  if (isMuted.value) {
    lobbyMusic.value.pause();
    intenseMusic.value.pause();
  } else {
    if (currentTrack.value === 'lobby') {
      lobbyMusic.value.play().catch(() => {});
    } else {
      intenseMusic.value.play().catch(() => {});
    }
  }
};

// Sound Effects System
const sfxCache = new Map<string, HTMLAudioElement>();
const musicDucked = ref(false);
let duckTimeout: NodeJS.Timeout | null = null;

// Duck (lower) background music when playing important SFX
const duckMusic = (duration: number = 2000) => {
  if (!lobbyMusic.value || !intenseMusic.value) return;
  
  // Lower music volume
  const targetVolume = 0.1;
  const originalLobbyVol = 0.4;
  const originalIntenseVol = 0.5;
  
  lobbyMusic.value.volume = targetVolume;
  intenseMusic.value.volume = targetVolume;
  musicDucked.value = true;
  
  // Clear any existing restore timeout
  if (duckTimeout) clearTimeout(duckTimeout);
  
  // Restore after duration
  duckTimeout = setTimeout(() => {
    if (lobbyMusic.value) lobbyMusic.value.volume = originalLobbyVol;
    if (intenseMusic.value) intenseMusic.value.volume = originalIntenseVol;
    musicDucked.value = false;
  }, duration);
};

const playSfx = (name: string, volume: number = 0.7, duckDuration: number = 0) => {
  // No audio for players when mainActivitiesOnlyOnHost is true
  if (isMuted.value || (!isHostMode.value && !audioEnabledForPlayers)) return;
  
  let baseAudio = sfxCache.get(name);
  if (!baseAudio) {
    baseAudio = new Audio(`/audio/sfx/${name}`);
    baseAudio.preload = 'auto';
    sfxCache.set(name, baseAudio);
  }
  
  // Duck music if requested
  if (duckDuration > 0) {
    duckMusic(duckDuration);
  }
  
  // Clone so repeated plays work reliably across rounds
  const audio = baseAudio.cloneNode(true) as HTMLAudioElement;
  audio.volume = volume;
  audio.currentTime = 0;
  audio.play().catch(() => {});
  return audio;
};

// Keyboard typing sound (plays continuously during typing animation)
const typingAudio = ref<HTMLAudioElement | null>(null);

const startTypingSound = () => {
  if (isMuted.value) return;
  typingAudio.value = new Audio('/audio/sfx/keyboard_typing_3s.mp3');
  typingAudio.value.volume = 0.5;
  typingAudio.value.play().catch(() => {});
};

const stopTypingSound = () => {
  if (typingAudio.value) {
    typingAudio.value.pause();
    typingAudio.value = null;
  }
};

// ============ SCENE TRANSITIONS ============

// Scene 1: Start countdown (3, 2, 1, GO!)
const startCountdownScene = () => {
  currentScene.value = 'countdown';
  countdownNumber.value = 3;
  duckMusic(8000);
  playSfx('game_start.mp3', 0.9);
  
  setTimeout(() => {
    countdownNumber.value = 2;
    setTimeout(() => {
      countdownNumber.value = 1;
      setTimeout(() => {
        countdownNumber.value = 0; // GO!
        setTimeout(() => {
          // After GO!, show round intro
          startRoundIntroScene();
        }, 1500);
      }, 1000);
    }, 1000);
  }, 1000);
};

// Scene 2: Show round intro
const startRoundIntroScene = () => {
  currentScene.value = 'round_intro';
  // Auto-advance after 4 seconds
  setTimeout(() => {
    startQuestionIntroScene();
  }, 4000);
};

// Scene 3: Question intro (typing animation)
const startQuestionIntroScene = () => {
  currentScene.value = 'question_intro';
  hasGuessed.value = false;
  timerVisible.value = false; // Hide timer during intro
  
  // Reset all round-specific inputs
  guessPercentage.value = 50;
  higherLowerChoice.value = null;
  orderingItems.value = [0, 1, 2];
  confidenceCenter.value = 50;
  confidenceWindowSize.value = 20;
  
  typedText.value = '';
  categoryText.value = '';
  
  startTypingSound();
  
  const titleText = 'База знаний 2.0';
  let i = 0;
  const typeTitle = setInterval(() => {
    if (i < titleText.length) {
      typedText.value += titleText[i];
      i++;
    } else {
      clearInterval(typeTitle);
      setTimeout(() => {
        const category = game.value?.currentQuestion?.category || 
                        (game.value?.currentRoundType === 'higher_lower' ? 'Сравнение' : 
                         game.value?.currentRoundType === 'ordering' ? 'Сортировка' : 'Вопрос');
        let j = 0;
        const typeCategory = setInterval(() => {
          if (j < category.length) {
            categoryText.value += category[j];
            j++;
          } else {
            clearInterval(typeCategory);
            stopTypingSound();
            // Pause, then show question (question_appear_v2.mp3 is 4s long)
            setTimeout(() => {
              playSfx('question_appear_v2.mp3', 0.8, 4500);
              setTimeout(() => {
                startQuestionScene();
              }, 4000);
            }, 1500);
          }
        }, 80);
      }, 1000);
    }
  }, 70);
};

// Scene 4: Show question (timer starts after 3s delay)
const timerVisible = ref(false);

const startQuestionScene = () => {
  currentScene.value = 'question';
  timerVisible.value = false; // Hide timer initially
  
  // Show timer after 3 seconds
  setTimeout(() => {
    timerVisible.value = true;
  }, 3000);
};

// Scene 5: Show results
// percentage_reveal.mp3 is 9.5s — the answer reveal phase should last ~9.5s total
const startResultsScene = () => {
  currentScene.value = 'results';
  revealedPercentage.value = 0;
  resultsPhase.value = 'percentage';
  revealedPlayerIndex.value = -1;
  resultsRevealReady.value = false;
  hlRevealPhase.value = 'suspense';
  orderRevealIndex.value = -1;
  showPointsFor.value = [];
  showFinalScoreFor.value = [];
  
  duckMusic(45000);
  playSfx('suspense_buildup.mp3', 0.7);
  
  // Small delay then show reveal container
  setTimeout(() => {
    resultsRevealReady.value = true;
  }, 0);
  
  const roundType = game.value?.currentRoundType;
  
  // After 1.5s suspense, start the 9.5s reveal audio + animation
  setTimeout(() => {
    playSfx('percentage_reveal.mp3', 0.9);
    
    if (roundType === 'slider') {
      // Slider: count up percentage over 9.5s, then show players
      setTimeout(() => {
        animatePercentage(game.value?.currentQuestion?.correctPercentage || 0);
      }, 500);
      setTimeout(() => {
        resultsPhase.value = 'players';
        revealPlayersSequentially(game.value?.players.length || 0);
      }, 10000); // after 9.5s reveal finishes
      
    } else if (roundType === 'higher_lower') {
      // Higher/Lower: staged dramatic reveal
      // 0s - show "Победитель..." title (suspense phase)
      // 2s - show option A percentage
      setTimeout(() => { hlRevealPhase.value = 'showA'; }, 2000);
      // 5s - show option B percentage  
      setTimeout(() => { hlRevealPhase.value = 'showB'; }, 5000);
      // 8s - highlight winner
      setTimeout(() => { hlRevealPhase.value = 'winner'; }, 8000);
      // 10s - move to players
      setTimeout(() => {
        resultsPhase.value = 'players';
        revealPlayersSequentially(game.value?.players.length || 0);
      }, 10000);
      
    } else if (roundType === 'ordering') {
      // Ordering: reveal each item one by one
      // 2s - show 1st place
      setTimeout(() => { orderRevealIndex.value = 0; }, 2000);
      // 5s - show 2nd place
      setTimeout(() => { orderRevealIndex.value = 1; }, 5000);
      // 8s - show 3rd place
      setTimeout(() => { orderRevealIndex.value = 2; }, 8000);
      // 10s - move to players
      setTimeout(() => {
        resultsPhase.value = 'players';
        revealPlayersSequentially(game.value?.players.length || 0);
      }, 10000);
    }
  }, 1500);
};

// Legacy compatibility
const startQuestionIntro = (gameData: GameState) => {
  startQuestionIntroScene();
};

// Watch game state to switch music
watch(() => game.value?.status, (newStatus, oldStatus) => {
  if (!musicStarted.value) return;
  
  if (newStatus === 'PLAYING') {
    playTrack('intense');
  } else if (newStatus === 'LOBBY' || newStatus === 'ROUND_RESULTS' || newStatus === 'GAME_OVER' || !newStatus) {
    playTrack('lobby');
  }
});

const myPlayer = computed(() => {
    return game.value?.players.find((p: Player) => p.id === currentPlayerId.value);
});

const sortedPlayers = computed(() => {
    if (!game.value) return [];
    return [...game.value.players].sort((a: Player, b: Player) => b.score - a.score);
});

const totalQuestions = computed(() => {
  // Total questions across all rounds: 4 + 2 + 1 = 7
  return 7;
});

// Current round info
const currentRoundInfo = computed(() => {
  if (!game.value) return ROUND_INFO[0];
  return ROUND_INFO[game.value.currentRound ?? 0] ?? ROUND_INFO[0];
});

// Total questions answered so far
const questionsAnsweredSoFar = computed(() => {
  if (!game.value) return 0;
  let total = 0;
  for (let r = 0; r < game.value.currentRound; r++) {
    total += ROUND_INFO[r].questionCount;
  }
  total += game.value.currentQuestionInRound;
  return total;
});

onMounted(() => {
  // Session recovery logic — works for both fresh connect and already-connected (page navigation)
  const trySessionRecovery = () => {
    currentPlayerId.value = socket.id || '';
    
    const session = loadSession();
    if (session && !game.value) {
      isReconnecting.value = true;
      console.log('[Client] Attempting reconnect:', session);
      
      if (session.isHost) {
        socket.emit('reconnect-host', { roomCode: session.roomCode });
      } else {
        socket.emit('reconnect-player', { 
          roomCode: session.roomCode, 
          playerName: session.playerName 
        });
      }
    }
  };
  
  const existingSession = loadSession();

  // If socket already connected (e.g., navigating from /create), recover immediately
  if (socket.connected) {
    trySessionRecovery();
  } else if (existingSession) {
    // Only auto-connect when we have a saved session to restore
    socket.connect();
  }
  
  socket.on('connect', () => {
    trySessionRecovery();
  });

  // Handle successful player reconnection
  socket.on('reconnect-success', ({ player, game: gameData }) => {
    console.log('[Client] Player reconnected successfully!', player);
    isReconnecting.value = false;
    isHostMode.value = false;
    game.value = gameData;
    currentPlayerId.value = player.id;
    name.value = player.name;
    
    // Restore game state based on current status
    if (gameData.status === 'PLAYING') {
      const myGuess = gameData.answers[player.id];
      hasGuessed.value = myGuess !== undefined;
      currentScene.value = 'question';
    } else if (gameData.status === 'ROUND_RESULTS') {
      currentScene.value = 'results';
      resultsRevealReady.value = true;
      hlRevealPhase.value = 'winner';
      orderRevealIndex.value = 2;
    } else if (gameData.status === 'GAME_OVER') {
      currentScene.value = 'game_over';
    }
    
    startMusic();
  });

  socket.on('reconnect-failed', (msg) => {
    console.log('[Client] Reconnect failed:', msg);
    isReconnecting.value = false;
    clearSession();
  });

  // Handle host reconnect (via host-mode + update-game)
  socket.on('host-mode', (isHost: boolean) => {
    isHostMode.value = isHost;
    isReconnecting.value = false;
    console.log('[Client] Host mode:', isHost);
    if (isHost) {
      startMusic();
    }
  });

  socket.on('update-game', (updatedGame: GameState) => {
    const oldStatus = game.value?.status;
    const oldPlayerCount = game.value?.players.length || 0;
    const newPlayerCount = updatedGame.players.length;
    
    // Sound: New player joined
    if (newPlayerCount > oldPlayerCount && updatedGame.status === 'LOBBY') {
      playSfx('player_join.mp3', 0.6);
    }
    
    // ============ CAPTURE OLD STATE BEFORE ANY UPDATES ============
    const oldQuestionInRound = game.value?.currentQuestionInRound;
    const oldAnswersCount = game.value ? Object.keys(game.value.answers).length : 0;
    
    // ============ SCENE TRANSITIONS FROM SERVER STATE ============
    
    // Game started! (LOBBY → ROUND_INTRO on server)
    if (oldStatus === 'LOBBY' && updatedGame.status === 'ROUND_INTRO') {
      if (currentScene.value === 'lobby') {
        startCountdownScene();
      }
    game.value = updatedGame;
      return;
    }
    
    // If we're in a client-side animation scene, just update game state
    if (currentScene.value === 'countdown' || 
        currentScene.value === 'round_intro' || 
        currentScene.value === 'question_intro') {
      game.value = updatedGame;
      return;
    }
    
    // Update game state NOW (after early returns, before scene logic)
    game.value = updatedGame;
    timer.value = updatedGame.timer;
    
    // Track player's guess status (always update this for reactivity)
    if (!isHostMode.value && updatedGame.status === 'PLAYING') {
        const myGuess = updatedGame.answers[currentPlayerId.value];
        hasGuessed.value = myGuess !== undefined;
    }
    
    // Sound: All players ready
    if (updatedGame.status === 'PLAYING') {
      const allAnswered = Object.keys(updatedGame.answers).length === updatedGame.players.length;
      if (allAnswered && oldAnswersCount < updatedGame.players.length && updatedGame.players.length > 0) {
        playSfx('all_ready.mp3', 0.5);
      }
    }
    
    // New round intro from server (after results)
    if (updatedGame.status === 'ROUND_INTRO' && oldStatus === 'ROUND_RESULTS') {
      startRoundIntroScene();
    }
    
    // Server moved to PLAYING - start question intro if needed
    if (updatedGame.status === 'PLAYING') {
      // Case 1: Coming from ROUND_RESULTS (next question in same round)
      if (oldStatus === 'ROUND_RESULTS') {
        startQuestionIntroScene();
      }
      // Case 2: New question within same round
      else if (oldStatus === 'PLAYING' && 
               oldQuestionInRound !== undefined && 
               oldQuestionInRound !== updatedGame.currentQuestionInRound &&
               currentScene.value === 'question') {
        startQuestionIntroScene();
      }
    }
    
    // Server moved to ROUND_RESULTS - start results scene
    if (updatedGame.status === 'ROUND_RESULTS' && oldStatus !== 'ROUND_RESULTS') {
      startResultsScene();
    }
    
    // Game over
    if (updatedGame.status === 'GAME_OVER' && oldStatus !== 'GAME_OVER') {
      currentScene.value = 'game_over';
    }
  });

  socket.on('game-ended', () => {
    game.value = null;
    isHostMode.value = false;
    clearSession(); // Clear saved session
    errorMsg.value = 'Игра завершена';
    setTimeout(() => errorMsg.value = '', 3000);
  });

  socket.on('error', (msg) => {
    errorMsg.value = msg;
    setTimeout(() => errorMsg.value = '', 3000);
  });
});

// Cleanup socket listeners on unmount to prevent stacking when navigating between pages
onUnmounted(() => {
  socket.off('connect');
  socket.off('reconnect-success');
  socket.off('reconnect-failed');
  socket.off('host-mode');
  socket.off('update-game');
  socket.off('game-ended');
  socket.off('error');
});

// Sequential player reveal for results - JACKBOX STYLE (~30s total)
const revealPlayersSequentially = (totalPlayers: number) => {
    let currentIndex = 0;
    
    const revealNext = () => {
        if (currentIndex >= totalPlayers) {
            // All players revealed - pause before showing points
            setTimeout(() => {
                resultsPhase.value = 'points';
                revealPointsSequentially();
            }, 3000);
            return;
        }
        
        revealedPlayerIndex.value = currentIndex;
        playSfx('player_slide_in.mp3', 0.7);
        currentIndex++;
        
        // Schedule next reveal
        setTimeout(revealNext, 2500);
    };
    
    revealNext();
};

// Sequential points reveal - JACKBOX STYLE
const revealPointsSequentially = () => {
    if (!game.value) return;
    const players = game.value.players;
    let i = 0;
    
    const revealNextPoints = () => {
        if (i < players.length) {
            const player = players[i];
            const points = getScoreDiff(player.id);
            showPointsFor.value.push(player.id);
            
            // Play appropriate sound based on points
            if (points === 1000) {
                playSfx('points_pop_perfect.mp3', 0.8);
            } else if (points > 0) {
                playSfx('points_pop_good.mp3', 0.7);
            } else {
                playSfx('points_pop_zero.mp3', 0.6);
            }
            
            i++;
            // Pause after each - Perfect: 2.5s, Good: 2s, Zero: 1.8s
            const pauseTime = points === 1000 ? 2500 : points > 0 ? 2000 : 1800;
            setTimeout(() => {
                // Hide points overlay, show final score for this player
                showPointsFor.value = showPointsFor.value.filter((id) => id !== player.id);
                if (!showFinalScoreFor.value.includes(player.id)) {
                    showFinalScoreFor.value.push(player.id);
                }
                // Small pause to let final score land before next
                setTimeout(revealNextPoints, 800);
            }, pauseTime);
        } else {
            // All done - pause then applause
            setTimeout(() => {
                playSfx('applause.mp3', 0.6);
                
                // After applause, advance to next question (host only)
                if (isHostMode.value) {
                    setTimeout(() => {
                        socket.emit('next-question', game.value?.roomCode);
                    }, 3000);
                }
            }, 2000);
        }
    };
    revealNextPoints();
};

const animatePercentage = (target: number) => {
    const duration = 9000; // ~9s to match percentage_reveal.mp3 (9.5s)
    const start = 0;
    const startTime = Date.now();
    
    const animate = () => {
        const elapsed = Date.now() - startTime;
        const progress = Math.min(elapsed / duration, 1);
        
        // Easing function for dramatic effect - slow at end
        const eased = 1 - Math.pow(1 - progress, 4);
        revealedPercentage.value = Math.round(start + (target - start) * eased);
        
        if (progress < 1) {
            requestAnimationFrame(animate);
        }
    };
    animate();
};

// Actions — createGame removed, now handled by /create page

const openAvatarSelect = () => {
  if (!name.value || !roomInput.value) return error('Введите имя и код комнаты');
  // Generate random avatar
  randomizeAvatar();
  showAvatarSelect.value = true;
};

const joinGame = () => {
  if (!selectedAvatar.value) return error('Выбери аватар');
  startMusic();
  
  const roomCode = roomInput.value.toUpperCase();
  const playerName = name.value;
  const avatarData = `${selectedAvatar.value}|${avatarOptions.value.backgroundColor}|${avatarOptions.value.eyes}|${avatarOptions.value.mouth}`;
  
  const emitJoin = () => {
    socket.emit('join-game', { 
      roomCode, 
      name: playerName,
      avatar: avatarData
    });
    
    // Save session for reconnection
    saveSession({ roomCode, playerName, avatar: avatarData, isHost: false });
    
    showAvatarSelect.value = false;
  };

  if (socket.connected) {
    emitJoin();
    return;
  }

  socket.once('connect', emitJoin);
  socket.connect();
};

const startGame = () => {
    socket.emit('start-game', game.value?.roomCode);
};

const submitGuess = () => {
    if (hasGuessed.value) return;
    playSfx('answer_lock.mp3', 0.7);
    
    const roundType = game.value?.currentRoundType;
    let guess: number | string | number[] = guessPercentage.value;
    
    if (roundType === 'higher_lower') {
      guess = higherLowerChoice.value || 'A';
    } else if (roundType === 'ordering') {
      guess = [...orderingItems.value];
    }
    
    socket.emit('submit-guess', { roomCode: game.value?.roomCode, guess });
    hasGuessed.value = true;
};

// Higher/Lower choice
const submitHigherLower = (choice: 'A' | 'B') => {
  higherLowerChoice.value = choice;
  submitGuess();
};

// Ordering drag helpers
const moveOrderItem = (fromIndex: number, direction: 'up' | 'down') => {
  const toIndex = direction === 'up' ? fromIndex - 1 : fromIndex + 1;
  if (toIndex < 0 || toIndex >= orderingItems.value.length) return;
  
  const items = [...orderingItems.value];
  const temp = items[fromIndex];
  items[fromIndex] = items[toIndex]!;
  items[toIndex] = temp!;
  orderingItems.value = items;
};

const revealRound = () => {
    socket.emit('reveal-round', game.value?.roomCode);
};

const nextQuestion = () => {
    // Scene will change automatically when server responds
    socket.emit('next-question', game.value?.roomCode);
};

const error = (msg: string) => {
    errorMsg.value = msg;
    setTimeout(() => errorMsg.value = '', 3000);
};

const getScoreDiff = (playerId: string) => {
    if (!game.value) return 0;
    
    // Use server-calculated scores (current score - previous score)
    const currentScore = game.value.players.find((p: Player) => p.id === playerId)?.score || 0;
    const previousScore = game.value.previousScores?.[playerId] || 0;
    return currentScore - previousScore;
};

// Accuracy percentage (0-100) for the Guesspionage-style bar
const getAccuracyPercent = (playerId: string) => {
    if (!game.value) return 0;
    const points = getScoreDiff(playerId);
    const roundType = game.value.currentRoundType;
    
    if (roundType === 'slider') {
      // 1000 → 100%, 500 → 70%, 250 → 40%, 0 → 10%
      if (points >= 1000) return 100;
      if (points >= 500) return 70;
      if (points >= 250) return 40;
      return 10;
    } else if (roundType === 'higher_lower') {
      return points > 0 ? 100 : 0;
    } else if (roundType === 'ordering') {
      if (points >= 3000) return 100;
      if (points >= 1000) return 55;
      return 10;
    }
    return 0;
};

// Accuracy label text
const getAccuracyLabel = (playerId: string) => {
    const points = getScoreDiff(playerId);
    const roundType = game.value?.currentRoundType;
    
    if (roundType === 'slider') {
      if (points >= 1000) return 'ИДЕАЛЬНО';
      if (points >= 500) return 'БЛИЗКО';
      if (points >= 250) return 'НЕПЛОХО';
      return 'МИМО';
    } else if (roundType === 'higher_lower') {
      return points > 0 ? 'ВЕРНО' : 'НЕВЕРНО';
    } else if (roundType === 'ordering') {
      if (points >= 3000) return 'ВСЁ ВЕРНО';
      if (points >= 1000) return 'ЧАСТИЧНО';
      return 'МИМО';
    }
    return '';
};

// Bar color based on accuracy
const getAccuracyBarColor = (playerId: string) => {
    const pct = getAccuracyPercent(playerId);
    if (pct >= 90) return 'from-yellow-400 to-amber-500'; // gold/perfect
    if (pct >= 60) return 'from-green-400 to-emerald-500';
    if (pct >= 30) return 'from-orange-400 to-amber-500';
    return 'from-red-500 to-red-600';
};

// Border glow based on accuracy
const getAccuracyGlow = (playerId: string) => {
    const pct = getAccuracyPercent(playerId);
    if (pct >= 90) return 'border-yellow-400 shadow-[0_0_20px_rgba(250,204,21,0.5)]';
    if (pct >= 60) return 'border-green-400 shadow-[0_0_15px_rgba(74,222,128,0.4)]';
    if (pct >= 30) return 'border-orange-400 shadow-[0_0_10px_rgba(251,146,60,0.3)]';
    return 'border-red-500/60';
};

// Format player answer based on round type
const formatPlayerAnswer = (playerId: string) => {
    if (!game.value) return '?';
    const answer = game.value.answers[playerId];
    
    switch (game.value.currentRoundType) {
        case 'slider':
            return `${answer}%`;
        case 'higher_lower':
            return answer === 'A' ? 'A' : 'B';
        case 'ordering': {
            const guess = answer as number[];
            const correct = game.value.questionTriplet?.correctOrder;
            if (!guess || !correct) return '?';
            let right = 0;
            for (let i = 0; i < 3; i++) {
              if (guess[i] === correct[i]) right++;
            }
            return `${right}/3`;
        }
        default:
            return String(answer);
    }
};
</script>

<template>
  <div class="min-h-screen text-white font-sans overflow-hidden relative bg-[#0a0515]">
    <!-- Background Image -->
    <div class="fixed inset-0 z-0 min-h-screen min-w-full">
      <img 
        src="/images/backgrounds/game_bg.png" 
        alt="" 
        class="w-full h-full min-w-full min-h-full object-cover object-center"
      >
      <!-- Center spotlight overlay - solid in center, transparent on sides -->
      <div class="absolute inset-0 center-spotlight"></div>
      <!-- Top/bottom darkening -->
      <div class="absolute inset-0 bg-gradient-to-b from-black/40 via-transparent to-black/50"></div>
    </div>
    
    <!-- Animated light effects -->
    <div class="fixed inset-0 overflow-hidden pointer-events-none z-1">
      <div class="absolute -top-1/2 -left-1/2 w-full h-full bg-gradient-to-br from-pink-500/10 to-transparent rounded-full blur-3xl animate-pulse"></div>
      <div class="absolute -bottom-1/2 -right-1/2 w-full h-full bg-gradient-to-tl from-cyan-500/10 to-transparent rounded-full blur-3xl animate-pulse" style="animation-delay: 1s;"></div>
    </div>

    <div class="relative z-10 min-h-screen flex flex-col items-center p-4">
    <!-- Header -->
      <header class="w-full flex justify-center items-center max-w-6xl relative">
        <!-- Logo - centered and large like Jackbox -->
        <img 
          src="/images/graphics/logo_v1.png" 
          alt="ВШЭшпионаж" 
          class="h-40 md:h-56 lg:h-72 xl:h-80 2xl:h-96 w-auto max-w-[90vw] object-contain drop-shadow-2xl hover:scale-105 transition-transform"
        >
        
        <!-- Controls moved to top right corner -->
        <div class="absolute right-2 md:right-4 top-2 md:top-4 flex items-center gap-2 md:gap-4">
          <!-- Room Code (only for players, host has big display) -->
          <div v-if="game && !isHostMode" class="bg-black/40 backdrop-blur px-3 md:px-6 py-1 md:py-2 rounded-full border-2 border-white/20">
            <span class="text-purple-200 text-xs md:text-sm font-bold">Код:</span>
            <span class="font-mono font-black text-base md:text-2xl ml-1 md:ml-2 text-white">{{ game.roomCode }}</span>
          </div>
          
          <!-- Music Control (host only when mainActivitiesOnlyOnHost) -->
          <button 
            v-if="musicStarted && (isHostMode || audioEnabledForPlayers)"
            @click="toggleMute"
            class="w-10 h-10 md:w-12 md:h-12 rounded-full bg-black/40 backdrop-blur border-2 border-white/20 flex items-center justify-center hover:bg-white/20 transition-all hover:scale-110"
            :title="isMuted ? 'Включить музыку' : 'Выключить музыку'"
          >
            <span class="text-xl md:text-2xl emo">{{ isMuted ? '🔇' : '🔊' }}</span>
          </button>
       </div>
    </header>

      <!-- HOST: Big Join Code Display (Jackbox sticker style) -->
      <Transition name="fade">
        <div v-if="game && isHostMode" class="fixed top-4 left-4 z-30 transform -rotate-3">
          <!-- Simple chunky sticker -->
          <div class="bg-yellow-400 rounded-2xl p-4 md:p-5 border-[6px] border-black shadow-[8px_8px_0_0_#000]">
            <div class="text-black text-sm md:text-lg font-black uppercase">Играй на</div>
            <div class="text-black text-2xl md:text-4xl font-black">hsespionage.ru</div>
            
            <div class="mt-3 bg-black rounded-xl p-3 md:p-4">
              <div class="text-yellow-400 text-xs md:text-sm font-black uppercase text-center mb-1">Код комнаты</div>
              <div class="text-white text-5xl md:text-7xl lg:text-8xl font-black font-mono text-center tracking-wider">
                {{ game.roomCode }}
              </div>
            </div>
          </div>
        </div>
      </Transition>

      <!-- Reconnecting Overlay -->
      <Transition name="fade">
        <div v-if="isReconnecting" class="fixed inset-0 z-[100] flex items-center justify-center" style="background: rgba(0,0,0,0.95);">
          <div class="text-center">
            <div class="text-4xl mb-4 animate-bounce"><span class="emo">🔄</span></div>
            <div class="text-xl font-black text-white mb-2">Переподключение...</div>
            <div class="text-purple-300 text-sm">Восстанавливаем твою сессию</div>
          </div>
        </div>
      </Transition>

    <!-- Error Toast -->
      <Transition name="bounce">
        <div v-if="errorMsg" class="fixed top-24 bg-red-500/90 backdrop-blur px-8 py-4 rounded-2xl shadow-2xl z-50 border border-red-400">
          <span class="font-bold">{{ errorMsg }}</span>
    </div>
      </Transition>

    <!-- VIEW: LANDING -->
      <Transition name="fade">
        <div v-if="!game" class="mt-2 md:mt-10 w-full max-w-md px-4">
          <div class="game-card p-4 md:p-8">
            <div class="text-center mb-4 md:mb-8">
              <p class="text-purple-200 text-sm md:text-lg">Угадай, сколько студентов ВШЭ...</p>
        </div>

            <div class="space-y-3 md:space-y-6">
              <div class="flex items-center gap-2 md:gap-4">
                <div class="flex-1 h-px bg-white/30 rounded"></div>
                <span class="text-yellow-300 font-black text-xs md:text-lg">ПРИСОЕДИНИТЬСЯ</span>
                <div class="flex-1 h-px bg-white/30 rounded"></div>
              </div>

              <!-- PLAYER: Join game -->
              <div>
                <input 
                  v-model="name" 
                  type="text" 
                  class="game-input text-sm md:text-lg mb-2"
                  placeholder="Твоё имя"
                >
              </div>

        <div class="flex gap-2">
                <input 
                  v-model="roomInput" 
                  type="text" 
                  class="game-input flex-1 text-center tracking-widest text-sm md:text-lg"
                  placeholder="КОД"
                  maxlength="4"
                >
                <button 
                  @click="openAvatarSelect" 
                  class="btn-jackbox btn-green px-4 md:px-8 text-sm md:text-base"
                >
                  ДАЛЕЕ
           </button>
        </div>
      </div>
    </div>
        </div>
      </Transition>

      <!-- AVATAR SELECTION MODAL (Offline with customization!) -->
      <Transition name="fade">
        <div v-if="showAvatarSelect" class="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto" style="background: rgba(0,0,0,0.9);">
          <div class="game-card p-3 md:p-5 max-w-sm w-full my-2">
            <h2 class="text-lg md:text-xl font-black text-center">Создай аватар!</h2>
            <p class="text-purple-300 text-center text-xs mb-2">{{ name }}, настрой робота</p>
            
            <!-- Avatar preview + Randomize -->
            <div class="flex items-center justify-center gap-3 mb-3">
              <div class="w-20 h-20 md:w-24 md:h-24 rounded-xl border-3 border-yellow-400 shadow-[3px_3px_0_0_#000] overflow-hidden flex-shrink-0">
                <img :src="currentAvatarSvg" alt="Твой аватар" class="w-full h-full">
              </div>
              <button 
                @click="randomizeAvatar"
                class="bg-purple-600 hover:bg-purple-500 text-white font-black px-3 py-1.5 rounded-lg text-xs transition-all hover:scale-105"
              >
                <span class="emo">🎲</span> Случайный
              </button>
            </div>
            
            <!-- Background Color -->
            <div class="mb-3">
              <div class="text-yellow-300 text-xs font-black uppercase mb-1">Цвет фона</div>
              <div class="flex flex-wrap gap-1.5 justify-center">
                <button
                  v-for="color in backgroundColors"
                  :key="color"
                  @click="avatarOptions.backgroundColor = color"
                  class="w-6 h-6 rounded border-2 transition-all hover:scale-110"
                  :class="avatarOptions.backgroundColor === color ? 'border-white scale-110' : 'border-transparent'"
                  :style="{ backgroundColor: '#' + color }"
                ></button>
              </div>
            </div>
            
            <!-- Eyes -->
            <div class="mb-3">
              <div class="text-yellow-300 text-xs font-black uppercase mb-1">Глаза</div>
              <div class="flex flex-wrap gap-1 justify-center">
                <button
                  v-for="eye in eyeOptions"
                  :key="eye.value"
                  @click="avatarOptions.eyes = eye.value"
                  class="px-2 py-0.5 rounded text-[10px] font-bold transition-all"
                  :class="avatarOptions.eyes === eye.value ? 'bg-yellow-400 text-black' : 'bg-white/10 text-white hover:bg-white/20'"
                >
                  {{ eye.label }}
                </button>
              </div>
            </div>
            
            <!-- Mouth -->
            <div class="mb-3">
              <div class="text-yellow-300 text-xs font-black uppercase mb-1">Рот</div>
              <div class="flex flex-wrap gap-1 justify-center">
                <button
                  v-for="mouth in mouthOptions"
                  :key="mouth.value"
                  @click="avatarOptions.mouth = mouth.value"
                  class="px-2 py-0.5 rounded text-[10px] font-bold transition-all"
                  :class="avatarOptions.mouth === mouth.value ? 'bg-yellow-400 text-black' : 'bg-white/10 text-white hover:bg-white/20'"
                >
                  {{ mouth.label }}
                </button>
              </div>
            </div>
            
            <!-- Action buttons -->
            <div class="flex gap-2 mt-3">
              <button 
                @click="showAvatarSelect = false"
                class="btn-jackbox btn-pink flex-1 text-xs py-2"
              >
                Назад
              </button>
              <button 
                @click="joinGame"
                class="btn-jackbox btn-green flex-1 text-xs py-2"
              >
                <span class="emo"></span> Играть!
              </button>
            </div>
          </div>
        </div>
      </Transition>

    <!-- GAME CONTAINER -->
      <div v-if="game" class="w-full max-w-5xl flex flex-col items-center mt-4">
        
        <!-- VIEW: LOBBY -->
        <Transition name="slide">
        <div v-if="game.status === 'LOBBY'" class="w-full text-center">
            <div class="mb-8">
              <h2 class="text-4xl font-black mb-2">Комната ожидания</h2>
              <p class="text-purple-300 text-lg">Поделись кодом <span class="font-mono font-bold text-white bg-white/20 px-3 py-1 rounded">{{ game.roomCode }}</span> с друзьями!</p>
            </div>
             
             <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-12">
              <TransitionGroup name="player">
                <div 
                  v-for="(player, index) in game.players" 
                  :key="player.id" 
                  class="player-card flex flex-col items-center transform transition-all hover:scale-105 hover:-translate-y-1"
                  :style="{ animationDelay: `${index * 100}ms` }"
                >
                  <div class="w-16 h-16 md:w-20 md:h-20 mb-3 rounded-xl bg-white/10 p-1 animate-bounce" :style="{ animationDelay: `${index * 200}ms` }">
                    <img 
                      :src="getAvatarUrl(player.avatar || 'default', 'fun-emoji')" 
                      :alt="player.name"
                      class="w-full h-full"
                    >
                 </div>
                  <div class="font-black text-lg truncate w-full text-center drop-shadow">{{ player.name }}</div>
             </div>
              </TransitionGroup>
              
              <!-- Empty slots -->
              <div 
                v-for="i in Math.max(0, 4 - game.players.length)" 
                :key="'empty-' + i"
                class="player-card-empty flex flex-col items-center justify-center"
              >
                <div class="w-16 h-16 md:w-20 md:h-20 mb-2 rounded-xl bg-white/5 flex items-center justify-center">
                  <span class="text-3xl emo">❓</span>
                </div>
                <div class="text-sm font-bold">Ждём...</div>
              </div>
            </div>

            <div v-if="isHostMode">
              <button 
                @click="startGame" 
                :disabled="game.players.length < 1"
                class="btn-jackbox btn-green text-xl md:text-2xl px-8 md:px-16 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span class="emo">🚀</span> Начать игру!
             </button>
              <p class="text-purple-200 mt-4 font-bold">{{ game.players.length }} игрок(ов) готовы</p>
        </div>
            <div v-else class="text-purple-300 animate-pulse text-lg md:text-xl">
              <span class="inline-block animate-bounce emo">⏳</span> Ждём начала игры...
            </div>
          </div>
        </Transition>

        <!-- VIEW: COUNTDOWN (3, 2, 1, GO!) -->
        <Transition name="fade">
          <div v-if="currentScene === 'countdown'" class="fixed inset-0 z-[100] flex items-center justify-center" style="background: rgba(0,0,0,0.95);">
            <div class="text-center">
              <Transition name="countdown" mode="out-in">
                <div :key="countdownNumber" class="relative">
                  <div v-if="countdownNumber > 0" 
                    class="text-[12rem] md:text-[16rem] font-black text-white leading-none"
                    style="text-shadow: 0 0 60px rgba(168,85,247,0.8), 0 0 120px rgba(236,72,153,0.5);"
                  >{{ countdownNumber }}</div>
                  <div v-else 
                    class="text-[8rem] md:text-[12rem] font-black text-yellow-400 leading-none"
                    style="text-shadow: 0 0 60px rgba(250,204,21,0.8);"
                  >GO!</div>
                </div>
              </Transition>
              <div class="text-purple-300 text-xl md:text-2xl font-bold mt-8 uppercase tracking-widest">
                {{ countdownNumber > 0 ? 'Приготовьтесь!' : '' }}
              </div>
            </div>
          </div>
        </Transition>

        <!-- VIEW: ROUND INTRO (New round announcement) -->
        <Transition name="fade">
          <div v-if="currentScene === 'round_intro'" class="fixed inset-0 z-50 flex flex-col items-center justify-center" style="background: rgba(0,0,0,0.95);">
            <div class="text-center px-4">
              <!-- Round Number -->
              <div class="text-purple-400 text-xl md:text-2xl font-bold uppercase tracking-widest mb-4 animate-pulse">
                Раунд {{ game.currentRound + 1 }} из 3
              </div>
              
              <!-- Round Emoji -->
              <div class="text-[6rem] md:text-[8rem] mb-4 animate-bounce">
                <span class="emo">{{ currentRoundInfo.emoji }}</span>
              </div>
              
              <!-- Round Name -->
              <h1 class="text-4xl md:text-6xl lg:text-7xl font-black text-white mb-4 drop-shadow-lg"
                style="text-shadow: 0 0 40px rgba(168,85,247,0.6);">
                {{ currentRoundInfo.name }}
              </h1>
              
              <!-- Round Description -->
              <p class="text-xl md:text-2xl text-purple-300 mb-8">
                {{ currentRoundInfo.description }}
              </p>
              
              <!-- Question count -->
              <div class="inline-block bg-white/10 backdrop-blur px-6 py-3 rounded-xl border border-white/20">
                <span class="text-yellow-400 font-black text-lg">{{ currentRoundInfo.questionCount }}</span>
                <span class="text-white/70 ml-2">{{ currentRoundInfo.questionCount === 1 ? 'вопрос' : 'вопроса' }}</span>
              </div>
              
              <!-- Countdown -->
              <div class="mt-8 text-white/50 text-lg">
                Начнётся через <span class="text-yellow-300 font-mono font-bold text-2xl">{{ timer }}</span>
              </div>
            </div>
          </div>
        </Transition>

        <!-- VIEW: QUESTION INTRO (Typing animation) -->
        <Transition name="fade">
          <div v-if="currentScene === 'question_intro'" class="fixed inset-0 z-40 flex flex-col items-center justify-center" style="background: rgba(0,0,0,0.95);">
            <div class="text-center px-4">
              <div class="font-mono text-green-400 text-2xl md:text-4xl lg:text-5xl mb-6 tracking-wide">
                <span class="text-purple-500">&gt;</span> {{ typedText }}<span class="animate-pulse text-white">_</span>
              </div>
              <div v-if="categoryText" class="mt-8">
                <div class="text-yellow-400 text-4xl md:text-6xl lg:text-7xl font-black uppercase tracking-wider drop-shadow-lg">
                  {{ categoryText }}<span class="animate-pulse text-white">_</span>
                </div>
              </div>
            </div>
            <div v-if="typedText.length > 10" class="mt-12 flex gap-3">
              <div class="w-4 h-4 md:w-5 md:h-5 bg-purple-500 rounded-full animate-bounce" style="animation-delay: 0ms"></div>
              <div class="w-4 h-4 md:w-5 md:h-5 bg-pink-500 rounded-full animate-bounce" style="animation-delay: 150ms"></div>
              <div class="w-4 h-4 md:w-5 md:h-5 bg-cyan-500 rounded-full animate-bounce" style="animation-delay: 300ms"></div>
            </div>
          </div>
        </Transition>

        <!-- VIEW: QUESTION (PLAYING) -->
        <Transition name="slide">
          <div v-if="currentScene === 'question' && game.status === 'PLAYING'" class="w-full max-w-3xl px-2 md:px-0">
            <!-- Progress bar -->
            <div class="mb-2 md:mb-6">
              <div class="flex justify-between text-xs md:text-sm text-purple-300 mb-1">
                <span>{{ currentRoundInfo.emoji }} {{ currentRoundInfo.name }} — Вопрос {{ game.currentQuestionInRound + 1 }}/{{ currentRoundInfo.questionCount }}</span>
              </div>
              <div class="w-full bg-black/30 h-1 md:h-2 rounded-full overflow-hidden">
                <div 
                  class="bg-gradient-to-r from-pink-500 to-purple-500 h-full transition-all duration-500"
                  :style="{ width: ((questionsAnsweredSoFar + 1) / totalQuestions * 100) + '%' }"
                ></div>
              </div>
            </div>

            <!-- ==================== ROUND 1: SLIDER ==================== -->
            <template v-if="game.currentRoundType === 'slider'">
              <!-- Question Card -->
              <Transition name="question">
                <div v-if="showQuestion" class="question-card p-4 md:p-10 mb-3 md:mb-8 text-center">
                  <div v-if="game.currentQuestion?.category" class="inline-block bg-yellow-400 text-black px-2 md:px-4 py-1 rounded-full text-xs md:text-sm font-black mb-2 md:mb-4 uppercase tracking-wider">
                    {{ game.currentQuestion.category }}
                  </div>
                  <h2 class="text-lg md:text-3xl font-black leading-snug md:leading-relaxed drop-shadow-lg">
                    {{ game.currentQuestion?.text }}
                </h2>
            </div>
              </Transition>

              <!-- PLAYER VIEW: Slider controls -->
              <Transition name="fade">
                <div v-if="!isHostMode && showQuestion" class="game-card p-3 md:p-8">
                 <div v-if="!hasGuessed">
                    <div class="text-center mb-3 md:mb-6">
                      <span class="text-yellow-300 text-xs md:text-lg font-bold drop-shadow">Твой ответ:</span>
                      <div class="text-5xl md:text-8xl font-black text-white drop-shadow-lg" style="text-shadow: 3px 3px 0 #7c3aed;">
                        {{ guessPercentage }}%
                      </div>
                    </div>
                    <div class="relative mb-4 md:mb-8">
                      <input type="range" min="0" max="100" v-model.number="guessPercentage" class="w-full h-3 md:h-4 bg-white/20 rounded-full appearance-none cursor-pointer slider">
                      <div class="flex justify-between text-xs md:text-sm text-white/70 mt-2 font-bold">
                        <span>0%</span><span>50%</span><span>100%</span>
                      </div>
                    </div>
                    <button @click="submitGuess" class="btn-jackbox btn-green w-full text-base md:text-xl py-3 md:py-4">
                      <span class="emo">🔒</span> Зафиксировать!
                     </button>
                 </div>
                  <div v-else class="text-center py-4 md:py-8">
                    <div class="text-2xl md:text-3xl font-black text-green-400 drop-shadow-lg mb-2">Ответ принят!</div>
                    <div class="text-white text-base md:text-lg">Ты выбрал: <span class="font-black text-yellow-300 text-xl md:text-2xl">{{ game.answers[currentPlayerId] }}%</span></div>
                    <div class="text-purple-300 text-xs md:text-sm mt-2 animate-pulse">Ожидание других игроков...</div>
                 </div>
            </div>
              </Transition>
            </template>

            <!-- ==================== ROUND 2: HIGHER/LOWER ==================== -->
            <template v-if="game.currentRoundType === 'higher_lower'">
              <Transition name="question">
                <div v-if="showQuestion && !isHostMode && !hasGuessed" class="w-full">
                  <div class="text-center text-purple-300 text-lg md:text-xl font-bold mb-4">Где процент ВЫШЕ?</div>
                  <div class="flex flex-col gap-4">
                    <!-- Option A -->
                    <button 
                      @click="submitHigherLower('A')"
                      class="relative group rounded-3xl overflow-hidden border-4 border-blue-500 hover:border-blue-300 transition-all hover:scale-[1.01] active:scale-[0.98] w-full"
                      style="background: linear-gradient(90deg, #1e40af 0%, #1e3a8a 100%);"
                    >
                      <div class="flex items-center gap-4 p-5 md:p-6">
                        <div class="bg-blue-400 text-blue-900 w-12 h-12 rounded-full flex items-center justify-center font-black text-2xl flex-shrink-0">A</div>
                        <div class="text-white text-lg md:text-2xl font-black text-left leading-snug flex-1">
                          {{ game.currentPair?.questionA?.text?.replace('Какой процент студентов ', '').replace('?', '') }}
                        </div>
                      </div>
                    </button>
                    
                    <div class="text-center text-purple-400 font-black text-sm uppercase tracking-widest">или</div>
                    
                    <!-- Option B -->
                    <button 
                      @click="submitHigherLower('B')"
                      class="relative group rounded-3xl overflow-hidden border-4 border-red-500 hover:border-red-300 transition-all hover:scale-[1.01] active:scale-[0.98] w-full"
                      style="background: linear-gradient(90deg, #dc2626 0%, #991b1b 100%);"
                    >
                      <div class="flex items-center gap-4 p-5 md:p-6">
                        <div class="bg-red-400 text-red-900 w-12 h-12 rounded-full flex items-center justify-center font-black text-2xl flex-shrink-0">B</div>
                        <div class="text-white text-lg md:text-2xl font-black text-left leading-snug flex-1">
                          {{ game.currentPair?.questionB?.text?.replace('Какой процент студентов ', '').replace('?', '') }}
                        </div>
                      </div>
                    </button>
                  </div>
                  <div class="text-center mt-4 text-yellow-400 text-sm font-bold animate-pulse">-200 очков за ошибку!</div>
                </div>
              </Transition>

              <!-- HOST VIEW: Higher/Lower -->
              <Transition name="question">
                <div v-if="showQuestion && isHostMode" class="w-full">
                  <div class="text-center text-purple-300 text-2xl font-bold mb-6">Где процент ВЫШЕ?</div>
                  <div class="flex flex-col gap-4">
                    <div class="rounded-3xl p-6 md:p-8 border-4 border-blue-500 flex items-center gap-4" style="background: linear-gradient(90deg, #1e40af 0%, #1e3a8a 100%);">
                      <div class="text-blue-300 text-xl font-bold flex-shrink-0">A</div>
                      <div class="text-white text-xl md:text-2xl font-black">{{ game.currentPair?.questionA?.text?.replace('Какой процент студентов ', '').replace('?', '') }}</div>
                    </div>
                    <div class="text-center text-purple-400 font-black text-sm uppercase tracking-widest">или</div>
                    <div class="rounded-3xl p-6 md:p-8 border-4 border-red-500 flex items-center gap-4" style="background: linear-gradient(90deg, #dc2626 0%, #991b1b 100%);">
                      <div class="text-red-300 text-xl font-bold flex-shrink-0">B</div>
                      <div class="text-white text-xl md:text-2xl font-black">{{ game.currentPair?.questionB?.text?.replace('Какой процент студентов ', '').replace('?', '') }}</div>
                    </div>
                  </div>
                </div>
              </Transition>

              <!-- Player answered -->
              <Transition name="fade">
                <div v-if="!isHostMode && hasGuessed" class="game-card p-6 text-center">
                  <div class="text-2xl font-black text-green-400 mb-2">Выбор сделан!</div>
                  <div class="text-4xl font-black text-white">{{ game.answers[currentPlayerId] === 'A' ? '🔵 A' : '🔴 B' }}</div>
                  <div class="text-purple-300 text-sm mt-4 animate-pulse">Ждём остальных...</div>
            </div>
              </Transition>
            </template>

            <!-- ==================== ROUND 3: ORDERING ==================== -->
            <template v-if="game.currentRoundType === 'ordering'">
              <Transition name="question">
                <div v-if="showQuestion && !isHostMode && !hasGuessed" class="w-full">
                  <div class="text-center text-purple-300 text-lg md:text-xl font-bold mb-4">Расставь от БОЛЬШЕГО к меньшему! 📊</div>
                  <div class="space-y-3">
                    <div 
                      v-for="(itemIdx, position) in orderingItems" 
                      :key="itemIdx"
                      class="game-card p-4 flex items-center gap-4"
                    >
                      <div class="text-3xl font-black text-yellow-400 w-8">{{ position + 1 }}.</div>
                      <div class="flex-1 text-white font-bold text-lg">
                        {{ game.questionTriplet?.questions[itemIdx]?.text?.replace('Какой процент студентов ', '').replace('?', '') }}
                      </div>
                      <div class="flex flex-col gap-1">
                        <button 
                          @click="moveOrderItem(position, 'up')" 
                          :disabled="position === 0"
                          class="w-10 h-10 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-30 disabled:cursor-not-allowed text-white font-bold"
                        >▲</button>
                        <button 
                          @click="moveOrderItem(position, 'down')" 
                          :disabled="position === 2"
                          class="w-10 h-10 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-30 disabled:cursor-not-allowed text-white font-bold"
                        >▼</button>
                      </div>
                    </div>
                  </div>
                  <button @click="submitGuess" class="btn-jackbox btn-green w-full text-xl py-4 mt-6">
                    <span class="emo">✅</span> Готово!
                  </button>
                  <div class="text-center mt-3 text-yellow-400 text-sm font-bold">🏆 3000 очков за всё верно!</div>
                </div>
              </Transition>

              <!-- HOST VIEW: Ordering -->
              <Transition name="question">
                <div v-if="showQuestion && isHostMode" class="w-full">
                  <div class="text-center text-purple-300 text-2xl font-bold mb-6">Расставь от БОЛЬШЕГО к меньшему! 📊</div>
            <div class="space-y-4">
                    <div v-for="(q, idx) in game.questionTriplet?.questions" :key="idx" class="game-card p-6 text-center">
                      <div class="text-white text-xl font-black">{{ q?.text?.replace('Какой процент студентов ', '').replace('?', '') }}</div>
                    </div>
                    </div>
                </div>
              </Transition>

              <!-- Player answered -->
              <Transition name="fade">
                <div v-if="!isHostMode && hasGuessed" class="game-card p-6 text-center">
                  <div class="text-2xl font-black text-green-400 mb-2">Порядок сохранён!</div>
                  <div class="text-purple-300 text-sm mt-4 animate-pulse">Ждём остальных...</div>
            </div>
              </Transition>
            </template>

          </div>
        </Transition>

        <!-- FIXED TIMER (Bottom Left) - Show 3s after question appears -->
        <Transition name="fade">
          <div v-if="game && currentScene === 'question' && timerVisible" class="fixed bottom-4 left-4 z-50">
            <div class="relative w-24 h-24 md:w-32 md:h-32 flex items-center justify-center">
              <svg class="absolute inset-0 transform -rotate-90" viewBox="0 0 100 100">
                <!-- Background circle -->
                <circle 
                  cx="50" cy="50" r="46" 
                  fill="rgba(0,0,0,0.7)"
                />
                <!-- Track circle -->
                <circle 
                  cx="50" cy="50" r="42" 
                  fill="none" 
                  stroke="rgba(255,255,255,0.2)" 
                  stroke-width="8"
                />
                <!-- Progress circle -->
                <circle 
                  cx="50" cy="50" r="42" 
                  fill="none" 
                  :stroke="timer <= 10 ? '#ef4444' : timer <= 20 ? '#f59e0b' : '#22c55e'"
                  stroke-width="8"
                  stroke-linecap="round"
                  :stroke-dasharray="264"
                  :stroke-dashoffset="264 - (timer / 30) * 264"
                  class="transition-all duration-1000"
                />
              </svg>
              <span 
                class="relative text-3xl md:text-5xl font-black z-10"
                :class="timer <= 10 ? 'text-red-400 animate-pulse' : 'text-white'"
              >{{ timer }}</span>
            </div>
          </div>
        </Transition>

        <!-- FLOATING AVATARS (Right side) - Host Only -->
        <Transition name="fade">
          <div v-if="game && game.status === 'PLAYING' && showQuestion && !showIntro && isHostMode" class="fixed right-4 md:right-8 top-1/2 -translate-y-1/2 z-40 h-[85vh] w-24 flex flex-col justify-between pointer-events-none">
            
            <!-- Answered players (Chaotic float to top) -->
            <div class="flex-1 flex flex-col-reverse justify-end items-center gap-3 pb-8">
              <TransitionGroup name="pop-in">
                <div
                  v-for="player in answeredPlayers"
                  :key="player.id"
                  class="relative transform transition-all duration-500"
                  :style="{ 
                    transform: `rotate(${Math.random() * 12 - 6}deg) translateX(${Math.random() * 16 - 8}px)` 
                  }"
                >
                  <div class="w-16 h-16 md:w-20 md:h-20 rounded-2xl bg-white/10 p-1 border-3 border-green-400 shadow-[0_0_20px_rgba(74,222,128,0.6)] animate-bounce-slight hover:scale-110 transition-transform overflow-hidden">
                    <img :src="getAvatarUrl(player.avatar)" :alt="player.name" class="w-full h-full rounded-xl">
                  </div>
                  <div class="absolute -top-3 -right-3 bg-green-500 text-white text-xs font-black px-2 py-1 rounded-full border-2 border-black transform rotate-12 shadow-lg z-10">
                    ГОТОВ!
                  </div>
                </div>
              </TransitionGroup>
            </div>

            <!-- Waiting players (Crowded at bottom, wanting up) -->
            <div class="flex-none flex flex-col-reverse items-center -space-y-4 pb-4 opacity-80 filter drop-shadow-lg">
              <TransitionGroup name="float-chaotic">
                <div
                  v-for="player in waitingPlayers"
                  :key="player.id"
                  class="relative transform transition-all duration-500 hover:z-10 hover:scale-110"
                  :style="{ 
                    transform: `rotate(${Math.random() * 6 - 3}deg) translateX(${Math.random() * 10 - 5}px)` 
                  }"
                >
                  <div class="w-14 h-14 md:w-16 md:h-16 rounded-2xl bg-black/60 p-1 border-2 border-white/30 grayscale hover:grayscale-0 transition-all overflow-hidden">
                    <img :src="getAvatarUrl(player.avatar)" :alt="player.name" class="w-full h-full opacity-80 rounded-xl">
                  </div>
                  <!-- Name tag -->
                  <div class="absolute bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2 z-20">
                    <div class="bg-black/80 text-white/70 text-[10px] font-bold px-2 py-0.5 rounded-full border border-white/10 whitespace-nowrap">
                      {{ player.name }}
                    </div>
                  </div>
                  <!-- Thinking dots -->
                  <div class="absolute -top-2 -right-1 animate-pulse text-xl">💭</div>
                </div>
              </TransitionGroup>
            </div>
          </div>
        </Transition>

        <!-- VIEW: ROUND RESULTS - Epic Reveal (host only when mainActivitiesOnlyOnHost) -->
        <div v-if="currentScene === 'results' && (isHostMode || !mainActivitiesOnlyOnHost)" class="w-full flex">
          
          <!-- LEFT: Big Results Reveal (varies by round type) -->
          <div class="flex-1 flex flex-col items-center justify-center">
            <Transition name="reveal">
              <div v-if="resultsRevealReady" class="text-center">
                
                <!-- SLIDER: Show percentage -->
                <template v-if="game.currentRoundType === 'slider'">
                  <div class="text-purple-300 text-xl md:text-2xl mb-4 font-bold uppercase tracking-widest">
                    Правильный ответ
                  </div>
                  <div class="relative inline-block">
                    <div class="text-[8rem] md:text-[12rem] font-black leading-none bg-gradient-to-r from-green-400 via-emerald-400 to-cyan-400 bg-clip-text text-transparent">
                      {{ revealedPercentage }}%
                    </div>
                    <div class="absolute -inset-8 bg-green-500/20 blur-[60px] rounded-full -z-10 animate-pulse"></div>
                  </div>
                  <p class="text-lg md:text-xl text-purple-200 mt-6 max-w-lg mx-auto px-4">{{ game.currentQuestion?.text }}</p>
                </template>
                
                <!-- HIGHER/LOWER: Staged dramatic reveal -->
                <template v-if="game.currentRoundType === 'higher_lower'">
                  <div class="text-purple-300 text-xl md:text-2xl mb-6 font-bold uppercase tracking-widest">
                    {{ hlRevealPhase === 'winner' ? 'Победитель!' : 'Кто больше...' }}
                  </div>
                  <div class="grid grid-cols-2 gap-8 max-w-2xl mx-auto">
                    <!-- Option A -->
                    <Transition name="reveal-card">
                      <div v-if="hlRevealPhase !== 'suspense'" 
                        class="rounded-3xl p-6 text-center border-4 transition-all duration-700" 
                        :class="hlRevealPhase === 'winner' 
                          ? (game.currentPair?.correctAnswer === 'A' ? 'border-green-400 bg-green-500/20 scale-110 shadow-[0_0_40px_rgba(74,222,128,0.4)]' : 'border-red-400/40 opacity-40 scale-90')
                          : 'border-blue-400 bg-blue-500/10'"
                      >
                        <div class="text-6xl md:text-7xl font-black mb-3 transition-colors duration-500" 
                          :class="hlRevealPhase === 'winner' ? (game.currentPair?.correctAnswer === 'A' ? 'text-green-400' : 'text-red-400/60') : 'text-blue-300'">
                          {{ game.currentPair?.questionA?.correctPercentage }}%
                        </div>
                        <div class="text-white text-sm md:text-base font-medium">{{ game.currentPair?.questionA?.text?.replace('Какой процент студентов ', '').replace('?', '') }}</div>
                      </div>
                    </Transition>
                    <!-- Option B -->
                    <Transition name="reveal-card">
                      <div v-if="hlRevealPhase === 'showB' || hlRevealPhase === 'winner'" 
                        class="rounded-3xl p-6 text-center border-4 transition-all duration-700"
                        :class="hlRevealPhase === 'winner' 
                          ? (game.currentPair?.correctAnswer === 'B' ? 'border-green-400 bg-green-500/20 scale-110 shadow-[0_0_40px_rgba(74,222,128,0.4)]' : 'border-red-400/40 opacity-40 scale-90')
                          : 'border-red-400 bg-red-500/10'"
                      >
                        <div class="text-6xl md:text-7xl font-black mb-3 transition-colors duration-500"
                          :class="hlRevealPhase === 'winner' ? (game.currentPair?.correctAnswer === 'B' ? 'text-green-400' : 'text-red-400/60') : 'text-red-300'">
                          {{ game.currentPair?.questionB?.correctPercentage }}%
                        </div>
                        <div class="text-white text-sm md:text-base font-medium">{{ game.currentPair?.questionB?.text?.replace('Какой процент студентов ', '').replace('?', '') }}</div>
                      </div>
                    </Transition>
                    <!-- Placeholder for B while hidden -->
                    <div v-if="hlRevealPhase === 'showA'" class="rounded-3xl p-6 text-center border-4 border-white/10 bg-white/5 flex items-center justify-center">
                      <div class="text-6xl md:text-7xl font-black text-white/20 animate-pulse">?%</div>
                    </div>
                  </div>
                </template>
                
                <!-- ORDERING: Staged reveal one by one -->
                <template v-if="game.currentRoundType === 'ordering'">
                  <div class="text-purple-300 text-xl md:text-2xl mb-6 font-bold uppercase tracking-widest">
                    Правильный порядок
                  </div>
                  <div class="space-y-4 max-w-lg mx-auto">
                    <TransitionGroup name="order-reveal">
                      <div v-for="(qIdx, pos) in game.questionTriplet?.correctOrder" 
                        :key="qIdx" 
                        v-show="pos <= orderRevealIndex"
                        class="game-card p-5 flex items-center gap-4 border-2"
                        :class="pos === 0 ? 'border-yellow-400 shadow-[0_0_20px_rgba(250,204,21,0.3)]' : pos === 1 ? 'border-purple-400' : 'border-white/20'"
                      >
                        <div class="text-4xl font-black" :class="pos === 0 ? 'text-yellow-400' : pos === 1 ? 'text-purple-300' : 'text-white/50'">
                          {{ pos + 1 }}.
                        </div>
                        <div class="flex-1 text-white font-bold text-lg">
                          {{ game.questionTriplet?.questions[qIdx]?.text?.replace('Какой процент студентов ', '').replace('?', '') }}
                        </div>
                        <div class="text-3xl font-black text-green-400">
                          {{ game.questionTriplet?.questions[qIdx]?.correctPercentage }}%
                        </div>
                      </div>
                    </TransitionGroup>
                  </div>
                </template>
                
                <!-- Timer at bottom -->
                <div v-if="resultsPhase === 'points'" class="mt-8 text-white/50 text-base font-bold">
                  Дальше через <span class="text-yellow-300 font-mono text-lg">{{ timer }}</span>
                </div>
              </div>
            </Transition>
          </div>
          
          <!-- RIGHT: Player Reveals — Guesspionage Style -->
          <div class="fixed right-4 md:right-8 top-1/2 -translate-y-1/2 z-40 w-56 md:w-72">
            <div class="flex flex-col gap-2">
              <TransitionGroup name="player-reveal">
                <div 
                  v-for="(player, index) in game.players"
                  :key="player.id"
                  v-show="index <= revealedPlayerIndex"
                  class="relative transform transition-all"
                >
                  <div class="bg-black/80 backdrop-blur-md rounded-xl overflow-hidden border-2 transition-all duration-500"
                    :class="[getAccuracyGlow(player.id)]"
                  >
                    <!-- Top row: avatar + name + answer -->
                    <div class="flex items-center gap-2 px-3 pt-2.5 pb-1">
                      <div class="w-9 h-9 md:w-10 md:h-10 rounded-lg bg-white/10 p-0.5 flex-shrink-0 overflow-hidden">
                        <img :src="getAvatarUrl(player.avatar)" :alt="player.name" class="w-full h-full rounded-md">
                      </div>
                      <div class="flex-1 min-w-0">
                        <div class="font-black text-xs md:text-sm truncate text-white leading-tight">{{ player.name }}</div>
                      </div>
                      <div class="text-right flex-shrink-0">
                        <div class="text-lg md:text-xl font-mono font-black leading-tight"
                          :class="getScoreDiff(player.id) > 0 ? 'text-white' : getScoreDiff(player.id) < 0 ? 'text-red-400' : 'text-gray-400'"
                        >
                          {{ formatPlayerAnswer(player.id) }}
                        </div>
                      </div>
                    </div>
                    
                    <!-- Accuracy bar (Guesspionage style) -->
                    <div class="px-3 pb-2.5 pt-1">
                      <div class="flex items-center justify-between mb-1">
                        <span class="text-[10px] font-black uppercase tracking-wider"
                          :class="getAccuracyPercent(player.id) >= 90 ? 'text-yellow-400' : getAccuracyPercent(player.id) >= 60 ? 'text-green-400' : getAccuracyPercent(player.id) >= 30 ? 'text-orange-400' : 'text-red-400'"
                        >{{ getAccuracyLabel(player.id) }}</span>
                        <span v-if="showFinalScoreFor.includes(player.id)" class="text-[10px] font-bold text-yellow-300">
                          Итог: <span class="font-mono">{{ player.score }}</span>
                        </span>
                      </div>
                      <div class="w-full h-2 bg-white/10 rounded-full overflow-hidden">
                        <div 
                          class="h-full rounded-full bg-gradient-to-r transition-all duration-1000 ease-out accuracy-bar-animate"
                          :class="[getAccuracyBarColor(player.id)]"
                          :style="{ width: `${getAccuracyPercent(player.id)}%` }"
                        ></div>
                      </div>
                    </div>
                    
                    <!-- Points Overlay -->
                    <Transition name="points-pop">
                      <div v-if="showPointsFor.includes(player.id)" 
                        class="absolute inset-0 flex items-center justify-center bg-black/90 rounded-xl z-10"
                      >
                        <div class="text-center">
                          <div class="text-4xl md:text-5xl font-black drop-shadow-lg"
                            :class="getScoreDiff(player.id) > 0 ? 'text-green-400' : 'text-red-400'"
                          >
                            {{ getScoreDiff(player.id) > 0 ? '+' : '' }}{{ getScoreDiff(player.id) }}
                          </div>
                          <div class="text-xs text-white/60 font-bold mt-1">очков</div>
                        </div>
                      </div>
                    </Transition>
                  </div>
                </div>
              </TransitionGroup>
            </div>
          </div>
        </div>

        <!-- PLAYER VIEW: Waiting during results (when mainActivitiesOnlyOnHost) -->
        <Transition name="fade">
          <div v-if="currentScene === 'results' && !isHostMode && mainActivitiesOnlyOnHost" class="w-full max-w-md text-center">
            <div class="game-card p-8">
              <div class="text-4xl mb-4 animate-bounce"><span class="emo">👀</span></div>
              <div class="text-xl font-black text-white mb-2">Смотри на экран!</div>
              <div class="text-purple-300">Результаты показываются на главном экране</div>
            </div>
          </div>
        </Transition>

        <!-- VIEW: GAME OVER -->
        <Transition name="fade">
          <div v-if="currentScene === 'game_over'" class="w-full max-w-3xl text-center">
            <div class="mb-8">
              <div class="text-6xl mb-4 animate-bounce"><span class="emo">🎉</span></div>
              <h1 class="text-5xl font-black bg-gradient-to-r from-yellow-400 via-pink-400 to-purple-400 bg-clip-text text-transparent mb-2">
                ИГРА ОКОНЧЕНА!
              </h1>
            </div>
            
            <!-- Winner podium -->
            <div class="flex justify-center items-end gap-4 mb-12 h-72">
              <!-- 2nd place -->
              <div v-if="sortedPlayers[1]" class="flex flex-col items-center">
                <div class="w-16 h-16 rounded-xl bg-white/10 p-1 mb-2 overflow-hidden">
                  <img :src="getAvatarUrl(sortedPlayers[1].avatar || 'default')" class="w-full h-full rounded-lg">
                 </div>
                <div class="text-4xl mb-1"><span class="emo">🥈</span></div>
                <div class="font-bold text-base mb-2">{{ sortedPlayers[1].name }}</div>
                <div class="w-24 bg-gradient-to-t from-gray-500 to-gray-400 rounded-t-xl flex items-end justify-center pb-4 h-32">
                  <span class="font-mono font-black text-xl">{{ sortedPlayers[1].score }}</span>
                 </div>
             </div>
             
              <!-- 1st place -->
              <div v-if="sortedPlayers[0]" class="flex flex-col items-center">
                <div class="w-20 h-20 rounded-xl bg-yellow-400/20 p-1 mb-2 animate-bounce border-2 border-yellow-400 overflow-hidden">
                  <img :src="getAvatarUrl(sortedPlayers[0].avatar || 'default')" class="w-full h-full rounded-lg">
                </div>
                <div class="text-5xl mb-1"><span class="emo">🏆</span></div>
                <div class="font-black text-xl mb-2">{{ sortedPlayers[0].name }}</div>
                <div class="w-28 bg-gradient-to-t from-yellow-600 to-yellow-400 rounded-t-xl flex items-end justify-center pb-4 h-48 relative">
                  <div class="absolute -top-2 -left-2 -right-2 h-4 bg-yellow-300 rounded-t-xl"></div>
                  <span class="font-mono font-black text-2xl">{{ sortedPlayers[0].score }}</span>
                </div>
              </div>
              
              <!-- 3rd place -->
              <div v-if="sortedPlayers[2]" class="flex flex-col items-center">
                <div class="w-14 h-14 rounded-xl bg-white/10 p-1 mb-2 overflow-hidden">
                  <img :src="getAvatarUrl(sortedPlayers[2].avatar || 'default')" class="w-full h-full rounded-lg">
                </div>
                <div class="text-3xl mb-1"><span class="emo">🥉</span></div>
                <div class="font-bold text-sm mb-2">{{ sortedPlayers[2].name }}</div>
                <div class="w-24 bg-gradient-to-t from-orange-700 to-orange-500 rounded-t-xl flex items-end justify-center pb-4 h-24">
                  <span class="font-mono font-black text-xl">{{ sortedPlayers[2].score }}</span>
                </div>
              </div>
            </div>

            <!-- Full leaderboard -->
            <div class="bg-black/30 backdrop-blur rounded-2xl p-6 mb-8">
              <h3 class="text-xl font-bold mb-4 text-purple-300">Итоговый счёт</h3>
              <div class="space-y-2">
                <div 
                  v-for="(player, index) in sortedPlayers" 
                  :key="player.id"
                  class="flex items-center justify-between py-2 border-b border-white/10 last:border-0"
                >
                  <div class="flex items-center gap-3">
                    <span class="text-purple-400 font-mono w-6">{{ index + 1 }}.</span>
                    <span class="font-bold">{{ player.name }}</span>
                  </div>
                  <span class="font-mono font-bold text-yellow-400">{{ player.score }}</span>
                </div>
              </div>
            </div>
            
            <button 
              @click="game = null; currentPlayerId = ''; playTrack('lobby');" 
              class="btn-jackbox btn-blue px-10"
            >
              ← Вернуться в меню
             </button>
        </div>
        </Transition>

      </div>
    </div>
  </div>
</template>

<style>
/* Ensure full screen coverage on mobile */
html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  min-height: 100vh;
  min-height: 100dvh; /* Dynamic viewport height for mobile */
  overflow-x: hidden;
  background: #0a0515; /* Dark purple fallback */
  /* Disable zoom on mobile */
  touch-action: manipulation;
  -webkit-text-size-adjust: 100%;
  -ms-text-size-adjust: 100%;
}

/* Prevent zoom on double tap */
* {
  touch-action: manipulation;
}

/* Prevent zoom on inputs */
input, select, textarea {
  font-size: 16px !important; /* Prevents iOS zoom on focus */
}

/* OpenMoji Font - Playful hand-drawn emojis */
@font-face {
  font-family: 'OpenMoji';
  src: url('https://cdn.jsdelivr.net/npm/openmoji@15.0/font/OpenMoji-Color.woff2') format('woff2');
  font-weight: normal;
  font-style: normal;
  font-display: swap;
}

/* Apply OpenMoji to emoji containers - use a wrapper span */
.emo {
  font-family: 'OpenMoji', sans-serif !important;
  font-size: 1.2em;
  vertical-align: middle;
  line-height: 1;
}

/* Emoji wrapper class for consistent sizing */
.openmoji {
  font-family: 'OpenMoji', sans-serif;
  font-style: normal;
  line-height: 1;
}

/* Global emoji styling - targets common emoji unicode ranges */
* {
  font-family: inherit;
}

/* Make emojis use OpenMoji everywhere */
body {
  font-family: system-ui, -apple-system, sans-serif;
}

/* Emoji-specific font override using unicode-range would be ideal, 
   but we target large text which typically contains emojis */
.animate-bounce {
  font-family: 'OpenMoji', 'Apple Color Emoji', 'Segoe UI Emoji', sans-serif;
}

/* Center spotlight - solid in middle, shows bg image on sides */
.center-spotlight {
  background: radial-gradient(
    ellipse 60% 80% at center,
    rgba(15, 10, 40, 0.95) 0%,
    rgba(15, 10, 40, 0.9) 30%,
    rgba(15, 10, 40, 0.7) 50%,
    rgba(15, 10, 40, 0.3) 70%,
    transparent 100%
  );
}

/* On mobile, make spotlight wider */
@media (max-width: 768px) {
  .center-spotlight {
    background: radial-gradient(
      ellipse 90% 80% at center,
      rgba(15, 10, 40, 0.95) 0%,
      rgba(15, 10, 40, 0.85) 40%,
      rgba(15, 10, 40, 0.5) 70%,
      transparent 100%
    );
  }
}

/* ============================================
   JACKBOX-STYLE COMPONENTS
   ============================================ */

/* Game Card - chunky rounded container */
.game-card {
  background: linear-gradient(180deg, #3b2d6b 0%, #261a4a 100%);
  border-radius: 24px;
  border: 4px solid #5a4a8a;
  box-shadow: 
    0 8px 0 #1a1030,
    0 12px 20px rgba(0, 0, 0, 0.4),
    inset 0 2px 0 rgba(255, 255, 255, 0.1);
}

/* Game Input - chunky text input */
.game-input {
  width: 100%;
  padding: 16px 20px;
  font-size: 1.25rem;
  font-weight: 700;
  color: white;
  background: #1a1030;
  border: 4px solid #5a4a8a;
  border-radius: 16px;
  outline: none;
  transition: all 0.2s;
  box-shadow: inset 0 4px 8px rgba(0, 0, 0, 0.3);
}

.game-input::placeholder {
  color: rgba(255, 255, 255, 0.4);
}

.game-input:focus {
  border-color: #f472b6;
  box-shadow: 
    inset 0 4px 8px rgba(0, 0, 0, 0.3),
    0 0 0 4px rgba(244, 114, 182, 0.3);
}

/* ============================================
   JACKBOX BUTTONS - Chunky, 3D, Playful
   ============================================ */

.btn-jackbox {
  position: relative;
  display: inline-block;
  padding: 18px 32px;
  font-size: 1.25rem;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: white;
  border: none;
  border-radius: 16px;
  cursor: pointer;
  transition: all 0.15s ease;
  text-shadow: 2px 2px 0 rgba(0, 0, 0, 0.3);
  transform: translateY(0);
}

.btn-jackbox:hover {
  transform: translateY(-4px);
}

.btn-jackbox:active {
  transform: translateY(2px);
}

/* Pink Button */
.btn-pink {
  background: linear-gradient(180deg, #f472b6 0%, #db2777 100%);
  box-shadow: 
    0 6px 0 #9d174d,
    0 8px 16px rgba(219, 39, 119, 0.4);
}

.btn-pink:hover {
  background: linear-gradient(180deg, #f9a8d4 0%, #ec4899 100%);
  box-shadow: 
    0 8px 0 #9d174d,
    0 12px 24px rgba(219, 39, 119, 0.5);
}

.btn-pink:active {
  box-shadow: 
    0 2px 0 #9d174d,
    0 4px 8px rgba(219, 39, 119, 0.4);
}

/* Green Button */
.btn-green {
  background: linear-gradient(180deg, #4ade80 0%, #16a34a 100%);
  box-shadow: 
    0 6px 0 #14532d,
    0 8px 16px rgba(22, 163, 74, 0.4);
}

.btn-green:hover {
  background: linear-gradient(180deg, #86efac 0%, #22c55e 100%);
  box-shadow: 
    0 8px 0 #14532d,
    0 12px 24px rgba(22, 163, 74, 0.5);
}

.btn-green:active {
  box-shadow: 
    0 2px 0 #14532d,
    0 4px 8px rgba(22, 163, 74, 0.4);
}

/* Blue Button */
.btn-blue {
  background: linear-gradient(180deg, #60a5fa 0%, #2563eb 100%);
  box-shadow: 
    0 6px 0 #1e3a8a,
    0 8px 16px rgba(37, 99, 235, 0.4);
}

.btn-blue:hover {
  background: linear-gradient(180deg, #93c5fd 0%, #3b82f6 100%);
  box-shadow: 
    0 8px 0 #1e3a8a,
    0 12px 24px rgba(37, 99, 235, 0.5);
}

.btn-blue:active {
  box-shadow: 
    0 2px 0 #1e3a8a,
    0 4px 8px rgba(37, 99, 235, 0.4);
}

/* Yellow/Orange Button */
.btn-yellow {
  background: linear-gradient(180deg, #fbbf24 0%, #d97706 100%);
  box-shadow: 
    0 6px 0 #92400e,
    0 8px 16px rgba(217, 119, 6, 0.4);
  color: #1a1030;
  text-shadow: none;
}

.btn-yellow:hover {
  background: linear-gradient(180deg, #fcd34d 0%, #f59e0b 100%);
  box-shadow: 
    0 8px 0 #92400e,
    0 12px 24px rgba(217, 119, 6, 0.5);
}

.btn-yellow:active {
  box-shadow: 
    0 2px 0 #92400e,
    0 4px 8px rgba(217, 119, 6, 0.4);
}

/* Player Cards */
.player-card {
  background: linear-gradient(180deg, #4c3d7a 0%, #352759 100%);
  border-radius: 20px;
  border: 4px solid #6b5a9a;
  padding: 24px;
  box-shadow: 
    0 6px 0 #1a1030,
    0 8px 16px rgba(0, 0, 0, 0.3);
}

.player-card-empty {
  background: transparent;
  border-radius: 20px;
  border: 4px dashed #5a4a8a;
  padding: 24px;
  opacity: 0.5;
}

/* Question Card */
.question-card {
  background: linear-gradient(180deg, #4c3d7a 0%, #2d2150 100%);
  border-radius: 24px;
  border: 4px solid #7c6aaa;
  box-shadow: 
    0 8px 0 #1a1030,
    0 12px 24px rgba(0, 0, 0, 0.4);
  position: relative;
  overflow: hidden;
}

.question-card::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 6px;
  background: linear-gradient(90deg, #f472b6, #a855f7, #3b82f6);
}

/* Slider styling */
.slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 48px;
  height: 48px;
  background: linear-gradient(180deg, #fbbf24 0%, #f59e0b 100%);
  border-radius: 50%;
  cursor: pointer;
  border: 4px solid #92400e;
  box-shadow: 
    0 4px 0 #78350f,
    0 6px 12px rgba(0, 0, 0, 0.3);
  transition: all 0.15s;
}

.slider::-webkit-slider-thumb:hover {
  transform: scale(1.1);
  box-shadow: 
    0 6px 0 #78350f,
    0 8px 16px rgba(0, 0, 0, 0.4);
}

.slider::-webkit-slider-thumb:active {
  transform: scale(1.05);
  box-shadow: 
    0 2px 0 #78350f,
    0 4px 8px rgba(0, 0, 0, 0.3);
}

.slider::-moz-range-thumb {
  width: 48px;
  height: 48px;
  background: linear-gradient(180deg, #fbbf24 0%, #f59e0b 100%);
  border-radius: 50%;
  cursor: pointer;
  border: 4px solid #92400e;
  box-shadow: 
    0 4px 0 #78350f,
    0 6px 12px rgba(0, 0, 0, 0.3);
}

/* Slider track */
.slider::-webkit-slider-runnable-track {
  height: 16px;
  background: #1a1030;
  border-radius: 8px;
  border: 3px solid #5a4a8a;
}

.slider::-moz-range-track {
  height: 16px;
  background: #1a1030;
  border-radius: 8px;
  border: 3px solid #5a4a8a;
}

/* Chaotic Pop Animation for answered players */
.pop-in-enter-active {
  animation: popInChaotic 0.6s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}
.pop-in-leave-active {
  animation: popOutChaotic 0.4s ease-in;
  position: absolute; /* Keep layout stable when leaving */
}
.pop-in-move {
  transition: transform 0.5s cubic-bezier(0.68, -0.55, 0.265, 1.55);
}

@keyframes popInChaotic {
  0% {
    opacity: 0;
    transform: scale(0.1) translateY(200px) rotate(-45deg);
  }
  60% {
    transform: scale(1.2) translateY(-20px) rotate(10deg);
  }
  100% {
    opacity: 1;
    transform: scale(1) translateY(0) rotate(0deg);
  }
}

@keyframes popOutChaotic {
  0% {
    transform: scale(1);
    opacity: 1;
  }
  100% {
    transform: scale(0) translateY(-100px) rotate(45deg);
    opacity: 0;
  }
}

/* Floating bounce for idle answered players */
@keyframes bounceSlight {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-5px); }
}
.animate-bounce-slight {
  animation: bounceSlight 2s infinite ease-in-out;
}

/* Chaotic Float for waiting players */
.float-chaotic-enter-active, .float-chaotic-leave-active {
  transition: all 0.5s ease;
}
.float-chaotic-enter-from {
  opacity: 0;
  transform: translateY(50px) scale(0.8);
}
.float-chaotic-leave-to {
  opacity: 0;
  transform: translateY(-200px) scale(0.5) rotate(20deg);
}

/* Player reveal animation (results) */
.player-reveal-enter-active {
  animation: playerSlideIn 0.6s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}
.player-reveal-leave-active {
  transition: all 0.3s ease-out;
}
.player-reveal-enter-from, .player-reveal-leave-to {
  opacity: 0;
  transform: translateX(100px) scale(0.5) rotate(10deg);
}
.player-reveal-move {
  transition: transform 0.5s ease;
}

@keyframes playerSlideIn {
  0% {
    opacity: 0;
    transform: translateX(200px) scale(0.3) rotate(20deg);
  }
  50% {
    transform: translateX(-20px) scale(1.1) rotate(-5deg);
  }
  100% {
    opacity: 1;
    transform: translateX(0) scale(1) rotate(0deg);
  }
}

/* Points pop animation */
.points-pop-enter-active {
  animation: pointsExplode 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}
.points-pop-leave-active {
  transition: all 0.2s ease-out;
}
.points-pop-enter-from, .points-pop-leave-to {
  opacity: 0;
  transform: scale(0);
}

@keyframes pointsExplode {
  0% {
    opacity: 0;
    transform: scale(0) rotate(-20deg);
  }
  60% {
    transform: scale(1.3) rotate(5deg);
  }
  100% {
    opacity: 1;
    transform: scale(1) rotate(0deg);
  }
}

/* Countdown animation */
.countdown-enter-active {
  animation: countdownPop 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}
.countdown-leave-active {
  animation: countdownOut 0.3s ease-in;
}

@keyframes countdownPop {
  0% {
    opacity: 0;
    transform: scale(3) rotate(-10deg);
  }
  50% {
    transform: scale(0.9) rotate(5deg);
  }
  100% {
    opacity: 1;
    transform: scale(1) rotate(0deg);
  }
}

@keyframes countdownOut {
  0% {
    opacity: 1;
    transform: scale(1);
  }
  100% {
    opacity: 0;
    transform: scale(0.5) translateY(-50px);
  }
}

.animate-countdown {
  animation: pulse-glow 0.5s ease-in-out infinite alternate;
}

@keyframes pulse-glow {
  0% {
    transform: scale(1);
  }
  100% {
    transform: scale(1.05);
  }
}

/* Transitions */
.fade-enter-active, .fade-leave-active {
  transition: opacity 0.5s ease;
}
.fade-enter-from, .fade-leave-to {
  opacity: 0;
}

.slide-enter-active, .slide-leave-active {
  transition: all 0.5s ease;
}
.slide-enter-from {
  opacity: 0;
  transform: translateY(30px);
}
.slide-leave-to {
  opacity: 0;
  transform: translateY(-30px);
}

.question-enter-active {
  animation: questionAppearSlow 4s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
}
.question-leave-active {
  transition: all 0.3s ease;
}
.question-enter-from {
  opacity: 0;
  transform: scale(0.3);
  filter: blur(10px);
}
.question-leave-to {
  opacity: 0;
  transform: scale(0.9);
}

@keyframes questionAppearSlow {
  0% {
    opacity: 0;
    transform: scale(0.3);
    filter: blur(10px);
  }
  40% {
    opacity: 0.6;
    transform: scale(0.7);
    filter: blur(4px);
  }
  70% {
    opacity: 0.9;
    transform: scale(0.95);
    filter: blur(1px);
  }
  85% {
    opacity: 0.95;
    transform: scale(1.02);
    filter: blur(0);
  }
  100% {
    opacity: 1;
    transform: scale(1);
    filter: blur(0);
  }
}

.reveal-enter-active {
  transition: all 1.2s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.reveal-enter-from {
  opacity: 0;
  transform: scale(0.5);
}

/* Staged card reveal for higher/lower */
.reveal-card-enter-active {
  animation: cardRevealIn 0.8s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.reveal-card-leave-active {
  transition: all 0.3s ease;
}
.reveal-card-enter-from {
  opacity: 0;
  transform: scale(0.3) rotateY(90deg);
}
@keyframes cardRevealIn {
  0% { opacity: 0; transform: scale(0.3) rotateY(90deg); }
  40% { opacity: 0.7; transform: scale(1.05) rotateY(-5deg); }
  70% { opacity: 0.9; transform: scale(0.98) rotateY(2deg); }
  100% { opacity: 1; transform: scale(1) rotateY(0); }
}

/* Ordering reveal */
.order-reveal-enter-active {
  animation: orderSlideIn 0.7s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}
.order-reveal-leave-active {
  transition: all 0.3s ease;
}
.order-reveal-move {
  transition: transform 0.5s ease;
}
@keyframes orderSlideIn {
  0% { opacity: 0; transform: translateX(60px) scale(0.8); }
  60% { opacity: 1; transform: translateX(-8px) scale(1.02); }
  100% { opacity: 1; transform: translateX(0) scale(1); }
}

/* Accuracy bar fill animation */
.accuracy-bar-animate {
  animation: barFillIn 1s ease-out forwards;
}
@keyframes barFillIn {
  0% { width: 0% !important; }
}

.bounce-enter-active {
  animation: bounce-in 0.5s;
}
.bounce-leave-active {
  animation: bounce-in 0.3s reverse;
}

@keyframes bounce-in {
  0% { transform: scale(0); }
  50% { transform: scale(1.1); }
  100% { transform: scale(1); }
}

.player-enter-active {
  transition: all 0.5s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.player-leave-active {
  transition: all 0.3s ease;
}
.player-enter-from {
  opacity: 0;
  transform: scale(0.5) translateY(20px);
}
.player-leave-to {
  opacity: 0;
  transform: scale(0.8);
}

.leaderboard-move {
  transition: transform 0.5s ease;
}
.leaderboard-enter-active {
  transition: all 0.5s ease;
}
.leaderboard-enter-from {
  opacity: 0;
  transform: translateX(-30px);
}

/* Animations */
@keyframes float {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-10px); }
}

.hover\:scale-102:hover {
  transform: scale(1.02);
}
</style>
