<script setup lang="ts">
import type { GameState, Player, Question, RoundType, QuestionPair, QuestionTriplet, ROUNDS } from '~/server/utils/gameState';
import { bindDebugRuntime } from '~/debug/registry';
import { createMockGame } from '~/debug/mockGame';
import type { ApplySceneOptions, DebugScene } from '~/debug/types';
import type { AvatarSelection } from '~/utils/avatar';
import { decodeAvatarSelection, emptySelection, encodeAvatarSelection, selectionFromPreset } from '~/utils/avatar';
import { gameHasQuestion, useGameFlow } from '~/composables/useGameFlow';
import HostLobby from '~/components/host/HostLobby.vue';
import ResearchSurveyCard, { type SurveyAnswers } from '~/components/player/ResearchSurveyCard.vue';
import JackboxScoreBoard from '~/components/game/JackboxScoreBoard.vue';
import ScrollingName from '~/components/player/ScrollingName.vue';
import { useVoiceHost } from '~/composables/useVoiceHost';
import { voicePoolAsync } from '~/utils/voiceCues';
import {
  synthTap,
  synthChime,
  synthError,
  synthCountBeep,
  synthTimerUrgent,
  synthWhoosh,
  synthFanfare,
  synthTypewriter,
  playSynthesizedSfx,
} from '~/utils/soundSynthesizer';
import logoAsset from '~/assets/images/logo.png';
import logoHomeAsset from '~/assets/images/logo_home.png';
import gsap from 'gsap';

const QrJoinScanner = defineAsyncComponent(() => import('~/components/player/QrJoinScanner.client.vue'));

const { $socket } = useNuxtApp();
const socket = $socket;
const route = useRoute();

useHead({
  link: [
    {
      rel: 'stylesheet',
      href: 'https://fonts.googleapis.com/css2?family=Caveat:wght@600;700&display=swap',
    },
  ],
});

const readRoomFromRoute = (): string => {
  const raw = route.query.room ?? route.query.code;
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string' || !value.trim()) return '';
  return value.trim().toUpperCase();
};

// Round definitions (matches server)
const ROUND_INFO = [
  { type: 'slider' as RoundType, name: 'Разведка боем', emoji: '🟢', description: 'Угадай процент с помощью слайдера', questionCount: 4 },
  { type: 'higher_lower' as RoundType, name: 'Больше или Меньше?', emoji: '🟡', description: 'Где процент выше?', questionCount: 2 },
  { type: 'ordering' as RoundType, name: 'Тройная угроза', emoji: '🔴', description: 'Расставь по порядку убывания', questionCount: 1 },
];

// State
const name = ref('');
const roomInput = ref(readRoomFromRoute());

watch(
  () => [route.query.room, route.query.code],
  () => {
    const code = readRoomFromRoute();
    if (code) roomInput.value = code;
  },
);
const errorMsg = ref('');
const game = ref<GameState | null>(null);
const currentPlayerId = ref<string>('');
const isHostMode = ref(false); // Spectator host mode
const isReconnecting = ref(false);
const savedSession = ref<{ roomCode: string; playerName?: string; avatar?: string; isHost: boolean } | null>(null);
const reconnectErrorMsg = ref('');
const currentHostDisplay = ref('hsespionage.ru');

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
    savedSession.value = data;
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
    savedSession.value = null;
  }
};

const prefillFromSession = (session: { roomCode: string; playerName?: string; avatar?: string; isHost: boolean } | null) => {
  if (!session) return;
  if (session.roomCode) roomInput.value = session.roomCode;
  if (session.playerName) name.value = session.playerName;
};

let reconnectWatchdog: ReturnType<typeof setTimeout> | null = null;
const clearReconnectWatchdog = () => {
  if (reconnectWatchdog) {
    clearTimeout(reconnectWatchdog);
    reconnectWatchdog = null;
  }
};
const armReconnectWatchdog = () => {
  clearReconnectWatchdog();
  reconnectWatchdog = setTimeout(() => {
    if (!isReconnecting.value || game.value) return;
    isReconnecting.value = false;
    reconnectErrorMsg.value = 'Не удалось переподключиться — нажми вкладку ещё раз';
  }, 8000);
};

const emitSessionReconnect = (session: { roomCode: string; playerName?: string; isHost: boolean }) => {
  if (session.isHost) {
    socket.emit('reconnect-host', { roomCode: session.roomCode });
    armReconnectWatchdog();
    return;
  }
  if (!session.playerName) {
    isReconnecting.value = false;
    clearReconnectWatchdog();
    reconnectErrorMsg.value = 'Нет сохранённого имени — введи его и нажми «Начать»';
    prefillFromSession(session);
    return;
  }
  socket.emit('reconnect-player', {
    roomCode: session.roomCode,
    playerName: session.playerName,
  });
  armReconnectWatchdog();
};

const triggerManualReconnect = () => {
  if (!savedSession.value) return;
  reconnectErrorMsg.value = '';
  isReconnecting.value = true;
  prefillFromSession(savedSession.value);

  if (!socket.connected) {
    socket.connect();
  }

  const session = savedSession.value;
  console.log('[Client] Manual reconnect requested:', session);
  emitSessionReconnect(session);
};

const discardSavedSession = () => {
  clearReconnectWatchdog();
  clearSession();
  reconnectErrorMsg.value = '';
  isReconnecting.value = false;
};

const nameInputRef = ref<HTMLInputElement | null>(null);
const roomInputRef = ref<HTMLInputElement | null>(null);

const focusRoomInput = () => {
  roomInputRef.value?.focus();
};

const dismissStaleSession = (message?: string) => {
  clearReconnectWatchdog();
  clearSession();
  isReconnecting.value = false;
  reconnectErrorMsg.value = '';
  if (message) {
    errorMsg.value = message;
    setTimeout(() => { errorMsg.value = ''; }, 3500);
  }
};

// Avatar selection - OFFLINE with DiceBear (traditional avataaars style)
import { createAvatar } from '@dicebear/core';
import { avataaars } from '@dicebear/collection';

const selectedAvatar = ref('');
const showAvatarSelect = ref(false);
const { manifest: avatarManifest, load: loadAvatarManifest } = useAvatarManifest();
const kitSelection = ref<AvatarSelection | null>(null);
const isPlayerLobby = computed(() =>
  !!game.value && game.value.status === 'LOBBY' && !isHostMode.value,
);

const ensureKitSelection = async () => {
  const manifest = avatarManifest.value ?? await loadAvatarManifest();
  if (!kitSelection.value) {
    const preset = manifest.presets[0];
    kitSelection.value = preset
      ? selectionFromPreset(manifest, preset)
      : emptySelection(manifest);
  }
  return manifest;
};

const randomizeKit = async () => {
  const manifest = await ensureKitSelection();
  const presets = manifest.presets;
  const preset = presets[Math.floor(Math.random() * Math.max(presets.length, 1))];
  kitSelection.value = preset
    ? selectionFromPreset(manifest, preset)
    : emptySelection(manifest);
};

const HOME_NOTE_PRESET_IDS = ['cap-pink', 'shades-blue', 'headphones-lilac'] as const;

const homeNoteAvatars = computed(() => {
  const manifest = avatarManifest.value;
  if (!manifest) return [] as string[];
  return HOME_NOTE_PRESET_IDS.flatMap((id) => {
    const preset = manifest.presets.find(item => item.id === id);
    if (!preset) return [];
    return [encodeAvatarSelection(selectionFromPreset(manifest, preset))];
  });
});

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
const countdownNumber = ref(3);
const typedText = ref('');
const categoryText = ref('');
const timerVisible = ref(false);

const playQuestionIntro = (isCurrent: () => boolean) => new Promise<void>((resolve, reject) => {
  hasGuessed.value = false;
  timerVisible.value = false;
  guessPercentage.value = 50;
  higherLowerChoice.value = null;
  orderingItems.value = [0, 1, 2];
  confidenceCenter.value = 50;
  confidenceWindowSize.value = 20;
  typedText.value = '';
  categoryText.value = '';
  startTypingSound();

  const fail = () => {
    stopTypingSound();
    reject(new Error('stale'));
  };

  const titleText = 'База знаний 2.0';
  let i = 0;
  const typeTitle = window.setInterval(() => {
    if (!isCurrent()) {
      window.clearInterval(typeTitle);
      fail();
      return;
    }
    if (i < titleText.length) {
      typedText.value += titleText[i];
      i++;
      return;
    }
    window.clearInterval(typeTitle);
    window.setTimeout(() => {
      if (!isCurrent()) {
        fail();
        return;
      }
      const category = game.value?.currentQuestion?.category
        || (game.value?.currentRoundType === 'higher_lower' ? 'Сравнение'
          : game.value?.currentRoundType === 'ordering' ? 'Сортировка' : 'Вопрос');
      let j = 0;
      const typeCategory = window.setInterval(() => {
        if (!isCurrent()) {
          window.clearInterval(typeCategory);
          fail();
          return;
        }
        if (j < category.length) {
          categoryText.value += category[j];
          j++;
          return;
        }
        window.clearInterval(typeCategory);
        stopTypingSound();
        window.setTimeout(() => {
          if (!isCurrent()) {
            fail();
            return;
          }
          playSfx('question_appear_v2.mp3', 0.8, 4500);
          window.setTimeout(() => {
            if (!isCurrent()) {
              fail();
              return;
            }
            resolve();
          }, 4000);
        }, 1500);
      }, 80);
    }, 1000);
  }, 70);
});

// ============ GAME INTRO GUIDE SYSTEM (3 PARTS) ============
const gameIntroPart = ref<1 | 2 | 3>(1);
const introAudioTime = ref(0);
let gameIntroActiveAudio: HTMLAudioElement | null = null;
let gameIntroResolve: (() => void) | null = null;

// PART 1 EXACT TIMED FACTS (1 FACT AT A TIME MATCHING NARRATOR TRANSCRIPTION)
const INTRO_PART1_FACTS = [
  {
    tag: 'ДОБРО ПОЖАЛОВАТЬ',
    title: 'ВШЭШПИОНАЖ',
    subtitle: 'Добро пожаловать в секретную игру о Вышке',
    stamp: 'СТАРТ ИГРЫ',
    icon: '🕵️‍♂️',
    accentColor: '#fbbf24',
    glowColor: 'rgba(251, 191, 36, 0.6)',
  },
  {
    tag: 'ГРИФ: СОВЕРШЕННО СЕКРЕТНО',
    title: 'Официально этой игры не существует...',
    subtitle: 'Вы никогда о ней не слышали',
    stamp: 'TOP SECRET',
    icon: '🕶️',
    accentColor: '#f43f5e',
    glowColor: 'rgba(244, 63, 94, 0.7)',
  },
  {
    tag: 'А НЕОФИЦИАЛЬНО...',
    title: '...Вы уже слишком много знаете.',
    subtitle: 'Пути назад нет — агенты уже в сборе!',
    stamp: 'РАССЕКРЕЧЕНО',
    icon: '🤫',
    accentColor: '#ec4899',
    glowColor: 'rgba(236, 72, 153, 0.7)',
  },
  {
    tag: 'УНИВЕРСИТЕТСКИЙ АРХИВ',
    title: 'Факты, слухи и подозрительно точные проценты',
    subtitle: 'В архиве собрана вся тайная статистика о студентах',
    stamp: 'АРХИВ ДАННЫХ',
    icon: '📊',
    accentColor: '#38bdf8',
    glowColor: 'rgba(56, 189, 248, 0.6)',
  },
  {
    tag: 'ВАША ЗАДАЧА',
    title: 'Что здесь правда о студентах Вышки?..',
    subtitle: 'Сможете ли вы отличить реальность от блефа?',
    stamp: 'МИССИЯ',
    icon: '🎯',
    accentColor: '#34d399',
    glowColor: 'rgba(52, 211, 153, 0.6)',
  },
  {
    tag: 'ФЕЙК ИЛИ ФАКТ?',
    title: '...А что кто-то уверенно придумал 5 минут назад?',
    subtitle: 'Вычисляйте выдумки, делайте ставки и побеждайте!',
    stamp: 'ЧИСТЫЙ БЛЕФ',
    icon: '🤔',
    accentColor: '#a855f7',
    glowColor: 'rgba(168, 85, 247, 0.7)',
  },
];

const currentPart1FactIndex = computed(() => {
  const t = introAudioTime.value;
  if (t < 6.0) return 0;   // 00:01 - 00:06
  if (t < 12.0) return 1;  // 00:06 - 00:12
  if (t < 15.0) return 2;  // 00:12 - 00:15
  if (t < 22.0) return 3;  // 00:15 - 00:22
  if (t < 28.0) return 4;  // 00:22 - 00:28
  return 5;                // 00:28 - 00:33
});

const currentPart1Fact = computed(() => {
  return INTRO_PART1_FACTS[currentPart1FactIndex.value] || INTRO_PART1_FACTS[0];
});

const stopGameIntroAudio = () => {
  if (gameIntroActiveAudio) {
    try {
      gameIntroActiveAudio.pause();
      gameIntroActiveAudio.currentTime = 0;
    } catch {}
    gameIntroActiveAudio = null;
  }
};

const skipGameIntro = () => {
  stopGameIntroAudio();
  if (gameIntroResolve) {
    const res = gameIntroResolve;
    gameIntroResolve = null;
    res();
  }
};

const playIntroAudioPart = (src: string, maxDurationMs: number, isCurrent: () => boolean): Promise<void> => {
  introAudioTime.value = 0;
  return new Promise<void>((resolve) => {
    if (!isCurrent()) {
      resolve();
      return;
    }

    let ticker: number | null = null;
    const startTicker = () => {
      if (ticker) clearInterval(ticker);
      ticker = window.setInterval(() => {
        introAudioTime.value += 0.2;
      }, 200);
    };

    let resolved = false;
    let stallTimer: number | null = null;
    const finish = () => {
      if (resolved) return;
      resolved = true;
      if (ticker) {
        clearInterval(ticker);
        ticker = null;
      }
      if (stallTimer) {
        window.clearTimeout(stallTimer);
        stallTimer = null;
      }
      if (gameIntroActiveAudio) {
        gameIntroActiveAudio = null;
      }
      resolve();
    };

    if (!isHostMode.value || isMuted.value) {
      startTicker();
      const waitTimer = window.setTimeout(() => {
        finish();
      }, maxDurationMs);

      gameIntroResolve = () => {
        clearTimeout(waitTimer);
        finish();
      };
      return;
    }

    stopGameIntroAudio();
    const audio = new Audio(src);
    audio.volume = 1.0;
    gameIntroActiveAudio = audio;

    audio.ontimeupdate = () => {
      introAudioTime.value = audio.currentTime;
    };

    // Stall guard: never hang the intro longer than the file itself (+3s).
    stallTimer = window.setTimeout(finish, maxDurationMs + 15000);
    audio.onloadedmetadata = () => {
      if (stallTimer) window.clearTimeout(stallTimer);
      const durMs = Math.round((audio.duration || maxDurationMs / 1000) * 1000) + 3000;
      stallTimer = window.setTimeout(finish, durMs);
    };

    gameIntroResolve = () => {
      try {
        audio.pause();
      } catch {}
      finish();
    };

    audio.onended = finish;
    audio.onerror = finish;

    audio.play().catch(() => {
      startTicker();
      window.setTimeout(finish, maxDurationMs);
    });
  });
};

const pickIntroSrc = async (scenario: string, legacy: string[]) => {
  const pool = await voicePoolAsync(scenario, legacy);
  if (!pool.length) return undefined;
  return pool[Math.floor(Math.random() * pool.length)] || pool[0];
};

const playGameIntro = async (isCurrent: () => boolean): Promise<void> => {
  stopHostVoice();
  gameIntroPart.value = 1;

  try {
    gameIntroPart.value = 1;
    const abstractSrc = await pickIntroSrc('intro_abstract', ['/audio/voice/intro/Intro_GameAbstract_p1.mp3']);
    if (abstractSrc) {
      await playIntroAudioPart(abstractSrc, 33000, isCurrent);
      if (!isCurrent()) return;
    }

    gameIntroPart.value = 2;
    const howtoSrc = await pickIntroSrc('intro_howto', ['/audio/voice/intro/Intro_HowToPlay_p2.mp3']);
    if (howtoSrc) {
      await playIntroAudioPart(howtoSrc, 45000, isCurrent);
      if (!isCurrent()) return;
    }

    gameIntroPart.value = 3;
    const letsSrc = await pickIntroSrc('intro_letsstart', ['/audio/voice/intro/Intro_LetsStart_p3.mp3']);
    if (letsSrc) {
      await playIntroAudioPart(letsSrc, 20000, isCurrent);
      if (!isCurrent()) return;
    }
  } finally {
    stopGameIntroAudio();
    gameIntroResolve = null;
  }
};

// Narrator lines only play on the host device (players' phones stay silent).
const voiceHost = useVoiceHost({
  isMuted: () => isMuted.value || !isHostMode.value,
});

/**
 * Resolves when the narrator is silent, or as soon as the running flow generation is cancelled.
 * Used everywhere a scene transition must wait for audio instead of a fixed timer.
 */
const awaitVoiceIdle = (isCurrent: () => boolean = () => true) => {
  if (!isHostMode.value) return Promise.resolve();
  return Promise.race([
    voiceHost.whenIdle(),
    new Promise<void>((r) => {
      const check = window.setInterval(() => {
        if (!isCurrent()) {
          window.clearInterval(check);
          r();
        }
      }, 100);
      void voiceHost.whenIdle().then(() => window.clearInterval(check));
    }),
  ]);
};

const playRoundIntro = async (isCurrent: () => boolean) => {
  const roundIndex = game.value?.currentRound ?? 0; // 0 → round1_intro.mp3
  if (!isHostMode.value) {
    await new Promise((r) => setTimeout(r, 3000));
    return;
  }
  // Await the file itself. Do not treat "flow cancelled" as "audio finished" —
  // that used to skip round 1's 37s explanation after the countdown line.
  await voiceHost.playRoundIntro(roundIndex);
  if (!isCurrent()) return;
};

// Re-emit 'start-round-questions' until the server confirms PLAYING so a dropped packet can't stall the game.
let startQuestionsRetry: number | null = null;
const stopStartQuestionsRetry = () => {
  if (startQuestionsRetry !== null) {
    window.clearInterval(startQuestionsRetry);
    startQuestionsRetry = null;
  }
};
const requestStartRoundQuestions = () => {
  if (!isHostMode.value || previewActive.value) return;
  stopStartQuestionsRetry();
  const send = () => {
    const g = game.value;
    if (!g?.roomCode || g.status !== 'ROUND_INTRO') {
      stopStartQuestionsRetry();
      return;
    }
    socket.emit('start-round-questions', g.roomCode);
  };
  send();
  startQuestionsRetry = window.setInterval(send, 4000);
};

const flow = useGameFlow({
  playGameIntro,
  playRoundIntro,
  onCountdownTick: (n) => {
    countdownNumber.value = n;
    if (n === 3) {
      playSfx('game_start.mp3', 0.9);
      if (isHostMode.value) {
        void voiceHost.playCountdownGo();
      }
      synthCountBeep(false, 0.25);
    } else if (n === 2 || n === 1) {
      synthCountBeep(false, 0.25);
    } else if (n === 0) {
      synthCountBeep(true, 0.35);
    }
  },
  afterCountdown: (isCurrent) => awaitVoiceIdle(isCurrent),
  onRoundIntroDone: () => requestStartRoundQuestions(),
  playQuestionIntro,
  onEnterQuestion: () => {
    stopStartQuestionsRetry();
    if (isHostMode.value) {
      void voiceHost.playQuestionStart(game.value?.currentRoundType);
    }
    timerVisible.value = false;
    resetPlayerBgClip();
    window.setTimeout(() => { timerVisible.value = true; }, 3000);
  },
  onEnterResults: () => startResultsScene(),
});
const currentScene = flow.scene;

const canEnterQuestion = () => gameHasQuestion(game.value) || previewActive.value;

const { previewActive, tapLogo, unlock, toggle: toggleDebug } = useDebug();
let debugKeyHandler: ((e: KeyboardEvent) => void) | null = null;

const isPlayerScreen = computed(() => !isHostMode.value);
const isHostLobby = computed(() => isHostMode.value && game.value?.status === 'LOBBY');
const isPlayerLiveBg = computed(() =>
  isPlayerScreen.value
  && !!game.value
  && game.value.status !== 'LOBBY'
  && currentScene.value !== 'lobby',
);
const isPlayerSliderHud = computed(() =>
  isPlayerScreen.value
  && game.value?.currentRoundType === 'slider'
  && (currentScene.value === 'question' || currentScene.value === 'results')
  && (!!game.value?.currentQuestion || currentScene.value === 'results'),
);
const isPlayerSliderQuestion = computed(() => isPlayerSliderHud.value);
const backgroundSrc = computed(() => {
  if (!game.value) return '/images/backgrounds/home_bg.jpg';
  if (isPlayerScreen.value) return '/images/backgrounds/player_bg.jpg';
  if (isHostLobby.value) return '/images/backgrounds/host_lobby_bg.jpg';
  return '/images/backgrounds/host_bg.jpg';
});
const playerQuestionChips = computed(() =>
  (game.value?.players ?? []).map((player) => ({
    id: player.id,
    name: player.name,
    avatar: player.avatar,
  }))
);

type PlayerBgClip = 'idle' | 'submit' | 'wait';
const playerBgClip = ref<PlayerBgClip>('idle');
const playerIdleVideo = ref<HTMLVideoElement | null>(null);
const playerSubmitVideo = ref<HTMLVideoElement | null>(null);
const playerWaitVideo = ref<HTMLVideoElement | null>(null);
type HostLobbyClip = 'idle' | 'idle2' | 'overlay';
const hostLobbyClip = ref<HostLobbyClip>('idle');
const hostLobbyIdleVideo = ref<HTMLVideoElement | null>(null);
const hostLobbyIdle2Video = ref<HTMLVideoElement | null>(null);
const hostLobbyOverlayVideo = ref<HTMLVideoElement | null>(null);
const hostLobbyVideos = {
  idle: hostLobbyIdleVideo,
  idle2: hostLobbyIdle2Video,
  overlay: hostLobbyOverlayVideo,
} as const;
const hostLobbyNext: Record<HostLobbyClip, HostLobbyClip> = {
  idle: 'idle2',
  idle2: 'overlay',
  overlay: 'idle',
};

const resetPlayerBgClip = () => {
  playerBgClip.value = 'idle';
  playerSubmitVideo.value?.pause();
  playerWaitVideo.value?.pause();
  playerIdleVideo.value?.play().catch(() => {});
};

const waitForVideoFrame = (el: HTMLVideoElement) => new Promise<void>((resolve) => {
  const rvfc = (el as HTMLVideoElement & {
    requestVideoFrameCallback?: (cb: () => void) => void;
  }).requestVideoFrameCallback;
  if (typeof rvfc === 'function') {
    rvfc.call(el, () => resolve());
    window.setTimeout(() => resolve(), 250);
    return;
  }
  if (el.readyState >= 2 && !el.paused) {
    resolve();
    return;
  }
  let settled = false;
  const done = () => {
    if (settled) return;
    settled = true;
    el.removeEventListener('playing', done);
    el.removeEventListener('timeupdate', done);
    resolve();
  };
  el.addEventListener('playing', done, { once: true });
  el.addEventListener('timeupdate', done, { once: true });
  window.setTimeout(done, 250);
});

const playStackedClip = async (
  next: Exclude<PlayerBgClip, 'idle'>,
  el: HTMLVideoElement | null,
) => {
  if (!el) {
    playerBgClip.value = next;
    return;
  }
  try {
    if (el.currentTime > 0.04) el.currentTime = 0;
    await el.play();
    await waitForVideoFrame(el);
  } catch {
    // Autoplay can fail; still switch so the clip is visible.
  }
  playerBgClip.value = next;
  if (next !== 'idle') playerIdleVideo.value?.pause();
  if (next === 'wait') playerSubmitVideo.value?.pause();
};

const playPlayerSubmitClip = () => {
  if (!isPlayerSliderQuestion.value) return;
  playStackedClip('submit', playerSubmitVideo.value);
};

const playPlayerWaitClip = () => {
  playStackedClip('wait', playerWaitVideo.value);
};

watch(isPlayerSliderQuestion, (on) => {
  if (!on || !hasGuessed.value) resetPlayerBgClip();
});

const playHostLobbyClip = async (next: HostLobbyClip) => {
  const el = hostLobbyVideos[next].value;
  if (el) {
    try {
      if (el.currentTime > 0.04) el.currentTime = 0;
      await el.play();
    } catch {
      // Autoplay can fail on first paint; poster stays visible.
    }
  }
  (Object.keys(hostLobbyVideos) as HostLobbyClip[]).forEach((key) => {
    if (key !== next) hostLobbyVideos[key].value?.pause();
  });
  hostLobbyClip.value = next;
};

watch(isHostLobby, async (on) => {
  if (on) {
    await nextTick();
    void playHostLobbyClip('idle');
    scheduleNextLobbyVoice();
    return;
  }
  (Object.keys(hostLobbyVideos) as HostLobbyClip[]).forEach((key) => {
    hostLobbyVideos[key].value?.pause();
  });
  hostLobbyClip.value = 'idle';
  stopHostVoice();
});

// Scene-specific state
const revealedPercentage = ref(0);
const percentTarget = ref(0);
const percentDrop = ref(1);
const percentBallShown = ref(false);
/** -1 hidden, 0–1 flying out of the ball, 1 sitting in the big slot. */
const numberPop = ref(1);
const numberFlight = ref<{ fromX: number; fromY: number; toX: number; toY: number } | null>(null);
const percentNumberHomeEl = ref<HTMLElement | null>(null);
const percentBallEl = ref<HTMLElement | null>(null);
let percentDropRaf = 0;
let percentDropGen = 0;
let revealDropAudio: HTMLAudioElement | null = null;
const isPercentageSlammed = ref(false);
const resultsPhase = ref<'percentage' | 'players' | 'points'>('percentage');
const revealedPlayerIndex = ref(-1);
const resultsRevealReady = ref(false);
// Staged reveal for higher/lower and ordering
const hlRevealPhase = ref<'suspense' | 'showA' | 'showB' | 'winner'>('suspense');
const orderRevealIndex = ref(-1);
const showPointsFor = ref<string[]>([]);
const showFinalScoreFor = ref<string[]>([]);
const displayScores = ref<Record<string, number>>({});
const activePointsBadge = ref<Record<string, boolean>>({});
const scoreSlammed = ref<Record<string, boolean>>({});

const getDisplayScore = (playerId: string) => {
  if (displayScores.value[playerId] !== undefined) {
    return displayScores.value[playerId];
  }
  return game.value?.players?.find((p: Player) => p.id === playerId)?.score ?? 0;
};
const resultsListScrollEl = ref<HTMLElement | null>(null);
const timer = ref(30);

// Ranked players list for results sidebar (sorted by total score, then by round gain)
const resultsRankedPlayers = computed(() => {
  if (!game.value?.players) return [];
  return [...game.value.players].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return getScoreDiff(b.id) - getScoreDiff(a.id);
  });
});

const resultsBoard = computed(() => {
  const n = game.value?.players?.length ?? 0;
  if (n <= 6) {
    return {
      rowGap: 'gap-4',
      columns: '2.25rem 3.75rem minmax(0,1fr) auto auto',
      rank: 'text-3xl',
      avatar: 'w-14 h-14',
      avatarSize: 54,
      name: 'text-xl sm:text-2xl',
      meta: 'text-sm',
      answer: 'text-lg',
      score: 'text-3xl sm:text-4xl',
      showMeta: true,
    };
  }
  // When n > 6 (including 10, 16, 21, 32 players):
  // 10 players visible at a time with generous, crisp readability!
  return {
    rowGap: 'gap-2',
    columns: '2rem 3.25rem minmax(0,1fr) auto auto',
    rank: 'text-lg sm:text-xl',
    avatar: 'w-11 h-11 sm:w-12 sm:h-12',
    avatarSize: 46,
    name: 'text-base sm:text-lg',
    meta: 'text-xs',
    answer: 'text-sm sm:text-base',
    score: 'text-xl sm:text-2xl',
    showMeta: true,
  };
});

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

// Research survey state
const surveyCompletedCount = computed(() => {
  if (!game.value?.surveyReady) return 0;
  return Object.values(game.value.surveyReady).filter(Boolean).length;
});

const isCurrentPlayerSurveyReady = computed(() => {
  if (!game.value?.surveyReady) return false;
  return !!game.value.surveyReady[currentPlayerId.value];
});

const onPlayerSurveySubmit = (answers: SurveyAnswers) => {
  if (!game.value) return;
  playSfx('points_pop_good.mp3', 0.6);
  socket.emit('submit-survey', {
    roomCode: game.value.roomCode,
    survey: answers
  });
};

const onPlayerCtaClick = () => {
  if (!game.value) return;
  socket.emit('track-cta-click', {
    roomCode: game.value.roomCode
  });
};

const surveyFinishing = ref(false);
const finishSurveyAndShowResults = async () => {
  if (!game.value || !isHostMode.value || surveyFinishing.value) return;
  surveyFinishing.value = true;
  const roomCode = game.value.roomCode;
  try {
    // Host explicitly moves on: cut the (long) survey intro if it is still talking,
    // then let the "survey done" line play out fully before the winner screen takes over.
    voiceHost.stopVoice();
    playSfx('applause.mp3', 0.6);
    await voiceHost.playSurveyDone();
  } finally {
    surveyFinishing.value = false;
  }
  if (game.value?.status === 'SURVEY' && game.value.roomCode === roomCode) {
    socket.emit('finish-survey-and-show-results', roomCode);
  }
};

// The scoreboard component owns the narrator timeline (enter → comment → "next round") and emits
// `advance` only after its audio is done, so here we just tell the server.
const advanceFromLeaderboard = () => {
  if (!game.value || !isHostMode.value) return;
  if (game.value.status !== 'ROUND_LEADERBOARD') return;
  socket.emit('advance-round-leaderboard', game.value.roomCode);
};

// Did the leader change on the last question? Drives the "new leader" scoreboard comment.
const leaderChangedThisQuestion = computed(() => {
  const players = game.value?.players ?? [];
  if (players.length < 2) return false;
  const prev = game.value?.previousScores ?? {};
  const byNow = [...players].sort((a, b) => b.score - a.score)[0];
  const byBefore = [...players].sort((a, b) => (prev[b.id] ?? 0) - (prev[a.id] ?? 0))[0];
  if (!byNow || !byBefore) return false;
  // Only count it as a change if the previous leader actually had points.
  return byNow.id !== byBefore.id && (prev[byBefore.id] ?? 0) > 0;
});

const isLastRound = computed(() => (game.value?.currentRound ?? 0) >= ROUND_INFO.length - 1);

const returnToMenu = () => {
  game.value = null;
  currentPlayerId.value = '';
  currentScene.value = 'landing';
  playTrack('lobby');
};

const myPlacement = computed(() => {
  if (!game.value?.players || !currentPlayerId.value) return null;
  const sorted = [...game.value.players].sort((a, b) => b.score - a.score);
  const idx = sorted.findIndex(p => p.id === currentPlayerId.value);
  if (idx === -1) return null;
  return {
    rank: idx + 1,
    score: sorted[idx].score,
    total: sorted.length
  };
});

// Audio system
const isMuted = ref(false);
const musicStarted = ref(false);
const currentTrack = ref<'lobby' | 'intense'>('lobby');
const lobbyMusic = ref<HTMLAudioElement | null>(null);
const intenseMusic = ref<HTMLAudioElement | null>(null);

// Background music levels (20% quieter than the original 0.4 / 0.5).
const MUSIC_VOLUME = { lobby: 0.32, intense: 0.4 } as const;

const initAudio = () => {
  if (lobbyMusic.value) return; // Already initialized
  
  lobbyMusic.value = new Audio('/audio/music/Campus Spy Shuffle.mp3');
  intenseMusic.value = new Audio('/audio/music/Campus Cipher Sprint.mp3');
  
  lobbyMusic.value.loop = true;
  intenseMusic.value.loop = true;
  
  lobbyMusic.value.volume = MUSIC_VOLUME.lobby;
  intenseMusic.value.volume = MUSIC_VOLUME.intense;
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

  if (isMuted.value) {
    // Cut the narrator too; awaiting flows resolve immediately and simply move on.
    voiceHost.stopVoice();
    stopHostVoice();
  }
  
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

// Duck (lower) background music when playing important SFX.
// Note: narrator lines intentionally do NOT duck the music any more — the music itself is
// quieter now and the voice is boosted, so it stays readable without pumping.
function duckMusic(duration: number = 2000) {
  if (!lobbyMusic.value || !intenseMusic.value) return;
  
  // Lower music volume
  const targetVolume = 0.1;
  
  lobbyMusic.value.volume = targetVolume;
  intenseMusic.value.volume = targetVolume;
  musicDucked.value = true;
  
  // Clear any existing restore timeout
  if (duckTimeout) clearTimeout(duckTimeout);
  
  // Restore after duration
  duckTimeout = setTimeout(() => {
    if (lobbyMusic.value) lobbyMusic.value.volume = MUSIC_VOLUME.lobby;
    if (intenseMusic.value) intenseMusic.value.volume = MUSIC_VOLUME.intense;
    musicDucked.value = false;
  }, duration);
}

function playSfx(name: string, volume: number = 0.7, duckDuration: number = 0) {
  // No audio for players when mainActivitiesOnlyOnHost is true
  if (isMuted.value || (!isHostMode.value && !audioEnabledForPlayers)) return;

  if (duckDuration > 0) {
    duckMusic(duckDuration);
  }

  playSynthesizedSfx(name, volume);
  return null;
};

// Keyboard typing sound (procedurally generated micro-clicks)
let typewriterInterval: any = null;

const startTypingSound = () => {
  if (isMuted.value) return;
  if (typewriterInterval) clearInterval(typewriterInterval);
  synthTypewriter(0.14);
  typewriterInterval = setInterval(() => {
    if (isMuted.value) return;
    synthTypewriter(0.14);
  }, 105);
};

const stopTypingSound = () => {
  if (typewriterInterval) {
    clearInterval(typewriterInterval);
    typewriterInterval = null;
  }
};

// ============================================
// JACKBOX HOST VOICE LINES SYSTEM (HOST ONLY)
// ============================================

const LOBBY_ONJOIN_FILES = [
  '/audio/voice/lobby/LOBBY_ONJOIN1.mp3',
  '/audio/voice/lobby/LOBBY_ONJOIN2.mp3',
  '/audio/voice/lobby/LOBBY_ONJOIN3.mp3',
];

const LOBBY_RANDOM_FILES = [
  '/audio/voice/lobby/LOBBY_RANDOM.mp3',
  '/audio/voice/lobby/LOBBY_RANDOM2.mp3',
  '/audio/voice/lobby/LOBBY_RANDOM3.mp3',
  '/audio/voice/lobby/LOBBY_RANDOM4.mp3',
  '/audio/voice/lobby/LOBBY_RANDOM5.mp3',
  '/audio/voice/lobby/LOBBY_RANDOM6.mp3',
  '/audio/voice/lobby/LOBBY_RANDOM7.mp3',
  '/audio/voice/lobby/LOBBY_RANDOM8.mp3',
  '/audio/voice/lobby/LOBBY_RANDOM9.mp3',
];

// Active voice line playback reference
let currentVoiceAudio: HTMLAudioElement | null = null;
let lobbyVoiceTimer: ReturnType<typeof setTimeout> | null = null;
let onJoinDelayTimer: ReturnType<typeof setTimeout> | null = null;

// Shuffle bags to avoid repeating the same phrase until all have played
let onJoinBag: string[] = [];
let randomLobbyBag: string[] = [];

function getNextVoiceTrack(pool: string[], bag: string[]): { track: string | null; updatedBag: string[] } {
  if (!pool.length) return { track: null, updatedBag: [] };
  const nextBag = bag.length ? bag : [...pool].sort(() => Math.random() - 0.5);
  const track = nextBag.pop() || pool[0] || null;
  return { track, updatedBag: nextBag };
}

function stopHostVoice() {
  if (currentVoiceAudio) {
    try {
      currentVoiceAudio.pause();
      currentVoiceAudio.currentTime = 0;
    } catch {}
    currentVoiceAudio = null;
  }
  if (lobbyVoiceTimer) {
    clearTimeout(lobbyVoiceTimer);
    lobbyVoiceTimer = null;
  }
  if (onJoinDelayTimer) {
    clearTimeout(onJoinDelayTimer);
    onJoinDelayTimer = null;
  }
}

function playHostVoice(src: string, volume: number = 1.0): Promise<void> {
  return new Promise((resolve) => {
    // Only host plays voice lines
    if (!isHostMode.value || isMuted.value) {
      resolve();
      return;
    }

    // Stop previous voice line if still active
    if (currentVoiceAudio) {
      try {
        currentVoiceAudio.pause();
      } catch {}
      currentVoiceAudio = null;
    }

    const audio = new Audio(src);
    audio.volume = volume;
    currentVoiceAudio = audio;

    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    const onFinish = () => {
      if (stallTimer) clearTimeout(stallTimer);
      if (currentVoiceAudio === audio) {
        currentVoiceAudio = null;
      }
      resolve();
    };

    // Never leave the lobby banter loop hanging on a stalled file.
    stallTimer = setTimeout(onFinish, 30000);
    audio.onloadedmetadata = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(onFinish, Math.round((audio.duration || 15) * 1000) + 3000);
    };

    audio.onended = onFinish;
    audio.onerror = onFinish;

    audio.play().catch(() => {
      onFinish();
    });
  });
}

// Play a random on-join voice phrase
function triggerOnJoinVoice() {
  if (!isHostMode.value || isMuted.value) return;

  // Clear pending idle timer so it doesn't collide
  if (lobbyVoiceTimer) {
    clearTimeout(lobbyVoiceTimer);
    lobbyVoiceTimer = null;
  }

  // Small natural delay so it plays right after the join chime
  if (onJoinDelayTimer) clearTimeout(onJoinDelayTimer);
  onJoinDelayTimer = setTimeout(() => {
    void (async () => {
      const { track, updatedBag } = getNextVoiceTrack(await voicePoolAsync('lobby_onjoin', LOBBY_ONJOIN_FILES), onJoinBag);
      onJoinBag = updatedBag;
      if (!track) {
        scheduleNextLobbyVoice();
        return;
      }
      await playHostVoice(track);
      scheduleNextLobbyVoice();
    })();
  }, 450);
}

// Schedule random Jackbox host banter in lobby
function scheduleNextLobbyVoice() {
  if (lobbyVoiceTimer) {
    clearTimeout(lobbyVoiceTimer);
    lobbyVoiceTimer = null;
  }

  if (!isHostLobby.value || isMuted.value) return;

  // Random interval between 18 and 30 seconds
  const delayMs = Math.floor(Math.random() * 12000) + 18000;
  lobbyVoiceTimer = setTimeout(() => {
    if (!isHostLobby.value || isMuted.value) return;

    // Don't play if another voice line is currently playing
    if (currentVoiceAudio && !currentVoiceAudio.paused) {
      scheduleNextLobbyVoice();
      return;
    }

    void (async () => {
      const { track, updatedBag } = getNextVoiceTrack(await voicePoolAsync('lobby_random', LOBBY_RANDOM_FILES), randomLobbyBag);
      randomLobbyBag = updatedBag;
      if (!track) {
        scheduleNextLobbyVoice();
        return;
      }
      await playHostVoice(track);
      scheduleNextLobbyVoice();
    })();
  }, delayMs);
}

// Scene: results reveal (presentation only; flow.go already set the scene)
// Scene 5: Show results
// percentage_reveal.mp3 is 9.5s — the answer reveal phase should last ~9.5s total
// Generation token: every results scene invalidates timers/awaits of the previous one.
let resultsGen = 0;

const startResultsScene = async () => {
  const token = ++resultsGen;
  const live = () => token === resultsGen && currentScene.value === 'results';

  currentScene.value = 'results';
  revealedPercentage.value = 0;
  percentDrop.value = 0;
  percentBallShown.value = false;
  numberPop.value = -1;
  numberFlight.value = null;
  percentTarget.value = game.value?.currentQuestion?.correctPercentage || 0;
  isPercentageSlammed.value = false;
  stopRevealDropAudio();
  percentDropGen += 1;
  if (percentDropRaf) cancelAnimationFrame(percentDropRaf);
  resultsPhase.value = 'percentage';
  revealedPlayerIndex.value = -1;
  hlRevealPhase.value = 'suspense';
  orderRevealIndex.value = -1;
  showPointsFor.value = [];
  showFinalScoreFor.value = [];
  if (resultsListScrollEl.value) {
    resultsListScrollEl.value.scrollTop = 0;
  }
  if (game.value?.players) {
    const ranked = resultsRankedPlayers.value;
    ranked.forEach((p: Player, idx: number) => {
      if (idx < 10) {
        const prev = game.value?.previousScores?.[p.id] ?? (p.score - getScoreDiff(p.id));
        displayScores.value[p.id] = prev;
      } else {
        displayScores.value[p.id] = p.score;
      }
      activePointsBadge.value[p.id] = false;
      scoreSlammed.value[p.id] = false;
    });
  }
  // Show the (still hidden-answer) reveal stage right away with drifting entry — the wait below is the suspense.
  resultsRevealReady.value = false;
  nextTick(() => {
    if (!live()) return;
    resultsRevealReady.value = true;
  });
  
  // If the narrator is mid-sentence ("everyone's in!" / "time's up!"), let them finish first.
  await awaitVoiceIdle(live);
  if (!live()) return;

  duckMusic(45000);
  playSfx('suspense_buildup.mp3', 0.7);

  const roundType = game.value?.currentRoundType;
  const toPlayers = () => {
    resultsPhase.value = 'players';
    revealPlayersSequentially(game.value?.players.length || 0, live);
  };

  if (roundType === 'slider') {
    if (isHostMode.value) await voiceHost.playRevealSuspense();
    if (!live()) return;
    percentBallShown.value = true;
    await new Promise((resolve) => window.setTimeout(resolve, 420));
    if (!live()) return;
    animatePercentage(game.value?.currentQuestion?.correctPercentage || 0);
    window.setTimeout(() => { if (live()) toPlayers(); }, 4500);
    return;
  }

  if (isHostMode.value) {
    void voiceHost.playRevealSuspense();
  }

  // After 1.5s suspense, staged reveals for the other round types.
  setTimeout(() => {
    if (!live()) return;
    playSfx('percentage_reveal.mp3', 0.9);

    const at = (ms: number, fn: () => void) => window.setTimeout(() => { if (live()) fn(); }, ms);

    if (roundType === 'higher_lower') {
      // Higher/Lower: staged dramatic reveal
      at(1000, () => { hlRevealPhase.value = 'showA'; });
      at(2200, () => { hlRevealPhase.value = 'showB'; });
      at(3400, () => { hlRevealPhase.value = 'winner'; });
      // Linger on winning card before moving to player scores
      at(7800, toPlayers);
      
    } else if (roundType === 'ordering') {
      // Ordering: reveal each item one by one
      at(1000, () => { orderRevealIndex.value = 0; });
      at(2200, () => { orderRevealIndex.value = 2; });
      at(3400, () => { orderRevealIndex.value = 3; });
      // Linger on correct ranking before showing player scores
      at(7800, toPlayers);
    }
  }, 1500);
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

let debugReconnectPreview = false;

const applyDebugScene = (scene: DebugScene, opts?: ApplySceneOptions) => {
  const roundType = opts?.roundType ?? 'slider';
  const play = opts?.play ?? false;
  flow.cancel();

  if (scene === 'landing') {
    previewActive.value = false;
    game.value = null;
    currentScene.value = 'lobby';
    hasGuessed.value = false;
    showAvatarSelect.value = false;
    if (debugReconnectPreview) {
      savedSession.value = {
        roomCode: 'TEST',
        playerName: 'Арам',
        isHost: isHostMode.value,
      };
    }
    return;
  }

  if (scene === 'skin') {
    previewActive.value = true;
    isHostMode.value = false;
    showAvatarSelect.value = false;
    const mock = createMockGame(roundType);
    mock.status = 'LOBBY';
    mock.answers = {};
    game.value = mock;
    currentPlayerId.value = 'p3';
    currentScene.value = 'lobby';
    if (!name.value) name.value = mock.players.find(p => p.id === 'p3')?.name || 'Игрок';
    void loadAvatarManifest().then((manifest) => {
      const raw = mock.players.find(p => p.id === 'p3')?.avatar;
      kitSelection.value = decodeAvatarSelection(raw, manifest);
    }).catch(() => {});
    return;
  }

  previewActive.value = true;
  showAvatarSelect.value = false;
  const mock = createMockGame(roundType, opts?.playerCount ?? 4);
  currentPlayerId.value = isHostMode.value ? 'host-debug' : 'p3';

  const freezeQuestionIntro = () => {
    mock.status = 'PLAYING';
    game.value = mock;
    currentScene.value = 'question_intro';
    typedText.value = 'База знаний 2.0';
    categoryText.value = mock.currentQuestion?.category || 'Вопрос';
  };

  const freezeQuestion = () => {
    mock.status = 'PLAYING';
    if (isHostMode.value) {
      mock.players.forEach((p, idx) => {
        if (idx % 2 === 0) delete mock.answers[p.id];
      });
    } else {
      delete mock.answers[currentPlayerId.value];
    }
    game.value = mock;
    currentScene.value = 'question';
    timerVisible.value = true;
    timer.value = mock.timer;
    hasGuessed.value = false;
    guessPercentage.value = 50;
    higherLowerChoice.value = null;
    orderingItems.value = [0, 1, 2];
    resetPlayerBgClip();
  };

  const freezeResults = () => {
    mock.status = 'ROUND_RESULTS';
    game.value = mock;
    currentScene.value = 'results';
    hasGuessed.value = true;
    guessPercentage.value = typeof mock.answers[currentPlayerId.value] === 'number'
      ? (mock.answers[currentPlayerId.value] as number)
      : 50;
    resultsRevealReady.value = false;
    nextTick(() => {
      resultsRevealReady.value = true;
    });
    resultsPhase.value = 'players';
    revealedPlayerIndex.value = mock.players.length - 1;
    revealedPercentage.value = mock.currentQuestion?.correctPercentage || 53;
    percentTarget.value = revealedPercentage.value;
    percentDrop.value = 1;
    percentBallShown.value = true;
    numberPop.value = 1;
    numberFlight.value = null;
    hlRevealPhase.value = 'winner';
    orderRevealIndex.value = 2;
    showPointsFor.value = [];
    showFinalScoreFor.value = mock.players.map(p => p.id);
    if (resultsListScrollEl.value) {
      resultsListScrollEl.value.scrollTop = 0;
    }
    if (mock.players) {
      mock.players.forEach((p: Player) => {
        displayScores.value[p.id] = p.score;
        activePointsBadge.value[p.id] = false;
        scoreSlammed.value[p.id] = false;
      });
    }
  };

  switch (scene) {
    case 'lobby':
      mock.status = 'LOBBY';
      mock.answers = {};
      game.value = mock;
      currentScene.value = 'lobby';
      break;
    case 'game_intro':
      mock.status = 'ROUND_INTRO';
      game.value = mock;
      currentScene.value = 'game_intro';
      gameIntroPart.value = 1;
      if (play) {
        void playGameIntro(() => currentScene.value === 'game_intro');
      }
      break;
    case 'countdown':
      mock.status = 'ROUND_INTRO';
      game.value = mock;
      if (play) void flow.playSequence('openRound', canEnterQuestion);
      else {
        currentScene.value = 'countdown';
        countdownNumber.value = 3;
      }
      break;
    case 'round_intro':
      mock.status = 'ROUND_INTRO';
      game.value = mock;
      currentScene.value = 'round_intro';
      timer.value = mock.timer;
      startRoundSlideCycle();
      if (play) void flow.playSequence('nextRound', canEnterQuestion);
      break;
    case 'question_intro':
      if (play) {
        mock.status = 'PLAYING';
        game.value = mock;
        void flow.playSequence('nextQuestion', canEnterQuestion);
      } else {
        freezeQuestionIntro();
      }
      break;
    case 'question':
      freezeQuestion();
      break;
    case 'results':
      if (play) {
        mock.status = 'ROUND_RESULTS';
        game.value = mock;
        startResultsScene();
      } else {
        freezeResults();
      }
      break;
    case 'round_leaderboard':
      mock.status = 'ROUND_LEADERBOARD';
      game.value = mock;
      currentScene.value = 'round_leaderboard';
      break;
    case 'survey':
      mock.status = 'SURVEY';
      game.value = mock;
      currentScene.value = 'survey';
      break;
    case 'game_over':
      mock.status = 'GAME_OVER';
      game.value = mock;
      currentScene.value = 'game_over';
      break;
  }
};

const setDebugHostView = (isHost: boolean) => {
  isHostMode.value = isHost;
  if (previewActive.value && game.value) {
    currentPlayerId.value = isHost ? 'host-debug' : 'p3';
  }
};

const setDebugReconnectPreview = (enabled: boolean) => {
  debugReconnectPreview = enabled;
  if (enabled) {
    flow.cancel();
    previewActive.value = false;
    game.value = null;
    currentScene.value = 'lobby';
    hasGuessed.value = false;
    showAvatarSelect.value = false;
    savedSession.value = {
      roomCode: 'TEST',
      playerName: 'Арам',
      isHost: isHostMode.value,
    };
    return;
  }
  savedSession.value = loadSession();
};

const exitDebugPreview = () => {
  flow.go('lobby');
  previewActive.value = false;
  game.value = null;
  isHostMode.value = false;
  hasGuessed.value = false;
  showAvatarSelect.value = false;
  if (debugReconnectPreview) {
    debugReconnectPreview = false;
    savedSession.value = loadSession();
  }
};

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

// Visible thinking time per round (mirrors server ROUNDS.timerSeconds minus the animation buffer).
const questionTimerTotal = computed(() => {
  switch (game.value?.currentRoundType) {
    case 'higher_lower': return 30;
    case 'ordering': return 45;
    case 'slider':
    default: return 45;
  }
});

// Current round info
const currentRoundInfo = computed(() => {
  if (!game.value) return ROUND_INFO[0];
  return ROUND_INFO[game.value.currentRound ?? 0] ?? ROUND_INFO[0];
});

const currentRoundTheme = computed(() => {
  const roundIdx = game.value?.currentRound ?? 0;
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
        subtitle: 'БИТВА ФАКТОВ',
        gradient: 'from-amber-300 via-yellow-300 to-orange-400',
        titleColor: '#fbbf24',
        accentColor: '#f59e0b',
        shadowColor: '#78350f',
        glowColor: 'rgba(245, 158, 11, 0.7)',
        icon: '⚖️',
        typeLabel: 'СРАВНЕНИЕ ВЫБОРОК',
      };
    case 2:
    default:
      return {
        numberLabel: 'ФИНАЛ',
        subtitle: 'РЕШАЮЩАЯ СХВАТКА',
        gradient: 'from-rose-400 via-pink-400 to-red-500',
        titleColor: '#f43f5e',
        accentColor: '#e11d48',
        shadowColor: '#881337',
        glowColor: 'rgba(244, 63, 94, 0.8)',
        icon: '💥',
        typeLabel: 'РАССТАНОВКА ПО ПОРЯДКУ',
      };
  }
});

// Presentation facts to reinforce host voiceover during round intro (minimalist, 1-glance reading)
interface RoundIntroFact {
  tag: string;
  badge: string;
  headline: string;
  icon: string;
  visualType: 'slider' | 'counter' | 'scoring' | 'ab' | 'duel' | 'order' | 'crown';
}

const ROUND_FACTS: RoundIntroFact[][] = [
  // Round 0: slider (Разведка боем)
  [
    {
      tag: 'ЦЕЛЬ',
      badge: 'СЛАЙДЕР',
      headline: 'Угадайте процент студентов Вышки',
      icon: '🎯',
      visualType: 'slider',
    },
    {
      tag: 'ФОРМАТ',
      badge: '4 ВОПРОСА',
      headline: 'Двигайте ползунок на телефоне от 0 до 100%',
      icon: '📱',
      visualType: 'counter',
    },
    {
      tag: 'ОЧКИ',
      badge: 'ДО 1000 БАЛЛОВ',
      headline: 'Чем ближе к правде — тем больше очков',
      icon: '⭐',
      visualType: 'scoring',
    },
  ],
  // Round 1: higher_lower (Больше или Меньше?)
  [
    {
      tag: 'ЦЕЛЬ',
      badge: 'ДУЭЛЬ',
      headline: 'Где процент выше: в варианте А или Б?',
      icon: '⚖️',
      visualType: 'ab',
    },
    {
      tag: 'ФОРМАТ',
      badge: '2 ДУЭЛИ',
      headline: 'Всего 2 вопроса — удвоенный риск!',
      icon: '🔥',
      visualType: 'duel',
    },
    {
      tag: 'СТАВКИ',
      badge: 'ДВОЙНОЙ КУШ',
      headline: 'Очки только за победу в дуэли',
      icon: '⚡',
      visualType: 'scoring',
    },
  ],
  // Round 2: ordering (Тройная угроза / Финал)
  [
    {
      tag: 'ФИНАЛ',
      badge: 'СОРТИРОВКА',
      headline: 'Расставьте 3 факта по убыванию процента',
      icon: '🪜',
      visualType: 'order',
    },
    {
      tag: 'ОДИН ШАНС',
      badge: '1 ВОПРОС',
      headline: 'Всего 1 вопрос определит победителя!',
      icon: '👑',
      visualType: 'crown',
    },
    {
      tag: 'СУПЕР-КУШ',
      badge: 'МАКСИМУМ',
      headline: 'Куш за каждую точную позицию',
      icon: '🏆',
      visualType: 'scoring',
    },
  ],
];

const currentRoundSlide = ref(0);
let roundSlideTimer: number | null = null;

const currentRoundFactsList = computed(() => {
  const roundIdx = game.value?.currentRound ?? 0;
  return ROUND_FACTS[roundIdx] ?? ROUND_FACTS[0];
});

const activeFact = computed(() => {
  const list = currentRoundFactsList.value;
  return list[currentRoundSlide.value % list.length] ?? list[0];
});

const startRoundSlideCycle = () => {
  stopRoundSlideCycle();
  currentRoundSlide.value = 0;
  roundSlideTimer = window.setInterval(() => {
    const list = currentRoundFactsList.value;
    currentRoundSlide.value = (currentRoundSlide.value + 1) % list.length;
  }, 5000);
};

const stopRoundSlideCycle = () => {
  if (roundSlideTimer !== null) {
    clearInterval(roundSlideTimer);
    roundSlideTimer = null;
  }
};

const selectRoundSlide = (idx: number) => {
  const list = currentRoundFactsList.value;
  currentRoundSlide.value = idx % list.length;
  startRoundSlideCycle();
  currentRoundSlide.value = idx % list.length;
};

const prevRoundSlide = () => {
  const list = currentRoundFactsList.value;
  selectRoundSlide((currentRoundSlide.value - 1 + list.length) % list.length);
};

const nextRoundSlide = () => {
  const list = currentRoundFactsList.value;
  selectRoundSlide((currentRoundSlide.value + 1) % list.length);
};

watch(currentScene, (newScene) => {
  if (newScene !== 'results') stopRevealDropAudio();
  if (newScene === 'round_intro') {
    duckMusic(4000);
    playSfx('game_start.mp3', 0.85);
    startRoundSlideCycle();
  } else {
    stopRoundSlideCycle();
  }

  if (newScene === 'survey' && isHostMode.value) {
    voiceHost.playSurveyIntro();
  }

  if (newScene === 'question') {
    playSfx('question_appear_v2.mp3', 0.85);
    synthWhoosh(0.22);
  }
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
  void loadAvatarManifest().then(() => ensureKitSelection()).catch(() => {});

  bindDebugRuntime({
    applyScene: applyDebugScene,
    setHostView: setDebugHostView,
    isHostView: () => isHostMode.value,
    setReconnectPreview: setDebugReconnectPreview,
    isReconnectPreview: () => debugReconnectPreview,
    exitPreview: exitDebugPreview,
  });

  if (route.query.debug === '1' || route.query.debug === 'true') {
    unlock();
  }

  debugKeyHandler = (e: KeyboardEvent) => {
    if (e.ctrlKey && e.shiftKey && e.code === 'KeyD') {
      e.preventDefault();
      toggleDebug();
    }
  };
  window.addEventListener('keydown', debugKeyHandler);

  // Dynamic domain / host display for in-room players
  if (typeof window !== 'undefined' && window.location?.host) {
    currentHostDisplay.value = window.location.host;
  }

  // Join link from QR (system camera) — don't block on stale session reconnect
  if (readRoomFromRoute()) {
    clearSession();
  } else {
    savedSession.value = loadSession();
    prefillFromSession(savedSession.value);
  }

  const applyReconnectGame = (gameData: GameState, playerId?: string) => {
    game.value = gameData;
    timer.value = gameData.timer;
    flow.syncFromServer(gameData);

    if (gameData.status === 'PLAYING') {
      timerVisible.value = true;
      if (playerId) {
        hasGuessed.value = gameData.answers[playerId] !== undefined;
      }
    } else if (gameData.status === 'ROUND_RESULTS') {
      resultsRevealReady.value = true;
      hlRevealPhase.value = 'winner';
      orderRevealIndex.value = 2;
    } else if (gameData.status === 'ROUND_INTRO' && isHostMode.value) {
      // Skip cinematic; ask the server for the live question if we're still in intro.
      requestStartRoundQuestions();
    }
  };

  const trySessionRecovery = () => {
    if (previewActive.value) return;
    if (readRoomFromRoute()) {
      currentPlayerId.value = socket.id || '';
      isReconnecting.value = false;
      return;
    }

    const session = savedSession.value || loadSession();
    if (!session) {
      currentPlayerId.value = socket.id || '';
      return;
    }

    // Mid-game socket drop: always re-register with the new socket id.
    // Fresh landing with a saved session: keep the reconnect tab visible and only
    // auto-retry once the user is back online — do not wipe the session on failure.
    const midGame = !!game.value;
    savedSession.value = session;
    prefillFromSession(session);
    if (!midGame) {
      isReconnecting.value = true;
      currentPlayerId.value = socket.id || '';
    }
    reconnectErrorMsg.value = '';
    console.log(`[Client] ${midGame ? 'Re-registering after reconnect' : 'Attempting reconnect'}:`, session);
    emitSessionReconnect(session);
  };
  
  const existingSession = savedSession.value || loadSession();

  // Mid-game: recover as soon as the socket is up. Landing: connect so the tab can retry,
  // but the session stays until the user discards it or the room is truly gone.
  if (socket.connected) {
    trySessionRecovery();
  } else if (existingSession) {
    socket.connect();
  }
  
  socket.on('connect', () => {
    trySessionRecovery();
  });

  // Handle successful player reconnection
  socket.on('reconnect-success', ({ player, game: gameData }) => {
    if (previewActive.value) return;
    if (gameData.status === 'GAME_OVER') {
      dismissStaleSession('Прошлая игра уже завершена');
      return;
    }
    console.log('[Client] Player reconnected successfully!', player);
    clearReconnectWatchdog();
    isReconnecting.value = false;
    reconnectErrorMsg.value = '';
    isHostMode.value = false;
    currentPlayerId.value = player.id;
    name.value = player.name;
    saveSession({
      roomCode: gameData.roomCode,
      playerName: player.name,
      avatar: player.avatar,
      isHost: false,
    });
    if (avatarManifest.value && player.avatar) {
      kitSelection.value = decodeAvatarSelection(player.avatar, avatarManifest.value);
    }
    applyReconnectGame(gameData, player.id);
    startMusic();
  });

  socket.on('reconnect-host-success', ({ game: gameData }) => {
    if (previewActive.value) return;
    if (gameData.status === 'GAME_OVER') {
      dismissStaleSession('Прошлая игра уже завершена');
      return;
    }
    console.log('[Client] Host reconnected successfully!', gameData.roomCode);
    clearReconnectWatchdog();
    isHostMode.value = true;
    isReconnecting.value = false;
    reconnectErrorMsg.value = '';
    saveSession({ roomCode: gameData.roomCode, isHost: true });
    applyReconnectGame(gameData);
    startMusic();
  });

  socket.on('reconnect-failed', (msg) => {
    console.log('[Client] Reconnect failed:', msg);
    const text = typeof msg === 'string' ? msg : 'Комната не найдена или игра завершена';
    clearReconnectWatchdog();
    isReconnecting.value = false;
    // Keep the session so the reconnect tab stays available after reload / brief outages.
    // Only wipe when the match is permanently over.
    if (/завершен/i.test(text)) {
      dismissStaleSession(text);
      return;
    }
    prefillFromSession(savedSession.value || loadSession());
    reconnectErrorMsg.value = text;
    errorMsg.value = text;
    setTimeout(() => { errorMsg.value = ''; }, 3500);
  });

  // Handle host reconnect (via host-mode + update-game)
  socket.on('host-mode', (isHost: boolean) => {
    if (previewActive.value) return;
    isHostMode.value = isHost;
    isReconnecting.value = false;
    console.log('[Client] Host mode:', isHost);
    if (isHost) {
      startMusic();
    }
  });

  socket.on('update-game', (updatedGame: GameState) => {
    if (previewActive.value) return;
    const prev = game.value;
    const oldPlayerCount = prev?.players.length || 0;
    const newPlayerCount = updatedGame.players.length;
    const oldAnswersCount = prev ? Object.keys(prev.answers).length : 0;

    if (newPlayerCount > oldPlayerCount && updatedGame.status === 'LOBBY') {
      playSfx('player_join.mp3', 0.6);
      triggerOnJoinVoice();
    }

    game.value = updatedGame;
    timer.value = updatedGame.timer;

    if (!isHostMode.value) {
      const me = updatedGame.players.find((p) => p.id === currentPlayerId.value || p.id === socket.id);
      if (me?.name && me.name !== name.value) {
        name.value = me.name;
        const session = savedSession.value;
        if (session && !session.isHost) saveSession({ ...session, playerName: me.name });
      }
    }

    if (!isHostMode.value && updatedGame.status === 'PLAYING') {
      const myGuess = updatedGame.answers[currentPlayerId.value];
      hasGuessed.value = myGuess !== undefined;
    }

    if (updatedGame.status === 'PLAYING') {
      const allAnswered = Object.keys(updatedGame.answers).length === updatedGame.players.length;
      if (allAnswered && oldAnswersCount < updatedGame.players.length && updatedGame.players.length > 0) {
        playSfx('all_ready.mp3', 0.5);
        // Don't cut the question-start line if the room answered instantly.
        if (isHostMode.value && !voiceHost.isPlaying.value) {
          void voiceHost.playAllIn();
        }
      }
    }

    flow.applyServerPhase(prev, updatedGame, canEnterQuestion);
  });

  socket.on('timer-update', ({ timer: t }: { timer: number }) => {
    timer.value = t;
    if (game.value) game.value.timer = t;
    if (isHostMode.value && game.value?.status === 'PLAYING') {
      // Hurry / time's-up are fillers: never interrupt a line already in progress
      // (e.g. "everyone's in!" when the server shortens the timer to 3s).
      if (t === 5) {
        if (!voiceHost.isPlaying.value) void voiceHost.playTimerHurry();
        synthTimerUrgent(0.25);
      } else if (t < 5 && t > 0) {
        synthTimerUrgent(0.2);
      } else if (t === 0) {
        if (!voiceHost.isPlaying.value) void voiceHost.playTimesUp();
      }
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
  clearReconnectWatchdog();
  stopRoundSlideCycle();
  stopStartQuestionsRetry();
  bindDebugRuntime(null);
  if (debugKeyHandler) {
    window.removeEventListener('keydown', debugKeyHandler);
    debugKeyHandler = null;
  }
  socket.off('connect');
  socket.off('reconnect-success');
  socket.off('reconnect-host-success');
  socket.off('reconnect-failed');
  socket.off('host-mode');
  socket.off('update-game');
  socket.off('timer-update');
  socket.off('game-ended');
  socket.off('error');
});

// Fast, High-Energy Staggered Reveal (~1.2 - 1.5s total for any player count up to 32)
const revealPlayersSequentially = (totalPlayers: number, live: () => boolean = () => true) => {
  const stepDelay = Math.max(35, Math.min(120, Math.floor(1200 / Math.max(1, totalPlayers))));
  let currentIndex = 0;

  const revealNext = () => {
    if (!live()) return;
    if (currentIndex >= totalPlayers) {
      // All cards in! Pause 600ms before points surge
      window.setTimeout(() => {
        if (!live()) return;
        resultsPhase.value = 'points';
        void revealPointsWave(live);
      }, 600);
      return;
    }

    revealedPlayerIndex.value = currentIndex;
    if (currentIndex % 4 === 0 || totalPlayers <= 6) {
      playSfx('player_slide_in.mp3', 0.5);
    }
    currentIndex++;
    window.setTimeout(revealNext, stepDelay);
  };

  revealNext();
};

let activeDriftTimeline: gsap.core.Timeline | null = null;

/**
 * Jackbox-style drift entrance animation for results stage cards:
 * Cards power-slide from off-screen left, heavily angled/banked,
 * skid across the center with tire inertia overshoot, counter-rebound,
 * and snap cleanly into their resting positions with elastic recoil.
 */
const onResultsDriftEnter = (el: Element, done: () => void) => {
  if (activeDriftTimeline) {
    activeDriftTimeline.kill();
    activeDriftTimeline = null;
  }

  // Audio: authentic whoosh and slide effect
  playSfx('player_slide_in.mp3', 0.65);
  synthWhoosh(0.18);

  const questionCard = el.querySelector('.results-question-card') as HTMLElement | null;
  const vaultCard = el.querySelector('.results-vault-card') as HTMLElement | null;
  const otherCards = el.querySelectorAll('.results-drift-card');

  const tl = gsap.timeline({
    onComplete: () => {
      // Clear inline transform/filter to let reactive layouts / hover stay crisp
      if (vaultCard) {
        gsap.set(vaultCard, { clearProps: 'transform,willChange,filter' });
      }
      if (questionCard) {
        gsap.set(questionCard, { clearProps: 'transform,willChange' });
      }
      done();
    },
  });
  activeDriftTimeline = tl;

  if (vaultCard) {
    // 1. Question card at top: quick banking flick from top-left
    if (questionCard) {
      gsap.set(questionCard, {
        transformOrigin: '50% 50%',
        willChange: 'transform, opacity',
      });
      tl.fromTo(
        questionCard,
        {
          x: -680,
          y: -50,
          rotation: -11,
          scale: 0.88,
          opacity: 0,
        },
        {
          keyframes: [
            { x: 22, y: -4, rotation: 2.2, scale: 1.015, opacity: 1, duration: 0.44, ease: 'power3.out' },
            { x: -5, y: 1, rotation: -0.8, scale: 0.995, duration: 0.18, ease: 'power1.inOut' },
            { x: 0, y: 0, rotation: 0, scale: 1, duration: 0.1, ease: 'power1.out' },
          ],
        },
        0
      );
    }

    // 2. Hero Vault Card (where players placed their answers):
    // Full dramatic racecar drift!
    // Starts off-screen left, heavily angled into the slide (-16deg)
    // Decelerates hard into center, overshoots to the right (+42px, +5.2deg)
    // Counter-rebounds with friction dampening (-12px, -1.8deg)
    // Snaps cleanly to center with subtle rubber recoil
    gsap.set(vaultCard, {
      transformOrigin: '40% 60%',
      willChange: 'transform, opacity, filter',
    });

    tl.fromTo(
      vaultCard,
      {
        x: -980,
        y: 80,
        rotation: -16,
        scale: 0.86,
        opacity: 0,
        filter: 'drop-shadow(-30px 15px 25px rgba(250,204,21,0.5))',
      },
      {
        keyframes: [
          {
            x: 42,
            y: -10,
            rotation: 5.2,
            scale: 1.035,
            opacity: 1,
            filter: 'drop-shadow(15px 5px 20px rgba(250,204,21,0.35))',
            duration: 0.5,
            ease: 'power3.out',
          },
          {
            x: -12,
            y: 4,
            rotation: -1.8,
            scale: 0.99,
            filter: 'drop-shadow(-4px 2px 10px rgba(0,0,0,0.5))',
            duration: 0.22,
            ease: 'power1.inOut',
          },
          {
            x: 3,
            y: -1,
            rotation: 0.6,
            scale: 1.004,
            duration: 0.12,
            ease: 'power1.out',
          },
          {
            x: 0,
            y: 0,
            rotation: 0,
            scale: 1,
            filter: 'drop-shadow(0 0 0 rgba(0,0,0,0))',
            duration: 0.1,
            ease: 'power1.inOut',
          },
        ],
      },
      0.06 // tiny offset behind question card for layered 3D feel
    );
  } else if (otherCards.length > 0) {
    // For higher_lower pair cards or ordering cards
    gsap.set(otherCards, {
      transformOrigin: '50% 50%',
      willChange: 'transform, opacity',
    });
    tl.fromTo(
      otherCards,
      {
        x: -780,
        y: 50,
        rotation: -13,
        scale: 0.88,
        opacity: 0,
      },
      {
        keyframes: [
          { x: 30, y: -6, rotation: 3.5, scale: 1.02, opacity: 1, duration: 0.48, ease: 'power3.out' },
          { x: -8, y: 2, rotation: -1.2, scale: 0.99, duration: 0.2, ease: 'power1.inOut' },
          { x: 0, y: 0, rotation: 0, scale: 1, duration: 0.1, ease: 'power1.out' },
        ],
        stagger: 0.12,
      },
      0
    );
  } else {
    // Fallback on root el
    gsap.set(el, {
      transformOrigin: '50% 50%',
      willChange: 'transform, opacity',
    });
    tl.fromTo(
      el,
      {
        x: -850,
        y: 60,
        rotation: -14,
        scale: 0.88,
        opacity: 0,
      },
      {
        keyframes: [
          { x: 35, y: -8, rotation: 4.2, scale: 1.025, opacity: 1, duration: 0.5, ease: 'power3.out' },
          { x: -10, y: 3, rotation: -1.4, scale: 0.99, duration: 0.2, ease: 'power1.inOut' },
          { x: 0, y: 0, rotation: 0, scale: 1, duration: 0.1, ease: 'power1.out' },
        ],
      },
      0
    );
  }
};

const onResultsDriftLeave = (el: Element, done: () => void) => {
  if (activeDriftTimeline) {
    activeDriftTimeline.kill();
    activeDriftTimeline = null;
  }
  gsap.to(el, {
    opacity: 0,
    scale: 0.92,
    y: 24,
    duration: 0.24,
    ease: 'power2.in',
    onComplete: done,
  });
};

// Picks the narrator reaction pool from how the room did on this question.
const pickReactionType = (): 'bullseye' | 'close' | 'miss' | 'spread' | 'general' => {
  const g = game.value;
  if (!g) return 'general';
  const diffs = g.players.map((p: Player) => getScoreDiff(p.id));
  const maxDiff = Math.max(...diffs, 0);
  const scored = diffs.filter((d: number) => d > 0).length;
  if (scored === 0) return 'miss';

  switch (g.currentRoundType) {
    case 'slider':
      if (maxDiff >= 1000) return 'bullseye';
      if (maxDiff >= 600) return 'close';
      return 'general';
    case 'higher_lower':
      if (scored === diffs.length) return 'bullseye';
      return 'spread';
    case 'ordering':
      if (maxDiff >= 3000) return 'bullseye';
      return 'close';
    default:
      return 'general';
  }
};

const MIN_CELEBRATION_MS = 7500;

const animateScoreRoll = (players: Player[], live: () => boolean) => {
  return new Promise<void>((resolve) => {
    const duration = 1200;
    const startTime = performance.now();
    let lastTickTime = 0;

    const initialScores: Record<string, number> = {};
    const targetScores: Record<string, number> = {};

    players.forEach((p) => {
      const current = p.score;
      const prev = game.value?.previousScores?.[p.id] ?? (current - getScoreDiff(p.id));
      initialScores[p.id] = prev;
      targetScores[p.id] = current;
    });

    const step = (now: number) => {
      if (!live()) {
        resolve();
        return;
      }

      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      const ease = 1 - Math.pow(1 - progress, 3);

      players.forEach((p) => {
        const from = initialScores[p.id] ?? 0;
        const to = targetScores[p.id] ?? 0;
        displayScores.value[p.id] = Math.round(from + (to - from) * ease);
      });

      if (now - lastTickTime > 55 && progress < 0.95) {
        lastTickTime = now;
        synthTap(0.04);
      }

      if (progress < 1) {
        requestAnimationFrame(step);
      } else {
        players.forEach((p) => {
          displayScores.value[p.id] = targetScores[p.id] ?? 0;
        });
        resolve();
      }
    };

    requestAnimationFrame(step);
  });
};

const autoScrollLeaderboard = (live: () => boolean): Promise<void> => {
  return new Promise<void>((resolve) => {
    const el = resultsListScrollEl.value;
    if (!el) {
      resolve();
      return;
    }

    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 15) {
      resolve();
      return;
    }

    // Scroll at readable pace (~90px/s)
    const scrollDuration = Math.max(3000, Math.min(7000, (maxScroll / 90) * 1000));
    const startTime = performance.now();

    const crawl = (now: number) => {
      if (!live() || !resultsListScrollEl.value) {
        resolve();
        return;
      }

      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / scrollDuration);
      // Ease in-out
      const ease = progress < 0.5
        ? 2 * progress * progress
        : 1 - Math.pow(-2 * progress + 2, 2) / 2;

      el.scrollTop = maxScroll * ease;

      if (progress < 1) {
        requestAnimationFrame(crawl);
      } else {
        // Hold at bottom for 2.4s so lower players see themselves
        window.setTimeout(() => {
          if (!live()) {
            resolve();
            return;
          }
          // Smooth glide back to top
          el.scrollTo({ top: 0, behavior: 'smooth' });
          window.setTimeout(() => {
            resolve();
          }, 1200);
        }, 2400);
      }
    };

    requestAnimationFrame(crawl);
  });
};

// Points Surge Wave (Jackbox Style: Badge Pop -> Count-up Roll -> Impact Slam -> Auto-scroll for >10 players)
const revealPointsWave = async (live: () => boolean = () => true) => {
  if (!game.value) return;
  const players = game.value.players;
  const roomCode = game.value.roomCode;
  const questionKey = `${game.value.currentRound}:${game.value.currentQuestionInRound}`;
  
  const allRanked = resultsRankedPlayers.value;
  // Animate points only for top 10 players; remaining players already display their final scores
  const top10 = allRanked.slice(0, 10);

  // Step 1: Pop in the +points badges only for top 10
  top10.forEach((p: Player) => {
    activePointsBadge.value[p.id] = true;
  });
  
  // Play punchy celebratory sound based on top 10 performance
  const maxDiff = Math.max(...top10.map(p => getScoreDiff(p.id)), 0);
  if (maxDiff >= 1000) {
    playSfx('points_pop_perfect.mp3', 0.85);
  } else if (maxDiff > 0) {
    playSfx('points_pop_good.mp3', 0.75);
  } else {
    playSfx('points_pop_zero.mp3', 0.6);
  }

  // Brief beat for badge to pop in with flair before count-up starts
  await new Promise((r) => window.setTimeout(r, 380));
  if (!live()) return;

  // Step 2: Smooth count-up roll only for top 10
  await animateScoreRoll(top10, live);
  if (!live()) return;

  // Step 3: Slam effect on final score only for top 10
  top10.forEach((p: Player) => {
    if (getScoreDiff(p.id) > 0) {
      scoreSlammed.value[p.id] = true;
    }
  });

  if (maxDiff > 0) {
    playSfx('applause.mp3', 0.5);
  }

  window.setTimeout(() => {
    top10.forEach((p: Player) => {
      scoreSlammed.value[p.id] = false;
    });
  }, 400);

  // Step 4: Fade out the badges after celebration hold
  await new Promise((r) => window.setTimeout(r, 1200));
  if (!live()) return;

  top10.forEach((p: Player) => {
    activePointsBadge.value[p.id] = false;
  });

  // Step 5: Smoothly crawl down to show players 11+ if room has > 10 players
  if (allRanked.length > 10) {
    await autoScrollLeaderboard(live);
    if (!live()) return;
  }

  if (!isHostMode.value) return;

  const reaction = pickReactionType();
  if (reaction === 'miss') synthError(0.22);
  else synthChime(0.28);

  // Celebrate for at least MIN_CELEBRATION_MS, but never move on while the narrator is still talking.
  const celebrationStart = Date.now();
  await awaitVoiceIdle(live);
  if (!live()) return;
  await voiceHost.playReaction(reaction);
  if (!live()) return;
  const remaining = MIN_CELEBRATION_MS - (Date.now() - celebrationStart);
  if (remaining > 0) await new Promise((r) => window.setTimeout(r, remaining));
  if (!live()) return;

  const g = game.value;
  const stillSameQuestion = g?.roomCode === roomCode
    && g?.status === 'ROUND_RESULTS'
    && `${g.currentRound}:${g.currentQuestionInRound}` === questionKey;
  if (stillSameQuestion && !previewActive.value) {
    socket.emit('next-question', roomCode);
  }
};

/** The reveal track's hit is ~0.88s; the rest of the file is tail. The ball lands on that hit. */
const DROP_IMPACT = 0.88;
const DROP_SPAN = 1.35;

const dropPose = computed(() => {
  const t = Math.min(1, Math.max(0, percentDrop.value));
  const target = percentTarget.value;
  const s = t * DROP_SPAN;
  const fallU = Math.min(1, s / DROP_IMPACT);
  const g = 0.22 * fallU + 0.78 * fallU * fallU * fallU;
  const falling = s < DROP_IMPACT;
  const x = falling ? 50 + (target - 50) * g : target;
  const dropY = -250 * (1 - g);
  let y = dropY;
  let scaleX = falling ? 1 - 0.18 * g : 1;
  let scaleY = falling ? 1 + 0.55 * g : 1;
  let rotate = falling ? -18 + 28 * g : 0;
  let showNumber = false;
  let slam = false;
  if (!falling) {
    const b = s - DROP_IMPACT;
    const bounce = Math.sin(Math.min(b, 0.46) * 14) * Math.exp(-b * 7) * -28;
    const squash = Math.exp(-b * 16);
    y = bounce;
    scaleX = 1 + 0.34 * squash;
    scaleY = 1 - 0.38 * squash;
    rotate = bounce * 0.15;
    showNumber = true;
    slam = b > 0.04;
  }
  const height = Math.min(1, Math.abs(Math.min(y, 0)) / 250);
  const ghosts = falling
    ? [0.045, 0.09].map((lag, i) => {
        const gs = Math.max(0, s - lag);
        const gu = Math.min(1, gs / DROP_IMPACT);
        const gg = 0.22 * gu + 0.78 * gu * gu * gu;
        return {
          i,
          x: 50 + (target - 50) * gg,
          y: -250 * (1 - gg),
          opacity: 0.28 - i * 0.1,
        };
      })
    : [];
  return {
    x,
    y,
    scaleX,
    scaleY,
    rotate,
    shadow: 0.15 + 0.7 * (1 - height),
    shadowScale: 0.45 + 0.7 * (1 - height),
    fill: showNumber ? target : 0,
    showNumber,
    slam,
    ghosts,
  };
});

function emergeEase(u: number) {
  const c1 = 1.35;
  const c3 = c1 + 1;
  return 1 + c3 * (u - 1) ** 3 + c1 * (u - 1) ** 2;
}

const numberFlyStyle = computed(() => {
  const flight = numberFlight.value;
  const u = numberPop.value;
  if (!flight || u < 0 || u > 1) return {};
  const ease = emergeEase(u);
  const arc = Math.sin(Math.min(1, u) * Math.PI) * -36;
  const scale = Math.max(0.05, 0.08 + 0.92 * ease);
  return {
    left: `${flight.fromX + (flight.toX - flight.fromX) * ease}px`,
    top: `${flight.fromY + (flight.toY - flight.fromY) * ease + arc}px`,
    opacity: Math.min(1, u * 2.4),
    transform: `translate(-50%, -50%) scale(${scale})`,
  };
});

function beginNumberFlight() {
  const ball = percentBallEl.value;
  const home = percentNumberHomeEl.value;
  if (!ball || !home) {
    numberPop.value = 1;
    numberFlight.value = null;
    return;
  }
  const b = ball.getBoundingClientRect();
  const h = home.getBoundingClientRect();
  numberFlight.value = {
    fromX: b.left + b.width / 2,
    fromY: b.top + b.height / 2,
    toX: h.left + h.width / 2,
    toY: h.top + h.height / 2,
  };
  numberPop.value = 0;
}

function stopRevealDropAudio() {
  if (!revealDropAudio) return;
  revealDropAudio.pause();
  revealDropAudio = null;
}

function playRevealDropAudio() {
  if (isMuted.value || !isHostMode.value) return;
  stopRevealDropAudio();
  const audio = new Audio('/audio/sfx/reveal-drop-take3.mp3');
  audio.preload = 'auto';
  audio.volume = 0.9;
  audio.dataset.live = '0';
  audio.addEventListener('playing', () => {
    audio.dataset.live = '1';
  }, { once: true });
  revealDropAudio = audio;
  audio.play().catch(() => {});
}

const animatePercentage = (target: number) => {
  const safe = Math.min(100, Math.max(0, Math.round(target)));
  const gen = ++percentDropGen;
  percentTarget.value = safe;
  percentDrop.value = 0;
  numberPop.value = -1;
  numberFlight.value = null;
  revealedPercentage.value = 0;
  isPercentageSlammed.value = false;
  playRevealDropAudio();
  if (percentDropRaf) cancelAnimationFrame(percentDropRaf);
  const armed = performance.now();
  const launchAt = DROP_IMPACT + 0.14;
  const flightMs = 720;
  let flightClock: number | null = null;
  const step = (now: number) => {
    if (gen !== percentDropGen) return;
    const audio = revealDropAudio;
    const live = Boolean(audio && audio.dataset.live === '1');
    const seconds = live
      ? audio!.currentTime
      : !audio
        ? (now - armed) / 1000
        : now - armed > 500
          ? (now - armed - 500) / 1000
          : 0;
    const t = Math.min(1, Math.max(0, seconds / DROP_SPAN));
    percentDrop.value = t;
    if (flightClock === null && seconds >= launchAt) {
      beginNumberFlight();
      flightClock = now;
    }
    if (flightClock !== null && numberPop.value < 1) {
      const u = Math.min(1, (now - flightClock) / flightMs);
      numberPop.value = u >= 1 ? 1 : u;
      if (u >= 1) {
        numberFlight.value = null;
        revealedPercentage.value = safe;
        isPercentageSlammed.value = true;
      }
    }
    if (t < 1 || numberPop.value < 1) {
      percentDropRaf = requestAnimationFrame(step);
      return;
    }
    percentDrop.value = 1;
    numberPop.value = 1;
    numberFlight.value = null;
    revealedPercentage.value = safe;
    isPercentageSlammed.value = true;
  };
  percentDropRaf = requestAnimationFrame(step);
};

// Actions — createGame removed, now handled by /create page

const openAvatarSelect = async () => {
  if (!name.value || !roomInput.value) return error('Введите имя и код комнаты');
  await joinGame();
};

const showQrScanner = ref(false);
const cameraWarmup = shallowRef<Promise<MediaStream> | null>(null);
let qrCloseGuard = false;

const releaseCameraPromise = (pending: Promise<MediaStream> | null) => {
  pending?.then((stream) => {
    stream.getTracks().forEach((track) => track.stop());
  }).catch(() => {});
};

const closeQrScanner = () => {
  qrCloseGuard = true;
  window.setTimeout(() => {
    qrCloseGuard = false;
  }, 500);
  const pending = cameraWarmup.value;
  showQrScanner.value = false;
  cameraWarmup.value = null;
  releaseCameraPromise(pending);
};

const openQrScanner = () => {
  if (qrCloseGuard || showQrScanner.value) return;
  const getUserMedia = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
  let pending: Promise<MediaStream> | null = null;
  if (getUserMedia) {
    pending = getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' } },
    });
    pending.catch(() => {});
  }
  cameraWarmup.value = pending;
  showQrScanner.value = true;
};

const applyJoinScan = (payload: { room?: string; href?: string }) => {
  closeQrScanner();
  let room = payload.room;
  if (payload.href) {
    try {
      const url = new URL(payload.href);
      if (url.origin !== window.location.origin) {
        window.location.assign(url.href);
        return;
      }
      const fromUrl = url.searchParams.get('room') || url.searchParams.get('code');
      if (fromUrl?.trim()) room = fromUrl.trim().toUpperCase();
    } catch {
      // keep local room code if present
    }
  }
  if (room) {
    clearSession();
    roomInput.value = room;
    void nextTick(() => focusRoomInput());
    return;
  }
  error('В QR нет кода комнаты');
};

const joinGame = async () => {
  if (previewActive.value) return;
  if (!name.value || !roomInput.value) return error('Введите имя и код комнаты');
  try {
    await randomizeKit();
  } catch {
    return error('Не удалось загрузить скины');
  }
  if (!kitSelection.value) return error('Не удалось собрать скин');
  startMusic();
  
  const roomCode = roomInput.value.toUpperCase();
  const playerName = name.value;
  const avatarData = encodeAvatarSelection(kitSelection.value);
  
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

let avatarSyncTimer: ReturnType<typeof setTimeout> | null = null;
watch(kitSelection, (sel) => {
  if (!sel || isHostMode.value) return;
  if (game.value?.status !== 'LOBBY') return;
  const avatar = encodeAvatarSelection(sel);
  const me = game.value.players.find(p => p.id === currentPlayerId.value);
  if (me && me.avatar === avatar) return;
  if (me) me.avatar = avatar;
  if (previewActive.value) return;
  if (avatarSyncTimer) clearTimeout(avatarSyncTimer);
  avatarSyncTimer = setTimeout(() => {
    if (!game.value?.roomCode) return;
    socket.emit('update-avatar', { roomCode: game.value.roomCode, avatar });
    const session = loadSession();
    if (session && !session.isHost) {
      saveSession({ ...session, avatar });
    }
  }, 160);
}, { deep: true });

const startGame = () => {
    socket.emit('start-game', game.value?.roomCode);
};

const renameLobbyPlayer = (playerId: string) => {
    if (!game.value || !isHostMode.value) return;
    socket.emit('rename-player', { roomCode: game.value.roomCode, playerId });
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
    playPlayerSubmitClip();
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

const onPlayerQuestionBack = () => {
  if (previewActive.value) {
    exitDebugPreview();
  }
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
      if (points >= 1200) return 100;
      if (points >= 1000) return 95;
      if (points >= 800) return 80;
      if (points >= 600) return 65;
      if (points >= 400) return 45;
      if (points >= 200) return 30;
      if (points >= 100) return 15;
      return 5;
    } else if (roundType === 'higher_lower') {
      return points > 0 ? 100 : 0;
    } else if (roundType === 'ordering') {
      if (points >= 3000) return 100;
      if (points >= 1000) return 50;
      return 5;
    }
    return 0;
};

// Accuracy label text
const getAccuracyLabel = (playerId: string) => {
    const points = getScoreDiff(playerId);
    const roundType = game.value?.currentRoundType;
    
    if (roundType === 'slider') {
      if (points >= 1200) return 'В ЯБЛОЧКО!';
      if (points >= 1000) return 'ИДЕАЛЬНО';
      if (points >= 800) return 'БЛИЗКО';
      if (points >= 600) return 'ХОРОШО';
      if (points >= 400) return 'НЕПЛОХО';
      if (points >= 200) return 'ТЕПЛО';
      if (points >= 100) return 'ЧУТЬ-ЧУТЬ';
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
  <div class="min-h-screen text-white font-sans overflow-hidden relative" :class="!game && !isHostMode ? 'bg-[#b9d4ea]' : 'bg-[#0a0515]'">
    <!-- Background Image / looping player idle -->
    <div
      class="fixed inset-0 z-0 min-h-screen min-w-full"
      :class="isPlayerSliderQuestion ? 'bg-[#c9def0]' : (!game ? 'bg-[#b9d4ea]' : 'bg-[#0a0515]')"
    >
      <img
        v-if="isPlayerLiveBg"
        src="/images/backgrounds/player_bg.jpg"
        alt=""
        class="absolute inset-0 w-full h-full object-cover object-top pointer-events-none"
      >
      <video
        v-if="isPlayerLiveBg"
        ref="playerIdleVideo"
        class="absolute inset-0 w-full h-full min-w-full min-h-full object-cover object-top pointer-events-none"
        autoplay
        muted
        loop
        playsinline
        webkit-playsinline
        preload="none"
        poster="/images/backgrounds/player_bg.jpg"
        @canplay="(e: Event) => (e.target as HTMLVideoElement).play().catch(() => {})"
      >
        <source src="/images/backgrounds/player_bg.mp4" type="video/mp4">
      </video>
      <video
        v-if="isPlayerLiveBg"
        ref="playerSubmitVideo"
        class="absolute inset-0 w-full h-full min-w-full min-h-full object-cover object-top pointer-events-none"
        :class="playerBgClip === 'submit' ? 'opacity-100' : 'opacity-0'"
        muted
        playsinline
        webkit-playsinline
        preload="none"
        @ended="playPlayerWaitClip"
      >
        <source src="/images/backgrounds/player_submit.mp4" type="video/mp4">
      </video>
      <video
        v-if="isPlayerLiveBg"
        ref="playerWaitVideo"
        class="absolute inset-0 w-full h-full min-w-full min-h-full object-cover object-top pointer-events-none"
        :class="playerBgClip === 'wait' ? 'opacity-100' : 'opacity-0'"
        muted
        loop
        playsinline
        webkit-playsinline
        preload="none"
      >
        <source src="/images/backgrounds/player_wait.mp4" type="video/mp4">
      </video>
      <img
        v-if="!isPlayerLiveBg && !game"
        src="~/assets/images/home_bg.jpg"
        alt=""
        class="absolute inset-0 w-full h-full min-w-full min-h-full object-cover object-top md:hidden"
      >
      <img
        v-if="!isPlayerLiveBg && !game"
        src="/images/backgrounds/host_bg.jpg"
        alt=""
        class="absolute inset-0 hidden h-full min-h-full w-full min-w-full scale-[1.06] object-cover object-center blur-[2px] md:block"
      >
      <img
        v-if="isHostLobby"
        src="/images/backgrounds/host_lobby_poster.jpg"
        alt=""
        class="absolute inset-0 w-full h-full min-w-full min-h-full object-cover object-center pointer-events-none"
      >
      <video
        v-if="isHostLobby"
        ref="hostLobbyIdleVideo"
        class="absolute inset-0 w-full h-full min-w-full min-h-full object-cover object-center pointer-events-none"
        :class="hostLobbyClip === 'idle' ? 'opacity-100' : 'opacity-0'"
        muted
        playsinline
        webkit-playsinline
        preload="none"
        poster="/images/backgrounds/host_lobby_poster.jpg"
        @ended="playHostLobbyClip(hostLobbyNext.idle)"
        @canplay="(e: Event) => { if (isHostLobby && hostLobbyClip === 'idle') (e.target as HTMLVideoElement).play().catch(() => {}); }"
      >
        <source src="/images/backgrounds/host_lobby_idle.mp4" type="video/mp4">
      </video>
      <video
        v-if="isHostLobby"
        ref="hostLobbyIdle2Video"
        class="absolute inset-0 w-full h-full min-w-full min-h-full object-cover object-center pointer-events-none"
        :class="hostLobbyClip === 'idle2' ? 'opacity-100' : 'opacity-0'"
        muted
        playsinline
        webkit-playsinline
        preload="none"
        @ended="playHostLobbyClip(hostLobbyNext.idle2)"
        @canplay="(e: Event) => { if (isHostLobby && hostLobbyClip === 'idle2') (e.target as HTMLVideoElement).play().catch(() => {}); }"
      >
        <source src="/images/backgrounds/host_lobby_idle2.mp4" type="video/mp4">
      </video>
      <video
        v-if="isHostLobby"
        ref="hostLobbyOverlayVideo"
        class="absolute inset-0 w-full h-full min-w-full min-h-full object-cover object-center pointer-events-none"
        :class="hostLobbyClip === 'overlay' ? 'opacity-100' : 'opacity-0'"
        muted
        playsinline
        webkit-playsinline
        preload="none"
        @ended="playHostLobbyClip(hostLobbyNext.overlay)"
        @canplay="(e: Event) => { if (isHostLobby && hostLobbyClip === 'overlay') (e.target as HTMLVideoElement).play().catch(() => {}); }"
      >
        <source src="/images/backgrounds/host_lobby_overlay.mp4" type="video/mp4">
      </video>
      <img 
        v-if="!isPlayerLiveBg && !isHostLobby && game"
        :src="backgroundSrc" 
        alt="" 
        class="absolute inset-0 w-full h-full min-w-full min-h-full object-cover"
        :class="isPlayerScreen ? 'object-top' : 'object-center scale-[1.06] blur-[2px]'"
      >
      <div v-if="!isPlayerScreen && !isHostLobby && game" class="absolute inset-0 center-spotlight"></div>
      <div
        v-else-if="!isPlayerSliderQuestion && !isHostLobby && (game || isPlayerScreen)"
        class="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-white/25"
      ></div>
      <div
        v-if="!isPlayerScreen && !isHostLobby && !game"
        class="absolute inset-0 home-desktop-landing-wash"
      ></div>
      <div v-if="!isPlayerScreen && !isHostLobby && game" class="absolute inset-0 bg-gradient-to-b from-black/25 via-transparent to-black/35"></div>
    </div>
    
    <!-- Animated light effects (host / TV) -->
    <div v-if="!isPlayerScreen && !isHostLobby && game" class="fixed inset-0 overflow-hidden pointer-events-none z-1">
      <div class="absolute -top-1/2 -left-1/2 w-full h-full bg-gradient-to-br from-pink-500/10 to-transparent rounded-full blur-3xl animate-pulse"></div>
      <div class="absolute -bottom-1/2 -right-1/2 w-full h-full bg-gradient-to-tl from-cyan-500/10 to-transparent rounded-full blur-3xl animate-pulse" style="animation-delay: 1s;"></div>
    </div>

    <div class="relative z-10 min-h-screen flex flex-col items-center p-4">
    <!-- Header -->
      <header
        v-if="!isPlayerLiveBg"
        class="w-full flex justify-center items-center max-w-6xl relative"
            :class="isPlayerScreen && (!game || game.status === 'LOBBY') ? (game ? 'pt-6 md:pt-8' : 'pt-[6vh] md:pt-6') : ''"
      >
        <!-- Logo - centered and large like Jackbox -->
        <div
          class="relative inline-flex items-center justify-center"
          :class="!game && 'home-logo-wrap'"
          v-if="!isHostLobby && (!game || isPlayerScreen || game.status === 'LOBBY')"
        >
          <span
            v-if="game"
            class="pointer-events-none absolute left-1/2 top-[58%] z-0 h-[70%] w-[90%] -translate-x-1/2 -translate-y-1/2 rounded-[46%] bg-[#070418]/70 blur-2xl md:blur-3xl"
            aria-hidden="true"
          ></span>
          <img
            :src="game ? logoAsset : logoHomeAsset"
            alt="ВШЭшпионаж"
            :width="game ? 673 : 1024"
            :height="game ? 475 : 512"
            class="relative z-10 w-auto object-contain hover:scale-[1.02] transition-transform cursor-pointer"
            :class="[
              game ? 'drop-shadow-2xl' : 'home-logo-img',
              game && isPlayerScreen && game.status !== 'LOBBY'
                ? 'h-16 max-w-[70vw] md:h-16'
                : isPlayerScreen && game?.status === 'LOBBY'
                  ? 'h-24 max-w-[70vw] md:h-28'
                : isPlayerScreen
                  ? (!game ? 'home-logo-img' : 'h-44 max-w-[96vw] md:h-40')
                  : (!game ? 'home-logo-img' : 'h-48 max-w-[94vw] md:h-56 lg:h-72 xl:h-80 2xl:h-96'),
            ]"
            @click="tapLogo"
          >
        </div>
        
        <!-- Controls moved to top right corner -->
        <div class="absolute right-2 md:right-4 top-2 md:top-4 flex items-center gap-2 md:gap-4">
          <!-- Room Code (only for players, host has big display) -->
          <div v-if="game && !isHostMode" class="bg-black/40 backdrop-blur px-3 md:px-6 py-1 md:py-2 rounded-full border-2 border-white/20">
            <span class="text-purple-200 text-xs md:text-sm font-bold">Код:</span>
            <span class="font-mono font-black text-base md:text-2xl ml-1 md:ml-2 text-white">{{ game.roomCode }}</span>
          </div>
          
          <!-- Music Control (when standalone) -->
          <button 
            v-if="musicStarted && (isHostMode || audioEnabledForPlayers) && (!isHostMode || isHostLobby || currentScene === 'game_intro')"
            @click="toggleMute"
            class="fixed right-4 top-4 z-[40] w-10 h-10 md:w-12 md:h-12 rounded-full bg-black/40 backdrop-blur border-2 border-white/20 flex items-center justify-center hover:bg-white/20 transition-all hover:scale-110"
            :title="isMuted ? 'Включить музыку' : 'Выключить музыку'"
          >
            <span class="text-xl md:text-2xl emo">{{ isMuted ? '🔇' : '🔊' }}</span>
          </button>
       </div>
    </header>

      <!-- HOST: Clean Broadcast Top Bar ("Полоска сверху" matching demo) -->
      <Transition name="fade">
        <div
          v-if="game && isHostMode && !isHostLobby && currentScene !== 'game_intro'"
          class="fixed top-0 left-0 right-0 z-40 flex items-center justify-between px-4 sm:px-6 py-2.5 bg-[#0b031d]/90 backdrop-blur-md border-b-2 border-white/15 shadow-[0_4px_25px_rgba(0,0,0,0.8)]"
        >
          <!-- Left: Live Badge + Site URL -->
          <div class="flex items-center gap-2.5 sm:gap-3">
            <div class="flex items-center gap-1.5 bg-red-600 text-white text-[10px] sm:text-xs font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider shadow animate-pulse">
              <span class="w-1.5 h-1.5 rounded-full bg-white"></span>
              <span>ЭФИР</span>
            </div>
            <div class="flex items-center gap-1.5 text-xs sm:text-sm font-bold text-white">
              <span class="text-purple-300 font-bold uppercase text-[10px] sm:text-xs tracking-wider">Играйте на:</span>
              <span class="font-mono font-black text-yellow-300 tracking-wider">{{ currentHostDisplay }}</span>
            </div>
          </div>

          <!-- Center: HSE SPIONAGE title (hidden on small screens) -->
          <div class="hidden md:flex items-center gap-2 text-xs font-black tracking-widest text-white/60 uppercase">
            <span>🕵️‍♂️ ВШЭШПИОНАЖ</span>
          </div>

          <!-- Right: Room Code + Sound toggle -->
          <div class="flex items-center gap-2 sm:gap-3">
            <div class="flex items-center gap-2 bg-yellow-400 text-black px-3.5 py-1 rounded-xl font-black shadow-[0_2px_0_#000] border-2 border-black">
              <span class="text-[10px] sm:text-xs tracking-wider uppercase font-black">КОД:</span>
              <span class="font-mono text-sm sm:text-lg font-black tracking-widest">{{ game.roomCode }}</span>
            </div>

            <button
              v-if="musicStarted"
              @click="toggleMute"
              class="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-black/50 backdrop-blur border border-white/20 flex items-center justify-center hover:bg-white/20 transition-all hover:scale-105"
              :title="isMuted ? 'Включить звук' : 'Выключить звук'"
            >
              <span class="text-sm sm:text-base emo">{{ isMuted ? '🔇' : '🔊' }}</span>
            </button>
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
        <div
          v-if="!game"
          class="home-landing-shell"
        >
        <div
          class="home-landing w-full max-w-[400px] px-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:pb-0"
        >
          <div class="home-sheet-stack">
            <div v-if="savedSession" class="home-reconnect-wrap">
              <button
                type="button"
                :disabled="isReconnecting"
                class="home-reconnect-tab"
                @click="triggerManualReconnect"
              >
                <span class="home-reconnect-tab-dot" aria-hidden="true"></span>
                <span class="home-reconnect-tab-label">
                  {{ isReconnecting ? 'Подключение…' : 'Переподключиться' }}
                </span>
                <span class="home-reconnect-tab-code">{{ savedSession.roomCode }}</span>
              </button>
              <button
                type="button"
                class="home-reconnect-dismiss"
                :disabled="isReconnecting"
                @click="discardSavedSession"
              >
                Скрыть
              </button>
              <p v-if="reconnectErrorMsg" class="home-reconnect-error">{{ reconnectErrorMsg }}</p>
            </div>

            <div class="home-sheet">
            <h1 class="home-title">Присоединиться к игре</h1>

            <label class="home-field">
              <svg class="home-field-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" stroke="currentColor" stroke-width="1.8"/>
                <path d="M4 20c1.4-3.2 4.3-5 8-5s6.6 1.8 8 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
              </svg>
              <input
                ref="nameInputRef"
                v-model="name"
                type="text"
                class="home-input"
                placeholder="Как вас звать?"
                autocomplete="nickname"
                enterkeyhint="next"
                @keydown.enter.prevent="focusRoomInput"
              >
            </label>

            <label class="home-field">
              <svg class="home-field-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="3" y="8" width="18" height="11" rx="3" stroke="currentColor" stroke-width="1.8"/>
                <path d="M8 8V7a4 4 0 0 1 8 0v1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
                <circle cx="9" cy="13.5" r="1.1" fill="currentColor"/>
                <circle cx="15" cy="13.5" r="1.1" fill="currentColor"/>
              </svg>
              <input
                ref="roomInputRef"
                v-model="roomInput"
                type="text"
                class="home-input home-input-room"
                placeholder="Код игры"
                maxlength="4"
                inputmode="text"
                autocapitalize="characters"
                autocomplete="one-time-code"
                enterkeyhint="go"
                spellcheck="false"
                @input="roomInput = roomInput.toUpperCase()"
                @keydown.enter.prevent="joinGame"
              >
            </label>

            <button type="button" class="home-go" @click="joinGame">
              Начать
            </button>

            <div class="home-or">
              <span>или</span>
            </div>

            <button type="button" class="home-ghost" @click="openQrScanner">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
                <path d="M8 8h3v3H8V8Zm5 0h3v3h-3V8ZM8 13h3v3H8v-3Zm5 2h1v1h-1v-1Zm2-2h1v3h-1v-3Zm-2 0h1v1h-1v-1Z" fill="currentColor"/>
              </svg>
              Сканировать QR-код
            </button>

            <div class="home-note">
              <div class="home-note-copy">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="9" cy="8" r="3" stroke="currentColor" stroke-width="1.7"/>
                  <circle cx="16" cy="9" r="2.4" stroke="currentColor" stroke-width="1.7"/>
                  <path d="M3.5 19c.8-3 3.2-4.6 5.5-4.6s4.7 1.6 5.5 4.6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
                  <path d="M14 14.6c1.6-.3 3.4.4 4.5 2.4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
                </svg>
                <span>Играйте с друзьями<br>в одной аудитории</span>
              </div>
              <div v-if="homeNoteAvatars.length" class="home-note-birds" aria-hidden="true">
                <div
                  v-for="(avatar, index) in homeNoteAvatars"
                  :key="avatar"
                  class="home-note-avatar"
                  :style="{ zIndex: homeNoteAvatars.length - index }"
                >
                  <PlayerGameAvatar :avatar="avatar" alt="" :size="36" />
                </div>
              </div>
            </div>

            <!-- Facilitator quick links -->
            <div style="display: none !important;" class="mt-4 pt-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
              <NuxtLink to="/create" class="hover:text-purple-700 font-bold transition-colors flex items-center gap-1">
                <span>👑 Создать комнату</span>
              </NuxtLink>
              <NuxtLink to="/admin" class="hover:text-purple-700 font-bold transition-colors flex items-center gap-1">
                <span>📊 Админка /admin</span>
              </NuxtLink>
            </div>
          </div>
          </div>
        </div>

        <aside class="home-about-card" aria-labelledby="home-about-title">
          <h2 id="home-about-title" class="home-about-title">
            Думаете, вы знаете студентов ВШЭ?
          </h2>
          <p class="home-about-lead">
            Не переживайте&nbsp;— шпионить ни&nbsp;за&nbsp;кем не&nbsp;придётся.
          </p>
          <p class="home-about-lead">
            Просто угадывайте факты, спорьте с&nbsp;друзьями и&nbsp;старайтесь оказаться ближе всех к&nbsp;правде.
          </p>
          <p class="home-about-tagline">Код комнаты&nbsp;— и&nbsp;в&nbsp;игру.</p>

          <div class="home-about-privacy">
            <svg class="home-about-privacy-icon" width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="5" y="11" width="14" height="10" rx="2.2" stroke="currentColor" stroke-width="1.75"/>
              <path d="M8 11V8a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/>
            </svg>
            <p class="home-about-privacy-text">
              Эта игра&nbsp;— часть анонимного научного исследования опыта абитуриентов.
            </p>
            <p class="home-about-privacy-text">
              Мы не&nbsp;собираем никакие личные данные. Нажимая «Начать», вы&nbsp;соглашаетесь
              на&nbsp;использование ваших ответов в&nbsp;научных целях.
            </p>
          </div>
        </aside>
        </div>
      </Transition>

      <ClientOnly>
        <QrJoinScanner
          v-if="showQrScanner && !game"
          :stream-promise="cameraWarmup"
          @close="closeQrScanner"
          @found="applyJoinScan"
        />
      </ClientOnly>

      <div
        v-if="isPlayerLobby && avatarManifest && kitSelection"
        class="mt-auto w-[calc(100%+1.5rem)] max-w-[560px] px-0 pb-[max(0.25rem,env(safe-area-inset-bottom))]"
      >
        <PlayerSkinPicker
          lobby
          :model-value="kitSelection"
          :manifest="avatarManifest"
          :player-name="name"
          @update:model-value="kitSelection = $event"
        />
      </div>

    <!-- GAME CONTAINER -->
      <div
        v-if="game && (isHostMode || game.status !== 'LOBBY')"
        :class="isPlayerScreen ? 'flex-1 flex flex-col items-center w-full min-h-[calc(100vh-80px)]' : currentScene === 'results' ? 'w-full flex-1 self-stretch flex flex-col items-center mt-1 px-3 sm:px-4 md:pl-6 md:pr-3' : 'w-full max-w-5xl flex flex-col items-center mt-4'"
      >
        
        <!-- VIEW: LOBBY -->
        <HostLobby
          v-if="isHostLobby && game"
          :room-code="game.roomCode"
          :players="game.players"
          @start="startGame"
          @rename="renameLobbyPlayer"
        />

        <!-- VIEW: GAME INTRO (Host Only) -->
        <Transition name="fade">
          <div
            v-if="currentScene === 'game_intro' && isHostMode"
            class="cinematic-reveal-stage fixed inset-0 z-50 flex flex-col items-center justify-between select-none overflow-hidden"
          >
            <!-- Background effects -->
            <div class="cinematic-sunburst" aria-hidden="true"></div>
            <div class="cinematic-particles" aria-hidden="true">
              <span v-for="i in 18" :key="i" :class="`cinematic-particle particle-${i}`"></span>
            </div>

            <!-- Top TV Banner & Skip Button -->
            <div class="w-full max-w-6xl flex items-center justify-between px-6 pt-4 pb-2 z-30">
              <div class="flex items-center gap-3">
                <span class="inline-block w-3 h-3 rounded-full bg-red-500 animate-pulse"></span>
                <span class="text-xs md:text-sm font-black tracking-widest text-white/80 uppercase">ВШЭШПИОНАЖ • ИНСТРУКТАЖ</span>
              </div>

              <!-- Host Skip Button -->
              <button
                v-if="isHostMode"
                type="button"
                class="btn-jackbox btn-yellow !py-2 !px-4 !text-xs md:!text-sm flex items-center gap-2"
                @click="skipGameIntro"
              >
                <span>ПРОПУСТИТЬ ПРАВИЛА</span>
                <span>▶▶</span>
              </button>
            </div>

            <!-- Main Stage Content (Part 1, Part 2, Part 3) -->
            <div class="w-full max-w-5xl px-4 flex flex-col items-center justify-center my-auto z-20 text-center">
              <Transition name="fade" mode="out-in">
                <!-- PART 1: SHORT ABOUT THE GAME - TIMED 1-FACT REVEAL -->
                <div v-if="gameIntroPart === 1" key="part1" class="flex flex-col items-center w-full max-w-3xl">
                
                <!-- TIMED FACT TRANSITION (1 FACT AT A TIME MATCHING NARRATOR) -->
                <Transition name="fact-fade" mode="out-in">
                  <div
                    :key="currentPart1FactIndex"
                    class="flex flex-col items-center text-center w-full"
                  >
                    <!-- STAMP / BADGE -->
                    <div
                      class="cinematic-round-stamp mb-3"
                      :style="{ borderColor: currentPart1Fact.accentColor, boxShadow: `0 5px 0 #000, 0 0 20px ${currentPart1Fact.glowColor}` }"
                    >
                      <span :style="{ color: currentPart1Fact.accentColor }">★</span>
                      <span class="cinematic-stamp-text">{{ currentPart1Fact.stamp }}</span>
                      <span :style="{ color: currentPart1Fact.accentColor }">★</span>
                      <div class="cinematic-stamp-sub" :style="{ color: currentPart1Fact.accentColor }">
                        {{ currentPart1Fact.tag }}
                      </div>
                    </div>

                    <!-- HERO ICON WITH GLOW -->
                    <div class="relative my-3">
                      <div
                        class="cinematic-icon-aura"
                        :style="{ background: `radial-gradient(circle, ${currentPart1Fact.glowColor} 0%, transparent 70%)` }"
                        aria-hidden="true"
                      ></div>
                      <div class="text-7xl sm:text-8xl md:text-9xl drop-shadow-2xl">
                        <span>{{ currentPart1Fact.icon }}</span>
                      </div>
                    </div>

                    <!-- SINGLE LARGE HEADLINE (WORDS MATCHING SPEECH) -->
                    <div class="my-2 px-2 max-w-2xl">
                      <h1
                        class="cinematic-title font-black uppercase text-3xl sm:text-5xl md:text-6xl leading-tight"
                        :style="{ textShadow: `0 2px 0 #fff, 0 4px 0 ${currentPart1Fact.accentColor}, 0 8px 0 #150524, 0 16px 30px rgba(0,0,0,0.9)` }"
                      >
                        {{ currentPart1Fact.title }}
                      </h1>
                    </div>

                    <!-- PUNCHY SUBTITLE / EXPLANATION PLAQUE -->
                    <div class="cinematic-plaque w-full max-w-xl p-4 sm:p-5 mt-4 text-center">
                      <p class="text-base sm:text-xl font-bold text-white tracking-wide drop-shadow">
                        {{ currentPart1Fact.subtitle }}
                      </p>
                    </div>

                  </div>
                </Transition>

                <!-- BEAT PROGRESS SEGMENTS (5 BEATS OF PART 1) -->
                <div class="flex items-center gap-2 w-full max-w-sm mt-6">
                  <div
                    v-for="(f, idx) in INTRO_PART1_FACTS"
                    :key="idx"
                    class="flex-1 h-2 rounded-full overflow-hidden transition-all"
                    :class="idx === currentPart1FactIndex ? 'bg-yellow-400 shadow-[0_0_8px_rgba(250,204,21,0.8)]' : idx < currentPart1FactIndex ? 'bg-white/80' : 'bg-white/15'"
                  ></div>
                </div>

              </div>

                <!-- PART 2: HOW TO PLAY (Intro_HowToPlay_p2.mp3) - FEATURING PHONE MOCKUP -->
                <div v-else-if="gameIntroPart === 2" key="part2" class="flex flex-col items-center w-full max-w-4xl">
                  
                  <div class="cinematic-round-stamp mb-4 !border-cyan-400">
                    <span class="text-cyan-300">★</span>
                    <span class="cinematic-stamp-text">УПРАВЛЕНИЕ</span>
                    <span class="text-cyan-300">★</span>
                    <div class="cinematic-stamp-sub text-cyan-300">ЧАСТЬ 2 ИЗ 3</div>
                  </div>

                  <h1 class="cinematic-title font-black uppercase text-3xl sm:text-5xl md:text-6xl lg:text-7xl leading-tight mb-4 text-cyan-300">
                    КАК ИГРАТЬ СО СМАРТФОНА
                  </h1>

                  <div class="grid grid-cols-1 md:grid-cols-12 gap-6 items-center w-full">
                    
                    <!-- Left features list -->
                    <div class="md:col-span-4 flex flex-col gap-3 text-left">
                      <div class="cinematic-plaque !p-4">
                        <div class="flex items-center gap-2 text-cyan-300 font-black text-xs uppercase mb-1">
                          <span>📱</span> <span>ТЕЛЕФОН = ДЖОЙСТИК</span>
                        </div>
                        <div class="text-sm font-bold text-white">Все варианты и слайдеры отображаются на вашем экране</div>
                      </div>

                      <div class="cinematic-plaque !p-4">
                        <div class="flex items-center gap-2 text-yellow-300 font-black text-xs uppercase mb-1">
                          <span>⏱️</span> <span>БЫСТРЫЙ ОТВЕТ</span>
                        </div>
                        <div class="text-sm font-bold text-white">Успейте отправить ответ до окончания таймера вопроса</div>
                      </div>
                    </div>

                    <!-- Center: ANIMATED 3D SMARTPHONE MOCKUP -->
                    <div class="md:col-span-4 flex justify-center">
                      <div class="phone-mockup relative w-56 h-96 bg-[#1a1030] rounded-[38px] border-4 border-white/80 p-2 shadow-[0_12px_40px_rgba(0,0,0,0.8),0_0_25px_rgba(56,189,248,0.4)] flex flex-col justify-between overflow-hidden">
                        <!-- Phone Notch / Speaker -->
                        <div class="w-20 h-3 bg-white/30 rounded-full mx-auto mb-2"></div>

                        <!-- Phone Screen UI Demo -->
                        <div class="flex-1 bg-[#281545] rounded-[26px] p-3 flex flex-col justify-between border border-white/15">
                          <div class="text-[9px] font-black tracking-wider text-purple-200 uppercase text-center bg-black/40 py-1 rounded-lg">
                            ВАШ ЭКРАН
                          </div>

                          <!-- Mini Slider Animation in phone -->
                          <div class="my-auto py-2">
                            <div class="text-center font-black text-xs text-yellow-300 mb-1">ДВИГАЙТЕ ПОЛЗУНОК</div>
                            <div class="relative w-full h-3 bg-black/60 rounded-full p-0.5 border border-white/20">
                              <div class="h-full bg-gradient-to-r from-emerald-400 to-cyan-400 rounded-full" style="width: 68%;"></div>
                              <div class="absolute top-1/2 -mt-2.5 -ml-2.5 w-5 h-5 rounded-full bg-yellow-400 border border-white shadow flex items-center justify-center text-[7px] font-black text-black" style="left: 68%;">
                                68%
                              </div>
                            </div>
                          </div>

                          <!-- Mini Submit button in phone -->
                          <div class="w-full py-2 bg-gradient-to-r from-pink-500 to-rose-500 rounded-xl text-center text-white font-black text-[10px] shadow">
                            ОТПРАВИТЬ ОТВЕТ
                          </div>
                        </div>

                        <!-- Phone Home Bar -->
                        <div class="w-16 h-1 bg-white/40 rounded-full mx-auto mt-2"></div>
                      </div>
                    </div>

                    <!-- Right features list -->
                    <div class="md:col-span-4 flex flex-col gap-3 text-left">
                      <div class="cinematic-plaque !p-4">
                        <div class="flex items-center gap-2 text-rose-400 font-black text-xs uppercase mb-1">
                          <span>🎯</span> <span>ТОЧНОСТЬ РЕШАЕТ</span>
                        </div>
                        <div class="text-sm font-bold text-white">Чем ближе вы к истине, тем больше очков зарабатываете</div>
                      </div>

                      <div class="cinematic-plaque !p-4">
                        <div class="flex items-center gap-2 text-purple-300 font-black text-xs uppercase mb-1">
                          <span>👀</span> <span>СМОТРИТЕ НА ЭКРАН</span>
                        </div>
                        <div class="text-sm font-bold text-white">Общие результаты и забавные ответы вскрываются в зале</div>
                      </div>
                    </div>

                  </div>

                </div>

                <!-- PART 3: ARE YOU READY? LET'S START! (Intro_LetsStart_p3.mp3) -->
                <div v-else-if="gameIntroPart === 3" key="part3" class="flex flex-col items-center w-full max-w-3xl">
                  
                  <div class="cinematic-round-stamp mb-4 !border-pink-500">
                    <span class="text-pink-300">★</span>
                    <span class="cinematic-stamp-text">ФИНАЛЬНЫЙ СТАРТ</span>
                    <span class="text-pink-300">★</span>
                    <div class="cinematic-stamp-sub text-pink-300">ЧАСТЬ 3 ИЗ 3</div>
                  </div>

                  <h1 class="cinematic-title font-black uppercase text-4xl sm:text-6xl md:text-7xl lg:text-8xl leading-tight mb-4 text-yellow-300 animate-pulse">
                    ВЫ ГОТОВЫ? ПОГНАЛИ!
                  </h1>

                  <div class="cinematic-plaque w-full p-6 sm:p-8 text-center">
                    <p class="text-xl sm:text-2xl md:text-3xl font-black text-white mb-6">
                      Приготовьте свои телефоны — первый раунд начинается прямо сейчас!
                    </p>

                    <div class="flex items-center justify-center gap-4 text-3xl sm:text-5xl animate-bounce">
                      <span>🎯</span>
                      <span>⚖️</span>
                      <span>👑</span>
                    </div>
                  </div>

                </div>
              </Transition>

            </div>

            <!-- Bottom Indicator Dots -->
            <div class="w-full max-w-md pb-6 px-4 z-30 flex items-center justify-center gap-3">
              <div
                v-for="p in [1, 2, 3]"
                :key="p"
                class="flex items-center gap-2 px-3 py-1.5 rounded-full border transition-all"
                :class="gameIntroPart === p ? 'bg-yellow-400 text-black border-yellow-300 font-black scale-105' : 'bg-black/40 text-white/60 border-white/10 font-bold'"
              >
                <span class="text-xs">{{ p === 1 ? 'О ИГРЕ' : p === 2 ? 'КАК ИГРАТЬ' : 'СТАРТ' }}</span>
              </div>
            </div>

          </div>
        </Transition>

        <!-- PLAYER VIEW: Waiting during game intro (Docked bottom white sheet) -->
        <Transition name="fade">
          <div
            v-if="currentScene === 'game_intro' && !isHostMode"
            class="mt-auto w-full max-w-[420px] mx-auto px-2 pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <div class="player-info-sheet">
              <div class="w-16 h-16 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mb-3 shadow-[0_4px_20px_rgba(245,158,11,0.2)]">
                <svg class="w-8 h-8 text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect>
                  <line x1="8" y1="21" x2="16" y2="21"></line>
                  <line x1="12" y1="17" x2="12" y2="21"></line>
                </svg>
              </div>
              <h2 class="player-info-title">
                Смотри на экран!
              </h2>
              <p class="player-info-sub">
                Ведущий знакомит всех с правилами игры
              </p>
              <div class="player-status-pill">
                <span class="w-2 h-2 rounded-full bg-emerald-500 animate-ping"></span>
                <span>Вы в игре • Скоро старт</span>
              </div>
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

        <!-- VIEW: ROUND INTRO (Host Only) -->
        <Transition name="fade">
          <div
            v-if="currentScene === 'round_intro' && isHostMode"
            class="cinematic-reveal-stage fixed inset-0 z-50 flex flex-col items-center justify-center select-none overflow-hidden"
            :style="{
              '--round-accent': currentRoundTheme.accentColor,
              '--round-glow': currentRoundTheme.glowColor,
              '--round-shadow': currentRoundTheme.shadowColor
            }"
          >
            <!-- 1. CINEMATIC FLASH (Screen explosion on entrance) -->
            <div class="cinematic-flash-overlay" aria-hidden="true"></div>

            <!-- 2. SHOCKWAVE EXPANSION -->
            <div class="cinematic-shockwave" aria-hidden="true"></div>

            <!-- 3. ANIMATED JACKBOX SUNBURST RAYS -->
            <div class="cinematic-sunburst" aria-hidden="true"></div>

            <!-- 4. FLOATING PARTICLES / CONFETTI -->
            <div class="cinematic-particles" aria-hidden="true">
              <span v-for="i in 18" :key="i" :class="`cinematic-particle particle-${i}`"></span>
            </div>

            <!-- 5. CINEMATIC LETTERBOX BARS (Top & Bottom TV game show frame) -->
            <div class="cinematic-letterbox-top">
              <div class="flex items-center justify-between w-full max-w-5xl px-6 py-2">
                <div class="flex items-center gap-2">
                  <span class="inline-block w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse"></span>
                  <span class="text-[11px] md:text-xs font-black tracking-widest text-white/70 uppercase">HSE SPIONAGE • ЭФИР</span>
                </div>
                <div class="text-[11px] md:text-xs font-bold tracking-wider text-purple-300/70 uppercase">
                  КОД: <span class="font-mono text-yellow-300 font-black tracking-widest">{{ game?.roomCode || 'GAME' }}</span>
                </div>
              </div>
            </div>

            <div class="cinematic-letterbox-bottom">
              <div class="w-full max-w-xl px-4 flex flex-col items-center gap-1.5 pb-2">
                <div class="flex justify-between w-full text-xs font-bold text-white/70 tracking-wider">
                  <span class="uppercase">Приготовьтесь к раунду</span>
                  <span class="text-yellow-300 font-black text-xs uppercase tracking-wider">🎙 Ведущий объясняет правила</span>
                </div>
                <!-- Cinematic hold progress bar -->
                <div class="w-full h-2.5 bg-black/60 rounded-full overflow-hidden p-0.5 border border-white/20">
                  <div class="cinematic-timer-fill h-full rounded-full"></div>
                </div>
              </div>
            </div>

            <!-- 6. MAIN HERO CONTENT CONTAINER -->
            <div class="relative z-20 flex flex-col items-center text-center px-4 max-w-4xl w-full mx-auto my-auto">
              
              <!-- STAMP: ROUND NUMBER BADGE -->
              <div class="cinematic-stamp-wrapper mb-2 md:mb-4">
                <div class="cinematic-round-stamp">
                  <span class="cinematic-stamp-star text-yellow-300">★</span>
                  <span class="cinematic-stamp-text">{{ currentRoundTheme.numberLabel }} ИЗ 3</span>
                  <span class="cinematic-stamp-star text-yellow-300">★</span>
                  <div class="cinematic-stamp-sub">{{ currentRoundTheme.subtitle }}</div>
                </div>
              </div>

              <!-- EMOJI / HERO ICON PUNCH WITH GLOW AURA -->
              <div class="cinematic-icon-box relative my-1 md:my-3">
                <div class="cinematic-icon-aura" aria-hidden="true"></div>
                <div class="cinematic-icon-inner text-7xl sm:text-8xl md:text-9xl drop-shadow-2xl">
                  <span class="emo">{{ currentRoundTheme.icon }}</span>
                </div>
              </div>

              <!-- ROUND TITLE SLAM (Chunky 3D Jackbox Typography) -->
              <div class="cinematic-title-wrapper my-2 md:my-3">
                <h1 class="cinematic-title font-black uppercase text-4xl sm:text-6xl md:text-7xl lg:text-8xl leading-none tracking-tight">
                  {{ currentRoundInfo.name }}
                </h1>
              </div>

              <!-- CHUNKY JACKBOX DYNAMIC PRESENTATION PLAQUE (VOICEOVER REINFORCEMENT) -->
              <div class="cinematic-plaque-wrapper mt-3 md:mt-4 w-full max-w-2xl">
                <div class="cinematic-plaque relative text-left">
                  <div class="cinematic-plaque-highlight" aria-hidden="true"></div>

                  <!-- STORIES-STYLE PROGRESS SEGMENTS (Dividing time into steps) -->
                  <div class="flex items-center gap-2 mb-3">
                    <button
                      v-for="(fact, fIdx) in currentRoundFactsList"
                      :key="fIdx"
                      type="button"
                      class="relative flex-1 h-2 rounded-full overflow-hidden transition-all focus:outline-none cursor-pointer"
                      :class="fIdx === currentRoundSlide ? 'bg-white/30' : fIdx < currentRoundSlide ? 'bg-white/80' : 'bg-white/15'"
                      :title="fact.tag"
                      @click="selectRoundSlide(fIdx)"
                    >
                      <!-- Progress filling active bar -->
                      <div
                        v-if="fIdx === currentRoundSlide"
                        :key="currentRoundSlide"
                        class="slide-progress-fill h-full rounded-full"
                        :style="{ background: currentRoundTheme.accentColor }"
                      ></div>
                    </button>
                  </div>

                  <!-- HEADER: FACT TAG & BADGE -->
                  <div class="flex items-center justify-between gap-2 mb-2">
                    <span class="text-[11px] sm:text-xs font-black tracking-widest text-purple-200/80 uppercase">
                      {{ activeFact.tag }}
                    </span>

                    <div class="cinematic-pill-badge !py-0.5 !px-2.5">
                      <span class="text-[11px] sm:text-xs font-black uppercase tracking-wider" :style="{ color: currentRoundTheme.accentColor }">
                        {{ activeFact.badge }}
                      </span>
                    </div>
                  </div>

                  <!-- ACTIVE FACT PRESENTATION CONTENT (UNCLUTTERED, 1-GLANCE READING) -->
                  <Transition name="fact-fade" mode="out-in">
                    <div :key="currentRoundSlide" class="py-2 flex flex-col items-center text-center">
                      
                      <!-- MAIN FACT HEADLINE (Clean, punchy, 4-6 words) -->
                      <h2 class="text-xl sm:text-2xl md:text-3xl font-black text-white leading-snug drop-shadow-md px-2">
                        {{ activeFact.headline }}
                      </h2>

                      <!-- VISUAL INFOGRAPHIC REINFORCEMENT -->
                      <div class="mt-4 pt-3 border-t border-white/10 w-full flex justify-center">
                        
                        <!-- 1. SLIDER VISUAL -->
                        <div v-if="activeFact.visualType === 'slider'" class="flex items-center gap-3 w-full max-w-sm px-3 py-2 bg-black/40 rounded-2xl border border-white/15 shadow-inner">
                          <span class="text-xs font-mono font-bold text-white/50">0%</span>
                          <div class="relative flex-1 h-3 bg-black/70 rounded-full border border-white/20">
                            <div class="h-full bg-gradient-to-r from-emerald-500 to-cyan-400 rounded-full" style="width: 65%;"></div>
                            <div class="absolute top-1/2 -mt-3 -ml-3 w-6 h-6 rounded-full bg-yellow-400 border-2 border-white shadow-[0_0_10px_rgba(250,204,21,0.8)] flex items-center justify-center text-[9px] font-black text-black" style="left: 65%;">
                              65%
                            </div>
                          </div>
                          <span class="text-xs font-mono font-bold text-white/50">100%</span>
                        </div>

                        <!-- 2. COUNTER VISUAL (4 questions) -->
                        <div v-else-if="activeFact.visualType === 'counter'" class="flex items-center justify-center gap-2.5">
                          <div
                            v-for="q in 4"
                            :key="q"
                            class="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-b from-yellow-300 to-amber-500 text-black font-black flex flex-col items-center justify-center border-2 border-white shadow-[0_2px_0_#92400e] text-xs"
                          >
                            <span class="text-[7px] font-bold uppercase tracking-wider leading-none text-black/70">№</span>
                            <span class="text-sm font-black leading-none">{{ q }}</span>
                          </div>
                        </div>

                        <!-- 3. AB DUEL VISUAL -->
                        <div v-else-if="activeFact.visualType === 'ab'" class="flex items-center justify-center gap-3 w-full max-w-xs">
                          <div class="flex-1 py-1.5 px-3 rounded-xl bg-blue-600/90 border-2 border-blue-300 text-center text-white font-black text-xs sm:text-sm shadow-[0_3px_0_#1e3a8a]">
                            ВАРИАНТ А
                          </div>
                          <span class="text-xs font-black text-yellow-300">VS</span>
                          <div class="flex-1 py-1.5 px-3 rounded-xl bg-amber-600/90 border-2 border-amber-300 text-center text-white font-black text-xs sm:text-sm shadow-[0_3px_0_#78350f]">
                            ВАРИАНТ Б
                          </div>
                        </div>

                        <!-- 4. DUEL COUNTER (2 questions) -->
                        <div v-else-if="activeFact.visualType === 'duel'" class="flex items-center justify-center gap-3">
                          <div
                            v-for="q in 2"
                            :key="q"
                            class="px-3.5 py-1.5 rounded-xl bg-gradient-to-b from-orange-400 to-red-500 text-white font-black flex items-center gap-1.5 border-2 border-white shadow-[0_2px_0_#991b1b] text-xs"
                          >
                            <span>🔥</span>
                            <span>ДУЭЛЬ {{ q }}</span>
                          </div>
                        </div>

                        <!-- 5. ORDER STEPS VISUAL -->
                        <div v-else-if="activeFact.visualType === 'order'" class="flex items-center justify-center flex-wrap gap-2 text-xs font-black">
                          <span class="px-2.5 py-1 rounded-xl bg-rose-600 text-white border border-rose-300 shadow">1. ВЫСШИЙ %</span>
                          <span class="text-white/40">➔</span>
                          <span class="px-2.5 py-1 rounded-xl bg-amber-500 text-black border border-yellow-200 shadow">2. СРЕДНИЙ %</span>
                          <span class="text-white/40">➔</span>
                          <span class="px-2.5 py-1 rounded-xl bg-emerald-600 text-white border border-emerald-300 shadow">3. НИЗШИЙ %</span>
                        </div>

                        <!-- 6. CROWN / FINAL VISUAL -->
                        <div v-else-if="activeFact.visualType === 'crown'" class="flex items-center justify-center gap-3 py-1">
                          <span class="text-3xl animate-bounce">👑</span>
                          <span class="text-2xl animate-pulse">⚔️</span>
                          <span class="text-3xl animate-bounce" style="animation-delay: 150ms;">👑</span>
                        </div>

                        <!-- 7. SCORING BONUS VISUAL -->
                        <div v-else-if="activeFact.visualType === 'scoring'" class="flex items-center justify-center gap-2 py-1">
                          <span class="text-xl animate-bounce">⭐</span>
                          <span class="text-xl animate-bounce" style="animation-delay: 100ms;">⭐</span>
                          <span class="text-xl animate-bounce" style="animation-delay: 200ms;">⭐</span>
                        </div>

                      </div>

                    </div>
                  </Transition>

                  <!-- FOOTER CONTROLS: PREV / NEXT & STATUS -->
                  <div class="flex items-center justify-between mt-2.5 pt-2 border-t border-white/10 text-[11px] text-white/50 font-bold">
                    <button
                      type="button"
                      class="flex items-center gap-1 hover:text-white transition-colors py-0.5 px-2 -ml-2 rounded-lg hover:bg-white/10 cursor-pointer"
                      @click="prevRoundSlide"
                    >
                      <span>◀</span> <span>Назад</span>
                    </button>

                    <div class="flex items-center gap-1 font-mono text-white/70">
                      <span>Слайд</span>
                      <span class="text-yellow-300 font-bold">{{ currentRoundSlide + 1 }}</span>
                      <span>/</span>
                      <span>{{ currentRoundFactsList.length }}</span>
                    </div>

                    <button
                      type="button"
                      class="flex items-center gap-1 hover:text-white transition-colors py-0.5 px-2 -mr-2 rounded-lg hover:bg-white/10 cursor-pointer"
                      @click="nextRoundSlide"
                    >
                      <span>Далее</span> <span>▶</span>
                    </button>
                  </div>

                </div>
              </div>

            </div>

          </div>
        </Transition>

        <!-- PLAYER VIEW: Waiting during round intro (Docked bottom white sheet) -->
        <Transition name="fade">
          <div
            v-if="currentScene === 'round_intro' && !isHostMode"
            class="mt-auto w-full max-w-[420px] mx-auto px-2 pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <div class="player-info-sheet">
              <div class="w-16 h-16 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center mb-2 shadow-[0_4px_20px_rgba(99,102,241,0.2)]">
                <svg class="w-8 h-8 text-indigo-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
                </svg>
              </div>
              <div class="text-xs font-extrabold uppercase tracking-wider text-indigo-600 mb-1">
                {{ currentRoundTheme.numberLabel }}
              </div>
              <h2 class="player-info-title">
                Смотри на экран!
              </h2>
              <p class="player-info-sub">
                Ведущий объясняет правила раунда
              </p>
              <div class="player-status-pill">
                <span class="w-2 h-2 rounded-full bg-amber-500 animate-ping"></span>
                <span>Приготовьтесь отвечать</span>
              </div>
            </div>
          </div>
        </Transition>

        <!-- VIEW: QUESTION INTRO (Host Only) -->
        <Transition name="fade">
          <div v-if="currentScene === 'question_intro' && isHostMode" class="fixed inset-0 z-40 flex flex-col items-center justify-center" style="background: rgba(0,0,0,0.95);">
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

        <!-- PLAYER VIEW: Waiting during question intro (Docked bottom white sheet) -->
        <Transition name="fade">
          <div
            v-if="currentScene === 'question_intro' && !isHostMode"
            class="mt-auto w-full max-w-[420px] mx-auto px-2 pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <div class="player-info-sheet">
              <div class="w-16 h-16 rounded-2xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center mb-3 shadow-[0_4px_20px_rgba(14,165,233,0.2)]">
                <svg class="w-8 h-8 text-sky-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="10"></circle>
                  <circle cx="12" cy="12" r="6"></circle>
                  <circle cx="12" cy="12" r="2"></circle>
                </svg>
              </div>
              <h2 class="player-info-title">
                Внимание!
              </h2>
              <p class="player-info-sub mb-3">
                {{ categoryText || 'Новый вопрос' }}
              </p>
              <div class="player-status-pill">
                <span class="w-2 h-2 rounded-full bg-sky-500 animate-ping"></span>
                <span>Приготовьтесь отвечать со смартфона</span>
              </div>
            </div>
          </div>
        </Transition>

        <PlayerQuestionSlider
          v-if="isPlayerSliderHud"
          :question-text="game?.currentQuestion?.text || ''"
          :guess-percentage="guessPercentage"
          :has-guessed="hasGuessed || currentScene === 'results'"
          :timer="timer"
          :players="playerQuestionChips"
          :current-player-id="currentPlayerId"
          :answers="game?.answers || {}"
          @update:guess-percentage="guessPercentage = $event"
          @submit="submitGuess"
          @back="onPlayerQuestionBack"
        />

        <!-- VIEW: QUESTION (PLAYING) -->
        <Transition name="slide">
          <div v-if="currentScene === 'question' && gameHasQuestion(game) && !isPlayerSliderHud" class="w-full">
            <div :class="isHostMode ? 'max-w-6xl xl:max-w-7xl mx-auto px-4 md:px-8' : 'max-w-3xl px-2 md:px-0 mx-auto'">
            <!-- Progress bar -->
            <div class="mb-4 md:mb-8" :class="isHostMode ? 'max-w-3xl mx-auto' : ''">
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
              <!-- HOST: Question Card only -->
              <Transition name="question">
                <div v-if="showQuestion" :key="game.currentQuestion?.id || game.currentQuestionInRound" class="w-full flex justify-center mb-4 md:mb-8">
                  <GameCardQuestion :key="game.currentQuestion?.id || game.currentQuestionInRound" class="max-w-4xl min-h-[140px] md:min-h-[180px]">
                    <div v-if="game.currentQuestion?.category" class="inline-block bg-yellow-400 text-black px-3 py-1 rounded-full text-xs md:text-sm font-black mb-2 md:mb-3 uppercase tracking-wider shadow-sm">
                      {{ game.currentQuestion.category }}
                    </div>
                    <h2 class="text-xl md:text-3xl lg:text-4xl font-black text-[#0c234a] leading-snug md:leading-relaxed">
                      {{ game.currentQuestion?.text }}
                    </h2>
                  </GameCardQuestion>
                </div>
              </Transition>
            </template>

            <!-- ==================== ROUND 2: HIGHER/LOWER ==================== -->
            <template v-if="game.currentRoundType === 'higher_lower'">
              <!-- PLAYER VIEW: Higher/Lower -->
              <Transition name="question">
                <div v-if="showQuestion && !isHostMode && !hasGuessed" class="w-full max-w-2xl mx-auto">
                  <GameCardQuestion class="mb-4 md:mb-6 min-h-[90px] md:min-h-[120px]">
                    <div class="text-[#0c234a] text-lg md:text-2xl font-black">
                      Где процент ВЫШЕ?
                    </div>
                  </GameCardQuestion>

                  <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <!-- Option A -->
                    <GameCardAnswer 
                      side="left" 
                      badge="A" 
                      badge-color="blue"
                      clickable 
                      @click="submitHigherLower('A')"
                    >
                      <div class="text-[#0c234a] text-base md:text-xl font-black leading-snug">
                        {{ game.currentPair?.questionA?.text?.replace('Какой процент студентов ', '').replace('?', '') }}
                      </div>
                    </GameCardAnswer>

                    <!-- Option B -->
                    <GameCardAnswer 
                      side="right" 
                      badge="B" 
                      badge-color="red"
                      clickable 
                      @click="submitHigherLower('B')"
                    >
                      <div class="text-[#0c234a] text-base md:text-xl font-black leading-snug">
                        {{ game.currentPair?.questionB?.text?.replace('Какой процент студентов ', '').replace('?', '') }}
                      </div>
                    </GameCardAnswer>
                  </div>
                  <div class="text-center mt-4 text-yellow-400 text-sm font-bold animate-pulse">-200 очков за ошибку!</div>
                </div>
              </Transition>

              <!-- HOST VIEW: Higher/Lower (Exact layout from reference image) -->
              <Transition name="question">
                <div v-if="showQuestion && isHostMode" :key="game.currentPair?.questionA?.id || game.currentQuestionInRound" class="w-full flex flex-col items-center">
                  <!-- Centered Top Question Card -->
                  <GameCardQuestion :key="game.currentPair?.questionA?.id || game.currentQuestionInRound" class="mb-6 md:mb-10">
                    <div class="text-xs md:text-sm font-black uppercase tracking-widest text-[#0c234a]/60 mb-1">
                      {{ currentRoundInfo?.emoji }} {{ currentRoundInfo?.name }}
                    </div>
                    <h2 class="text-2xl md:text-3xl lg:text-4xl font-black text-[#0c234a] leading-tight">
                      Где процент ВЫШЕ?
                    </h2>
                  </GameCardQuestion>

                  <!-- Two Side-by-Side Answer Cards -->
                  <div class="grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-10 w-full items-stretch">
                    <!-- Left Answer Card: Option A -->
                    <GameCardAnswer side="left" badge="A" badge-color="blue">
                      <div class="text-[#0c234a] text-xl md:text-2xl lg:text-3xl font-black leading-snug">
                        {{ game.currentPair?.questionA?.text?.replace('Какой процент студентов ', '').replace('?', '') }}
                      </div>
                    </GameCardAnswer>

                    <!-- Right Answer Card: Option B -->
                    <GameCardAnswer side="right" badge="B" badge-color="red">
                      <div class="text-[#0c234a] text-xl md:text-2xl lg:text-3xl font-black leading-snug">
                        {{ game.currentPair?.questionB?.text?.replace('Какой процент студентов ', '').replace('?', '') }}
                      </div>
                    </GameCardAnswer>
                  </div>
                </div>
              </Transition>

              <!-- Player answered (Docked bottom white sheet) -->
              <Transition name="fade">
                <div
                  v-if="!isHostMode && hasGuessed"
                  class="mt-auto w-full max-w-[420px] mx-auto px-2 pb-[max(1rem,env(safe-area-inset-bottom))]"
                >
                  <div class="player-info-sheet">
                    <div class="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mb-2 shadow-[0_4px_20px_rgba(16,185,129,0.2)]">
                      <svg class="w-7 h-7 text-emerald-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="20 6 9 17 4 12"></polyline>
                      </svg>
                    </div>
                    <h2 class="player-info-title text-emerald-600">Выбор сделан!</h2>
                    <div class="text-2xl sm:text-3xl font-black my-2 font-mono" :class="game.answers[currentPlayerId] === 'A' ? 'text-blue-600' : 'text-rose-600'">
                      {{ game.answers[currentPlayerId] === 'A' ? 'ВАРИАНТ A' : 'ВАРИАНТ B' }}
                    </div>
                    <div class="player-status-pill mt-1">
                      <span class="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>
                      <span>Ждём остальных игроков...</span>
                    </div>
                  </div>
                </div>
              </Transition>
            </template>

            <!-- ==================== ROUND 3: ORDERING ==================== -->
            <template v-if="game.currentRoundType === 'ordering'">
              <Transition name="question">
                <div v-if="showQuestion && !isHostMode && !hasGuessed" class="w-full">
                  <GameCardQuestion class="mb-4 md:mb-6 min-h-[90px] md:min-h-[120px]">
                    <div class="text-[#0c234a] text-lg md:text-xl font-black">
                      Расставь от БОЛЬШЕГО к меньшему
                    </div>
                  </GameCardQuestion>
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
                    Подтвердить порядок
                  </button>
                  <div class="text-center mt-3 text-yellow-400 text-sm font-bold">+3000 очков за идеальный порядок</div>
                </div>
              </Transition>

              <!-- HOST VIEW: Ordering -->
              <Transition name="question">
                <div v-if="showQuestion && isHostMode" :key="game.questionTriplet?.id || game.currentQuestionInRound" class="w-full flex flex-col items-center">
                  <GameCardQuestion :key="game.questionTriplet?.id || game.currentQuestionInRound" class="mb-6 md:mb-10">
                    <h2 class="text-xl md:text-3xl lg:text-4xl font-black text-[#0c234a]">
                      Расставь от БОЛЬШЕГО к меньшему
                    </h2>
                  </GameCardQuestion>
                  <div class="grid grid-cols-1 md:grid-cols-3 gap-5 lg:gap-8 w-full items-stretch">
                    <GameCardAnswer 
                      v-for="(q, idx) in game.questionTriplet?.questions" 
                      :key="idx"
                      :side="idx % 2 === 0 ? 'left' : 'right'"
                      :badge="String(idx + 1)"
                      badge-color="purple"
                    >
                      <div class="text-[#0c234a] text-lg md:text-2xl font-black leading-snug">
                        {{ q?.text?.replace('Какой процент студентов ', '').replace('?', '') }}
                      </div>
                    </GameCardAnswer>
                  </div>
                </div>
              </Transition>

              <!-- Player answered (Docked bottom white sheet) -->
              <Transition name="fade">
                <div
                  v-if="!isHostMode && hasGuessed"
                  class="mt-auto w-full max-w-[420px] mx-auto px-2 pb-[max(1rem,env(safe-area-inset-bottom))]"
                >
                  <div class="player-info-sheet">
                    <div class="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mb-2 shadow-[0_4px_20px_rgba(16,185,129,0.2)]">
                      <svg class="w-7 h-7 text-emerald-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="20 6 9 17 4 12"></polyline>
                      </svg>
                    </div>
                    <h2 class="player-info-title text-emerald-600">Порядок сохранён!</h2>
                    <p class="player-info-sub mb-3">Ваш ответ принят и отправлен на главный экран</p>
                    <div class="player-status-pill">
                      <span class="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>
                      <span>Ждём остальных игроков...</span>
                    </div>
                  </div>
                </div>
              </Transition>
            </template>

            </div>
          </div>
        </Transition>

        <!-- FIXED TIMER (Bottom Left) - Show 3s after question appears -->
        <Transition name="fade">
          <div v-if="game && currentScene === 'question' && timerVisible && isHostMode" class="fixed bottom-4 left-4 z-50">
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
                  :stroke-dashoffset="264 - Math.min(1, timer / questionTimerTotal) * 264"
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
                  <div class="relative w-16 h-16 md:w-20 md:h-20 rounded-2xl bg-white/10 p-1 border-3 border-green-400 shadow-[0_0_20px_rgba(74,222,128,0.6)] animate-bounce-slight hover:scale-110 transition-transform overflow-hidden flex items-center justify-center">
                    <PlayerGameAvatar :avatar="player.avatar" :alt="player.name" :size="72" />
                    <div class="host-float-name">
                      <ScrollingName :name="player.name" />
                    </div>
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
                  <div class="relative w-14 h-14 md:w-16 md:h-16 rounded-2xl bg-black/60 p-1 border-2 border-white/30 grayscale hover:grayscale-0 transition-all overflow-hidden flex items-center justify-center">
                    <PlayerGameAvatar :avatar="player.avatar" :alt="player.name" :size="60" />
                    <div class="host-float-name">
                      <ScrollingName :name="player.name" />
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
        <div v-if="currentScene === 'results' && (isHostMode || !mainActivitiesOnlyOnHost)" class="w-full flex-1 self-stretch flex items-center justify-between gap-6 lg:gap-10 min-h-[calc(100vh-6.5rem)]">
          
          <!-- LEFT: Big Results Reveal -->
          <div class="flex-1 min-w-0 flex flex-col items-center justify-center">
            <Transition
              :css="false"
              @enter="onResultsDriftEnter"
              @leave="onResultsDriftLeave"
            >
              <div v-if="resultsRevealReady" class="text-center w-full flex flex-col items-center justify-center">
                
                <!-- SLIDER: Show percentage - Jackbox Vault Gauge Reveal -->
                <template v-if="game.currentRoundType === 'slider'">
                  <div class="flex flex-col items-center justify-center max-w-3xl mx-auto w-full px-4">
                    
                    <!-- QUESTION CARD AT TOP (Immediate context) -->
                    <div class="results-question-card results-drift-card w-full max-w-2xl mb-4 p-4 sm:p-5 rounded-3xl bg-white/10 backdrop-blur-md border-2 border-white/20 shadow-xl text-center">
                      <div class="inline-block px-3 py-0.5 rounded-full bg-yellow-400 text-black text-[11px] font-black uppercase tracking-wider mb-2 shadow-sm">
                        {{ game.currentQuestion?.category || 'ВОПРОС РАУНДА' }}
                      </div>
                      <p class="text-lg sm:text-2xl md:text-3xl font-black text-white tracking-wide leading-snug">
                        {{ game.currentQuestion?.text }}
                      </p>
                    </div>

                    <!-- HERO PERCENTAGE VAULT CARD -->
                    <div
                      class="results-vault-card relative w-full max-w-2xl p-6 sm:p-8 rounded-3xl bg-[#140827]/95 border-4 border-yellow-400/80 shadow-[0_20px_60px_rgba(0,0,0,0.9),0_0_40px_rgba(250,204,21,0.25)] flex flex-col items-center transition-[border-color,box-shadow] duration-300"
                      :class="isPercentageSlammed ? 'border-yellow-400 shadow-[0_25px_70px_rgba(0,0,0,0.95),0_0_55px_rgba(250,204,21,0.5)]' : ''"
                    >
                      <!-- STAMP / BADGE -->
                      <div class="flex items-center gap-2 px-4 py-1.5 rounded-full bg-yellow-400 text-black font-black text-xs sm:text-sm uppercase tracking-wider mb-2 shadow-[0_3px_0_#000]">
                        <span>★ ПРАВИЛЬНЫЙ ОТВЕТ ★</span>
                      </div>

                      <!-- Pulsing Aura Behind Numbers -->
                      <div
                        class="cinematic-icon-aura"
                        :style="{ background: isPercentageSlammed ? 'radial-gradient(circle, rgba(250,204,21,0.45) 0%, transparent 70%)' : 'radial-gradient(circle, rgba(168,85,247,0.3) 0%, transparent 70%)' }"
                        aria-hidden="true"
                      ></div>

                      <!-- Impact Shockwave Ring (when slammed) -->
                      <div
                        v-if="isPercentageSlammed"
                        class="percentage-shockwave"
                        aria-hidden="true"
                      ></div>

                      <!-- BIG NUMBER DISPLAY. Stays in layout; the flying copy comes out of the ball. -->
                      <div class="relative z-10 my-1 sm:my-2">
                        <div
                          ref="percentNumberHomeEl"
                          class="percentage-number font-black text-8xl sm:text-9xl md:text-[11.5rem] leading-none tracking-tight"
                          :style="{ opacity: numberPop >= 1 ? 1 : 0 }"
                        >
                          {{ percentTarget }}<span class="text-5xl sm:text-7xl md:text-8xl align-top font-black">%</span>
                        </div>
                      </div>

                      <!-- CHUNKY JACKBOX ARCADE GAUGE -->
                      <div class="w-full mt-4 sm:mt-6 px-2 sm:px-6">
                        <!-- Markers -->
                        <div class="flex justify-between text-xs sm:text-sm font-black text-white/70 mb-2 uppercase tracking-widest font-mono">
                          <span>0%</span>
                          <span>25%</span>
                          <span>50%</span>
                          <span>75%</span>
                          <span>100%</span>
                        </div>

                        <!-- Gauge Track -->
                        <div class="relative w-full h-8 sm:h-10 bg-[#080214] rounded-full p-1 border-3 border-white/50 shadow-[inset_0_4px_12px_rgba(0,0,0,0.9)] overflow-visible">
                          <!-- Filled progress bar -->
                          <div
                            class="h-full rounded-full bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400 shadow-[0_0_20px_rgba(250,204,21,0.8)]"
                            :style="{ width: `${dropPose.fill}%` }"
                          ></div>

                          <div
                            v-if="percentBallShown"
                            class="absolute top-1/2 h-2.5 w-8 sm:w-10 rounded-full bg-black/80 z-10 pointer-events-none"
                            :style="{
                              left: `${dropPose.x}%`,
                              opacity: dropPose.shadow,
                              transform: `translate(-50%, 14px) scale(${dropPose.shadowScale}, 0.7)`,
                            }"
                          />
                          <div
                            v-for="ghost in dropPose.ghosts"
                            v-show="percentBallShown"
                            :key="ghost.i"
                            class="absolute top-1/2 w-10 sm:w-12 h-10 sm:h-12 rounded-full bg-yellow-200 border-2 border-white/50 z-10 pointer-events-none"
                            :style="{
                              left: `${ghost.x}%`,
                              opacity: ghost.opacity,
                              transform: `translate(-50%, calc(-50% + ${ghost.y}px))`,
                            }"
                          />
                          <div
                            v-if="percentBallShown"
                            ref="percentBallEl"
                            class="absolute top-1/2 w-10 sm:w-12 h-10 sm:h-12 z-20"
                            :style="{
                              left: `${dropPose.x}%`,
                              transform: `translate(-50%, calc(-50% + ${dropPose.y}px)) rotate(${dropPose.rotate}deg)`,
                            }"
                          >
                            <div class="percent-ball-pop w-full h-full">
                              <div
                                class="w-full h-full rounded-full bg-yellow-400 border-3 border-white flex items-center justify-center"
                                :style="{
                                  transform: `scale(${dropPose.scaleX}, ${dropPose.scaleY})`,
                                  boxShadow: dropPose.slam ? '0 0 26px rgba(250,204,21,1), 0 6px 0 rgba(0,0,0,0.35)' : '0 12px 16px rgba(0,0,0,0.35)',
                                }"
                              >
                                <span class="w-3.5 h-3.5 bg-black rounded-full border-2 border-yellow-300"></span>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>

                    </div>

                    <Teleport to="body">
                      <div
                        v-if="numberFlight && numberPop >= 0 && numberPop < 1"
                        class="percentage-number fixed z-[80] font-black text-8xl sm:text-9xl md:text-[11.5rem] leading-none tracking-tight pointer-events-none whitespace-nowrap"
                        :style="numberFlyStyle"
                      >
                        {{ percentTarget }}<span class="text-5xl sm:text-7xl md:text-8xl align-top font-black">%</span>
                      </div>
                    </Teleport>

                  </div>
                </template>
                
                <!-- HIGHER/LOWER: Staged dramatic reveal -->
                <template v-if="game.currentRoundType === 'higher_lower'">
                  <div class="w-full flex justify-center mb-6">
                    <GameCardQuestion class="results-drift-card max-w-xl min-h-[90px] md:min-h-[110px]">
                      <div class="text-[#0c234a] text-xl md:text-3xl font-black uppercase tracking-wider">
                        {{ hlRevealPhase === 'winner' ? '🏆 Победитель!' : 'Кто больше...' }}
                      </div>
                    </GameCardQuestion>
                  </div>
                  <div class="grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-10 max-w-5xl mx-auto w-full items-stretch">
                    <!-- Option A -->
                    <Transition name="reveal-card">
                      <div v-if="hlRevealPhase !== 'suspense'" class="w-full">
                        <GameCardAnswer 
                          side="left" 
                          badge="A" 
                          badge-color="blue"
                          :is-winner="hlRevealPhase === 'winner' && game.currentPair?.correctAnswer === 'A'"
                          :is-loser="hlRevealPhase === 'winner' && game.currentPair?.correctAnswer !== 'A'"
                        >
                          <div class="text-5xl md:text-6xl lg:text-7xl font-black mb-3 transition-colors duration-500" 
                            :class="hlRevealPhase === 'winner' ? (game.currentPair?.correctAnswer === 'A' ? 'text-green-600' : 'text-red-500/70') : 'text-blue-700'">
                            {{ game.currentPair?.questionA?.correctPercentage }}%
                          </div>
                          <div class="text-[#0c234a] text-lg md:text-xl font-bold leading-snug">
                            {{ game.currentPair?.questionA?.text?.replace('Какой процент студентов ', '').replace('?', '') }}
                          </div>
                        </GameCardAnswer>
                      </div>
                    </Transition>
                    <!-- Option B -->
                    <Transition name="reveal-card">
                      <div v-if="hlRevealPhase === 'showB' || hlRevealPhase === 'winner'" class="w-full">
                        <GameCardAnswer 
                          side="right" 
                          badge="B" 
                          badge-color="red"
                          :is-winner="hlRevealPhase === 'winner' && game.currentPair?.correctAnswer === 'B'"
                          :is-loser="hlRevealPhase === 'winner' && game.currentPair?.correctAnswer !== 'B'"
                        >
                          <div class="text-5xl md:text-6xl lg:text-7xl font-black mb-3 transition-colors duration-500"
                            :class="hlRevealPhase === 'winner' ? (game.currentPair?.correctAnswer === 'B' ? 'text-green-600' : 'text-red-600') : 'text-red-600'">
                            {{ game.currentPair?.questionB?.correctPercentage }}%
                          </div>
                          <div class="text-[#0c234a] text-lg md:text-xl font-bold leading-snug">
                            {{ game.currentPair?.questionB?.text?.replace('Какой процент студентов ', '').replace('?', '') }}
                          </div>
                        </GameCardAnswer>
                      </div>
                    </Transition>
                    <!-- Placeholder for B while hidden -->
                    <div v-if="hlRevealPhase === 'showA'" class="w-full">
                      <GameCardAnswer side="right" badge="B" badge-color="red" :is-loser="true">
                        <div class="text-5xl md:text-6xl lg:text-7xl font-black text-[#0c234a]/30 animate-pulse">?%</div>
                      </GameCardAnswer>
                    </div>
                  </div>
                </template>
                
                <!-- ORDERING: Staged reveal one by one -->
                <template v-if="game.currentRoundType === 'ordering'">
                  <div class="text-purple-300 text-xl md:text-2xl mb-6 font-bold uppercase tracking-widest">
                    Правильный порядок
                  </div>
                  <div class="results-drift-card space-y-4 max-w-lg mx-auto">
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
                
              </div>
            </Transition>
          </div>
          
          <!-- RIGHT: round standings — clean rows over soft shade (max 10 visible at once, auto-scrolls down for >10 players). -->
          <div class="results-edge-list relative self-stretch w-full max-w-[420px] sm:max-w-[460px] lg:max-w-[500px] shrink-0 flex flex-col justify-center pointer-events-none z-20 py-4 pr-1 sm:pr-2">
            <div class="results-edge-shade" aria-hidden="true"></div>

            <div
              ref="resultsListScrollEl"
              class="relative z-10 min-h-0 overflow-y-auto overflow-x-hidden no-scrollbar py-2 px-1 flex flex-col"
              :class="resultsRankedPlayers.length > 10 ? 'max-h-[580px]' : 'flex-1 justify-center'"
              :style="resultsRankedPlayers.length > 10 ? { maskImage: 'linear-gradient(180deg, #000 0%, #000 calc(100% - 24px), transparent 100%)', WebkitMaskImage: 'linear-gradient(180deg, #000 0%, #000 calc(100% - 24px), transparent 100%)' } : {}"
            >
              <TransitionGroup
                name="player-reveal"
                tag="div"
                class="flex flex-col"
                :class="[resultsBoard.rowGap, resultsRankedPlayers.length <= 10 ? 'my-auto' : 'my-0']"
              >
                <div
                  v-for="(player, index) in resultsRankedPlayers"
                  :key="player.id"
                  v-show="index <= revealedPlayerIndex"
                  class="results-edge-row grid items-center gap-x-2.5 sm:gap-x-3 transition-opacity duration-300 py-0.5"
                  :style="{ gridTemplateColumns: resultsBoard.columns }"
                >
                  <!-- Rank -->
                  <span
                    class="text-right font-black font-mono tabular-nums select-none"
                    :class="[
                      resultsBoard.rank,
                      index === 0 ? 'text-yellow-300 drop-shadow-[0_0_8px_rgba(250,204,21,0.8)]' : index === 1 ? 'text-purple-200' : index === 2 ? 'text-amber-300' : 'text-white/45'
                    ]"
                  >{{ index + 1 }}</span>

                  <!-- Avatar -->
                  <div
                    class="rounded-xl overflow-hidden flex items-center justify-center shrink-0 transition-all"
                    :class="[
                      resultsBoard.avatar,
                      index === 0 && getScoreDiff(player.id) > 0 ? 'ring-2 ring-yellow-300/80 shadow-[0_0_12px_rgba(250,204,21,0.5)]' : ''
                    ]"
                  >
                    <PlayerGameAvatar :avatar="player.avatar" :alt="player.name" :size="resultsBoard.avatarSize" />
                  </div>

                  <!-- Name + accuracy -->
                  <div class="min-w-0 overflow-hidden text-left flex flex-col justify-center">
                    <div class="font-black text-white leading-tight truncate" :class="resultsBoard.name">
                      <ScrollingName :name="player.name" />
                    </div>
                    <div
                      v-if="resultsBoard.showMeta"
                      class="font-bold leading-tight truncate uppercase tracking-wider text-[11px] mt-0.5"
                      :class="getScoreDiff(player.id) > 0 ? 'text-emerald-300' : 'text-white/40'"
                    >
                      {{ getAccuracyLabel(player.id) }}
                    </div>
                  </div>

                  <!-- Answer -->
                  <span
                    class="font-mono font-bold text-purple-200/90 text-right whitespace-nowrap pl-1"
                    :class="resultsBoard.answer"
                  >{{ formatPlayerAnswer(player.id) }}</span>

                  <!-- Score with Floating Bonus Tag -->
                  <div class="relative flex items-center justify-end pl-2 min-w-[64px] sm:min-w-[76px]">
                    <!-- Floating Bonus Tag (+1000) -->
                    <Transition name="points-badge">
                      <span
                        v-if="activePointsBadge[player.id]"
                        class="absolute -top-3.5 right-0 font-black font-mono text-xs sm:text-sm tracking-tight pointer-events-none z-30 select-none whitespace-nowrap"
                        :class="[
                          getScoreDiff(player.id) >= 1000
                            ? 'text-yellow-300 drop-shadow-[0_0_8px_rgba(250,204,21,1)]'
                            : getScoreDiff(player.id) > 0
                              ? 'text-emerald-300 drop-shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                              : 'text-white/40'
                        ]"
                      >
                        +{{ getScoreDiff(player.id) }}
                      </span>
                    </Transition>

                    <!-- Rolling Score Number -->
                    <span
                      class="font-black font-mono text-right whitespace-nowrap tabular-nums transition-transform duration-200"
                      :class="[
                        resultsBoard.score,
                        scoreSlammed[player.id]
                          ? 'scale-120 text-yellow-300 drop-shadow-[0_0_16px_rgba(250,204,21,1)]'
                          : 'text-yellow-300'
                      ]"
                    >
                      {{ getDisplayScore(player.id) }}
                    </span>
                  </div>
                </div>
              </TransitionGroup>
            </div>
          </div>
        </div>

        <!-- PLAYER VIEW: Waiting during results (Docked bottom white sheet) -->
        <Transition name="fade">
          <div
            v-if="currentScene === 'results' && !isHostMode && mainActivitiesOnlyOnHost && !isPlayerSliderHud"
            class="mt-auto w-full max-w-[420px] mx-auto px-2 pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <div class="player-info-sheet">
              <div class="w-16 h-16 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mb-3 shadow-[0_4px_20px_rgba(245,158,11,0.2)]">
                <svg class="w-8 h-8 text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"></path>
                  <circle cx="12" cy="12" r="3"></circle>
                </svg>
              </div>
              <h2 class="player-info-title">Смотри на экран!</h2>
              <p class="player-info-sub">Результаты показываются на главном экране</p>
              <div class="player-status-pill">
                <span class="w-2 h-2 rounded-full bg-sky-500 animate-pulse"></span>
                <span>Идёт подсчёт баллов...</span>
              </div>
            </div>
          </div>
        </Transition>

        <!-- VIEW: ROUND LEADERBOARD (Jackbox 3D Scoreboard after each round) -->
        <Transition name="fade">
          <div v-if="currentScene === 'round_leaderboard'" class="w-full flex-1 flex flex-col items-center">
            <div v-if="isHostMode" class="w-full">
              <JackboxScoreBoard
                :players="game?.players || []"
                :title="'scores'"
                :subtitle="`Раунд ${(game?.currentRound || 0) + 1}`"
                :room-code="game?.roomCode"
                :is-host="true"
                :leader-changed="leaderChangedThisQuestion"
                :is-last-round="isLastRound"
                :muted="isMuted"
                @advance="advanceFromLeaderboard"
              />
            </div>
            <div v-else class="mt-auto w-full max-w-[420px] mx-auto px-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <div class="player-info-sheet">
                <div class="w-16 h-16 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mb-2 shadow-[0_4px_20px_rgba(245,158,11,0.2)]">
                  <svg class="w-8 h-8 text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"></path>
                    <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"></path>
                    <path d="M4 22h16"></path>
                    <path d="M10 14.66V17c0 .55-.45 1-1 1H7v4h10v-4h-2c-.55 0-1-.45-1-1v-2.34"></path>
                    <path d="M6 4h12a2 2 0 0 1 2 2v3a6 6 0 0 1-6 6h0a6 6 0 0 1-6-6V6a2 2 0 0 1 2-2Z"></path>
                  </svg>
                </div>
                <h2 class="player-info-title">Итоги раунда</h2>
                <p class="player-info-sub">Смотри своё место на большом экране!</p>
                <div v-if="myPlacement" class="player-placement-card">
                  <div class="text-xs font-bold text-[#5b7390] mb-0.5">Ваше текущее место</div>
                  <div class="text-3xl font-black text-[#16385c] font-mono">#{{ myPlacement.rank }}</div>
                  <div class="text-sm font-bold text-emerald-600 font-mono">{{ myPlacement.score }} очков</div>
                </div>
                <div class="player-status-pill">
                  <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                  <span>Скоро следующий раунд</span>
                </div>
              </div>
            </div>
          </div>
        </Transition>

        <!-- VIEW: RESEARCH SURVEY (Before final results and podium) -->
        <Transition name="fade">
          <div v-if="currentScene === 'survey'" class="w-full flex flex-col items-center justify-center">
            
            <!-- HOST VIEW: Progress & Player readiness -->
            <div v-if="isHostMode" class="w-full max-w-3xl text-center px-4">
              <div class="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-purple-500/20 border border-purple-400/30 text-purple-200 text-xs sm:text-sm font-black uppercase tracking-wider mb-4">
                <span>📝</span>
                <span>Финальный опросник исследования</span>
              </div>
              <h1 class="text-3xl sm:text-5xl font-black text-white mb-3 tracking-tight">
                Перед тем как узнать победителей...
              </h1>
              <p class="text-base sm:text-lg text-purple-200/90 font-medium mb-8 max-w-xl mx-auto">
                Ответьте на несколько коротких вопросов на своих телефонах. Ваши ответы помогут сделать университет ещё лучше!
              </p>

              <!-- Progress bar on host screen -->
              <div class="game-card p-6 sm:p-8 mb-8 border-2 border-purple-400/40">
                <div class="flex items-center justify-between mb-3 text-sm sm:text-base font-black">
                  <span class="text-white">Готовность участников</span>
                  <span class="text-emerald-400 font-mono">{{ surveyCompletedCount }} / {{ game?.players.length || 0 }} ответили</span>
                </div>
                <div class="w-full h-4 sm:h-5 bg-black/50 rounded-full overflow-hidden p-0.5 border border-white/10 mb-6">
                  <div
                    class="h-full bg-gradient-to-r from-purple-500 via-pink-500 to-emerald-400 rounded-full transition-all duration-500"
                    :style="{ width: `${game?.players.length ? Math.round((surveyCompletedCount / game.players.length) * 100) : 0}%` }"
                  ></div>
                </div>

                <!-- Players readiness cloud (adaptive for up to 32 players) -->
                <div class="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2.5 max-h-64 overflow-y-auto custom-scrollbar p-1">
                  <div
                    v-for="p in game?.players"
                    :key="p.id"
                    class="flex flex-col items-center p-2 rounded-xl transition-all duration-300 border"
                    :class="game?.surveyReady?.[p.id] ? 'bg-emerald-500/15 border-emerald-400/50 shadow-[0_0_12px_rgba(16,185,129,0.3)]' : 'bg-black/30 border-white/10 opacity-70'"
                  >
                    <div class="relative w-10 h-10 rounded-lg overflow-hidden bg-white/10 mb-1 flex items-center justify-center">
                      <PlayerGameAvatar :avatar="p.avatar" :alt="p.name" :size="36" />
                      <span v-if="game?.surveyReady?.[p.id]" class="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-emerald-500 text-white text-[10px] flex items-center justify-center font-black">✓</span>
                    </div>
                    <span class="text-[10px] font-bold max-w-full w-full text-white">
                      <ScrollingName :name="p.name" />
                    </span>
                    <span class="text-[9px] font-bold" :class="game?.surveyReady?.[p.id] ? 'text-emerald-400' : 'text-purple-300/60'">
                      {{ game?.surveyReady?.[p.id] ? 'ГОТОВ' : 'Думает...' }}
                    </span>
                  </div>
                </div>
              </div>

              <!-- Host action button -->
              <div class="flex justify-center">
                <button
                  type="button"
                  class="btn-jackbox btn-yellow px-8 py-3 text-lg sm:text-xl shadow-[0_0_30px_rgba(250,204,21,0.4)] disabled:opacity-60 disabled:cursor-wait"
                  :disabled="surveyFinishing"
                  @click="finishSurveyAndShowResults"
                >
                  {{ surveyFinishing ? '🎙 Подводим итоги...' : 'Показать победителей 🏆' }}
                </button>
              </div>
            </div>

            <!-- PLAYER VIEW: Interactive Survey Card on Smartphone -->
            <div v-else class="w-full max-w-md px-2 py-4">
              <ResearchSurveyCard
                :is-ready="isCurrentPlayerSurveyReady"
                @submit="onPlayerSurveySubmit"
                @cta-click="onPlayerCtaClick"
              />
            </div>

          </div>
        </Transition>

        <!-- VIEW: GAME OVER (Final Jackbox Scores & Breakout Winner Celebration) -->
        <Transition name="fade">
          <div v-if="currentScene === 'game_over'" class="w-full">
            <div v-if="isHostMode" class="w-full">
              <JackboxScoreBoard
                :players="game?.players || []"
                :title="'scores'"
                :subtitle="'ФИНАЛ'"
                :room-code="game?.roomCode"
                :is-final="true"
                :auto-breakout="true"
                :is-host="true"
                :muted="isMuted"
                @menu="returnToMenu"
              />
            </div>
            <div v-else class="mt-auto w-full max-w-[420px] mx-auto px-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <div class="player-info-sheet">
                <div class="w-16 h-16 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mb-3 shadow-[0_4px_20px_rgba(245,158,11,0.2)]">
                  <svg class="w-8 h-8 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
                  </svg>
                </div>
                <h2 class="player-info-title">
                  Игра завершена!
                </h2>
                <p class="player-info-sub">
                  Победитель объявляется на главном экране!
                </p>
                <div v-if="myPlacement" class="player-placement-card">
                  <div class="text-xs font-bold text-[#5b7390] mb-1">Ваш результат</div>
                  <div class="text-4xl font-black text-[#16385c] font-mono mb-1">#{{ myPlacement.rank }}</div>
                  <div class="text-base font-black text-emerald-600 font-mono">{{ myPlacement.score }} очков</div>
                </div>
                <button
                  type="button"
                  class="btn-jackbox btn-blue px-6 py-2.5 text-sm font-black w-full"
                  @click="returnToMenu"
                >
                  ← В главное меню
                </button>
              </div>
            </div>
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

.player-join-card {
  background: linear-gradient(180deg, rgba(59, 45, 107, 0.82) 0%, rgba(38, 26, 74, 0.88) 100%);
  backdrop-filter: blur(6px);
}

.home-desktop-landing-wash {
  background: linear-gradient(
    180deg,
    rgba(185, 212, 234, 0.18) 0%,
    rgba(246, 249, 252, 0.08) 45%,
    rgba(22, 56, 92, 0.06) 100%
  );
}

.home-landing-shell {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  margin-top: auto;
  padding: 0 4px max(0.5rem, env(safe-area-inset-bottom));
}

.home-about-card {
  width: 100%;
  max-width: 400px;
  margin-top: 0.75rem;
  padding: 18px 18px 16px;
  border-radius: 24px;
  color: #16385c;
  background: rgba(246, 249, 252, 0.62);
  border: 1px solid rgba(255, 255, 255, 0.72);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  box-shadow: 0 10px 32px rgba(22, 56, 92, 0.1);
}

.home-about-title {
  margin: 0 0 12px;
  font-family: 'Caveat', 'Segoe Script', cursive;
  font-size: 1.65rem;
  line-height: 1.2;
  font-weight: 700;
  letter-spacing: 0.01em;
  color: #2f6fd0;
}

.home-about-lead {
  margin: 0 0 10px;
  font-size: 14px;
  line-height: 1.48;
  font-weight: 600;
  color: #3d5673;
}

.home-about-lead:last-of-type {
  margin-bottom: 12px;
}

.home-about-tagline {
  margin: 0 0 16px;
  font-size: 14px;
  line-height: 1.4;
  font-weight: 800;
  color: #16385c;
}

.home-about-privacy {
  padding-top: 14px;
  border-top: 1px solid rgba(22, 56, 92, 0.1);
}

.home-about-privacy-icon {
  display: block;
  margin-bottom: 8px;
  color: #007aff;
}

.home-about-privacy-text {
  margin: 0 0 10px;
  font-size: 12px;
  line-height: 1.45;
  font-weight: 500;
  color: #6b7280;
}

@media (min-width: 1024px) {
  .home-landing-shell {
    padding-bottom: max(1.25rem, env(safe-area-inset-bottom));
  }

  .home-landing {
    width: min(400px, 100%);
    max-width: 400px;
    margin-inline: auto;
  }

  .home-about-card {
    position: absolute;
    left: calc(50% + 220px);
    bottom: max(1.25rem, env(safe-area-inset-bottom));
    width: 320px;
    max-width: 320px;
    margin: 0;
    padding: 20px 20px 18px;
  }

  .home-about-title {
    font-size: 1.85rem;
  }
}

@media (min-width: 1024px) and (max-width: 1180px) {
  .home-about-card {
    position: static;
    width: 100%;
    max-width: 400px;
    margin-top: 0.75rem;
  }
}

.home-sheet-stack {
  position: relative;
  display: flex;
  flex-direction: column;
}

.home-reconnect-wrap {
  position: relative;
  z-index: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.home-reconnect-tab {
  position: relative;
  z-index: 0;
  align-self: center;
  width: calc(100% - 28px);
  margin: 0 14px -14px;
  padding: 11px 16px 26px;
  border: 0;
  border-radius: 20px 20px 0 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: rgba(246, 249, 252, 0.55);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: #16385c;
  box-shadow: 0 -4px 18px rgba(22, 56, 92, 0.08);
  cursor: pointer;
  transition: background 0.15s ease, transform 0.15s ease;
}

.home-reconnect-dismiss {
  position: absolute;
  top: 8px;
  right: 22px;
  z-index: 1;
  border: 0;
  background: transparent;
  color: rgba(22, 56, 92, 0.55);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
  padding: 2px 4px;
}

.home-reconnect-dismiss:disabled {
  opacity: 0.5;
  cursor: wait;
}

.home-reconnect-error {
  position: relative;
  z-index: 1;
  margin: -6px 18px 8px;
  padding: 0;
  color: #b45309;
  font-size: 12px;
  font-weight: 700;
  text-align: center;
  line-height: 1.3;
}

.home-reconnect-tab:hover:not(:disabled) {
  background: rgba(246, 249, 252, 0.72);
}

.home-reconnect-tab:active:not(:disabled) {
  transform: translateY(1px);
}

.home-reconnect-tab:disabled {
  opacity: 0.7;
  cursor: wait;
}

.home-reconnect-tab-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #10b981;
  box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.2);
  flex: none;
}

.home-reconnect-tab-label {
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.02em;
  color: #059669;
}

.home-reconnect-tab-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.14em;
  color: #5b7390;
  padding: 2px 8px;
  border-radius: 8px;
  background: rgba(22, 56, 92, 0.06);
}

.home-logo-wrap {
  width: min(98vw, 900px);
  margin-bottom: 0.25rem;
}

.home-logo-img {
  width: min(98vw, 620px);
  max-height: min(46vh, 320px);
  height: auto;
  filter: drop-shadow(0 10px 28px rgba(22, 56, 92, 0.22));
}

@media (min-width: 768px) {
  .home-logo-img {
    width: min(88vw, 780px);
    max-height: min(40vh, 360px);
  }

  .home-landing {
    margin-top: clamp(0.5rem, 2vh, 1.5rem);
  }
}

@media (min-width: 1024px) {
  .home-logo-img {
    width: min(78vw, 880px);
    max-height: min(36vh, 400px);
  }
}

.home-sheet {
  position: relative;
  z-index: 1;
  background: rgba(246, 249, 252, 0.94);
  backdrop-filter: blur(18px);
  border-radius: 28px;
  padding: 22px 18px 14px;
  color: #16385c;
  box-shadow: 0 10px 32px rgba(22, 56, 92, 0.1);
}

.player-info-sheet {
  background: rgba(246, 249, 252, 0.96);
  backdrop-filter: blur(18px);
  border-radius: 28px;
  padding: 22px 20px 18px;
  color: #16385c;
  box-shadow: 0 12px 35px rgba(22, 56, 92, 0.16);
  border: 1.5px solid rgba(255, 255, 255, 0.75);
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.player-info-title {
  font-size: 22px;
  font-weight: 900;
  color: #16385c;
  margin: 0 0 6px;
  line-height: 1.18;
}

.player-info-sub {
  font-size: 14px;
  font-weight: 600;
  color: #5b7390;
  margin: 0 0 16px;
  line-height: 1.35;
}

.player-placement-card {
  background: #ffffff;
  border-radius: 20px;
  border: 1px solid rgba(22, 56, 92, 0.08);
  box-shadow: 0 4px 14px rgba(22, 56, 92, 0.05);
  padding: 14px 18px;
  width: 100%;
  margin-bottom: 14px;
}

.player-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 14px;
  background: rgba(22, 56, 92, 0.06);
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  color: #16385c;
}

.home-title {
  margin: 4px 0 18px;
  font-size: 28px;
  line-height: 1.12;
  font-weight: 800;
  letter-spacing: -0.03em;
  color: #16385c;
}

.home-field {
  display: flex;
  align-items: center;
  gap: 10px;
  background: #fff;
  border-radius: 18px;
  padding: 0 16px;
  margin-bottom: 10px;
  min-height: 52px;
  box-shadow: 0 1px 0 rgba(22, 56, 92, 0.04);
}

.home-field-icon {
  flex: none;
  color: #5b7390;
}

.home-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: #16385c;
  font-size: 16px;
  font-weight: 600;
  padding: 14px 0;
}

.home-input::placeholder {
  color: #9aadc2;
  font-weight: 500;
  letter-spacing: 0;
  text-transform: none;
}

.home-input-room {
  letter-spacing: 0.28em;
  text-transform: uppercase;
}

.home-input-room::placeholder {
  letter-spacing: 0;
  text-transform: none;
}

.home-go {
  width: 100%;
  margin-top: 6px;
  border: none;
  border-radius: 22px;
  background: #e0509a;
  color: #fff;
  font-size: 16px;
  font-weight: 700;
  padding: 14px 16px;
}

.home-go:active {
  transform: scale(0.98);
}

.home-or {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 14px 4px;
  color: #8ea0b5;
  font-size: 14px;
  font-weight: 600;
}

.home-or::before,
.home-or::after {
  content: '';
  flex: 1;
  height: 1px;
  background: #d5e0ea;
}

.home-ghost {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 52px;
  border: none;
  border-radius: 18px;
  background: #fff;
  color: #16385c;
  font-size: 15px;
  font-weight: 700;
}

.home-note {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 10px;
  padding: 10px 12px 8px;
}

.home-note-copy {
  display: flex;
  align-items: center;
  gap: 10px;
  color: #7d92aa;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.25;
}

.home-note-copy svg {
  flex: none;
}

.home-note-birds {
  display: flex;
  align-items: center;
}

.home-note-avatar {
  width: 36px;
  height: 36px;
  flex: none;
  border-radius: 50%;
  border: 2px solid #fff;
  margin-left: -8px;
  background: #fff;
  overflow: hidden;
  box-shadow: 0 2px 6px rgba(22, 56, 92, 0.12);
}

.home-note-avatar:first-child {
  margin-left: 0;
}

.home-note-avatar :deep(canvas),
.home-note-avatar :deep(img) {
  display: block;
  width: 100% !important;
  height: 100% !important;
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

.host-float-name {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 2;
  padding: 3px 4px 4px;
  background: linear-gradient(to top, rgba(0, 0, 0, 0.88) 0%, rgba(0, 0, 0, 0.55) 70%, transparent 100%);
  color: #fff;
  font-size: 10px;
  font-weight: 900;
  line-height: 1.15;
  text-align: center;
  text-transform: uppercase;
  letter-spacing: 0.02em;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);
}

@media (min-width: 768px) {
  .host-float-name {
    font-size: 11px;
    padding: 4px 5px 5px;
  }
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
/* Results: right-edge standings without a card. A soft left→right shade keeps text readable
   over the busy background; rows get a micro text-shadow for the same reason. */
.results-edge-shade {
  position: fixed;
  top: 0;
  bottom: 0;
  right: 0;
  width: min(860px, 55vw);
  pointer-events: none;
  z-index: 0;
  background: linear-gradient(
    90deg,
    rgba(6, 2, 18, 0) 0%,
    rgba(6, 2, 18, 0.45) 24%,
    rgba(6, 2, 18, 0.78) 55%,
    rgba(6, 2, 18, 0.92) 82%,
    rgba(6, 2, 18, 0.98) 100%
  );
}

/* Ensure no unwanted browser vertical scrollbar tracks on results screen / host display */
body:has(.results-edge-list) {
  overflow-y: hidden !important;
}

.results-edge-row {
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9), 0 0 10px rgba(0, 0, 0, 0.55);
}

/* Points Badge pop-in and float-out (Jackbox style) */
.points-badge-enter-active {
  animation: pointsBadgePop 0.42s cubic-bezier(0.175, 0.885, 0.32, 1.35) both;
}
.points-badge-leave-active {
  transition: opacity 0.4s ease-out, transform 0.4s ease-out;
}
.points-badge-leave-to {
  opacity: 0;
  transform: translateY(-8px) scale(0.9);
}

@keyframes pointsBadgePop {
  0% {
    opacity: 0;
    transform: scale(0.2) translateY(6px);
  }
  60% {
    opacity: 1;
    transform: scale(1.3) translateY(-2px);
  }
  100% {
    opacity: 1;
    transform: scale(1) translateY(0);
  }
}

@keyframes percentBallPop {
  0% { opacity: 0; transform: scale(0.12); }
  65% { opacity: 1; transform: scale(1.22); }
  100% { opacity: 1; transform: scale(1); }
}
.percent-ball-pop {
  animation: percentBallPop 0.34s cubic-bezier(0.2, 0.85, 0.25, 1.25) both;
}

.no-scrollbar {
  scrollbar-width: none;
}
.no-scrollbar::-webkit-scrollbar {
  display: none;
}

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
  transition: opacity 0.2s ease-out;
}
.question-leave-active {
  transition: opacity 0.2s ease-in, transform 0.2s ease-in;
}
.question-enter-from {
  opacity: 0;
}
.question-leave-to {
  opacity: 0;
  transform: scale(0.96);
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

/* ===================================================
   CINEMATIC JACKBOX ROUND INTRO REVEAL
   =================================================== */

.cinematic-reveal-stage {
  background: radial-gradient(circle at 50% 45%, #2a1352 0%, #140728 55%, #07020e 100%);
  perspective: 1000px;
}

/* 1. Flash Overlay */
.cinematic-flash-overlay {
  position: absolute;
  inset: 0;
  z-index: 35;
  pointer-events: none;
  animation: cinematicFlash 0.75s cubic-bezier(0.1, 0.9, 0.2, 1) forwards;
}

@keyframes cinematicFlash {
  0% {
    opacity: 1;
    background: #ffffff;
  }
  25% {
    opacity: 0.9;
    background: radial-gradient(circle at 50% 50%, #ffffff 0%, var(--round-accent, #fbbf24) 60%, rgba(255,255,255,0.4) 100%);
  }
  60% {
    opacity: 0.35;
  }
  100% {
    opacity: 0;
    visibility: hidden;
  }
}

/* 2. Expanding Shockwave Ring */
.cinematic-shockwave {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 260px;
  height: 260px;
  margin-top: -130px;
  margin-left: -130px;
  border-radius: 50%;
  border: 8px solid var(--round-accent, #ec4899);
  box-shadow: 0 0 50px var(--round-glow, rgba(236, 72, 153, 0.8));
  pointer-events: none;
  z-index: 10;
  animation: shockwaveExpand 1.4s cubic-bezier(0.1, 0.8, 0.3, 1) 0.32s both;
}

@keyframes shockwaveExpand {
  0% {
    transform: scale(0.1);
    opacity: 1;
    border-width: 14px;
  }
  65% {
    opacity: 0.7;
    border-width: 5px;
  }
  100% {
    transform: scale(4.8);
    opacity: 0;
    border-width: 1px;
  }
}

/* 3. Jackbox Sunburst Rays */
.cinematic-sunburst {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 220vmax;
  height: 220vmax;
  transform: translate(-50%, -50%);
  background: repeating-conic-gradient(
    from 0deg,
    rgba(255, 255, 255, 0.04) 0deg 10deg,
    transparent 10deg 20deg
  );
  pointer-events: none;
  z-index: 5;
  animation: sunburstRotate 45s linear infinite;
}

@keyframes sunburstRotate {
  from { transform: translate(-50%, -50%) rotate(0deg); }
  to { transform: translate(-50%, -50%) rotate(360deg); }
}

/* 4. Ambient Sparkles / Confetti Particles */
.cinematic-particles {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 8;
  overflow: hidden;
}

.cinematic-particle {
  position: absolute;
  border-radius: 50%;
  animation: floatParticle 3.5s ease-in-out infinite alternate;
}

.particle-1  { width: 8px;  height: 8px;  top: 18%; left: 15%; background: #facc15; animation-delay: 0.1s; }
.particle-2  { width: 12px; height: 12px; top: 28%; right: 18%; background: #ec4899; animation-delay: 0.4s; }
.particle-3  { width: 6px;  height: 6px;  top: 65%; left: 12%; background: #38bdf8; animation-delay: 0.7s; }
.particle-4  { width: 10px; height: 10px; top: 72%; right: 14%; background: #4ade80; animation-delay: 0.2s; }
.particle-5  { width: 14px; height: 14px; top: 22%; left: 40%; background: #a855f7; animation-delay: 0.5s; opacity: 0.6; }
.particle-6  { width: 8px;  height: 8px;  top: 80%; left: 35%; background: #f43f5e; animation-delay: 0.9s; }
.particle-7  { width: 10px; height: 10px; top: 40%; left: 8%;  background: #fbbf24; animation-delay: 0.3s; }
.particle-8  { width: 12px; height: 12px; top: 45%; right: 8%; background: #06b6d4; animation-delay: 0.6s; }
.particle-9  { width: 6px;  height: 6px;  top: 85%; right: 30%; background: #e879f9; animation-delay: 0.8s; }
.particle-10 { width: 8px;  height: 8px;  top: 15%; right: 38%; background: #fb923c; animation-delay: 0.15s; }
.particle-11 { width: 10px; height: 10px; top: 55%; left: 22%; background: #34d399; animation-delay: 0.45s; }
.particle-12 { width: 7px;  height: 7px;  top: 35%; right: 25%; background: #f472b6; animation-delay: 0.75s; }
.particle-13 { width: 12px; height: 12px; top: 70%; left: 48%; background: #fef08a; animation-delay: 0.35s; }
.particle-14 { width: 6px;  height: 6px;  top: 25%; left: 28%; background: #67e8f9; animation-delay: 0.65s; }
.particle-15 { width: 9px;  height: 9px;  top: 60%; right: 22%; background: #c084fc; animation-delay: 0.25s; }
.particle-16 { width: 11px; height: 11px; top: 12%; left: 55%; background: #fdba74; animation-delay: 0.85s; }
.particle-17 { width: 7px;  height: 7px;  top: 48%; left: 38%; background: #86efac; animation-delay: 0.55s; }
.particle-18 { width: 10px; height: 10px; top: 78%; right: 42%; background: #f43f5e; animation-delay: 0.95s; }

@keyframes floatParticle {
  0% { transform: translateY(0) scale(0.8); opacity: 0.3; }
  50% { transform: translateY(-16px) scale(1.2); opacity: 0.9; }
  100% { transform: translateY(-30px) scale(0.9); opacity: 0.4; }
}

/* 5. Letterbox Bars */
.cinematic-letterbox-top {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  background: linear-gradient(180deg, rgba(0, 0, 0, 0.95) 0%, rgba(0, 0, 0, 0.75) 75%, transparent 100%);
  display: flex;
  justify-content: center;
  z-index: 30;
  animation: letterboxTopSlide 0.5s ease-out both;
}

.cinematic-letterbox-bottom {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  background: linear-gradient(0deg, rgba(0, 0, 0, 0.95) 0%, rgba(0, 0, 0, 0.8) 75%, transparent 100%);
  display: flex;
  justify-content: center;
  padding-bottom: max(0.5rem, env(safe-area-inset-bottom));
  padding-top: 1rem;
  z-index: 30;
  animation: letterboxBottomSlide 0.5s ease-out both;
}

@keyframes letterboxTopSlide {
  from { transform: translateY(-100%); opacity: 0; }
  to { transform: translateY(0); opacity: 1; }
}

@keyframes letterboxBottomSlide {
  from { transform: translateY(100%); opacity: 0; }
  to { transform: translateY(0); opacity: 1; }
}

/* Timer progress fill (4s countdown) */
.cinematic-timer-fill {
  background: linear-gradient(90deg, #ec4899 0%, #f59e0b 50%, #10b981 100%);
  box-shadow: 0 0 10px var(--round-glow, rgba(236, 72, 153, 0.8));
  animation: cinematicTimerProgress 4s linear forwards;
}

@keyframes cinematicTimerProgress {
  0% { width: 0%; }
  100% { width: 100%; }
}

/* 6. Stamp Slam Animation */
.cinematic-stamp-wrapper {
  animation: stampSlam 0.6s cubic-bezier(0.175, 0.885, 0.32, 1.35) 0.42s both;
}

.cinematic-round-stamp {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 8px 24px;
  background: linear-gradient(180deg, #3d1b6b 0%, #1d0937 100%);
  border: 3px solid var(--round-accent, #fbbf24);
  border-radius: 9999px;
  box-shadow:
    0 5px 0 var(--round-shadow, #78350f),
    0 10px 24px rgba(0, 0, 0, 0.6),
    0 0 20px var(--round-glow, rgba(251, 191, 36, 0.4));
  transform: rotate(-1.5deg);
}

.cinematic-stamp-text {
  font-size: 1rem;
  font-weight: 900;
  letter-spacing: 0.15em;
  color: #ffffff;
  text-transform: uppercase;
  text-shadow: 1px 1px 0 #000;
}

.cinematic-stamp-star {
  font-size: 0.85rem;
  margin: 0 6px;
  display: inline-block;
  vertical-align: middle;
}

.cinematic-stamp-sub {
  font-size: 0.7rem;
  font-weight: 800;
  letter-spacing: 0.2em;
  color: var(--round-accent, #fde047);
  text-transform: uppercase;
}

@keyframes stampSlam {
  0% {
    transform: translateY(-90px) scale(2.4) rotate(-10deg);
    opacity: 0;
    filter: blur(8px);
  }
  60% {
    transform: translateY(4px) scale(0.96) rotate(-1deg);
    opacity: 1;
    filter: blur(0);
  }
  100% {
    transform: translateY(0) scale(1) rotate(-1.5deg);
    opacity: 1;
  }
}

/* 7. Icon Punch Animation */
.cinematic-icon-box {
  animation: iconPunch 0.75s cubic-bezier(0.34, 1.56, 0.64, 1) 0.62s both;
}

.cinematic-icon-aura {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 140px;
  height: 140px;
  transform: translate(-50%, -50%);
  background: radial-gradient(circle, var(--round-glow, rgba(236, 72, 153, 0.6)) 0%, transparent 70%);
  border-radius: 50%;
  pointer-events: none;
  animation: pulseAura 2s ease-in-out infinite alternate;
}

@keyframes pulseAura {
  0% { transform: translate(-50%, -50%) scale(0.85); opacity: 0.6; }
  100% { transform: translate(-50%, -50%) scale(1.35); opacity: 1; }
}

@keyframes iconPunch {
  0% {
    transform: scale(3.6) rotate(-25deg);
    opacity: 0;
    filter: blur(14px);
  }
  65% {
    transform: scale(0.88) rotate(5deg);
    opacity: 1;
    filter: blur(0);
  }
  100% {
    transform: scale(1) rotate(0deg);
    opacity: 1;
  }
}

/* 8. Title Slam & 3D Typography */
.cinematic-title-wrapper {
  animation: titleDropSlam 0.7s cubic-bezier(0.175, 0.885, 0.32, 1.3) 0.82s both;
}

.cinematic-title {
  color: #ffffff;
  letter-spacing: 0.02em;
  text-shadow:
    0 2px 0 #ffffff,
    0 4px 0 var(--round-accent, #ec4899),
    0 8px 0 var(--round-shadow, #3b0764),
    0 12px 0 #120324,
    0 16px 30px rgba(0, 0, 0, 0.9),
    0 0 45px var(--round-glow, rgba(236, 72, 153, 0.7));
}

@keyframes titleDropSlam {
  0% {
    transform: scale(2.4) translateY(-50px);
    opacity: 0;
    filter: blur(12px);
  }
  60% {
    transform: scale(0.96) translateY(3px);
    opacity: 1;
    filter: blur(0);
  }
  100% {
    transform: scale(1) translateY(0);
    opacity: 1;
  }
}

/* 9. Chunky Jackbox Plaque */
.cinematic-plaque-wrapper {
  animation: plaqueSlideUp 0.65s cubic-bezier(0.175, 0.885, 0.32, 1.25) 1.05s both;
}

.cinematic-plaque {
  position: relative;
  background: linear-gradient(180deg, #3d2067 0%, #1e0d37 100%);
  border: 3px solid rgba(255, 255, 255, 0.22);
  border-top: 3px solid rgba(255, 255, 255, 0.45);
  border-radius: 24px;
  padding: 20px 24px;
  box-shadow:
    0 8px 0 #0d041a,
    0 16px 36px rgba(0, 0, 0, 0.6);
  overflow: hidden;
}

.cinematic-plaque-highlight {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 4px;
  background: linear-gradient(90deg, transparent, var(--round-accent, #ec4899), transparent);
}

.cinematic-pill-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: rgba(0, 0, 0, 0.35);
  border: 2px solid rgba(255, 255, 255, 0.15);
  padding: 6px 14px;
  border-radius: 9999px;
  box-shadow: inset 0 2px 4px rgba(0, 0, 0, 0.4);
}

@keyframes plaqueSlideUp {
  0% {
    transform: translateY(70px) scale(0.85);
    opacity: 0;
  }
  100% {
    transform: translateY(0) scale(1);
    opacity: 1;
  }
}

@media (min-width: 640px) {
  .cinematic-round-stamp {
    flex-direction: row;
    padding: 10px 28px;
    gap: 12px;
  }
  .cinematic-stamp-sub {
    border-left: 2px solid rgba(255, 255, 255, 0.2);
    padding-left: 12px;
  }
}

/* Presentation Stories Progress and Fact Transitions */
.slide-progress-fill {
  animation: slideFillAnim 5.0s linear forwards;
}

@keyframes slideFillAnim {
  0% { width: 0%; }
  100% { width: 100%; }
}

.fact-fade-enter-active {
  transition: all 0.35s cubic-bezier(0.175, 0.885, 0.32, 1.25);
}
.fact-fade-leave-active {
  transition: all 0.18s ease-in;
}
.fact-fade-enter-from {
  opacity: 0;
  transform: translateY(16px) scale(0.96);
}
.fact-fade-leave-to {
  opacity: 0;
  transform: translateY(-12px) scale(0.96);
}

.percentage-number {
  color: #fde047;
  -webkit-text-stroke: 4px #000;
  text-shadow: 
    0 4px 0 #000,
    0 8px 0 #000,
    0 12px 0 #120326,
    0 18px 30px rgba(0, 0, 0, 0.95);
  filter: drop-shadow(0 0 30px rgba(250, 204, 21, 0.4));
}

.percentage-shockwave {
  position: absolute;
  inset: -12px;
  border-radius: 32px;
  border: 4px solid rgba(52, 211, 153, 0.85);
  pointer-events: none;
  animation: shockwave-burst 0.9s cubic-bezier(0.1, 0.9, 0.2, 1) forwards;
}

.custom-scrollbar::-webkit-scrollbar {
  width: 5px;
}
.custom-scrollbar::-webkit-scrollbar-track {
  background: rgba(0, 0, 0, 0.2);
  border-radius: 4px;
}
.custom-scrollbar::-webkit-scrollbar-thumb {
  background: rgba(168, 85, 247, 0.4);
  border-radius: 4px;
}
.custom-scrollbar::-webkit-scrollbar-thumb:hover {
  background: rgba(168, 85, 247, 0.7);
}

@keyframes shockwave-burst {
  0% {
    transform: scale(0.95);
    opacity: 1;
    border-width: 6px;
  }
  100% {
    transform: scale(1.15);
    opacity: 0;
    border-width: 1px;
  }
}
</style>
