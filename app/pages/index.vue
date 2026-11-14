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
import HostStudioTransition from '~/components/game/HostStudioTransition.vue';
import HostOpeningReel from '~/components/game/HostOpeningReel.vue';
import HostTopicWheel from '~/components/game/HostTopicWheel.vue';
import HostQuestionBoard from '~/components/game/HostQuestionBoard.vue';
import ScrollingName from '~/components/player/ScrollingName.vue';
import { useVoiceHost } from '~/composables/useVoiceHost';
import { voicePoolAsync } from '~/utils/voiceCues';
import {
  synthTap,
  synthChime,
  synthError,
  synthCountBeep,
  synthTimerUrgent,
  synthTimeUpBuzzer,
  synthWhoosh,
  synthRelayClick,
  synthFanfare,
  synthCrtPowerOff,
  synthCrtGlitch,
  synthRadialStep,
  synthRadialLock,
  playSynthesizedSfx,
  preloadTypewriterKeys,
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
      href: 'https://fonts.googleapis.com/css2?family=Caveat:wght@600;700&family=Rubik:wght@600;700;800;900&display=swap',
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

// Audio state (declared early so scene helpers and watchers never hit TDZ before initialization)
const isMuted = ref(false);
const musicStarted = ref(false);
const currentTrack = ref<'lobby' | 'intense'>('lobby');
const lobbyMusic = ref<HTMLAudioElement | null>(null);
const intenseMusic = ref<HTMLAudioElement | null>(null);
const round1QuestionMusic = ref<HTMLAudioElement | null>(null);
// Background music levels (20% quieter than the original 0.4 / 0.5).
const MUSIC_VOLUME = { lobby: 0.32, intense: 0.4 } as const;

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
const categoryText = ref('');
const timerVisible = ref(false);
const topicWheelTarget = ref('Учёба');
const topicWheelFrozen = ref(false);
const topicWheelSpinKey = ref(0);
const wheelHoldsMusic = ref(false);

const TOPIC_WHEEL_SPIN_MS = 5300;
const TOPIC_WHEEL_HOLD_MS = 3800;
const TOPIC_WHEEL_FADE_MS = 1100;
const TOPIC_WHEEL_VOLUME = 0.56;

let topicWheelAudio: HTMLAudioElement | null = null;
let topicWheelFadeRaf: number | null = null;
let topicWheelTimers: number[] = [];
let topicWheelToken = 0;

const resolveQuestionTopicLabel = (g: GameState | null | undefined): string => {
  if (!g) return 'Учёба';
  if (g.currentRoundType === 'higher_lower') {
    return g.currentPair?.questionA?.category || g.currentPair?.questionB?.category || 'Сравнение';
  }
  if (g.currentRoundType === 'ordering') {
    const firstWithCat = g.questionTriplet?.questions?.find((q) => Boolean(q?.category))?.category;
    return firstWithCat || 'Сортировка';
  }
  return g.currentQuestion?.category || 'Вопрос';
};

const clearTopicWheelTimers = () => {
  for (const id of topicWheelTimers) {
    window.clearTimeout(id);
  }
  topicWheelTimers = [];
  if (topicWheelFadeRaf !== null) {
    cancelAnimationFrame(topicWheelFadeRaf);
    topicWheelFadeRaf = null;
  }
};

const silenceTopicWheelAudio = () => {
  if (topicWheelFadeRaf !== null) {
    cancelAnimationFrame(topicWheelFadeRaf);
    topicWheelFadeRaf = null;
  }
  if (topicWheelAudio) {
    try {
      topicWheelAudio.pause();
      topicWheelAudio.currentTime = 0;
    } catch {
      // ignore audio teardown errors
    }
    topicWheelAudio = null;
  }
};

const fadeTopicWheelAudio = (durationMs: number) => {
  if (topicWheelFadeRaf !== null) {
    cancelAnimationFrame(topicWheelFadeRaf);
    topicWheelFadeRaf = null;
  }
  const audio = topicWheelAudio;
  if (!audio) return;
  const startVolume = audio.volume;
  if (startVolume <= 0) return;
  const startAt = performance.now();
  const step = (now: number) => {
    if (topicWheelAudio !== audio) {
      topicWheelFadeRaf = null;
      return;
    }
    const p = Math.min(1, (now - startAt) / Math.max(1, durationMs));
    audio.volume = Math.max(0, startVolume * (1 - p));
    if (p < 1) {
      topicWheelFadeRaf = requestAnimationFrame(step);
    } else {
      topicWheelFadeRaf = null;
    }
  };
  topicWheelFadeRaf = requestAnimationFrame(step);
};

const stopTopicWheel = (resumeMusic = false) => {
  topicWheelToken += 1;
  clearTopicWheelTimers();
  silenceTopicWheelAudio();
  const hadHold = wheelHoldsMusic.value;
  wheelHoldsMusic.value = false;
  if (resumeMusic && hadHold && isHostMode.value && !isMuted.value && !reelHoldsMusic.value) {
    playTrack(currentTrack.value);
  }
};

const playQuestionIntro = (isCurrent: () => boolean) => new Promise<void>((resolve, reject) => {
  stopTopicWheel(false);
  const token = topicWheelToken;

  hasGuessed.value = false;
  timerVisible.value = false;
  guessPercentage.value = 50;
  higherLowerChoice.value = null;
  orderingItems.value = [0, 1, 2];
  confidenceCenter.value = 50;
  confidenceWindowSize.value = 20;

  const target = resolveQuestionTopicLabel(game.value);
  topicWheelTarget.value = target;
  topicWheelFrozen.value = false;
  topicWheelSpinKey.value += 1;
  categoryText.value = '';

  const fail = () => {
    if (token === topicWheelToken) {
      stopTopicWheel(false);
    }
    reject(new Error('stale'));
  };

  if (isHostMode.value) {
    wheelHoldsMusic.value = true;
    lobbyMusic.value?.pause();
    intenseMusic.value?.pause();

    if (!isMuted.value) {
      const audio = new Audio('/audio/music/topic-wheel.mp3');
      audio.volume = TOPIC_WHEEL_VOLUME;
      topicWheelAudio = audio;
      audio.play().catch(() => {});
    }
  }

  const schedule = (ms: number, fn: () => void) => {
    const id = window.setTimeout(() => {
      if (token !== topicWheelToken || !isCurrent()) {
        fail();
        return;
      }
      fn();
    }, ms);
    topicWheelTimers.push(id);
  };

  schedule(TOPIC_WHEEL_SPIN_MS, () => {
    categoryText.value = target;
  });

  const fadeStartMs = TOPIC_WHEEL_SPIN_MS + Math.max(0, TOPIC_WHEEL_HOLD_MS - TOPIC_WHEEL_FADE_MS);
  schedule(fadeStartMs, () => {
    fadeTopicWheelAudio(TOPIC_WHEEL_FADE_MS);
  });

  schedule(TOPIC_WHEEL_SPIN_MS + TOPIC_WHEEL_HOLD_MS, () => {
    stopTopicWheel(true);
    resolve();
  });
});

// ============ GAME INTRO GUIDE SYSTEM (3 PARTS) ============
const gameIntroPart = ref<0 | 1 | 2 | 3>(1);
const introAudioTime = ref(0);
let gameIntroActiveAudio: HTMLAudioElement | null = null;
let gameIntroResolve: (() => void) | null = null;
let storyBed: HTMLAudioElement | null = null;
let storyBedFade: number | null = null;

const STORY_CROWS = [
  '/images/intro/crow-far.png',
  '/images/intro/crow-campus.png',
  '/images/intro/crow-curious.png',
  '/images/intro/crow-button.png',
  '/images/intro/crow-sassy.png',
] as const;

const STORY_BEATS: { at: number; line: string; crow: 0 | 1 | 2 | 3 | 4 | 5 }[] = [
  { at: 0, line: 'Однажды', crow: 1 },
  { at: 1.7, line: 'в Вышке', crow: 1 },
  { at: 3.3, line: 'был совершенно обычный день', crow: 2 },
  { at: 7.2, line: 'Всё шло своим чередом', crow: 2 },
  { at: 14.8, line: 'Любопытная ворона', crow: 3 },
  { at: 17.4, line: 'Любопытная ворона', crow: 4 },
  { at: 20.1, line: 'Спойлер: кнопку нажала я.', crow: 5 },
  { at: 25.3, line: 'И тут…', crow: 5 },
  { at: 27.2, line: 'Давайте по порядку.', crow: 0 },
  { at: 29.9, line: 'Маленькая игра.', crow: 0 },
  { at: 32.9, line: 'Вы как раз вовремя.', crow: 0 },
];

const storyBeat = computed(() => {
  const t = introAudioTime.value;
  let beat = STORY_BEATS[0]!;
  for (const next of STORY_BEATS) {
    if (t >= next.at) beat = next;
  }
  return beat;
});

const storyCrowOk = ref<boolean[]>([false, false, false, false, false]);

function probeStoryCrows() {
  STORY_CROWS.forEach((src, index) => {
    const img = new Image();
    img.onload = () => {
      const next = storyCrowOk.value.slice();
      next[index] = true;
      storyCrowOk.value = next;
    };
    img.src = src;
  });
}

const storyCrowSrc = computed(() => {
  const crow = storyBeat.value.crow;
  if (crow < 1) return '';
  return storyCrowOk.value[crow - 1] ? STORY_CROWS[crow - 1] : '';
});

// PART 1 EXACT TIMED FACTS (1 FACT AT A TIME MATCHING NARRATOR TRANSCRIPTION)
const INTRO_PART1_FACTS = [
  {
    tag: 'АРХИВ',
    title: 'Факты про студентов Вышки',
    subtitle: 'Ближе к правде, чем остальные в комнате',
    stamp: 'ИГРА',
    icon: '🗂️',
    accentColor: '#fbbf24',
    glowColor: 'rgba(251, 191, 36, 0.6)',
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

const stopStoryBed = () => {
  if (storyBedFade) {
    window.clearInterval(storyBedFade);
    storyBedFade = null;
  }
  const bed = storyBed;
  storyBed = null;
  if (!bed) return;
  try {
    bed.pause();
    bed.currentTime = 0;
  } catch {}
  if (musicStarted.value && !isMuted.value) {
    playTrack(currentTrack.value);
  }
};

const startStoryBed = () => {
  stopStoryBed();
  if (!isHostMode.value || isMuted.value) return;
  lobbyMusic.value?.pause();
  intenseMusic.value?.pause();
  const bed = new Audio('/audio/music/intro-story-pluck.mp3');
  bed.loop = true;
  bed.volume = 0;
  storyBed = bed;
  const started = performance.now();
  storyBedFade = window.setInterval(() => {
    if (storyBed !== bed) return;
    const k = Math.min(1, (performance.now() - started) / 1600);
    bed.volume = 0.22 * k;
    if (k >= 1 && storyBedFade) {
      window.clearInterval(storyBedFade);
      storyBedFade = null;
    }
  }, 80);
  void bed.play().catch(() => {});
};

const stopGameIntroAudio = () => {
  if (gameIntroActiveAudio) {
    try {
      gameIntroActiveAudio.pause();
      gameIntroActiveAudio.currentTime = 0;
    } catch {}
    gameIntroActiveAudio = null;
  }
};

const OPENING_INTRO_SRC = '/video/game-intro.webm';
const OPENING_ENTER_SRC = '/video/round-enter.mp4';
const OPENING_LOOP_SRC = '/video/round-loop.mp4';
const OPENING_EXIT_SRC = '/video/round-exit.mp4';
const OPENING_INTRO_MS = 87700;
const OPENING_ENTER_MS = 5100;
const OPENING_LOOP_HOLD_MS = 48800;

type OpeningReelHandle = {
  playOnce: (src: string, phase: 'cutscene' | 'in' | 'out', isCurrent: () => boolean) => Promise<void>;
  beginLoop: (src: string) => Promise<void>;
  exitLoop: (src: string, isCurrent: () => boolean) => Promise<void>;
  stop: () => void;
  skip: () => void;
  fadeOutAndStop?: (durationMs?: number) => Promise<void>;
};

const openingReelRef = ref<OpeningReelHandle | null>(null);
const hostRoundOnReel = ref(false);
const reelHoldsMusic = ref(false);

const waitOpening = (ms: number, isCurrent: () => boolean) => new Promise<void>((resolve) => {
  let poll = 0;
  const timer = window.setTimeout(() => {
    window.clearInterval(poll);
    resolve();
  }, ms);
  poll = window.setInterval(() => {
    if (!isCurrent()) {
      window.clearTimeout(timer);
      window.clearInterval(poll);
      resolve();
    }
  }, 100);
});

const holdMusicForReel = () => {
  reelHoldsMusic.value = true;
  lobbyMusic.value?.pause();
  intenseMusic.value?.pause();
};

const releaseMusicForReel = () => {
  if (!reelHoldsMusic.value) return;
  reelHoldsMusic.value = false;
  if (musicStarted.value && !isMuted.value) playTrack(currentTrack.value);
};

const stopOpeningReel = (immediate = false) => {
  hostRoundOnReel.value = false;
  releaseMusicForReel();
  if (immediate) {
    openingReelRef.value?.stop();
  } else {
    void openingReelRef.value?.fadeOutAndStop?.(850);
  }
};

const skipGameIntro = () => {
  openingReelRef.value?.skip();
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
  stopStoryBed();
  stopGameIntroAudio();

  if (!isHostMode.value) {
    await waitOpening(OPENING_INTRO_MS + OPENING_ENTER_MS, isCurrent);
    return;
  }

  holdMusicForReel();
  await nextTick();
  try {
    const reel = openingReelRef.value;
    if (!reel) {
      releaseMusicForReel();
      return;
    }
    await reel.playOnce(OPENING_INTRO_SRC, 'cutscene', isCurrent);
    if (!isCurrent()) return;
    await reel.playOnce(OPENING_ENTER_SRC, 'in', isCurrent);
    if (!isCurrent()) return;
    hostRoundOnReel.value = true;
  } finally {
    if (!isCurrent()) stopOpeningReel();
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
  const onReel = hostRoundOnReel.value && roundIndex === 0;
  if (onReel) {
    await openingReelRef.value?.beginLoop(OPENING_LOOP_SRC);
  }
  const started = performance.now();
  // Await the file itself. Do not treat "flow cancelled" as "audio finished" —
  // that used to skip round 1's 37s explanation after the countdown line.
  if (isMuted.value && onReel) {
    await waitOpening(OPENING_LOOP_HOLD_MS, isCurrent);
  } else {
    const voicePromise = voiceHost.playRoundIntro(roundIndex);
    if (onReel) {
      // Speech explanation finishes at ~37.2s, while background music plays until 48.5s.
      // Wait for the speech to complete (~37.2s), then begin exitLoop immediately so the
      // background music continues playing uninterrupted while the clouds are exiting!
      const SPEECH_DONE_MS = 37200;
      await new Promise<void>((resolve) => {
        let checkTimer: number | null = null;
        const finish = () => {
          if (checkTimer !== null) window.clearInterval(checkTimer);
          resolve();
        };
        voicePromise.then(finish).catch(finish);
        checkTimer = window.setInterval(() => {
          if (!isCurrent()) {
            finish();
            return;
          }
          const audio = voiceHost.getActiveAudio?.();
          if (audio && audio.currentTime >= 37.2) {
            finish();
          } else if (performance.now() - started >= SPEECH_DONE_MS) {
            finish();
          }
        }, 100);
      });
    } else {
      await voicePromise;
    }
  }
  if (!isCurrent()) {
    if (onReel) stopOpeningReel(true);
    return;
  }
  if (onReel) {
    // Background music is STILL PLAYING from the voice track!
    // Trigger questions request and exit loop while the music continues!
    requestStartRoundQuestions();
    await openingReelRef.value?.exitLoop(OPENING_EXIT_SRC, isCurrent);
    if (!isCurrent()) {
      stopOpeningReel(true);
      return;
    }
    // As clouds dissolve into white and transition to next scene, smoothly fade out the bg track
    void voiceHost.fadeOutVoice?.(1000);
  }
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
    timerVisible.value = false;
    resetPlayerBgClip();
    if (previewActive.value && game.value) {
      const fullAnswers = { ...(game.value.answers || {}) };
      timer.value = game.value.timer || 18;
      if (!isHostMode.value) {
        timerVisible.value = true;
      }
      if (isHostMode.value) {
        void startHostQuestionStage();
      }
      startDebugQuestionTimer(fullAnswers);
      return;
    }
    if (isHostMode.value) {
      void startHostQuestionStage();
    }
  },
  onEnterResults: () => startResultsScene(),
});
const currentScene = flow.scene;

const canEnterQuestion = () => gameHasQuestion(game.value) || previewActive.value;

const { previewActive, tapLogo, unlock, toggle: toggleDebug, open: debugOpen } = useDebug();
let debugKeyHandler: ((e: KeyboardEvent) => void) | null = null;

const isPlayerScreen = computed(() => !isHostMode.value);
const isHostLobby = computed(() => isHostMode.value && game.value?.status === 'LOBBY');
const isPlayerLiveBg = computed(() =>
  isPlayerScreen.value
  && !!game.value
  && game.value.status !== 'LOBBY'
  && currentScene.value !== 'lobby',
);
const isQuestionLive = computed(() => (game.value?.questionReady ?? true) || previewActive.value);
const isPlayerSliderHud = computed(() =>
  isPlayerScreen.value
  && game.value?.currentRoundType === 'slider'
  && ((currentScene.value === 'question' && isQuestionLive.value) || currentScene.value === 'results')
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

const QUESTION_ENTER_VIDEO_SRC = '/video/question-enter.webm';
const QUESTION_LOOP_VIDEO_SRC = '/video/question-loop.webm';
const QUESTION_ENTER_FALLBACK_MS = 23000;
// Question video embedded audio reduced by 20% in-player (0.78 -> 0.62, 0.48 -> 0.38, 0.16 -> 0.13) without re-encoding.
const QUESTION_ENTER_VOLUME = 0.62;
const QUESTION_LOOP_VOLUME = 0.38;
const QUESTION_LOOP_DUCK_VOLUME = 0.13;
const ROUND1_QUESTION_MUSIC_SRC = '/audio/music/round1-question.mp3';
const ROUND1_QUESTION_MUSIC_VOLUME = 0.28;
const ROUND1_QUESTION_MUSIC_DUCK_VOLUME = 0.10;

type HostQuestionClip = 'off' | 'enter' | 'loop';
const hostQuestionClip = ref<HostQuestionClip>('off');
const questionStageReady = ref(false);
const questionHoldsMusic = ref(false);
const hostQuestionEnterVideo = ref<HTMLVideoElement | null>(null);
const hostQuestionLoopVideo = ref<HTMLVideoElement | null>(null);
const isHostQuestionBg = computed(() =>
  isHostMode.value
  && currentScene.value === 'question'
  && !!game.value
  && hostQuestionClip.value !== 'off',
);
const shouldPreloadQuestionVideos = computed(() =>
  isHostMode.value
  && !!game.value
  && !isHostLobby.value,
);

let questionStageToken = 0;
let questionEnterFallbackTimer: number | null = null;
let questionTimerRevealTimer: number | null = null;

const isRound1Question = (g: GameState | null | undefined) =>
  !!g && (g.currentRound === 0 || g.currentRoundType === 'slider');

const ensureRound1QuestionMusic = () => {
  if (typeof Audio === 'undefined') return null;
  if (!round1QuestionMusic.value) {
    const audio = new Audio(ROUND1_QUESTION_MUSIC_SRC);
    audio.loop = true;
    audio.preload = 'auto';
    audio.volume = ROUND1_QUESTION_MUSIC_VOLUME;
    round1QuestionMusic.value = audio;
  }
  return round1QuestionMusic.value;
};

const syncQuestionVideoVolumes = () => {
  const tvFrozen =
    hostTvPhase.value === 'freeze'
    || hostTvPhase.value === 'collapse'
    || hostTvPhase.value === 'black';
  const isUrgentFinal5 =
    !tvFrozen
    && timerVisible.value
    && timer.value > 0
    && timer.value <= 5
    && currentScene.value === 'question';

  const enterEl = hostQuestionEnterVideo.value;
  const loopEl = hostQuestionLoopVideo.value;
  if (enterEl) {
    enterEl.volume = QUESTION_ENTER_VOLUME;
    enterEl.muted = isMuted.value || tvFrozen || hostQuestionClip.value !== 'enter';
  }
  if (loopEl) {
    loopEl.volume = voiceHost.isPlaying.value
      ? QUESTION_LOOP_DUCK_VOLUME
      : isUrgentFinal5
        ? Math.min(QUESTION_LOOP_VOLUME, 0.14)
        : QUESTION_LOOP_VOLUME;
    loopEl.muted = isMuted.value || tvFrozen || hostQuestionClip.value !== 'loop';
  }
  const r1Music = round1QuestionMusic.value;
  if (r1Music) {
    r1Music.volume = voiceHost.isPlaying.value
      ? ROUND1_QUESTION_MUSIC_DUCK_VOLUME
      : isUrgentFinal5
        ? 0.14
        : ROUND1_QUESTION_MUSIC_VOLUME;
    const shouldMuteR1 =
      isMuted.value
      || tvFrozen
      || !isHostMode.value
      || !questionHoldsMusic.value
      || currentScene.value !== 'question'
      || !isRound1Question(game.value);
    r1Music.muted = shouldMuteR1;
    if (!shouldMuteR1 && r1Music.paused) {
      void r1Music.play().catch(() => {});
    }
  }
};

const clearQuestionStageTimers = () => {
  if (questionEnterFallbackTimer !== null) {
    window.clearTimeout(questionEnterFallbackTimer);
    questionEnterFallbackTimer = null;
  }
  if (questionTimerRevealTimer !== null) {
    window.clearTimeout(questionTimerRevealTimer);
    questionTimerRevealTimer = null;
  }
};

const stopHostQuestionVideos = (resumeMusic = false) => {
  questionStageToken += 1;
  clearQuestionStageTimers();
  questionStageReady.value = false;
  hostQuestionClip.value = 'off';
  const hadHold = questionHoldsMusic.value;
  questionHoldsMusic.value = false;
  try {
    if (round1QuestionMusic.value) {
      round1QuestionMusic.value.muted = true;
      round1QuestionMusic.value.pause();
      round1QuestionMusic.value.currentTime = 0;
    }
  } catch {}
  try {
    if (hostQuestionEnterVideo.value) {
      hostQuestionEnterVideo.value.muted = true;
      hostQuestionEnterVideo.value.pause();
    }
  } catch {}
  try {
    if (hostQuestionLoopVideo.value) {
      hostQuestionLoopVideo.value.muted = true;
      hostQuestionLoopVideo.value.pause();
    }
  } catch {}
  if (
    resumeMusic
    && hadHold
    && musicStarted.value
    && isHostMode.value
    && !isMuted.value
    && !reelHoldsMusic.value
    && !wheelHoldsMusic.value
  ) {
    playTrack(currentTrack.value);
  }
};

const activateHostQuestionLoop = async (
  token: number,
  options: { immediateTimer?: boolean; silent?: boolean } = {},
) => {
  if (token !== questionStageToken || !isHostMode.value || currentScene.value !== 'question') return;
  clearQuestionStageTimers();

  const loopEl = hostQuestionLoopVideo.value;
  const enterEl = hostQuestionEnterVideo.value;
  if (loopEl) {
    try {
      if (hostQuestionClip.value !== 'loop' && loopEl.readyState >= 1 && loopEl.currentTime > 0.08) {
        loopEl.currentTime = 0;
      }
      loopEl.volume = voiceHost.isPlaying.value ? QUESTION_LOOP_DUCK_VOLUME : QUESTION_LOOP_VOLUME;
      loopEl.muted = isMuted.value;
      await loopEl.play();
      await waitForVideoFrame(loopEl);
    } catch {
      // Autoplay or frame callback can fail; still reveal the loop video and question UI.
    }
  }
  if (token !== questionStageToken || !isHostMode.value || currentScene.value !== 'question') return;

  hostQuestionClip.value = 'loop';
  if (enterEl) {
    try {
      enterEl.muted = true;
      enterEl.pause();
    } catch {}
  }
  syncQuestionVideoVolumes();

  questionStageReady.value = true;
  preloadTimeOutSlam();

  if (!options.silent) {
    void voiceHost.playQuestionStart(game.value?.currentRoundType);
  }

  if (!previewActive.value && game.value?.roomCode) {
    socket.emit('question-live', game.value.roomCode);
  }

  if (options.immediateTimer) {
    timerVisible.value = true;
  } else {
    timerVisible.value = false;
    questionTimerRevealTimer = window.setTimeout(() => {
      if (token === questionStageToken && currentScene.value === 'question') {
        timerVisible.value = true;
      }
    }, 3000);
  }
};

const startHostQuestionStage = async (
  opts: { forceSkipIntro?: boolean; immediateTimer?: boolean; silent?: boolean } = {},
) => {
  stopHostQuestionVideos(false);
  const token = questionStageToken;
  timerVisible.value = false;

  if (!isHostMode.value) return;

  // Pause lobby/intense tracks; Round 1 plays its dedicated question track from the very start (including Q1 intro).
  questionHoldsMusic.value = true;
  preloadTypewriterKeys();
  lobbyMusic.value?.pause();
  intenseMusic.value?.pause();

  if (isRound1Question(game.value)) {
    const r1Music = ensureRound1QuestionMusic();
    if (r1Music) {
      try {
        r1Music.currentTime = 0;
        r1Music.volume = voiceHost.isPlaying.value
          ? ROUND1_QUESTION_MUSIC_DUCK_VOLUME
          : ROUND1_QUESTION_MUSIC_VOLUME;
        r1Music.muted = isMuted.value;
        if (!isMuted.value) {
          void r1Music.play().catch(() => {});
        }
      } catch {}
    }
  }

  const qIndex = game.value?.currentQuestionInRound ?? 0;
  const alreadyLive = !previewActive.value && game.value?.questionReady === true;
  const shouldPlayEnter = !opts.forceSkipIntro && !alreadyLive && qIndex === 0;

  if (!shouldPlayEnter) {
    await nextTick();
    if (token !== questionStageToken) return;
    await activateHostQuestionLoop(token, opts);
    return;
  }

  hostQuestionClip.value = 'enter';
  questionStageReady.value = false;
  await nextTick();
  if (token !== questionStageToken) return;

  const loopEl = hostQuestionLoopVideo.value;
  if (loopEl) {
    loopEl.muted = true;
    if (loopEl.readyState >= 1 && loopEl.currentTime > 0.08) {
      try { loopEl.currentTime = 0; } catch {}
    }
  }

  const enterEl = hostQuestionEnterVideo.value;
  if (!enterEl) {
    await activateHostQuestionLoop(token, opts);
    return;
  }

  questionEnterFallbackTimer = window.setTimeout(() => {
    void activateHostQuestionLoop(token, opts);
  }, QUESTION_ENTER_FALLBACK_MS);

  try {
    enterEl.currentTime = 0;
    enterEl.volume = QUESTION_ENTER_VOLUME;
    enterEl.muted = isMuted.value;
    await enterEl.play();
  } catch {
    void activateHostQuestionLoop(token, opts);
  }
};

const onHostQuestionEnterEnded = () => {
  if (hostQuestionClip.value !== 'enter' || currentScene.value !== 'question') return;
  void activateHostQuestionLoop(questionStageToken);
};

watch(
  [
    () => voiceHost.isPlaying.value,
    () => isMuted.value,
    hostQuestionClip,
    () => timerVisible.value && timer.value > 0 && timer.value <= 5,
  ],
  () => {
    if (hostQuestionClip.value !== 'off') {
      syncQuestionVideoVolumes();
    }
  },
);

watch(isQuestionLive, (live) => {
  if (live && !isHostMode.value && currentScene.value === 'question') {
    resetPlayerBgClip();
  }
});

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
const radialArcPercent = ref(0);
const percentNumberHomeEl = ref<HTMLElement | null>(null);
let percentDropRaf = 0;
let percentDropGen = 0;
let revealDropAudio: HTMLAudioElement | null = null;
const isPercentageSlammed = ref(false);
const bgGlitchOn = ref(false);
let bgGlitchTimer = 0;
const BG_TILE_COLS = 12;
const BG_TILE_ROWS = 7;
const bgTiles = Array.from({ length: BG_TILE_COLS * BG_TILE_ROWS }, (_, i) => {
  const c = i % BG_TILE_COLS;
  const r = Math.floor(i / BG_TILE_COLS);
  const n = (c * 5 + r * 3) % 11;
  const kind = n === 0 || n === 4 ? 'dim' : n === 2 || n === 7 ? 'shift' : 'seam';
  return {
    i,
    kind,
    style: {
      '--c': String(c),
      '--r': String(r),
      '--dx': c % 2 === 0 ? '92px' : '-74px',
      '--dy': r % 2 === 0 ? '-54px' : '68px',
      animationDelay: `${((c + r * 2) % 14) * 48}ms`,
    },
  };
});
const triggerBgGlitch = async () => {
  window.clearTimeout(bgGlitchTimer);
  bgGlitchOn.value = false;
  await nextTick();
  bgGlitchOn.value = true;
  bgGlitchTimer = window.setTimeout(() => {
    bgGlitchOn.value = false;
  }, 1500);
};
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
      rowGap: 'gap-2.5 sm:gap-3',
      columns: '2.2rem 3.25rem minmax(0,1fr) auto auto',
      rank: 'text-base sm:text-lg',
      avatar: 'w-12 h-12 sm:w-13 sm:h-13',
      avatarSize: 48,
      name: 'text-lg sm:text-xl',
      meta: 'text-[10px] sm:text-[11px]',
      answer: 'text-sm sm:text-base',
      score: 'text-2xl sm:text-3xl',
      showMeta: true,
    };
  }
  // When n > 6 (including 10, 16, 21, 32 players):
  // 10 players visible at a time with generous, crisp readability!
  return {
    rowGap: 'gap-1.5',
    columns: '1.85rem 2.75rem minmax(0,1fr) auto auto',
    rank: 'text-sm',
    avatar: 'w-9 h-9 sm:w-10 sm:h-10',
    avatarSize: 38,
    name: 'text-sm sm:text-base',
    meta: 'text-[10px]',
    answer: 'text-xs sm:text-sm',
    score: 'text-lg sm:text-xl',
    showMeta: true,
  };
});

// Legacy refs for compatibility (will remove later)
const showQuestion = computed(() =>
  currentScene.value === 'question'
  && (isHostMode.value ? questionStageReady.value : isQuestionLive.value),
);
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

// Audio helpers (refs declared at top of setup state)

const initAudio = () => {
  if (lobbyMusic.value) return; // Already initialized
  
  lobbyMusic.value = new Audio('/audio/music/Campus Spy Shuffle.mp3');
  intenseMusic.value = new Audio('/audio/music/Campus Cipher Sprint.mp3');
  ensureRound1QuestionMusic();
  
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
  if (reelHoldsMusic.value || wheelHoldsMusic.value || questionHoldsMusic.value) {
    lobbyMusic.value.pause();
    intenseMusic.value.pause();
    return;
  }
  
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
    paperUnrollAudio?.pause();
    storyBed?.pause();
    silenceTopicWheelAudio();
  }
  
  if (!lobbyMusic.value || !intenseMusic.value) return;
  
  if (isMuted.value) {
    lobbyMusic.value.pause();
    intenseMusic.value.pause();
  } else if (reelHoldsMusic.value || wheelHoldsMusic.value || questionHoldsMusic.value) {
    lobbyMusic.value.pause();
    intenseMusic.value.pause();
  } else {
    if (storyBed) {
      void storyBed.play().catch(() => {});
    } else if (currentTrack.value === 'lobby') {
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

let timeOutSlamAudio: HTMLAudioElement | null = null;

function preloadTimeOutSlam() {
  if (timeOutSlamAudio || typeof Audio === 'undefined') return;
  timeOutSlamAudio = new Audio('/audio/sfx/time-out-slam.wav');
  timeOutSlamAudio.preload = 'auto';
  timeOutSlamAudio.load();
}

let paperUnrollAudio: HTMLAudioElement | null = null;

function playPaperUnroll() {
  if (!isHostMode.value || isMuted.value) return;
  paperUnrollAudio?.pause();
  paperUnrollAudio = new Audio('/audio/sfx/paper-unroll.mp3');
  paperUnrollAudio.volume = 0.82;
  paperUnrollAudio.play().catch(() => {});
}

function playTimeOutSlam() {
  if (!isHostMode.value || isMuted.value) return;
  preloadTimeOutSlam();
  if (!timeOutSlamAudio) return;
  timeOutSlamAudio.currentTime = 0;
  timeOutSlamAudio.volume = 1;
  duckMusic(5600);
  void timeOutSlamAudio.play().catch(() => {});
}

type HostTvPhase = 'idle' | 'freeze' | 'collapse' | 'black' | 'on';
const hostTvPhase = ref<HostTvPhase>('idle');
let tvOffToken = 0;
let hostTvOffDone: Promise<void> | null = null;
let tvOffTimers: number[] = [];

// 3D Studio Surveillance Transition state (Jackbox style camera pull-back & screen switch)
const studioTransitionActive = ref(false);
const studioTransitionMode = ref<'question_to_results' | 'results_to_question'>('question_to_results');
let studioSwapCallback: (() => void) | null = null;
let studioIgniteCallback: (() => void) | null = null;

function clearTvOffTimers() {
  tvOffToken += 1;
  tvOffTimers.forEach((id) => window.clearTimeout(id));
  tvOffTimers = [];
  hostTvOffDone = null;
  hostTvPhase.value = 'idle';
}

function beginQuestionTimeOut(onBlack: () => void) {
  if (!isHostMode.value) {
    onBlack();
    return;
  }
  if (
    studioTransitionActive.value
    || hostTvPhase.value === 'freeze'
    || hostTvPhase.value === 'collapse'
    || hostTvPhase.value === 'black'
  ) {
    return;
  }

  clearTvOffTimers();
  const token = tvOffToken;
  hostTvPhase.value = 'freeze';
  timer.value = 0;
  if (game.value) {
    game.value = { ...game.value, timer: 0 };
  }

  // Freeze frame at 0: pause question media and music immediately, then punctuate with timeout buzzer/slam.
  try {
    if (hostQuestionEnterVideo.value) {
      hostQuestionEnterVideo.value.muted = true;
      hostQuestionEnterVideo.value.pause();
    }
    if (hostQuestionLoopVideo.value) {
      hostQuestionLoopVideo.value.muted = true;
      hostQuestionLoopVideo.value.pause();
    }
    if (round1QuestionMusic.value) {
      round1QuestionMusic.value.muted = true;
      round1QuestionMusic.value.pause();
      round1QuestionMusic.value.currentTime = 0;
    }
  } catch {}

  if (!isMuted.value) {
    synthTimeUpBuzzer(0.42);
  }
  playTimeOutSlam();

  let resolveDone!: () => void;
  hostTvOffDone = new Promise((resolve) => {
    resolveDone = resolve;
  });

  // 1) Hold exact frozen frame for 2.0s, then power-off TV like a CRT into pitch black.
  const FREEZE_MS = 2000;
  const COLLAPSE_MS = 680;
  const BLACK_HOLD_MS = 280;

  tvOffTimers.push(window.setTimeout(() => {
    if (token !== tvOffToken) return;
    hostTvPhase.value = 'collapse';
    if (!isMuted.value) {
      synthCrtPowerOff(0.46);
      synthCrtGlitch(0.24);
    }

    // 2) After 680ms CRT collapse -> hold brief pure black + fading phosphor dot
    tvOffTimers.push(window.setTimeout(() => {
      if (token !== tvOffToken) return;
      hostTvPhase.value = 'black';

      // 3) Immediately enter results scene and sweep CRT beam open
      tvOffTimers.push(window.setTimeout(() => {
        if (token !== tvOffToken) return;
        hostQuestionClip.value = 'off';
        questionStageReady.value = false;
        try {
          onBlack();
        } catch (err) {
          console.error('[time-out] failed to enter results', err);
        }
        hostTvPhase.value = 'on';

        tvOffTimers.push(window.setTimeout(() => {
          if (token !== tvOffToken) return;
          resolveDone();
        }, 120));

        tvOffTimers.push(window.setTimeout(() => {
          if (token !== tvOffToken) return;
          hostTvPhase.value = 'idle';
        }, 640));
      }, BLACK_HOLD_MS));
    }, COLLAPSE_MS));
  }, FREEZE_MS));
}

let resultsTearTween: gsap.core.Timeline | null = null;
const resultsScreenFalling = ref(false);

function startStudioNextQuestion(onSwap: () => void) {
  clearTvOffTimers();
  const token = tvOffToken;
  studioTransitionMode.value = 'results_to_question';
  studioTransitionActive.value = true;

  studioSwapCallback = () => {
    if (token !== tvOffToken) return;
    try {
      onSwap();
    } catch (err) {
      console.error('[next-question] failed to enter question', err);
    }
  };
}

function playResultsScreenFall(onLanded: () => void) {
  const tilt = document.querySelector('.results-screen-tilt');
  if (!tilt) {
    onLanded();
    return;
  }
  resultsScreenFalling.value = true;
  if (!isMuted.value) synthRelayClick(0.32);
  resultsTearTween?.kill();
  const drop = window.innerHeight * 1.28;
  resultsTearTween = gsap.timeline({
    onComplete: () => {
      resultsTearTween = null;
      onLanded();
    },
  });
  resultsTearTween
    .fromTo(
      tilt,
      { rotation: -2.4, x: 0, y: 0, transformOrigin: '50% 16%' },
      { rotation: -8, x: 22, y: -34, duration: 0.18, ease: 'power2.out' },
    )
    .to(tilt, {
      rotation: 16,
      x: -48,
      y: drop,
      duration: 0.88,
      ease: 'power3.in',
      onStart: () => {
        if (!isMuted.value) synthWhoosh(0.32);
      },
    });
}

function beginNextQuestionTransition(onSwap: () => void) {
  if (!isHostMode.value) {
    onSwap();
    return;
  }
  if (studioTransitionActive.value) {
    onSwap();
    return;
  }
  if (resultsTearTween) return;
  if (!document.querySelector('.results-screen-tilt')) {
    resultsScreenFalling.value = false;
    startStudioNextQuestion(onSwap);
    return;
  }
  playResultsScreenFall(() => startStudioNextQuestion(onSwap));
}

function onStudioTransitionSwapped() {
  if (studioSwapCallback) {
    const cb = studioSwapCallback;
    studioSwapCallback = null;
    cb();
  }
}

function onStudioTransitionIgnited() {
  if (studioIgniteCallback) {
    const cb = studioIgniteCallback;
    studioIgniteCallback = null;
    cb();
  }
}

function onStudioTransitionCompleted() {
  studioTransitionActive.value = false;
  resultsScreenFalling.value = false;
  hostTvPhase.value = 'idle';
  studioSwapCallback = null;
  studioIgniteCallback = null;
}

let playerJoinAudio: HTMLAudioElement | null = null;

function playPlayerJoinSting() {
  if (isMuted.value || (!isHostMode.value && !audioEnabledForPlayers)) return;
  if (!playerJoinAudio) playerJoinAudio = new Audio('/audio/sfx/player-join.mp3');
  playerJoinAudio.currentTime = 0;
  playerJoinAudio.volume = 0.9;
  duckMusic(6200);
  void playerJoinAudio.play().catch(() => {});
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
  radialArcPercent.value = 0;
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

  if (hostTvOffDone) {
    const pending = hostTvOffDone;
    hostTvOffDone = null;
    await pending;
  }
  if (!live()) return;

  nextTick(() => {
    if (!live()) return;
    resultsRevealReady.value = true;
  });

  // If the narrator is mid-sentence ("everyone's in!" / "time's up!"), let them finish first.
  await awaitVoiceIdle(live);
  if (!live()) return;

  duckMusic(45000);

  const roundType = game.value?.currentRoundType;
  const toPlayers = () => {
    resultsPhase.value = 'players';
    revealPlayersSequentially(game.value?.players.length || 0, live);
  };

  if (roundType === 'slider') {
    if (isHostMode.value) await voiceHost.playRevealSuspense();
    if (!live()) return;
    animatePercentage(game.value?.currentQuestion?.correctPercentage || 0);
    window.setTimeout(() => { if (live()) toPlayers(); }, 3900);
    return;
  }

  playSfx('suspense_buildup.mp3', 0.7);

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
let debugHoldSlide = false;
let debugQuestionPollTimer: ReturnType<typeof setInterval> | null = null;
let debugQuestionTickTimer: ReturnType<typeof setInterval> | null = null;
let debugQuestionTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
let debugQuestionTimerToken = 0;

const stopDebugQuestionTimer = () => {
  debugQuestionTimerToken += 1;
  if (debugQuestionPollTimer) {
    clearInterval(debugQuestionPollTimer);
    debugQuestionPollTimer = null;
  }
  if (debugQuestionTickTimer) {
    clearInterval(debugQuestionTickTimer);
    debugQuestionTickTimer = null;
  }
  if (debugQuestionTimeoutTimer) {
    clearTimeout(debugQuestionTimeoutTimer);
    debugQuestionTimeoutTimer = null;
  }
};

const startDebugQuestionTimer = (fullAnswers: GameState['answers']) => {
  stopDebugQuestionTimer();
  const token = debugQuestionTimerToken;
  if (!previewActive.value || currentScene.value !== 'question') return;

  const totalTimer = Math.max(1, timer.value || game.value?.timer || 18);
  const startTickLoop = () => {
    if (token !== debugQuestionTimerToken || !previewActive.value || currentScene.value !== 'question') {
      return;
    }
    const missingIds = (game.value?.players || [])
      .map(p => p.id)
      .filter(id => fullAnswers[id] !== undefined && game.value?.answers?.[id] === undefined);

    const midTriggerAt = Math.max(7, Math.floor(totalTimer * 0.6));
    const lateTriggerAt = Math.max(3, Math.floor(totalTimer * 0.3));

    debugQuestionTickTimer = setInterval(() => {
      if (token !== debugQuestionTimerToken || !previewActive.value || currentScene.value !== 'question') {
        stopDebugQuestionTimer();
        return;
      }
      if (
        hostTvPhase.value === 'freeze'
        || hostTvPhase.value === 'collapse'
        || hostTvPhase.value === 'black'
      ) {
        return;
      }

      const nextT = Math.max(0, timer.value - 1);
      timer.value = nextT;
      if (game.value) game.value.timer = nextT;

      // Trickle waiting mock players into ГОТОВ! during the countdown so the dock updates live.
      if (nextT === midTriggerAt && missingIds.length > 0 && game.value) {
        const half = Math.max(1, Math.ceil(missingIds.length / 2));
        const nextAns = { ...game.value.answers };
        for (let i = 0; i < half; i += 1) {
          const id = missingIds[i];
          if (id && fullAnswers[id] !== undefined) nextAns[id] = fullAnswers[id];
        }
        game.value = { ...game.value, answers: nextAns };
      } else if (nextT === lateTriggerAt && missingIds.length > 1 && game.value) {
        const nextAns = { ...game.value.answers };
        for (let i = 0; i < missingIds.length - 1; i += 1) {
          const id = missingIds[i];
          if (id && fullAnswers[id] !== undefined) nextAns[id] = fullAnswers[id];
        }
        game.value = { ...game.value, answers: nextAns };
      }

      if (isHostMode.value) {
        if (nextT === 5) {
          if (!voiceHost.isPlaying.value) void voiceHost.playTimerHurry();
          synthTimerUrgent(0.42, 5);
        } else if (nextT < 5 && nextT > 0) {
          synthTimerUrgent(0.44, nextT);
        } else if (nextT === 0) {
          if (!voiceHost.isPlaying.value) void voiceHost.playTimesUp();
        }
      }

      if (nextT <= 0) {
        stopDebugQuestionTimer();
        if (game.value) {
          percentTarget.value = game.value.currentQuestion?.correctPercentage || 53;
        }
        if (isHostMode.value) {
          beginQuestionTimeOut(() => {
            if (!previewActive.value) return;
            if (game.value) {
              game.value = { ...game.value, answers: { ...fullAnswers }, status: 'ROUND_RESULTS', timer: 60 };
            }
            currentScene.value = 'results';
            void startResultsScene();
          });
        } else {
          if (game.value) {
            game.value = { ...game.value, answers: { ...fullAnswers }, status: 'ROUND_RESULTS', timer: 60 };
          }
          currentScene.value = 'results';
        }
      }
    }, 1000);
  };

  if (timerVisible.value) {
    startTickLoop();
    return;
  }

  // Wait for the question entrance clip + 3s reveal delay before starting the countdown.
  debugQuestionPollTimer = setInterval(() => {
    if (token !== debugQuestionTimerToken || !previewActive.value || currentScene.value !== 'question') {
      stopDebugQuestionTimer();
      return;
    }
    if (timerVisible.value) {
      if (debugQuestionPollTimer) {
        clearInterval(debugQuestionPollTimer);
        debugQuestionPollTimer = null;
      }
      startTickLoop();
    }
  }, 120);
};

const applyDebugScene = (scene: DebugScene, opts?: ApplySceneOptions) => {
  const roundType = opts?.roundType ?? 'slider';
  const play = opts?.play ?? false;
  debugHoldSlide = false;
  flow.cancel();
  stopDebugQuestionTimer();
  voiceHost.stopVoice();
  stopHostVoice();
  stopOpeningReel(true);
  stopTopicWheel(false);
  stopHostQuestionVideos();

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
  clearTvOffTimers();
  showAvatarSelect.value = false;
  const mock = createMockGame(roundType, opts?.playerCount ?? 4);
  currentPlayerId.value = isHostMode.value ? 'host-debug' : 'p3';

  const freezeQuestionIntro = () => {
    stopTopicWheel(false);
    mock.status = 'PLAYING';
    game.value = mock;
    topicWheelTarget.value = resolveQuestionTopicLabel(mock);
    topicWheelFrozen.value = true;
    topicWheelSpinKey.value += 1;
    categoryText.value = topicWheelTarget.value;
    currentScene.value = 'question_intro';
  };

  const freezeQuestion = () => {
    stopHostQuestionVideos();
    mock.status = 'PLAYING';
    mock.questionReady = true;
    if (isHostMode.value) {
      mock.players.forEach((p, idx) => {
        if (idx % 2 === 0) delete mock.answers[p.id];
      });
    } else {
      delete mock.answers[currentPlayerId.value];
    }
    game.value = mock;
    currentScene.value = 'question';
    timer.value = mock.timer;
    hasGuessed.value = false;
    guessPercentage.value = 50;
    higherLowerChoice.value = null;
    orderingItems.value = [0, 1, 2];
    if (isHostMode.value) {
      void startHostQuestionStage({ forceSkipIntro: true, immediateTimer: true, silent: true });
    } else {
      timerVisible.value = true;
      resetPlayerBgClip();
    }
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
    stopRevealDropAudio();
    percentDropGen += 1;
    if (percentDropRaf) cancelAnimationFrame(percentDropRaf);
    resultsPhase.value = 'players';
    revealedPlayerIndex.value = mock.players.length - 1;
    revealedPercentage.value = mock.currentQuestion?.correctPercentage || 53;
    percentTarget.value = revealedPercentage.value;
    percentDrop.value = 1;
    radialArcPercent.value = revealedPercentage.value;
    isPercentageSlammed.value = true;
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
      if (play) {
        // Same chain as a real start: cutscene, fly into the clouds, rules, fly back, then 3-2-1.
        void flow.playSequence('openRound', canEnterQuestion);
      } else {
        currentScene.value = 'game_intro';
        gameIntroPart.value = 1;
      }
      break;
    case 'round1_rules': {
      const round1Mock = createMockGame('slider', opts?.playerCount ?? 4);
      round1Mock.status = 'ROUND_INTRO';
      game.value = round1Mock;
      debugHoldSlide = !play;
      hostRoundOnReel.value = true;
      currentScene.value = 'round_intro';
      if (play) {
        holdMusicForReel();
        startRoundSlideCycle();
      } else {
        stopRoundSlideCycle();
        currentRoundSlide.value = 0;
      }
      void nextTick().then(async () => {
        if (!previewActive.value || !hostRoundOnReel.value) return;
        await openingReelRef.value?.beginLoop(OPENING_LOOP_SRC);
        if (!previewActive.value || !hostRoundOnReel.value) return;
        if (play && !isMuted.value) {
          await playRoundIntro(() => previewActive.value && currentScene.value === 'round_intro');
          if (previewActive.value && currentScene.value === 'round_intro') {
            currentScene.value = 'question_intro';
          }
        }
      });
      break;
    }
    case 'countdown':
      mock.status = 'ROUND_INTRO';
      game.value = mock;
      currentScene.value = 'round_intro';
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
        topicWheelFrozen.value = false;
        mock.status = 'PLAYING';
        game.value = mock;
        void flow.playSequence('nextQuestion', canEnterQuestion);
      } else {
        freezeQuestionIntro();
      }
      break;
    case 'question':
      if (play) {
        stopHostQuestionVideos();
        const fullAnswers = { ...mock.answers };
        mock.status = 'PLAYING';
        mock.questionReady = true;
        if (isHostMode.value) {
          mock.players.forEach((p, idx) => {
            if (idx % 2 === 0) delete mock.answers[p.id];
          });
        } else {
          delete mock.answers[currentPlayerId.value];
        }
        game.value = mock;
        currentScene.value = 'question';
        timer.value = mock.timer;
        hasGuessed.value = false;
        guessPercentage.value = 50;
        higherLowerChoice.value = null;
        orderingItems.value = [0, 1, 2];
        if (isHostMode.value) {
          void startHostQuestionStage();
        } else {
          timerVisible.value = true;
          resetPlayerBgClip();
        }
        startDebugQuestionTimer(fullAnswers);
      } else {
        freezeQuestion();
      }
      break;
    case 'timeout_transition': {
      const fullAnswers = { ...mock.answers };
      freezeQuestion();
      percentTarget.value = mock.currentQuestion?.correctPercentage || 53;
      window.setTimeout(() => {
        beginQuestionTimeOut(() => {
          mock.status = 'ROUND_RESULTS';
          mock.answers = { ...fullAnswers };
          game.value = { ...mock };
          if (play) {
            void startResultsScene();
          } else {
            freezeResults();
          }
        });
      }, 500);
      break;
    }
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
  debugHoldSlide = false;
  clearTvOffTimers();
  stopDebugQuestionTimer();
  voiceHost.stopVoice();
  stopHostVoice();
  stopOpeningReel(true);
  stopTopicWheel(false);
  stopHostQuestionVideos();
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
  visualType: 'survey' | 'device' | 'slider' | 'counter' | 'scoring' | 'ab' | 'duel' | 'order' | 'crown';
}

const ROUND_FACTS: RoundIntroFact[][] = [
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

// Exact beat timestamps (ms from round_intro start) synced to the 48.56s Round 1 narrator + BG music track:
// 0–8.8s title, 8.8–16.4s survey, 16.4–30.2s device, 30.2–38.6s slider, 38.6–48.6s scoring.
const ROUND1_REEL_CUES_MS = [16400, 30200, 38600] as const;

const currentRoundSlide = ref(0);
let roundSlideTimer: number | null = null;
let roundSlideDelayTimer: number | null = null;
let roundSlideCueTimers: number[] = [];

const currentRoundFactsList = computed(() => {
  const roundIdx = game.value?.currentRound ?? 0;
  return ROUND_FACTS[roundIdx] ?? ROUND_FACTS[0];
});

const activeFact = computed(() => {
  const list = currentRoundFactsList.value;
  return list[currentRoundSlide.value % list.length] ?? list[0];
});

const stopRoundSlideCycle = () => {
  if (roundSlideDelayTimer !== null) {
    window.clearTimeout(roundSlideDelayTimer);
    roundSlideDelayTimer = null;
  }
  if (roundSlideTimer !== null) {
    clearInterval(roundSlideTimer);
    roundSlideTimer = null;
  }
  if (roundSlideCueTimers.length > 0) {
    roundSlideCueTimers.forEach((id) => window.clearTimeout(id));
    roundSlideCueTimers = [];
  }
};

const resetRoundSlideTimer = () => {
  stopRoundSlideCycle();
  roundSlideTimer = window.setInterval(() => {
    const list = currentRoundFactsList.value;
    currentRoundSlide.value = (currentRoundSlide.value + 1) % list.length;
  }, 5800);
};

const startRoundSlideCycle = () => {
  stopRoundSlideCycle();
  currentRoundSlide.value = 0;
  if (hostRoundOnReel.value && (game.value?.currentRound ?? 0) === 0) {
    const maxIdx = Math.max(0, currentRoundFactsList.value.length - 1);
    ROUND1_REEL_CUES_MS.forEach((atMs, offset) => {
      const targetIdx = Math.min(maxIdx, offset + 1);
      const timerId = window.setTimeout(() => {
        currentRoundSlide.value = targetIdx;
      }, atMs);
      roundSlideCueTimers.push(timerId);
    });
    return;
  }
  resetRoundSlideTimer();
};

const selectRoundSlide = (idx: number) => {
  const list = currentRoundFactsList.value;
  currentRoundSlide.value = idx % list.length;
  if (roundSlideCueTimers.length > 0) {
    stopRoundSlideCycle();
    return;
  }
  if (roundSlideTimer !== null || roundSlideDelayTimer !== null) resetRoundSlideTimer();
};

const prevRoundSlide = () => {
  const list = currentRoundFactsList.value;
  selectRoundSlide((currentRoundSlide.value - 1 + list.length) % list.length);
};

const nextRoundSlide = () => {
  const list = currentRoundFactsList.value;
  selectRoundSlide((currentRoundSlide.value + 1) % list.length);
};

watch(
  () => currentScene.value === 'results' && (isPercentageSlammed.value || percentDrop.value >= 1),
  (on) => {
    if (on) triggerBgGlitch();
  },
);

watch(currentScene, (newScene) => {
  if (newScene !== 'results') {
    stopRevealDropAudio();
    if (!studioTransitionActive.value) {
      resultsTearTween?.kill();
      resultsTearTween = null;
      resultsScreenFalling.value = false;
    }
  } else if (!resultsTearTween) {
    resultsScreenFalling.value = false;
  }
  if (newScene === 'round_intro') {
    if (!hostRoundOnReel.value) {
      duckMusic(4000);
      playSfx('game_start.mp3', 0.85);
    }
    if (!debugHoldSlide) {
      startRoundSlideCycle();
    }
  } else {
    stopRoundSlideCycle();
    if (hostRoundOnReel.value && newScene !== 'game_intro') {
      stopOpeningReel();
    }
  }

  if (newScene === 'survey' && isHostMode.value) {
    voiceHost.playSurveyIntro();
  }

  if (newScene === 'question' && !isHostMode.value) {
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
    if (typeof route.query.scene === 'string') {
      nextTick(() => {
        setDebugHostView(route.query.host !== '0');
        applyDebugScene(route.query.scene as DebugScene, { isHost: route.query.host !== '0' });
        if (route.query.menu === '0') {
          debugOpen.value = false;
        }
      });
    }
  }

  if (import.meta.dev) {
    (window as Window & {
      __previewTimeOut?: () => void;
      __previewNextQuestion?: () => void;
    }).__previewTimeOut = () => {
      stopDebugQuestionTimer();
      previewActive.value = true;
      isHostMode.value = true;
      if (!game.value || !game.value.players?.length) {
        game.value = createMockGame('slider', 4);
      }
      currentScene.value = 'question';
      void startHostQuestionStage({ forceSkipIntro: true, immediateTimer: true, silent: true });
      percentTarget.value = game.value.currentQuestion?.correctPercentage || 53;
      beginQuestionTimeOut(() => {
        if (game.value) {
          game.value = { ...game.value, status: 'ROUND_RESULTS', timer: 60 };
        }
        void startResultsScene();
      });
    };
    (window as Window & {
      __previewTimeOut?: () => void;
      __previewNextQuestion?: () => void;
    }).__previewNextQuestion = () => {
      previewActive.value = true;
      isHostMode.value = true;
      if (!game.value || !game.value.players?.length) {
        game.value = createMockGame('slider', 4);
      }
      beginNextQuestionTransition(() => {
        if (game.value) {
          game.value = {
            ...game.value,
            status: 'PLAYING',
            currentQuestionInRound: (game.value.currentQuestionInRound || 0) + 1,
            timer: 45,
          };
          currentScene.value = 'question_intro';
          void playQuestionIntro(() => currentScene.value === 'question_intro').then(() => {
            currentScene.value = 'question';
            void startHostQuestionStage();
          }).catch(() => {});
        }
      });
    };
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

    const questionTimedOut =
      isHostMode.value &&
      prev?.status === 'PLAYING' &&
      updatedGame.status === 'ROUND_RESULTS';
    if (questionTimedOut) {
      beginQuestionTimeOut(() => {
        if (previewActive.value) return;
        game.value = updatedGame;
        timer.value = updatedGame.timer;
        flow.applyServerPhase(prev, updatedGame, canEnterQuestion);
      });
      return;
    }

    const nextQuestionTransition =
      isHostMode.value &&
      (prev?.status === 'ROUND_RESULTS' || prev?.status === 'ROUND_LEADERBOARD') &&
      updatedGame.status === 'PLAYING';
    if (nextQuestionTransition) {
      beginNextQuestionTransition(() => {
        if (previewActive.value) return;
        game.value = updatedGame;
        timer.value = updatedGame.timer;
        flow.applyServerPhase(prev, updatedGame, canEnterQuestion);
      });
      return;
    }

    const oldPlayerCount = prev?.players.length || 0;
    const newPlayerCount = updatedGame.players.length;
    const oldAnswersCount = prev ? Object.keys(prev.answers).length : 0;

    if (newPlayerCount > oldPlayerCount && updatedGame.status === 'LOBBY') {
      playPlayerJoinSting();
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
    if (
      hostTvPhase.value === 'freeze'
      || hostTvPhase.value === 'collapse'
      || hostTvPhase.value === 'black'
    ) {
      return;
    }
    timer.value = t;
    if (game.value) game.value.timer = t;
    if (isHostMode.value && game.value?.status === 'PLAYING') {
      // Hurry / time's-up are fillers: never interrupt a line already in progress
      // (e.g. "everyone's in!" when the server shortens the timer to 3s).
      if (t === 5) {
        if (!voiceHost.isPlaying.value) void voiceHost.playTimerHurry();
        synthTimerUrgent(0.42, 5);
      } else if (t < 5 && t > 0) {
        synthTimerUrgent(0.44, t);
      } else if (t === 0) {
        if (!voiceHost.isPlaying.value) void voiceHost.playTimesUp();
        synthTimeUpBuzzer(0.36);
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

watch(currentScene, (next, prev) => {
  if (prev === 'question_intro' && next !== 'question_intro') {
    stopTopicWheel(false);
  }
  if (prev === 'question' && next !== 'question') {
    stopDebugQuestionTimer();
    stopHostQuestionVideos(next !== 'question_intro');
  }
});

// Cleanup socket listeners on unmount to prevent stacking when navigating between pages
onUnmounted(() => {
  clearTvOffTimers();
  studioTransitionActive.value = false;
  studioSwapCallback = null;
  studioIgniteCallback = null;
  stopDebugQuestionTimer();
  stopTopicWheel(false);
  stopHostQuestionVideos();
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
  const vaultCard = el.querySelector('.ss-hero-card, .results-vault-card') as HTMLElement | null;
  const otherCards = el.querySelectorAll('.results-drift-card, .ss-hl-card, .ss-order-row');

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
    // Smooth, snappy, punchy Survey Scramble scale-in (no awkward rotation)
    gsap.set(vaultCard, {
      transformOrigin: '50% 50%',
      willChange: 'transform, opacity, filter',
    });

    tl.fromTo(
      vaultCard,
      {
        y: 28,
        scale: 0.94,
        opacity: 0,
      },
      {
        keyframes: [
          { y: -5, scale: 1.018, opacity: 1, duration: 0.36, ease: 'power3.out' },
          { y: 0, scale: 1, duration: 0.16, ease: 'power1.out' },
        ],
      },
      0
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

/** Drum_roll,_intrigue hits its cymbal crash finale at ~3.10s; the radial diagram completes right on impact. */
const RADIAL_FILL_SEC = 3.1;
const RADIAL_RADIUS = 104;
const RADIAL_CIRCUMFERENCE = 2 * Math.PI * RADIAL_RADIUS;

const RADIAL_TICKS = Array.from({ length: 20 }, (_, idx) => {
  const angle = (idx / 20) * Math.PI * 2 - Math.PI / 2;
  const major = idx % 5 === 0;
  const r1 = major ? 123 : 126;
  const r2 = major ? 136 : 133;
  return {
    idx,
    major,
    x1: 140 + r1 * Math.cos(angle),
    y1: 140 + r1 * Math.sin(angle),
    x2: 140 + r2 * Math.cos(angle),
    y2: 140 + r2 * Math.sin(angle),
  };
});

const RADIAL_SPOKES = Array.from({ length: 10 }, (_, idx) => {
  const angle = (idx / 10) * Math.PI * 2 - Math.PI / 2;
  return {
    idx,
    x2: 140 + 100 * Math.cos(angle),
    y2: 140 + 100 * Math.sin(angle),
  };
});

const radialGeometry = computed(() => {
  const pct = Math.min(100, Math.max(0, radialArcPercent.value));
  const angleRad = (pct / 100) * Math.PI * 2 - Math.PI / 2;
  return {
    pct,
    circumference: RADIAL_CIRCUMFERENCE,
    dashOffset: RADIAL_CIRCUMFERENCE * (1 - pct / 100),
    tipX: 140 + RADIAL_RADIUS * Math.cos(angleRad),
    tipY: 140 + RADIAL_RADIUS * Math.sin(angleRad),
    needleX: 140 + 114 * Math.cos(angleRad),
    needleY: 140 + 114 * Math.sin(angleRad),
    wedgeDeg: pct * 3.6,
  };
});

const radialPlayerPins = computed(() => {
  const g = game.value;
  if (!g || g.currentRoundType !== 'slider') return [];
  const ranked = resultsRankedPlayers.value;
  const rawPins: {
    id: string;
    name: string;
    avatar?: Player['avatar'];
    guess: number;
    rankedIdx: number;
    angleDeg: number;
    leftPct: number;
    topPct: number;
    tier: 'perfect' | 'close' | 'miss';
  }[] = [];

  ranked.forEach((p, rankedIdx) => {
    const val = g.answers[p.id];
    if (typeof val !== 'number' || !Number.isFinite(val)) return;
    const guess = Math.min(100, Math.max(0, Math.round(val)));
    const diff = getScoreDiff(p.id);
    const tier: 'perfect' | 'close' | 'miss' =
      diff >= 1000 ? 'perfect' : diff >= 600 ? 'close' : 'miss';
    rawPins.push({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      guess,
      rankedIdx,
      angleDeg: (guess / 100) * 360 - 90,
      leftPct: 50,
      topPct: 50,
      tier,
    });
  });

  const byAngle = [...rawPins].sort((a, b) => a.guess - b.guess);
  const limited = byAngle.slice(0, 12);
  let lastGuess = -99;
  let staggerLayer = 0;
  limited.forEach((pin) => {
    if (Math.abs(pin.guess - lastGuess) < 9 || Math.abs(pin.guess - lastGuess - 100) < 9) {
      staggerLayer = (staggerLayer + 1) % 2;
    } else {
      staggerLayer = 0;
    }
    lastGuess = pin.guess;
    const radiusPct = staggerLayer === 0 ? 48.5 : 55.5;
    const rad = (pin.angleDeg * Math.PI) / 180;
    pin.leftPct = 50 + radiusPct * Math.cos(rad);
    pin.topPct = 50 + radiusPct * Math.sin(rad);
  });
  return limited;
});

const SS_CONFETTI = [
  { id: 1, left: '7%', top: '12%', size: '14px', rot: '18deg', delay: '0s' },
  { id: 2, left: '21%', top: '7%', size: '10px', rot: '-24deg', delay: '1.2s' },
  { id: 3, left: '48%', top: '5%', size: '13px', rot: '45deg', delay: '0.6s' },
  { id: 4, left: '54%', top: '14%', size: '9px', rot: '-12deg', delay: '1.8s' },
  { id: 5, left: '86%', top: '10%', size: '15px', rot: '32deg', delay: '0.4s' },
  { id: 6, left: '92%', top: '24%', size: '11px', rot: '-35deg', delay: '1.5s' },
  { id: 7, left: '12%', top: '84%', size: '12px', rot: '22deg', delay: '2.1s' },
  { id: 8, left: '60%', top: '88%', size: '10px', rot: '-15deg', delay: '0.9s' },
];

const surveyTrackPins = computed(() => {
  const g = game.value;
  if (!g || g.currentRoundType !== 'slider') return [];
  const ranked = resultsRankedPlayers.value;
  const rawPins: {
    id: string;
    name: string;
    avatar?: Player['avatar'];
    guess: number;
    rankedIdx: number;
    leftPct: number;
    tier: 'perfect' | 'close' | 'miss';
    staggerRow: number;
  }[] = [];

  ranked.forEach((p, rankedIdx) => {
    const val = g.answers?.[p.id];
    if (typeof val !== 'number' || !Number.isFinite(val)) return;
    const guess = Math.min(100, Math.max(0, Math.round(val)));
    const diff = getScoreDiff(p.id);
    const tier: 'perfect' | 'close' | 'miss' =
      diff >= 1000 ? 'perfect' : diff >= 600 ? 'close' : 'miss';
    // Constrain left position between 5% and 95%
    const leftPct = 5 + (guess / 100) * 90;
    rawPins.push({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      guess,
      rankedIdx,
      leftPct,
      tier,
      staggerRow: 0,
    });
  });

  const sorted = [...rawPins].sort((a, b) => a.guess - b.guess);
  let lastPos = -999;
  let currentRow = 0;
  sorted.forEach((pin, i) => {
    if (Math.abs(pin.guess - lastPos) < 12) {
      currentRow = (currentRow + 1) % 2;
      // If two guesses are very close horizontally (< 5%), gently spread them slightly
      if (Math.abs(pin.guess - lastPos) < 5 && i > 0) {
        pin.leftPct = Math.min(94, pin.leftPct + 2.4);
        sorted[i - 1].leftPct = Math.max(6, sorted[i - 1].leftPct - 2.4);
      }
    } else {
      currentRow = 0;
    }
    pin.staggerRow = currentRow;
    lastPos = pin.guess;
  });

  return sorted;
});

function stopRevealDropAudio() {
  if (!revealDropAudio) return;
  revealDropAudio.pause();
  revealDropAudio = null;
}

function playRevealDropAudio() {
  if (isMuted.value || !isHostMode.value) return;
  stopRevealDropAudio();
  const audio = new Audio('/audio/sfx/Drum_roll,_intrigue__%231-1768483551135.mp3');
  audio.preload = 'auto';
  audio.volume = 0.92;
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
  radialArcPercent.value = 0;
  revealedPercentage.value = 0;
  isPercentageSlammed.value = false;
  playRevealDropAudio();
  if (percentDropRaf) cancelAnimationFrame(percentDropRaf);
  const armed = performance.now();
  let lastTickStep = -1;

  const step = (now: number) => {
    if (gen !== percentDropGen) return;
    const audio = revealDropAudio;
    const live = Boolean(audio && audio.dataset.live === '1');
    const seconds = live
      ? audio!.currentTime
      : !audio
        ? (now - armed) / 1000
        : now - armed > 450
          ? (now - armed - 450) / 1000
          : 0;
    const t = Math.min(1, Math.max(0, seconds / RADIAL_FILL_SEC));
    const ease = 1 - Math.pow(1 - t, 1.75);
    percentDrop.value = t;
    radialArcPercent.value = ease * safe;
    revealedPercentage.value = Math.round(ease * safe);

    const tickStep = Math.floor(ease * 22);
    if (tickStep > lastTickStep && t > 0.02 && t < 0.985) {
      lastTickStep = tickStep;
      if (!isMuted.value && isHostMode.value) {
        synthRadialStep(ease, 0.11);
      }
    }

    if (t < 1) {
      percentDropRaf = requestAnimationFrame(step);
      return;
    }

    percentDrop.value = 1;
    radialArcPercent.value = safe;
    revealedPercentage.value = safe;
    isPercentageSlammed.value = true;
    if (!isMuted.value && isHostMode.value) {
      synthRadialLock(0.36);
    }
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
    const answer = game.value?.answers[playerId];
    if (answer === undefined || answer === null) return 'НЕТ ОТВЕТА';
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

const getAccuracyStampTone = (playerId: string) => {
  const answer = game.value?.answers[playerId];
  if (answer === undefined || answer === null) return 'is-none';
  const points = getScoreDiff(playerId);
  const roundType = game.value?.currentRoundType;
  if (roundType === 'higher_lower') return points > 0 ? 'is-great' : 'is-miss';
  if (roundType === 'ordering') {
    if (points >= 3000) return 'is-great';
    if (points >= 1000) return 'is-mid';
    return 'is-miss';
  }
  if (points >= 1000) return 'is-great';
  if (points >= 600) return 'is-good';
  if (points >= 200) return 'is-mid';
  return 'is-miss';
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
    if (!game.value) return '—';
    const answer = game.value.answers[playerId];
    if (answer === undefined || answer === null) return '—';
    
    switch (game.value.currentRoundType) {
        case 'slider':
            return typeof answer === 'number' && Number.isFinite(answer) ? `${answer}%` : '—';
        case 'higher_lower':
            return answer === 'A' || answer === 'B' ? answer : '—';
        case 'ordering': {
            const guess = answer as number[];
            const correct = game.value.questionTriplet?.correctOrder;
            if (!guess || !correct) return '—';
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
  <div
    class="min-h-screen text-white font-sans overflow-hidden relative"
    :class="[
      !game && !isHostMode ? 'bg-[#b9d4ea]' : 'bg-[#0a0515]',
      hostTvPhase === 'freeze' && !studioTransitionActive && 'is-frozen',
      hostTvPhase === 'collapse' && !studioTransitionActive && 'crt-picture-off',
    ]"
  >
    <Teleport to="body">
      <!-- Jackbox Espionage Studio 3D Monitor Transition -->
      <div v-if="resultsScreenFalling" class="results-tear-black" aria-hidden="true" />
      <HostOpeningReel
        v-if="isHostMode"
        ref="openingReelRef"
        :fact="activeFact"
        :slide-index="currentRoundSlide"
        :round-label="currentRoundTheme.numberLabel"
        :round-title="currentRoundInfo.name"
        :muted="isMuted"
      />
      <HostTopicWheel
        v-if="isHostMode"
        :active="currentScene === 'question_intro'"
        :target-topic="topicWheelTarget"
        :round-label="currentRoundTheme.numberLabel"
        :round-title="currentRoundInfo.name"
        :frozen="topicWheelFrozen"
        :spin-key="topicWheelSpinKey"
        :muted="isMuted"
        @locked="categoryText = topicWheelTarget"
      />
      <HostStudioTransition
        :active="studioTransitionActive"
        :mode="studioTransitionMode"
        :question-category="game?.currentQuestion?.category || 'ВОПРОС'"
        :question-text="game?.currentQuestion?.text || ''"
        :round-title="currentRoundInfo?.name || 'РАУНД 1'"
        :round-number="(game?.currentRound ?? 0) + 1"
        :question-number="(game?.currentQuestionInRound ?? 0) + 1"
        :total-questions="currentRoundInfo?.questionCount || 5"
        @swapped="onStudioTransitionSwapped"
        @ignited="onStudioTransitionIgnited"
        @completed="onStudioTransitionCompleted"
      />

      <!-- Fallback simple TV blackout for non-host or background safety -->
      <div
        v-if="hostTvPhase !== 'idle' && !studioTransitionActive"
        class="tv-blackout"
        :class="{
          'is-behind': hostTvPhase === 'collapse',
          'is-cover': hostTvPhase === 'black' || hostTvPhase === 'on',
          'is-on': hostTvPhase === 'on',
        }"
        aria-hidden="true"
      >
        <div v-if="hostTvPhase === 'black'" class="tv-off-dot"></div>
        <div v-if="hostTvPhase === 'on'" class="tv-on-beam"></div>
      </div>
    </Teleport>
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
      <video
        v-if="shouldPreloadQuestionVideos"
        ref="hostQuestionLoopVideo"
        :src="QUESTION_LOOP_VIDEO_SRC"
        class="absolute inset-0 z-[1] w-full h-full min-w-full min-h-full object-cover object-center pointer-events-none transition-opacity duration-200"
        :class="isHostQuestionBg ? 'opacity-100' : 'opacity-0'"
        :muted="isMuted || hostQuestionClip !== 'loop'"
        loop
        playsinline
        webkit-playsinline
        preload="auto"
      />
      <video
        v-if="shouldPreloadQuestionVideos"
        ref="hostQuestionEnterVideo"
        :src="QUESTION_ENTER_VIDEO_SRC"
        class="absolute inset-0 z-[2] w-full h-full min-w-full min-h-full object-cover object-center pointer-events-none transition-opacity duration-200"
        :class="isHostQuestionBg && hostQuestionClip === 'enter' ? 'opacity-100' : 'opacity-0'"
        :muted="isMuted || hostQuestionClip !== 'enter'"
        playsinline
        webkit-playsinline
        preload="auto"
        @ended="onHostQuestionEnterEnded"
        @error="onHostQuestionEnterEnded"
      />
      <img 
        v-if="!isPlayerLiveBg && !isHostLobby && !isHostQuestionBg && game"
        :src="backgroundSrc" 
        alt="" 
        class="absolute inset-0 w-full h-full min-w-full min-h-full object-cover"
        :class="isPlayerScreen ? 'object-top' : 'object-center scale-[1.06] blur-[2px]'"
      >
      <div v-if="!isPlayerScreen && !isHostLobby && !isHostQuestionBg && game" class="absolute inset-0 center-spotlight"></div>
      <div
        v-else-if="!isPlayerSliderQuestion && !isHostLobby && !isHostQuestionBg && (game || isPlayerScreen)"
        class="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-white/25"
      ></div>
      <div
        v-if="!isPlayerScreen && !isHostLobby && !game"
        class="absolute inset-0 home-desktop-landing-wash"
      ></div>
      <div v-if="!isPlayerScreen && !isHostLobby && !isHostQuestionBg && game" class="absolute inset-0 bg-gradient-to-b from-black/25 via-transparent to-black/35"></div>
    </div>
    
    <!-- Animated light effects (host / TV) -->
    <div v-if="!isPlayerScreen && !isHostLobby && !isHostQuestionBg && game" class="fixed inset-0 overflow-hidden pointer-events-none z-1">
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

      <!-- HOST: Clean Broadcast Top Bar ("Полоска сверху" matching demo & library theme) -->
      <Transition name="fade">
        <div
          v-if="game && isHostMode && !isHostLobby && currentScene !== 'game_intro' && !hostRoundOnReel && !(currentScene === 'question' && hostQuestionClip === 'enter')"
          class="fixed top-0 left-0 right-0 z-40 flex items-center justify-between px-4 sm:px-6 py-2 transition-colors duration-300"
          :class="isHostQuestionBg
            ? 'bg-[#0c234a] border-b-[3px] border-[#ffe14d] shadow-[0_6px_22px_rgba(8,21,48,0.28)] text-white'
            : 'bg-[#0b031d]/90 backdrop-blur-md border-b-2 border-white/15 shadow-[0_4px_25px_rgba(0,0,0,0.8)] text-white'"
        >
          <!-- Left: Live Badge + Site URL -->
          <div class="flex items-center gap-2.5 sm:gap-3">
            <div class="flex items-center gap-1.5 bg-red-600 text-white text-[10px] sm:text-xs font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider shadow animate-pulse">
              <span class="w-1.5 h-1.5 rounded-full bg-white"></span>
              <span>ЭФИР</span>
            </div>
            <div class="flex items-center gap-1.5 text-xs sm:text-sm font-bold">
              <span
                class="font-bold uppercase text-[10px] sm:text-xs tracking-wider"
                :class="isHostQuestionBg ? 'text-[#a8c4fa]' : 'text-purple-300'"
              >Играйте на:</span>
              <span
                class="font-mono font-black tracking-wider"
                :class="isHostQuestionBg ? 'text-[#ffe14d]' : 'text-yellow-300'"
              >{{ currentHostDisplay }}</span>
            </div>
          </div>

          <!-- Center: HSE SPIONAGE title (hidden on small screens) -->
          <div
            class="hidden md:flex items-center gap-2 text-xs font-black tracking-[0.18em] uppercase"
            :class="isHostQuestionBg ? 'text-white/80' : 'text-white/60'"
          >
            <span>🕵️‍♂️ ВШЭШПИОНАЖ</span>
          </div>

          <!-- Right: Room Code + Sound toggle -->
          <div class="flex items-center gap-2 sm:gap-3">
            <div
              class="flex items-center gap-2 px-3.5 py-1 rounded-xl font-black"
              :class="isHostQuestionBg
                ? 'bg-[#ffe14d] text-[#0c234a] shadow-[0_2px_0_#081530]'
                : 'bg-yellow-400 text-black shadow-[0_2px_0_#000] border-2 border-black'"
            >
              <span class="text-[10px] sm:text-xs tracking-wider uppercase font-black">КОД:</span>
              <span class="font-mono text-sm sm:text-lg font-black tracking-widest">{{ game.roomCode }}</span>
            </div>

            <button
              v-if="musicStarted"
              @click="toggleMute"
              class="w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center transition-all hover:scale-105"
              :class="isHostQuestionBg
                ? 'bg-white/10 hover:bg-white/20'
                : 'bg-black/50 backdrop-blur border border-white/20 hover:bg-white/20'"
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

        <!-- VIEW: COUNTDOWN (Hidden per user request) -->
        <Transition name="fade">
          <div v-if="false && currentScene === 'countdown'" class="fixed inset-0 z-[100] flex items-center justify-center" style="background: rgba(0,0,0,0.95);">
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
            v-if="currentScene === 'round_intro' && isHostMode && !hostRoundOnReel"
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

                        <!-- 2. SURVEY VISUAL (HSE student poll) -->
                        <div v-else-if="activeFact.visualType === 'survey'" class="flex items-center justify-center gap-2 text-xs font-black">
                          <span class="px-2.5 py-1 rounded-xl bg-pink-500 text-white border border-white/60">🎓 ОТВЕТЫ</span>
                          <span class="px-2.5 py-1 rounded-xl bg-blue-500 text-white border border-white/60">☕ ЖИЗНЬ</span>
                          <span class="px-2.5 py-1 rounded-xl bg-emerald-500 text-white border border-white/60">✓ СОБРАНЫ</span>
                        </div>

                        <!-- 2a. DEVICE DELIVERY VISUAL -->
                        <div v-else-if="activeFact.visualType === 'device'" class="flex items-center justify-center gap-2 text-xs font-black">
                          <span class="px-2.5 py-1 rounded-xl bg-pink-500 text-white border border-white/60">❓ ВОПРОС</span>
                          <span class="text-yellow-300">→</span>
                          <span class="px-2.5 py-1 rounded-xl bg-yellow-400 text-black border border-white/60">📲 ТЕЛЕФОН</span>
                        </div>

                        <!-- 2b. COUNTER VISUAL (4 questions) -->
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

        <!-- VIEW: QUESTION INTRO (Host uses teleported HostTopicWheel above) -->

        <!-- PLAYER VIEW: Waiting during question intro / Q1 entrance (Docked bottom white sheet) -->
        <Transition name="fade">
          <div
            v-if="(currentScene === 'question_intro' || (currentScene === 'question' && !isQuestionLive)) && !isHostMode"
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
                {{ categoryText ? `Тема: ${categoryText}` : 'Крутим колесо темы...' }}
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

        <!-- HOST VIEW: QUESTION STAGE (Left-Center Jackbox Library Board + Bottom Dock, clear of Vorona) -->
        <Transition name="fade">
          <HostQuestionBoard
            v-if="isHostMode && showQuestion && gameHasQuestion(game)"
            :game="game"
            :round-name="currentRoundInfo.name"
            :round-emoji="currentRoundInfo.emoji"
            :topic-label="resolveQuestionTopicLabel(game)"
            :question-index="game.currentQuestionInRound"
            :question-count="currentRoundInfo.questionCount"
            :timer="timer"
            :timer-total="questionTimerTotal"
            :timer-visible="timerVisible"
            :players="game.players"
            :answers="game.answers"
            :muted="isMuted"
          />
        </Transition>

        <!-- PLAYER VIEW: QUESTION (PLAYING) -->
        <Transition name="slide">
          <div v-if="showQuestion && !isHostMode && gameHasQuestion(game) && !isPlayerSliderHud" class="w-full">
            <div class="max-w-3xl px-2 md:px-0 mx-auto">
            <!-- Progress bar -->
            <div class="mb-4 md:mb-8">
              <div class="flex justify-between text-xs md:text-sm font-bold text-purple-200 mb-1.5">
                <span>{{ currentRoundInfo.emoji }} {{ currentRoundInfo.name }} — Вопрос {{ game.currentQuestionInRound + 1 }}/{{ currentRoundInfo.questionCount }}</span>
              </div>
              <div class="w-full bg-black/40 h-1.5 md:h-2 rounded-full overflow-hidden">
                <div 
                  class="bg-gradient-to-r from-pink-500 to-purple-500 h-full transition-all duration-500"
                  :style="{ width: ((questionsAnsweredSoFar + 1) / totalQuestions * 100) + '%' }"
                ></div>
              </div>
            </div>

            <!-- ==================== ROUND 2: HIGHER/LOWER (Player) ==================== -->
            <template v-if="game.currentRoundType === 'higher_lower'">
              <!-- PLAYER VIEW: Higher/Lower -->
              <Transition name="question">
                <div v-if="showQuestion && !hasGuessed" class="w-full max-w-2xl mx-auto">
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

              <!-- Player answered (Docked bottom white sheet) -->
              <Transition name="fade">
                <div
                  v-if="hasGuessed"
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

            <!-- ==================== ROUND 3: ORDERING (Player) ==================== -->
            <template v-if="game.currentRoundType === 'ordering'">
              <Transition name="question">
                <div v-if="showQuestion && !hasGuessed" class="w-full">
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

              <!-- Player answered (Docked bottom white sheet) -->
              <Transition name="fade">
                <div
                  v-if="hasGuessed"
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

        <!-- VIEW: ROUND RESULTS - The Jackbox Survey Scramble Authentic Presentation -->
        <div v-if="currentScene === 'results' && (isHostMode || !mainActivitiesOnlyOnHost)" class="results-terminal w-full flex-1 self-stretch min-h-[calc(100vh-5rem)]">
          <div class="results-screen-tilt" :class="{ 'is-falling': resultsScreenFalling }">
          <div class="results-crt" aria-hidden="true">
            <div class="results-crt-photo"></div>
            <div class="results-studio-rays"></div>
            <div class="results-studio-halftone"></div>
            <div class="results-crt-tiles" :class="{ 'is-on': bgGlitchOn }">
              <span
                v-for="tile in bgTiles"
                :key="tile.i"
                class="results-crt-tile"
                :class="tile.kind === 'seam' ? undefined : `is-${tile.kind}`"
                :style="tile.style"
              />
            </div>
            <div class="results-crt-vignette"></div>

            <!-- Floating Survey Scramble Confetti -->
            <div class="ss-confetti-field" aria-hidden="true">
              <span
                v-for="c in SS_CONFETTI"
                :key="c.id"
                class="ss-confetti-particle"
                :style="{
                  left: c.left,
                  top: c.top,
                  width: c.size,
                  height: `calc(${c.size} * 0.72)`,
                  transform: `rotate(${c.rot})`,
                  animationDelay: c.delay
                }"
              />
            </div>

            <!-- Top Left Game Logo and Subtitle (Survey Scramble Style) -->
            <div class="ss-header-brand" aria-hidden="true">
              <div class="ss-brand-titles">
                <span class="ss-brand-micro">THE JACKBOX</span>
                <span class="ss-brand-main">SURVEY SCRAMBLE</span>
              </div>
              <p class="ss-brand-motto">
                Все ответы и догадки внесены в базу данных. Честно-честно.
              </p>
            </div>

            <!-- Survey Scramble Bottom Circuit Rail -->
            <div class="ss-bottom-circuit-bar" aria-hidden="true">
              <div class="ss-circuit-live">
                <span class="ss-circuit-dot"></span>
                <span class="ss-circuit-live-text">LIVE · ЭФИР ОПРОСА</span>
              </div>
              <div class="ss-circuit-line-wrap">
                <svg class="ss-circuit-line-svg" viewBox="0 0 900 24" preserveAspectRatio="none">
                  <path d="M 0 14 L 320 14 L 338 6 L 580 6 L 598 18 L 900 18" stroke="#00f5b8" stroke-width="2.5" fill="none" opacity="0.65" stroke-linecap="round" />
                  <path d="M 100 20 L 260 20 L 274 10 L 490 10 L 504 20 L 820 20" stroke="#ffe14d" stroke-width="1.8" fill="none" opacity="0.5" stroke-linecap="round" />
                </svg>
              </div>
              <div class="ss-circuit-room">
                <span class="ss-room-sub">ВХОД В ИГРУ:</span>
                <span class="ss-room-val">{{ game.roomCode || 'HSE' }}</span>
              </div>
            </div>
          </div>
          <div class="results-screen-layout">

          <!-- LEFT: Survey Scramble Hero Stage Vault -->
          <div class="relative z-10 flex-1 min-w-0 flex flex-col items-center justify-center">
            <Transition
              :css="false"
              @enter="onResultsDriftEnter"
              @leave="onResultsDriftLeave"
            >
              <div v-if="resultsRevealReady" class="text-center w-full flex flex-col items-center justify-center">
                
                <!-- SLIDER: Jackbox Survey Scramble Hero Vault Stage -->
                <template v-if="game.currentRoundType === 'slider'">
                  <div class="ss-hero-card w-full max-w-2xl relative flex flex-col items-center">
                    
                    <!-- Top Question Header -->
                    <div class="ss-hero-top w-full flex flex-col items-center px-4 pt-4 pb-2">
                      <div class="ss-topic-pill">
                        {{ game.currentQuestion?.category || 'УЧЁБА' }}
                      </div>
                      <h2 class="ss-question-text">
                        {{ game.currentQuestion?.text }}
                      </h2>
                    </div>

                    <!-- Dial Section -->
                    <div class="ss-dial-section relative flex flex-col items-center w-full my-1">
                      <div class="ss-answer-pill">
                        Правильный ответ
                      </div>

                      <!-- Radial Reveal Stage -->
                      <div
                        class="radial-reveal-stage relative flex items-center justify-center"
                        :class="{
                          'is-slammed': isPercentageSlammed,
                          'is-sweeping': !isPercentageSlammed && percentDrop > 0,
                        }"
                      >
                        <!-- Shockwave Burst on Slam -->
                        <div
                          v-if="isPercentageSlammed"
                          class="percentage-shockwave-radial"
                          aria-hidden="true"
                        ></div>

                        <!-- Conic Fill Wedge -->
                        <div
                          class="radial-sector-fill"
                          :style="{
                            background: isPercentageSlammed
                              ? `conic-gradient(from 0deg, #00f5b8 0deg, #ffe14d ${radialGeometry.wedgeDeg * 0.7}deg, #ff9f1c ${radialGeometry.wedgeDeg}deg, transparent ${radialGeometry.wedgeDeg}deg)`
                              : `conic-gradient(from 0deg, #00f5b8 0deg, #38bdf8 ${radialGeometry.wedgeDeg}deg, transparent ${radialGeometry.wedgeDeg}deg)`,
                          }"
                          aria-hidden="true"
                        ></div>

                        <svg
                          viewBox="0 0 280 280"
                          class="radial-ring-svg w-full h-full overflow-visible"
                          aria-hidden="true"
                        >
                          <defs>
                            <linearGradient id="ssRadialGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                              <stop offset="0%" stop-color="#00f5b8" />
                              <stop offset="60%" stop-color="#ffe14d" />
                              <stop offset="100%" stop-color="#ff9f1c" />
                            </linearGradient>
                          </defs>

                          <!-- Recessed Dark Dial Face -->
                          <circle
                            cx="140"
                            cy="140"
                            r="122"
                            fill="#071828"
                            stroke="#00f5b8"
                            stroke-width="3"
                            stroke-opacity="0.3"
                          />

                          <!-- Spokes -->
                          <line
                            v-for="spoke in RADIAL_SPOKES"
                            :key="spoke.idx"
                            x1="140"
                            y1="140"
                            :x2="spoke.x2"
                            :y2="spoke.y2"
                            stroke="rgba(0, 245, 184, 0.15)"
                            stroke-width="1.5"
                            stroke-dasharray="3 4"
                          />

                          <!-- Calibration Ticks -->
                          <line
                            v-for="tick in RADIAL_TICKS"
                            :key="tick.idx"
                            :x1="tick.x1"
                            :y1="tick.y1"
                            :x2="tick.x2"
                            :y2="tick.y2"
                            :stroke="tick.major ? '#00f5b8' : 'rgba(0, 245, 184, 0.4)'"
                            :stroke-width="tick.major ? 3 : 1.5"
                            stroke-linecap="round"
                          />

                          <!-- Outer Track Channel -->
                          <circle
                            cx="140"
                            cy="140"
                            :r="RADIAL_RADIUS"
                            fill="none"
                            stroke="#04101d"
                            stroke-width="26"
                          />
                          <circle
                            cx="140"
                            cy="140"
                            :r="RADIAL_RADIUS"
                            fill="none"
                            stroke="rgba(0, 245, 184, 0.12)"
                            stroke-width="16"
                          />

                          <!-- Sweeping Neon Arc -->
                          <circle
                            v-if="radialGeometry.pct > 0.3"
                            cx="140"
                            cy="140"
                            :r="RADIAL_RADIUS"
                            fill="none"
                            stroke="#000000"
                            stroke-width="22"
                            stroke-linecap="round"
                            :stroke-dasharray="radialGeometry.circumference"
                            :stroke-dashoffset="radialGeometry.dashOffset"
                            transform="rotate(-90 140 140)"
                          />
                          <circle
                            v-if="radialGeometry.pct > 0.3"
                            cx="140"
                            cy="140"
                            :r="RADIAL_RADIUS"
                            fill="none"
                            stroke="url(#ssRadialGrad)"
                            stroke-width="16"
                            stroke-linecap="round"
                            :stroke-dasharray="radialGeometry.circumference"
                            :stroke-dashoffset="radialGeometry.dashOffset"
                            transform="rotate(-90 140 140)"
                          />

                          <!-- Pointer Needle -->
                          <line
                            x1="140"
                            y1="140"
                            :x2="radialGeometry.needleX"
                            :y2="radialGeometry.needleY"
                            stroke="#04101d"
                            stroke-width="7"
                            stroke-linecap="round"
                          />
                          <line
                            x1="140"
                            y1="140"
                            :x2="radialGeometry.needleX"
                            :y2="radialGeometry.needleY"
                            stroke="#ffe14d"
                            stroke-width="3"
                            stroke-linecap="round"
                          />

                          <!-- Jewel Tip Marker -->
                          <circle
                            v-if="radialGeometry.pct > 0 || isPercentageSlammed"
                            :cx="radialGeometry.tipX"
                            :cy="radialGeometry.tipY"
                            :r="isPercentageSlammed ? 11 : 12"
                            fill="#ffe14d"
                            stroke="#04101d"
                            stroke-width="4"
                          />
                        </svg>

                        <!-- Scale Markers 0%, 25%, 50%, 75% -->
                        <span class="ss-radial-tick ss-radial-0">0%</span>
                        <span class="ss-radial-tick ss-radial-25">25%</span>
                        <span class="ss-radial-tick ss-radial-50">50%</span>
                        <span class="ss-radial-tick ss-radial-75">75%</span>

                        <!-- Center Hero Medallion -->
                        <div class="radial-center-core">
                          <div
                            class="ss-center-medallion"
                            :class="isPercentageSlammed ? 'is-slammed' : 'is-climbing'"
                          >
                            <span class="ss-medallion-digits">
                              {{ revealedPercentage }}<span class="ss-medallion-pct">%</span>
                            </span>
                            <span v-if="isPercentageSlammed" class="ss-medallion-sub">
                              ЗАФИКСИРОВАНО
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    <!-- Survey Scramble Horizontal Guess Track -->
                    <div class="ss-track-dock w-full px-4 pt-1 pb-4">
                      <div class="ss-track-top-bar">
                        <span class="ss-track-top-flag">
                          ★ {{ percentTarget }}% ЦЕЛЬ ОПРОСА
                        </span>
                      </div>

                      <!-- Neon Circuit Track with Goal Flag & Player Pins -->
                      <div class="ss-track-rail-container relative">
                        <!-- Base Track Rail -->
                        <div class="ss-rail-base">
                          <div
                            class="ss-rail-fill"
                            :style="{ width: `${isPercentageSlammed ? percentTarget : radialGeometry.pct}%` }"
                          ></div>
                        </div>

                        <!-- Rail Calibration Dots (0, 25, 50, 75, 100) -->
                        <div class="ss-rail-nodes" aria-hidden="true">
                          <span class="ss-rail-node" style="left: 5%;"><i>0%</i></span>
                          <span class="ss-rail-node" style="left: 27.5%;"><i>25%</i></span>
                          <span class="ss-rail-node" style="left: 50%;"><i>50%</i></span>
                          <span class="ss-rail-node" style="left: 72.5%;"><i>75%</i></span>
                          <span class="ss-rail-node" style="left: 95%;"><i>100%</i></span>
                        </div>

                        <!-- Goal Target Flag Marker -->
                        <div
                          v-if="isPercentageSlammed"
                          class="ss-goal-flag"
                          :style="{ left: `${5 + (percentTarget / 100) * 90}%` }"
                        >
                          <div class="ss-goal-pin-pole"></div>
                          <div class="ss-goal-banner">
                            ★ {{ percentTarget }}%
                          </div>
                        </div>

                        <!-- Staggered Player Guess Pins -->
                        <div class="ss-track-pins-layer">
                          <div
                            v-for="pin in surveyTrackPins"
                            :key="pin.id"
                            v-show="isPercentageSlammed && revealedPlayerIndex >= pin.rankedIdx"
                            class="ss-track-pin"
                            :class="[
                              `tier-${pin.tier}`,
                              `row-${pin.staggerRow}`
                            ]"
                            :style="{ left: `${pin.leftPct}%` }"
                          >
                            <div class="ss-pin-stem"></div>
                            <div class="ss-pin-avatar">
                              <PlayerGameAvatar :avatar="pin.avatar" :alt="pin.name" :size="30" />
                            </div>
                            <div class="ss-pin-badge">
                              <span class="ss-pin-guess">{{ pin.guess }}%</span>
                              <span class="ss-pin-name">{{ pin.name }}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </template>
                
                <!-- HIGHER/LOWER: Survey Scramble Dark Glass Cards -->
                <template v-if="game.currentRoundType === 'higher_lower'">
                  <div class="w-full flex justify-center mb-6">
                    <div class="ss-hl-header">
                      <div class="text-white text-xl md:text-3xl font-black uppercase tracking-wider">
                        {{ hlRevealPhase === 'winner' ? '🏆 Победитель!' : 'Кто больше...' }}
                      </div>
                    </div>
                  </div>
                  <div class="grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-10 max-w-5xl mx-auto w-full items-stretch">
                    <!-- Option A -->
                    <Transition name="reveal-card">
                      <div v-if="hlRevealPhase !== 'suspense'" class="w-full">
                        <div
                          class="ss-hl-card p-6 flex flex-col items-center text-center justify-between min-h-[220px]"
                          :class="[
                            hlRevealPhase === 'winner' && game.currentPair?.correctAnswer === 'A' ? 'is-winner' : '',
                            hlRevealPhase === 'winner' && game.currentPair?.correctAnswer !== 'A' ? 'is-loser' : ''
                          ]"
                        >
                          <div class="text-5xl md:text-6xl lg:text-7xl font-black mb-3 text-[#00f5b8]">
                            {{ game.currentPair?.questionA?.correctPercentage }}%
                          </div>
                          <div class="text-white text-lg md:text-xl font-bold leading-snug">
                            {{ game.currentPair?.questionA?.text?.replace('Какой процент студентов ', '').replace('?', '') }}
                          </div>
                        </div>
                      </div>
                    </Transition>
                    <!-- Option B -->
                    <Transition name="reveal-card">
                      <div v-if="hlRevealPhase === 'showB' || hlRevealPhase === 'winner'" class="w-full">
                        <div
                          class="ss-hl-card p-6 flex flex-col items-center text-center justify-between min-h-[220px]"
                          :class="[
                            hlRevealPhase === 'winner' && game.currentPair?.correctAnswer === 'B' ? 'is-winner' : '',
                            hlRevealPhase === 'winner' && game.currentPair?.correctAnswer !== 'B' ? 'is-loser' : ''
                          ]"
                        >
                          <div class="text-5xl md:text-6xl lg:text-7xl font-black mb-3 text-[#ff2e8c]">
                            {{ game.currentPair?.questionB?.correctPercentage }}%
                          </div>
                          <div class="text-white text-lg md:text-xl font-bold leading-snug">
                            {{ game.currentPair?.questionB?.text?.replace('Какой процент студентов ', '').replace('?', '') }}
                          </div>
                        </div>
                      </div>
                    </Transition>
                    <div v-if="hlRevealPhase === 'showA'" class="w-full">
                      <div class="ss-hl-card is-placeholder p-6 flex flex-col items-center justify-center min-h-[220px]">
                        <div class="text-5xl md:text-6xl lg:text-7xl font-black text-white/30 animate-pulse">?%</div>
                      </div>
                    </div>
                  </div>
                </template>
                
                <!-- ORDERING: Survey Scramble Rows -->
                <template v-if="game.currentRoundType === 'ordering'">
                  <div class="ss-order-header mb-5">
                    Правильный порядок
                  </div>
                  <div class="space-y-3.5 max-w-xl w-full mx-auto px-3">
                    <TransitionGroup name="order-reveal">
                      <div
                        v-for="(qIdx, pos) in game.questionTriplet?.correctOrder"
                        :key="qIdx"
                        v-show="pos <= orderRevealIndex"
                        class="ss-order-row"
                        :class="pos === 0 ? 'is-top' : ''"
                      >
                        <div class="ss-order-rank" :class="`r-${pos}`">{{ pos + 1 }}</div>
                        <div class="flex-1 text-left text-white font-extrabold text-base sm:text-lg leading-snug">
                          {{ game.questionTriplet?.questions[qIdx]?.text?.replace('Какой процент студентов ', '').replace('?', '') }}
                        </div>
                        <div class="ss-order-pct">
                          {{ game.questionTriplet?.questions[qIdx]?.correctPercentage }}%
                        </div>
                      </div>
                    </TransitionGroup>
                  </div>
                </template>
                
              </div>
            </Transition>
          </div>
          
          <!-- RIGHT: Survey Scramble Standings Cards -->
          <div class="results-edge-list relative z-10 self-stretch w-full max-w-[430px] sm:max-w-[470px] lg:max-w-[500px] shrink-0 flex flex-col justify-center pointer-events-none py-2 pr-1 sm:pr-2">
            <div
              ref="resultsListScrollEl"
              class="relative z-10 min-h-0 overflow-y-auto overflow-x-hidden no-scrollbar py-2 px-1 flex flex-col"
              :class="resultsRankedPlayers.length > 10 ? 'max-h-[580px]' : 'flex-1 justify-center'"
              :style="resultsRankedPlayers.length > 10 ? { maskImage: 'linear-gradient(180deg, #000 0%, #000 calc(100% - 24px), transparent 100%)', WebkitMaskImage: 'linear-gradient(180deg, #000 0%, #000 calc(100% - 24px), transparent 100%)' } : {}"
            >
              <div :class="resultsRankedPlayers.length <= 10 ? 'my-auto' : ''">
                <div class="ss-standings-banner mb-3">
                  <div class="flex items-center gap-2">
                    <span class="ss-banner-dot"></span>
                    <span class="ss-standings-title">ИТОГИ ВОПРОСА</span>
                  </div>
                  <span class="ss-standings-sub">{{ resultsRankedPlayers.length }} ИГР.</span>
                </div>

                <TransitionGroup
                  name="player-reveal"
                  tag="div"
                  class="flex flex-col"
                  :class="resultsBoard.rowGap"
                >
                  <div
                    v-for="(player, index) in resultsRankedPlayers"
                    :key="player.id"
                    v-show="index <= revealedPlayerIndex"
                    class="ss-player-card grid items-center gap-x-2.5 sm:gap-x-3"
                    :class="[
                      index === 0 && player.score > 0 ? 'is-leader' : '',
                      scoreSlammed[player.id] ? 'is-score-slammed' : '',
                      `rank-${index + 1}`
                    ]"
                    :style="{ gridTemplateColumns: resultsBoard.columns }"
                  >
                    <!-- Rank Sticker -->
                    <div
                      class="ss-rank-badge font-black font-mono tabular-nums select-none"
                      :class="[
                        resultsBoard.rank,
                        index === 0 ? 'is-r1' : index === 1 ? 'is-r2' : index === 2 ? 'is-r3' : 'is-rn',
                      ]"
                    >
                      {{ index + 1 }}
                    </div>

                    <!-- Avatar Squircle -->
                    <div
                      class="ss-row-avatar rounded-xl overflow-hidden flex items-center justify-center shrink-0"
                      :class="resultsBoard.avatar"
                    >
                      <PlayerGameAvatar :avatar="player.avatar" :alt="player.name" :size="resultsBoard.avatarSize" />
                    </div>

                    <!-- Name + Accuracy Stamp -->
                    <div class="min-w-0 overflow-hidden text-left flex flex-col justify-center">
                      <div class="font-black text-white leading-tight truncate" :class="resultsBoard.name">
                        <ScrollingName :name="player.name" />
                      </div>
                      <div v-if="resultsBoard.showMeta" class="mt-0.5 flex items-center">
                        <span
                          class="ss-accuracy-pill uppercase tracking-wider font-black"
                          :class="[resultsBoard.meta, getAccuracyStampTone(player.id)]"
                        >
                          {{ getAccuracyLabel(player.id) }}
                        </span>
                      </div>
                    </div>

                    <!-- Player Guess Pill -->
                    <span
                      class="ss-guess-chip font-black font-mono text-center whitespace-nowrap"
                      :class="[
                        resultsBoard.answer,
                        formatPlayerAnswer(player.id) === '—' ? 'is-empty' : '',
                      ]"
                    >
                      {{ formatPlayerAnswer(player.id) }}
                    </span>

                    <!-- Score + Floating Comic Points Sticker -->
                    <div class="relative flex items-center justify-end pl-1 min-w-[66px] sm:min-w-[78px]">
                      <Transition name="points-badge">
                        <span
                          v-if="activePointsBadge[player.id]"
                          class="ss-points-pop font-black font-mono pointer-events-none z-30 select-none whitespace-nowrap"
                          :class="getScoreDiff(player.id) >= 1000 ? 'is-jackpot' : getScoreDiff(player.id) > 0 ? 'is-gain' : 'is-zero'"
                        >
                          +{{ getScoreDiff(player.id) }}
                        </span>
                      </Transition>

                      <span
                        class="ss-row-score font-black font-mono text-right whitespace-nowrap tabular-nums transition-transform duration-200"
                        :class="[
                          resultsBoard.score,
                          scoreSlammed[player.id] ? 'scale-115 is-slammed' : '',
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
                @celebrate="duckMusic(11000)"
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

/* Player reveal animation (results) — cohesive Jackbox / Guesspionage Broadcast Studio */
.results-screen-tilt {
  position: fixed;
  z-index: 5;
  inset: 0;
  transform-origin: 50% 46%;
  pointer-events: none;
}

.results-screen-tilt.is-falling {
  z-index: 8;
  box-shadow: 0 36px 90px rgba(0, 0, 0, 0.72);
}

.results-tear-black {
  position: fixed;
  inset: 0;
  z-index: 4;
  background: #000;
  pointer-events: none;
}

.results-screen-layout {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1.5rem;
  width: 100vw;
  height: 100vh;
  box-sizing: border-box;
  padding: 4.5rem 2.25rem 1.25rem 2.25rem;
}

.results-crt {
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  background: radial-gradient(circle at 45% 42%, #0d2842 0%, #06182c 50%, #020b16 100%);
  overflow: hidden;
}

.results-crt-photo {
  position: absolute;
  inset: 0;
  background: url('/images/backgrounds/results_archive.jpg') center / cover no-repeat;
  opacity: 0.14;
  filter: brightness(0.5) saturate(1.1);
  mix-blend-mode: luminosity;
}

.results-studio-rays {
  position: absolute;
  left: 34%;
  top: 52%;
  width: 150vmax;
  height: 150vmax;
  transform: translate(-50%, -50%);
  background: repeating-conic-gradient(
    from 0deg,
    rgba(255, 225, 77, 0.05) 0deg 10deg,
    transparent 10deg 22deg
  );
  animation: studio-rays-spin 42s linear infinite;
}

@keyframes studio-rays-spin {
  from { transform: translate(-50%, -50%) rotate(0deg); }
  to { transform: translate(-50%, -50%) rotate(360deg); }
}

.results-studio-halftone {
  position: absolute;
  inset: 0;
  background-image: radial-gradient(rgba(255, 255, 255, 0.08) 1.25px, transparent 1.25px);
  background-size: 18px 18px;
  opacity: 0.45;
}

.results-crt-tiles {
  position: absolute;
  inset: 0;
  z-index: 3;
  display: grid;
  grid-template-columns: repeat(12, 1fr);
  grid-template-rows: repeat(7, 1fr);
}

.results-crt-tile {
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.04);
}

.results-crt-tile.is-shift {
  background-image: url('/images/backgrounds/results_archive.jpg');
  background-size: 1200% 700%;
  background-position: calc(var(--c) * 9.0909%) calc(var(--r) * 16.6667%);
  opacity: 0;
}

.results-crt-tiles.is-on .is-dim {
  animation: tile-dim 0.64s ease both;
}

.results-crt-tiles.is-on .is-shift {
  animation: tile-shift 0.52s steps(2, end) both;
}

@keyframes tile-dim {
  0%, 100% { background-color: transparent; }
  28%, 70% { background-color: rgba(12, 35, 74, 0.72); }
}

@keyframes tile-shift {
  0%, 100% { opacity: 0; }
  18%, 78% {
    opacity: 1;
    background-position:
      calc(var(--c) * 9.0909% + var(--dx))
      calc(var(--r) * 16.6667% + var(--dy));
    box-shadow:
      inset 0 0 0 1px rgba(255, 46, 140, 0.8),
      inset 0 0 0 2px rgba(255, 225, 77, 0.55);
    filter: saturate(1.8) contrast(1.25);
  }
}

.results-crt-vignette {
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at center, transparent 48%, rgba(4, 10, 28, 0.62) 100%);
}

.results-crt-label {
  position: absolute;
  left: 24px;
  bottom: 16px;
  padding: 5px 12px;
  background: #0c234a;
  border: 2px solid rgba(255, 255, 255, 0.25);
  border-radius: 999px;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.14em;
  color: #ffffff;
  box-shadow: 0 4px 0 rgba(0, 0, 0, 0.35);
}

.results-crt-label::before {
  content: '';
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-right: 7px;
  border-radius: 999px;
  background: #ff2e8c;
  box-shadow: 0 0 8px #ff2e8c;
  animation: results-cursor 1.1s steps(1) infinite;
}

@keyframes results-cursor {
  0%, 45% { opacity: 1; }
  50%, 100% { opacity: 0.25; }
}

/* ===================================================
   THE JACKBOX SURVEY SCRAMBLE ART DIRECTION
   =================================================== */

/* Floating Confetti Field */
.ss-confetti-field {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 1;
  overflow: hidden;
}

.ss-confetti-particle {
  position: absolute;
  background: #ffe14d;
  border-radius: 2px;
  box-shadow: 0 0 10px rgba(255, 225, 77, 0.45);
  animation: ss-confetti-drift 5.5s ease-in-out infinite alternate;
}

@keyframes ss-confetti-drift {
  0% { transform: translateY(0) rotate(0deg); opacity: 0.7; }
  50% { transform: translateY(-12px) rotate(8deg); opacity: 0.95; }
  100% { transform: translateY(6px) rotate(-6deg); opacity: 0.75; }
}

/* Header Brand in Top Left (Survey Scramble Logo Style) */
.ss-header-brand {
  position: absolute;
  top: 56px;
  left: 28px;
  z-index: 4;
  display: flex;
  flex-direction: column;
  pointer-events: none;
}

.ss-brand-titles {
  display: flex;
  flex-direction: column;
  line-height: 0.95;
}

.ss-brand-micro {
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.16em;
  color: #ffe14d;
  text-transform: uppercase;
}

.ss-brand-main {
  font-size: 22px;
  font-weight: 900;
  font-style: italic;
  letter-spacing: 0.05em;
  color: #00f5b8;
  text-shadow: 0 0 16px rgba(0, 245, 184, 0.55);
}

.ss-brand-motto {
  margin: 5px 0 0 0;
  font-size: 11.5px;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.65);
  max-width: 320px;
  line-height: 1.25;
}

/* LEFT COLUMN: SURVEY SCRAMBLE HERO VAULT STAGE */
.ss-hero-card {
  background: rgba(6, 20, 34, 0.88);
  backdrop-filter: blur(18px);
  border: 3px solid #00f5b8;
  box-shadow: 0 0 28px rgba(0, 245, 184, 0.35), inset 0 0 20px rgba(0, 245, 184, 0.06);
  border-radius: 24px;
  padding: 12px 14px 10px;
}

.ss-topic-pill {
  display: inline-block;
  padding: 3px 14px;
  background: #ff2e8c;
  color: #ffffff;
  border: 2px solid #00f5b8;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  box-shadow: 0 0 12px rgba(255, 46, 140, 0.5);
}

.ss-question-text {
  margin: 8px 0 0 0;
  color: #ffffff;
  font-size: clamp(1.08rem, 1.7vw, 1.48rem);
  font-weight: 900;
  line-height: 1.25;
  text-align: center;
  text-wrap: balance;
  text-shadow: 0 2px 12px rgba(0, 0, 0, 0.6);
}

.ss-answer-pill {
  display: inline-block;
  padding: 3px 16px;
  background: #04101d;
  color: #00f5b8;
  border: 2px solid #00f5b8;
  border-radius: 8px;
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  box-shadow: 0 0 10px rgba(0, 245, 184, 0.35);
  margin-bottom: 6px;
}

.ss-center-medallion {
  width: 124px;
  height: 124px;
  border-radius: 9999px;
  background: #04101d;
  border: 4px solid #00f5b8;
  box-shadow: 0 0 24px rgba(0, 245, 184, 0.45), inset 0 0 16px rgba(0, 245, 184, 0.15);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  transition: transform 0.25s cubic-bezier(0.22, 1.35, 0.36, 1), border-color 0.25s ease;
}

.ss-center-medallion.is-slammed {
  border-color: #ffe14d;
  box-shadow: 0 0 30px rgba(255, 225, 77, 0.65), inset 0 0 20px rgba(255, 225, 77, 0.2);
  animation: ss-slam-pop 0.45s cubic-bezier(0.22, 1.4, 0.36, 1) forwards;
}

.ss-medallion-digits {
  font-size: clamp(2.6rem, 4vw, 3.4rem);
  font-weight: 900;
  line-height: 1;
  font-family: ui-monospace, monospace;
  color: #ffe14d;
  text-shadow: 0 0 16px rgba(255, 225, 77, 0.65);
}

.ss-center-medallion.is-climbing .ss-medallion-digits {
  color: #ffffff;
}

.ss-medallion-pct {
  font-size: 0.52em;
  vertical-align: top;
  margin-left: 1px;
  color: #00f5b8;
}

.ss-medallion-sub {
  font-size: 9px;
  font-weight: 900;
  letter-spacing: 0.14em;
  color: #00f5b8;
  text-transform: uppercase;
  margin-top: 2px;
}

.ss-radial-tick {
  position: absolute;
  z-index: 4;
  padding: 2px 7px;
  background: #04101d;
  border: 1.5px solid #00f5b8;
  border-radius: 7px;
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.04em;
  color: #00f5b8;
  box-shadow: 0 0 8px rgba(0, 245, 184, 0.35);
  pointer-events: none;
}

.ss-radial-0 { top: -14px; left: 50%; transform: translateX(-50%); }
.ss-radial-25 { right: -28px; top: 50%; transform: translateY(-50%); }
.ss-radial-50 { bottom: -14px; left: 50%; transform: translateX(-50%); }
.ss-radial-75 { left: -28px; top: 50%; transform: translateY(-50%); }

/* SURVEY SCRAMBLE HORIZONTAL PLAYER GUESS TRACK */
.ss-track-dock {
  border-top: 1.5px solid rgba(0, 245, 184, 0.2);
  margin-top: 6px;
}

.ss-track-top-bar {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  margin-bottom: 30px;
}

.ss-track-top-flag {
  font-size: 11.5px;
  font-weight: 900;
  letter-spacing: 0.12em;
  color: #ffe14d;
  text-shadow: 0 0 10px rgba(255, 225, 77, 0.6);
  padding: 2px 10px;
  background: rgba(255, 225, 77, 0.1);
  border: 1px solid rgba(255, 225, 77, 0.35);
  border-radius: 6px;
}

.ss-track-rail-container {
  height: 128px;
  margin: 0 10px;
}

.ss-rail-base {
  position: relative;
  height: 8px;
  border-radius: 9999px;
  background: rgba(0, 245, 184, 0.12);
  border: 1.5px solid rgba(0, 245, 184, 0.35);
  overflow: hidden;
}

.ss-rail-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: linear-gradient(90deg, #00f5b8, #ffe14d);
  box-shadow: 0 0 12px #00f5b8;
  border-radius: 9999px;
  transition: width 0.45s cubic-bezier(0.2, 0.9, 0.3, 1);
}

.ss-rail-nodes {
  position: absolute;
  top: 4px;
  left: 0;
  right: 0;
  pointer-events: none;
}

.ss-rail-node {
  position: absolute;
  top: 0;
  transform: translate(-50%, -50%);
  width: 10px;
  height: 10px;
  border-radius: 9999px;
  background: #04101d;
  border: 2px solid #00f5b8;
  box-shadow: 0 0 6px #00f5b8;
}

.ss-rail-node i {
  position: absolute;
  top: 13px;
  left: 50%;
  transform: translateX(-50%);
  font-style: normal;
  font-size: 9px;
  font-weight: 800;
  color: rgba(0, 245, 184, 0.7);
  font-family: monospace;
}

.ss-goal-flag {
  position: absolute;
  top: -34px;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  z-index: 10;
  pointer-events: none;
  animation: ss-goal-pop 0.4s cubic-bezier(0.2, 1.4, 0.3, 1) both;
}

@keyframes ss-goal-pop {
  0% { transform: translateX(-50%) scale(0.3) translateY(12px); opacity: 0; }
  100% { transform: translateX(-50%) scale(1) translateY(0); opacity: 1; }
}

.ss-goal-pin-pole {
  width: 2px;
  height: 14px;
  background: #ffe14d;
  box-shadow: 0 0 6px #ffe14d;
}

.ss-goal-banner {
  padding: 2px 8px;
  background: #ffe14d;
  color: #04101d;
  border: 1.5px solid #ffffff;
  border-radius: 5px;
  font-size: 10.5px;
  font-weight: 900;
  box-shadow: 0 0 14px rgba(255, 225, 77, 0.85);
  white-space: nowrap;
}

.ss-track-pins-layer {
  position: relative;
  width: 100%;
}

.ss-track-pin {
  position: absolute;
  top: 10px;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  z-index: 8;
  pointer-events: none;
  animation: ss-pin-drop 0.4s cubic-bezier(0.22, 1.4, 0.36, 1) both;
}

.ss-track-pin.row-1 {
  top: 68px;
}

.ss-pin-stem {
  width: 2px;
  height: 6px;
  background: #00f5b8;
  box-shadow: 0 0 4px #00f5b8;
}

.ss-track-pin.row-1 .ss-pin-stem {
  height: 64px;
  margin-top: -58px;
  background: #ffe14d;
  box-shadow: 0 0 4px #ffe14d;
}

.ss-pin-avatar {
  width: 30px;
  height: 30px;
  border-radius: 9999px;
  overflow: hidden;
  border: 2px solid #00f5b8;
  background: #04101d;
  box-shadow: 0 0 10px rgba(0, 245, 184, 0.4);
  display: flex;
  align-items: center;
  justify-content: center;
}

.ss-track-pin.tier-perfect .ss-pin-avatar {
  border-color: #ffe14d;
  box-shadow: 0 0 14px rgba(255, 225, 77, 0.9);
}

.ss-pin-badge {
  display: flex;
  flex-direction: column;
  align-items: center;
  margin-top: 1px;
}

.ss-pin-guess {
  background: #04101d;
  color: #ffe14d;
  border: 1.5px solid #ffe14d;
  border-radius: 5px;
  padding: 0 5px;
  font-size: 10px;
  font-weight: 900;
  line-height: 1.2;
  font-family: monospace;
}

.ss-pin-name {
  font-size: 9.5px;
  font-weight: 800;
  color: #ffffff;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  max-width: 62px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-top: 1px;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
}

@keyframes ss-pin-drop {
  0% { opacity: 0; transform: translateX(-50%) scale(0.2); }
  70% { opacity: 1; transform: translateX(-50%) scale(1.15); }
  100% { opacity: 1; transform: translateX(-50%) scale(1); }
}

@keyframes ss-slam-pop {
  0% { transform: scale(0.85); }
  55% { transform: scale(1.14); }
  100% { transform: scale(1); }
}

/* HIGHER/LOWER & ORDERING DARK GLASS CARDS */
.ss-hl-header {
  padding: 8px 26px;
  background: rgba(6, 20, 34, 0.88);
  border: 2.5px solid #00f5b8;
  border-radius: 14px;
  box-shadow: 0 0 20px rgba(0, 245, 184, 0.35);
}

.ss-hl-card {
  background: rgba(6, 20, 34, 0.88);
  backdrop-filter: blur(14px);
  border: 2px solid rgba(0, 245, 184, 0.4);
  border-radius: 20px;
  box-shadow: 0 0 20px rgba(0, 0, 0, 0.5);
  transition: all 0.35s ease;
}

.ss-hl-card.is-winner {
  border-color: #00f5b8;
  box-shadow: 0 0 30px rgba(0, 245, 184, 0.6), inset 0 0 18px rgba(0, 245, 184, 0.15);
  transform: scale(1.03);
}

.ss-hl-card.is-loser {
  opacity: 0.45;
  filter: grayscale(0.5);
}

.ss-order-header {
  display: inline-block;
  padding: 8px 24px;
  background: rgba(6, 20, 34, 0.88);
  color: #ffe14d;
  border: 2.5px solid #ffe14d;
  border-radius: 12px;
  font-size: clamp(1.1rem, 1.8vw, 1.5rem);
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  box-shadow: 0 0 22px rgba(255, 225, 77, 0.4);
}

.ss-order-row {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 18px;
  background: rgba(6, 22, 38, 0.88);
  backdrop-filter: blur(12px);
  border: 2px solid rgba(0, 245, 184, 0.35);
  border-radius: 16px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
}

.ss-order-row.is-top {
  border-color: #ffe14d;
  box-shadow: 0 0 24px rgba(255, 225, 77, 0.4);
}

.ss-order-rank {
  flex: none;
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  border-radius: 10px;
  border: 2px solid #00f5b8;
  font-size: 18px;
  font-weight: 900;
  color: #04101d;
  background: #00f5b8;
}

.ss-order-rank.r-0 { background: #ffe14d; border-color: #ffe14d; color: #04101d; }
.ss-order-rank.r-1 { background: #00f5b8; border-color: #00f5b8; color: #04101d; }
.ss-order-rank.r-2 { background: #ff2e8c; border-color: #ff2e8c; color: #ffffff; }

.ss-order-pct {
  flex: none;
  padding: 4px 12px;
  border-radius: 8px;
  background: #04101d;
  border: 1.5px solid #ffe14d;
  color: #ffe14d;
  font-family: ui-monospace, monospace;
  font-size: 20px;
  font-weight: 900;
}

/* RIGHT COLUMN: SURVEY SCRAMBLE STANDINGS CARDS */
.ss-standings-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 14px;
  background: rgba(6, 20, 36, 0.9);
  backdrop-filter: blur(14px);
  border: 2px solid #00f5b8;
  border-radius: 12px;
  box-shadow: 0 0 16px rgba(0, 245, 184, 0.3);
}

.ss-banner-dot {
  width: 8px;
  height: 8px;
  border-radius: 9999px;
  background: #00f5b8;
  box-shadow: 0 0 8px #00f5b8;
  animation: ss-pulse-glow 1.4s ease-in-out infinite alternate;
}

@keyframes ss-pulse-glow {
  0% { opacity: 0.6; transform: scale(0.9); }
  100% { opacity: 1; transform: scale(1.1); }
}

.ss-standings-title {
  color: #00f5b8;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.14em;
}

.ss-standings-sub {
  padding: 2px 8px;
  background: #ff2e8c;
  color: #ffffff;
  border-radius: 6px;
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 0.08em;
}

.ss-player-card {
  background: rgba(6, 22, 38, 0.85);
  backdrop-filter: blur(14px);
  border: 1.5px solid rgba(0, 245, 184, 0.35);
  border-radius: 14px;
  padding: 7px 12px 7px 10px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5);
  transition: transform 0.25s ease, border-color 0.25s ease, box-shadow 0.25s ease;
}

.ss-player-card.is-leader {
  border: 2px solid #ffe14d;
  box-shadow: 0 0 20px rgba(255, 225, 77, 0.35), inset 0 0 14px rgba(255, 225, 77, 0.1);
  background: rgba(14, 28, 48, 0.92);
}

.ss-player-card.is-score-slammed {
  transform: scale(1.02);
}

.ss-rank-badge {
  width: 28px;
  height: 28px;
  margin: 0 auto;
  display: grid;
  place-items: center;
  border-radius: 8px;
  border: 2px solid;
  font-size: 13.5px;
  font-weight: 900;
}

.ss-rank-badge.is-r1 { background: #ffe14d; color: #04101d; border-color: #ffffff; box-shadow: 0 0 10px rgba(255, 225, 77, 0.6); }
.ss-rank-badge.is-r2 { background: #00f5b8; color: #04101d; border-color: #ffffff; box-shadow: 0 0 8px rgba(0, 245, 184, 0.5); }
.ss-rank-badge.is-r3 { background: #ff2e8c; color: #ffffff; border-color: #ffffff; box-shadow: 0 0 8px rgba(255, 46, 140, 0.5); }
.ss-rank-badge.is-rn { background: #04101d; color: #00f5b8; border-color: rgba(0, 245, 184, 0.4); }

.ss-row-avatar {
  border: 2px solid #00f5b8;
  background: #04101d;
}

.ss-accuracy-pill {
  display: inline-block;
  padding: 1px 7px;
  border-radius: 5px;
  font-size: 10px;
  line-height: 1.35;
}

.ss-accuracy-pill.is-great {
  background: #10b981;
  color: #ffffff;
  box-shadow: 0 0 8px rgba(16, 185, 129, 0.5);
}

.ss-accuracy-pill.is-good {
  background: #00f5b8;
  color: #04101d;
  font-weight: 900;
  box-shadow: 0 0 8px rgba(0, 245, 184, 0.5);
}

.ss-accuracy-pill.is-mid {
  background: #f59e0b;
  color: #04101d;
}

.ss-accuracy-pill.is-miss {
  background: rgba(255, 255, 255, 0.15);
  color: #cbd5e1;
}

.ss-accuracy-pill.is-none {
  background: #fee2e2;
  color: #b91c1c;
}

.ss-guess-chip {
  padding: 3px 8px;
  border-radius: 7px;
  background: #04101d;
  color: #00f5b8;
  border: 1.5px solid #00f5b8;
  font-size: 13px;
}

.ss-guess-chip.is-empty {
  background: rgba(255, 255, 255, 0.05);
  color: #64748b;
  border-color: rgba(255, 255, 255, 0.15);
}

.ss-points-pop {
  position: absolute;
  top: -14px;
  right: 0;
  padding: 2px 7px;
  border-radius: 6px;
  border: 2px solid #04101d;
  font-size: 12px;
  font-weight: 900;
  line-height: 1.2;
  transform: rotate(-6deg);
  box-shadow: 0 0 10px rgba(255, 225, 77, 0.8);
  background: #ffe14d;
  color: #04101d;
}

.ss-points-pop.is-jackpot {
  background: #ffe14d;
  color: #04101d;
}

.ss-points-pop.is-gain {
  background: #00f5b8;
  color: #04101d;
}

.ss-points-pop.is-zero {
  background: rgba(255, 255, 255, 0.15);
  color: #cbd5e1;
}

.ss-row-score {
  color: #ffffff;
  font-size: 19px;
  letter-spacing: -0.02em;
}

.ss-row-score.is-slammed {
  color: #ffe14d;
  text-shadow: 0 0 12px rgba(255, 225, 77, 0.6);
}

/* BOTTOM CIRCUIT RAIL (Survey Scramble Detail) */
.ss-bottom-circuit-bar {
  position: absolute;
  bottom: 12px;
  left: 24px;
  right: 24px;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  pointer-events: none;
}

.ss-circuit-live {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 14px;
  background: rgba(4, 16, 29, 0.85);
  border: 1.5px solid #00f5b8;
  border-radius: 9999px;
  box-shadow: 0 0 12px rgba(0, 245, 184, 0.3);
}

.ss-circuit-dot {
  width: 8px;
  height: 8px;
  border-radius: 9999px;
  background: #ff2e8c;
  box-shadow: 0 0 8px #ff2e8c;
  animation: results-cursor 1.1s steps(1) infinite;
}

.ss-circuit-live-text {
  font-size: 11px;
  font-weight: 900;
  letter-spacing: 0.12em;
  color: #ffffff;
}

.ss-circuit-line-wrap {
  flex: 1;
  height: 24px;
  margin: 0 20px;
  overflow: hidden;
}

.ss-circuit-line-svg {
  width: 100%;
  height: 100%;
}

.ss-circuit-room {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 5px 16px;
  background: rgba(4, 16, 29, 0.85);
  border: 1.5px solid #00f5b8;
  border-radius: 9999px;
  box-shadow: 0 0 14px rgba(0, 245, 184, 0.35);
}

.ss-room-sub {
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.14em;
  color: rgba(255, 255, 255, 0.7);
}

.ss-room-val {
  font-size: 18px;
  font-weight: 900;
  letter-spacing: 0.08em;
  color: #00f5b8;
  text-shadow: 0 0 10px rgba(0, 245, 184, 0.7);
}

/* Ensure no unwanted browser vertical scrollbar tracks on results screen / host display */
body:has(.results-edge-list) {
  overflow: hidden !important;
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

.cinematic-reveal-stage.is-story {
  background: #000;
}

.story-open {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 70vh;
  gap: 2.2rem;
}

.story-line {
  position: relative;
  z-index: 2;
  margin: 0;
  max-width: 16ch;
  font-family: Caveat, cursive;
  font-size: clamp(2.6rem, 6vw, 4.8rem);
  font-weight: 600;
  line-height: 1.05;
  color: rgba(255, 255, 255, 0.92);
  animation: story-line-in 0.9s ease;
}

.story-line.is-sky {
  position: fixed;
  top: 5.5vh;
  left: 0;
  right: 0;
  max-width: min(72vw, 36rem);
  margin: 0 auto;
  font-size: clamp(1.7rem, 3.4vw, 2.7rem);
  line-height: 1.12;
  text-align: center;
}

.story-line.is-sky.is-high {
  top: 1.2vh;
  max-width: min(42vw, 20rem);
  font-size: clamp(1.2rem, 2.3vw, 1.8rem);
  line-height: 1.05;
}

.story-line.is-sky.is-crow {
  top: 8vh;
  max-width: min(78vw, 40rem);
}

.story-line.is-crow {
  max-width: 22ch;
  font-family: inherit;
  font-size: clamp(1.5rem, 3.2vw, 2.35rem);
  font-weight: 700;
  letter-spacing: 0.01em;
  color: #f6f1e6;
}

.story-crow {
  position: fixed;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  object-fit: contain;
  object-position: center bottom;
  pointer-events: none;
  animation: story-line-in 1.1s ease;
}

.story-skip {
  position: fixed;
  z-index: 2;
  top: 1.1rem;
  right: 1.3rem;
  border: 0;
  background: transparent;
  color: rgba(255, 255, 255, 0.38);
  font-size: 0.75rem;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

.story-skip.is-left {
  right: auto;
  left: 1.3rem;
}

.story-skip:hover {
  color: rgba(255, 255, 255, 0.7);
}

.brief-open {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  min-height: 62vh;
  width: min(920px, 92vw);
}

.brief-line {
  max-width: 14em;
  text-align: center;
}

.brief-sub {
  margin: 0;
  max-width: 22em;
  font-family: Caveat, cursive;
  font-size: clamp(1.7rem, 3.2vw, 2.5rem);
  font-weight: 600;
  line-height: 1.15;
  text-align: center;
  color: rgba(255, 255, 255, 0.72);
}

.brief-play {
  flex-direction: row;
  gap: clamp(1.5rem, 4vw, 4rem);
  align-items: center;
}

.brief-copy {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.35rem;
  text-align: left;
}

.brief-copy .brief-line,
.brief-copy .brief-sub {
  text-align: left;
}

.brief-phone {
  width: min(15rem, 34vh);
  height: auto;
  flex: none;
  animation: intro-phone-float 3.4s ease-in-out infinite;
}

@media (max-width: 800px) {
  .brief-play {
    flex-direction: column;
  }

  .brief-copy,
  .brief-copy .brief-line,
  .brief-copy .brief-sub {
    align-items: center;
    text-align: center;
  }
}

.brief-dots {
  display: flex;
  gap: 0.55rem;
  z-index: 2;
  padding-bottom: 1.3rem;
}

.brief-dots i {
  width: 1.35rem;
  height: 2px;
  background: rgba(255, 255, 255, 0.28);
}

.brief-dots i.is-on {
  background: #ff4d9a;
}

@keyframes intro-phone-float {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-8px); }
}

@keyframes story-line-in {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: none; }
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

.radial-reveal-stage {
  width: clamp(210px, 30vh, 258px);
  height: clamp(210px, 30vh, 258px);
  margin: 6px auto;
}

.radial-sector-fill {
  position: absolute;
  inset: 14.5%;
  border-radius: 9999px;
  pointer-events: none;
  opacity: 0.85;
}

.radial-ring-svg {
  position: relative;
  z-index: 2;
  filter: drop-shadow(0 0 16px rgba(0, 245, 184, 0.35));
}

.radial-reveal-stage.is-slammed .radial-ring-svg {
  filter: drop-shadow(0 0 24px rgba(255, 225, 77, 0.65));
}

.radial-center-core {
  position: absolute;
  inset: 26%;
  z-index: 6;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.percentage-shockwave-radial {
  position: absolute;
  inset: -6px;
  border-radius: 9999px;
  border: 5px solid #00f5b8;
  box-shadow: 0 0 30px #00f5b8, inset 0 0 20px #00f5b8;
  pointer-events: none;
  z-index: 7;
  animation: shockwave-burst 0.8s cubic-bezier(0.1, 0.9, 0.2, 1) forwards;
}

@keyframes radial-slam-pop {
  0% { transform: scale(0.84); }
  55% { transform: scale(1.16); }
  100% { transform: scale(1); }
}

@keyframes guess-pin-pop {
  0% { opacity: 0; transform: translate(-50%, -50%) scale(0.2); }
  70% { opacity: 1; transform: translate(-50%, -50%) scale(1.15); }
  100% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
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

/* Host time-out: first freeze every animation for 2s, then collapse picture like a CRT into black. */
.is-frozen,
.is-frozen * {
  animation-play-state: paused !important;
  transition: none !important;
}

.crt-picture-off {
  z-index: 80;
  transform-origin: 50% 50%;
  animation: crt-picture-off 0.68s cubic-bezier(0.45, 0, 0.2, 1) forwards;
}

@keyframes crt-picture-off {
  0% {
    transform: scale3d(1, 1, 1);
    filter: brightness(1);
  }
  16% {
    transform: scale3d(1, 1.04, 1);
    filter: brightness(1.85);
  }
  52% {
    transform: scale3d(1, 0.0032, 1);
    filter: brightness(3.2);
  }
  100% {
    transform: scale3d(0, 0.0032, 1);
    filter: brightness(4);
  }
}

.tv-blackout {
  position: fixed;
  inset: 0;
  background: #000;
  pointer-events: none;
}

.tv-blackout.is-behind {
  z-index: 20;
}

.tv-blackout.is-cover {
  z-index: 500;
}

.tv-blackout.is-on {
  animation: tv-black-lift 0.64s ease-in forwards;
}

.tv-off-dot {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 5px;
  height: 5px;
  margin: -2px 0 0 -2px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 0 10px 3px rgba(190, 245, 255, 0.95);
  animation: tv-dot-fade 0.4s ease-out forwards;
}

.tv-on-beam {
  position: absolute;
  inset: 0;
  background: #f4fdff;
  transform-origin: center;
  animation: crt-on-beam 0.64s cubic-bezier(0.2, 0.7, 0.2, 1) forwards;
}

@keyframes tv-dot-fade {
  0% { opacity: 1; transform: scale(1); }
  100% { opacity: 0; transform: scale(0.15); }
}

@keyframes crt-on-beam {
  0% { transform: scale(0, 0.002); opacity: 1; }
  38% { transform: scale(1, 0.002); opacity: 1; }
  100% { transform: scale(1, 1); opacity: 0; }
}

@keyframes tv-black-lift {
  0%, 42% { opacity: 1; }
  100% { opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .crt-picture-off {
    animation: none;
    opacity: 0;
  }
  .tv-off-dot,
  .tv-on-beam,
  .tv-blackout.is-on {
    animation: none;
  }
}
</style>
