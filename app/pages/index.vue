<script setup lang="ts">
import type { GameState, Player, Question, RoundType, QuestionPair, QuestionTriplet, ROUNDS } from '~/server/utils/gameState';
import { bindDebugRuntime } from '~/debug/registry';
import { topicColor as topicColorFor, topicTextColor as topicTextColorFor } from '~/utils/topicColors';
import { createMockGame } from '~/debug/mockGame';
import type { ApplySceneOptions, DebugRoundType, DebugScene } from '~/debug/types';
import type { AvatarSelection } from '~/utils/avatar';
import { decodeAvatarSelection, emptySelection, encodeAvatarSelection, selectionFromPreset } from '~/utils/avatar';
import { gameHasQuestion, useGameFlow } from '~/composables/useGameFlow';
import HostLobby from '~/components/host/HostLobby.vue';
import ResearchSurveyCard, { type SurveyAnswers } from '~/components/player/ResearchSurveyCard.vue';
import JackboxScoreBoard from '~/components/game/JackboxScoreBoard.vue';
import HostOpeningReel from '~/components/game/HostOpeningReel.vue';
import HostTopicWheel from '~/components/game/HostTopicWheel.vue';
import HostQuestionBoard from '~/components/game/HostQuestionBoard.vue';
import HomeLanding from '~/components/landing/HomeLanding.vue';
import HostRoundIntro from '~/components/host/HostRoundIntro.vue';
import HostSurveyProgress from '~/components/host/HostSurveyProgress.vue';
import HostTopBar from '~/components/host/HostTopBar.vue';
import HostRoundResults from '~/components/host/HostRoundResults.vue';
import { ROUND_FACTS, roundTheme } from '~/utils/roundIntro';
import { rankPlayersForResults, scoreDiff } from '~/utils/roundResults';
import { RESULTS_FALL_MS, TOPIC_WHEEL_LOCK_AT_MS, TOPIC_WHEEL_TOTAL_MS } from '~/utils/topicWheel';
import ScrollingName from '~/components/player/ScrollingName.vue';
import PlayerChoiceQuestion from '~/components/player/PlayerChoiceQuestion.vue';
import PlayerWaitSheet from '~/components/player/PlayerWaitSheet.vue';
import PlayerTopicTicker from '~/components/player/PlayerTopicTicker.vue';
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
      href: 'https://fonts.googleapis.com/css2?family=Caveat:wght@600;700&family=Unbounded:wght@700;800;900&family=Rubik:wght@600;700;800;900&display=swap',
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

const landingRef = ref<{ focusRoom: () => void } | null>(null);

const focusRoomInput = () => {
  landingRef.value?.focusRoom();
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

// Wheel timeline (intro → spin → hold) lives in utils/topicWheel so host, phones and the wheel agree.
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

  schedule(TOPIC_WHEEL_LOCK_AT_MS, () => {
    categoryText.value = target;
  });

  const fadeStartMs = TOPIC_WHEEL_TOTAL_MS - TOPIC_WHEEL_FADE_MS;
  schedule(fadeStartMs, () => {
    fadeTopicWheelAudio(TOPIC_WHEEL_FADE_MS);
  });

  schedule(TOPIC_WHEEL_TOTAL_MS, () => {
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
/** Player currently featured (big card + chart callout) while the top three are introduced one by one. */
const spotlightId = ref<string | null>(null);
const resultsRevealReady = ref(false);
// Staged reveal for higher/lower and ordering
const hlRevealPhase = ref<'suspense' | 'showA' | 'showB' | 'winner'>('suspense');
const orderRevealIndex = ref(-1);
const showPointsFor = ref<string[]>([]);
const showFinalScoreFor = ref<string[]>([]);
const displayScores = ref<Record<string, number>>({});
const activePointsBadge = ref<Record<string, boolean>>({});
const scoreSlammed = ref<Record<string, boolean>>({});

type ResultsViewHandle = { listEl: HTMLElement | null };
const resultsViewRef = ref<ResultsViewHandle | null>(null);
const resultsListScrollEl = computed(() => resultsViewRef.value?.listEl ?? null);
const timer = ref(30);

// Results list order: whoever guessed this question best comes first.
const resultsRankedPlayers = computed(() => rankPlayersForResults(game.value));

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
    hostTvPhase.value === 'freeze'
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

/**
 * Results → next question: the results screen drops off the bottom, and the topic wheel
 * (question_intro) takes over from the black underneath. If the server sends another update
 * while the screen is falling, the newest one is applied when it lands.
 */
let pendingNextQuestionSwap: (() => void) | null = null;
/** Phones: next-question update waiting out RESULTS_FALL_MS (see the update-game handler). */
let playerNextQuestionTimer: number | null = null;

function beginNextQuestionTransition(onSwap: () => void) {
  if (!isHostMode.value) {
    onSwap();
    return;
  }
  if (resultsTearTween) {
    pendingNextQuestionSwap = onSwap;
    return;
  }
  clearTvOffTimers();
  if (!document.querySelector('.results-screen-tilt')) {
    resultsScreenFalling.value = false;
    onSwap();
    return;
  }
  pendingNextQuestionSwap = onSwap;
  playResultsScreenFall(() => {
    const swap = pendingNextQuestionSwap;
    pendingNextQuestionSwap = null;
    try {
      swap?.();
    } catch (err) {
      console.error('[next-question] failed to enter question', err);
    }
    // Leaving `results` clears the black under-layer (see the currentScene watcher);
    // if the swap didn't change scene (stale update), clear it here.
    if (currentScene.value === 'results') resultsScreenFalling.value = false;
  });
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
/** Entrance build (~1.5s) plus two seconds of stillness before the chart starts filling. */
const RESULTS_SETTLE_MS = 3500;
/** Hold on the locked answer before the player list starts. */
const RESULTS_LIST_DELAY_MS = 3000;
/** How long each of the three best guessers holds the spotlight. */
const RESULTS_SPOTLIGHT_MS = 2200;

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
  spotlightId.value = null;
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
  const shownAt = performance.now();
  const pause = (ms: number) => new Promise<void>((r) => window.setTimeout(r, Math.max(0, ms)));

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
    // Let the room read the question and the empty chart before anything moves.
    await pause(RESULTS_SETTLE_MS - (performance.now() - shownAt));
    if (!live()) return;
    await animatePercentage(game.value?.currentQuestion?.correctPercentage || 0);
    if (!live()) return;
    await pause(RESULTS_LIST_DELAY_MS);
    if (live()) toPlayers();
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
  if (!game.value) return ROUND_INFO[0]!;
  return ROUND_INFO[game.value.currentRound ?? 0] ?? ROUND_INFO[0]!;
});

const currentRoundTheme = computed(() => roundTheme(game.value?.currentRound ?? 0));


// Exact beat timestamps (ms from round_intro start) synced to the 48.56s Round 1 narrator + BG music track:
// 0–8.8s title, 8.8–16.4s survey, 16.4–30.2s device, 30.2–38.6s slider, 38.6–48.6s scoring.
const ROUND1_REEL_CUES_MS = [16400, 30200, 38600] as const;

const currentRoundSlide = ref(0);
let roundSlideTimer: number | null = null;
let roundSlideDelayTimer: number | null = null;
let roundSlideCueTimers: number[] = [];

const currentRoundFactsList = computed(() => {
  const roundIdx = game.value?.currentRound ?? 0;
  return ROUND_FACTS[roundIdx] ?? ROUND_FACTS[0]!;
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
    resultsTearTween?.kill();
    resultsTearTween = null;
    resultsScreenFalling.value = false;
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
        const roundType = typeof route.query.round === 'string' ? route.query.round as DebugRoundType : undefined;
        applyDebugScene(route.query.scene as DebugScene, {
          isHost: route.query.host !== '0',
          roundType,
          play: route.query.play === '1',
        });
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
    // A newer state supersedes one still waiting out the results fall (it carries everything).
    if (playerNextQuestionTimer !== null) {
      window.clearTimeout(playerNextQuestionTimer);
      playerNextQuestionTimer = null;
    }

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

    // Phones: hold the next question while the TV's results screen falls away, so the
    // phone's topic ticker lands on the topic together with the host's wheel, not before it.
    const playerNextQuestion =
      !isHostMode.value &&
      prev?.status === 'ROUND_RESULTS' &&
      updatedGame.status === 'PLAYING';
    if (playerNextQuestion) {
      playerNextQuestionTimer = window.setTimeout(() => {
        playerNextQuestionTimer = null;
        if (previewActive.value) return;
        applyGameUpdate(prev, updatedGame);
      }, RESULTS_FALL_MS);
      return;
    }

    applyGameUpdate(prev, updatedGame);
  });

  const applyGameUpdate = (prev: GameState | null, updatedGame: GameState) => {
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
  };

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
  pendingNextQuestionSwap = null;
  if (playerNextQuestionTimer !== null) window.clearTimeout(playerNextQuestionTimer);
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
const revealPlayersSequentially = async (totalPlayers: number, live: () => boolean = () => true) => {
  const pause = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
  const ranked = resultsRankedPlayers.value;
  const answered = (p?: Player) => p !== undefined && game.value?.answers?.[p.id] != null;
  let index = 0;

  // The three best guessers get the stage one at a time: big card + their mark on the chart.
  while (index < Math.min(3, totalPlayers) && answered(ranked[index])) {
    revealedPlayerIndex.value = index;
    spotlightId.value = ranked[index]!.id;
    playSfx('player_slide_in.mp3', 0.6);
    await pause(RESULTS_SPOTLIGHT_MS);
    if (!live()) return;
    spotlightId.value = null;
    await pause(380);
    if (!live()) return;
    index++;
  }

  // Everyone else files in quickly.
  const rest = totalPlayers - index;
  const stepDelay = Math.max(35, Math.min(120, Math.floor(1200 / Math.max(1, rest))));
  for (let n = 0; index < totalPlayers; index++, n++) {
    revealedPlayerIndex.value = index;
    if (n % 4 === 0 || rest <= 6) playSfx('player_slide_in.mp3', 0.5);
    await pause(stepDelay);
    if (!live()) return;
  }

  await pause(600);
  if (!live()) return;
  resultsPhase.value = 'points';
  void revealPointsWave(live);
};

// Results cards slide in (animation lives in HostRoundResults); the sound lives here with the other sfx.
const onResultsDrift = () => {
  playSfx('player_slide_in.mp3', 0.65);
  synthWhoosh(0.18);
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
    // Rest on the best guessers, not the bottom of the list.
    await new Promise((r) => window.setTimeout(r, 900));
    if (!live()) return;
    resultsListScrollEl.value?.scrollTo({ top: 0, behavior: 'smooth' });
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

const resultsTopic = computed(() => {
  const label = resolveQuestionTopicLabel(game.value);
  const color = topicColorFor(label);
  return { label, color, text: topicTextColorFor(color) };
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

/** Fills the chart to `target`, accelerating into the cymbal hit. Resolves when the answer locks. */
const animatePercentage = (target: number) => new Promise<void>((resolve) => {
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
    if (gen !== percentDropGen) { resolve(); return; }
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
    // Starts slow and keeps speeding up, stopping dead on the answer.
    const ease = Math.pow(t, 2.3);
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
    resolve();
  };
  percentDropRaf = requestAnimationFrame(step);
});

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

const getScoreDiff = (playerId: string) => scoreDiff(game.value, playerId);
</script>

<template>
  <div
    class="min-h-screen text-white font-sans overflow-hidden relative"
    :class="[
      !game && !isHostMode ? 'bg-[#b9d4ea]' : 'bg-[#0a0515]',
      hostTvPhase === 'freeze' && 'is-frozen',
      hostTvPhase === 'collapse' && 'crt-picture-off',
    ]"
  >
    <Teleport to="body">
      <!-- Black under-layer revealed while the results screen falls away (results → next question) -->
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
        :question-number="(game?.currentQuestionInRound ?? 0) + 1"
        :question-count="currentRoundInfo.questionCount"
        :frozen="topicWheelFrozen"
        :spin-key="topicWheelSpinKey"
        :muted="isMuted"
        @locked="categoryText = topicWheelTarget"
      />

      <!-- Fallback simple TV blackout for non-host or background safety -->
      <div
        v-if="hostTvPhase !== 'idle'"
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
        class="question-bg-video absolute inset-0 z-[1] w-full h-full min-w-full min-h-full object-cover object-center pointer-events-none transition-opacity duration-200"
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
        class="question-bg-video absolute inset-0 z-[2] w-full h-full min-w-full min-h-full object-cover object-center pointer-events-none transition-opacity duration-200"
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
        <HostTopBar
          v-if="game && isHostMode && !isHostLobby && currentScene !== 'game_intro' && !hostRoundOnReel && !(currentScene === 'question' && hostQuestionClip === 'enter')"
          :room-code="game.roomCode"
          :host-display="currentHostDisplay"
          :question-stage="isHostQuestionBg"
          :music-started="musicStarted"
          :muted="isMuted"
          @toggle-mute="toggleMute"
        />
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
        <HomeLanding
          v-if="!game"
          ref="landingRef"
          v-model:name="name"
          v-model:room="roomInput"
          :saved-session="savedSession"
          :is-reconnecting="isReconnecting"
          :reconnect-error-msg="reconnectErrorMsg"
          :note-avatars="homeNoteAvatars"
          @join="joinGame"
          @scan="openQrScanner"
          @reconnect="triggerManualReconnect"
          @dismiss-session="discardSavedSession"
        />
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
          <PlayerWaitSheet
            v-if="currentScene === 'game_intro' && !isHostMode"
            tone="amber"
            title="Смотри на экран!"
            subtitle="Ведущий знакомит всех с правилами игры"
            status="Вы в игре • Скоро старт"
            status-dot="bg-emerald-500 animate-ping"
          >
            <template #icon>
              <svg class="w-8 h-8 text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect>
                <line x1="8" y1="21" x2="16" y2="21"></line>
                <line x1="12" y1="17" x2="12" y2="21"></line>
              </svg>
            </template>
          </PlayerWaitSheet>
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
          <HostRoundIntro
            v-if="currentScene === 'round_intro' && isHostMode && !hostRoundOnReel"
            :room-code="game?.roomCode"
            :theme="currentRoundTheme"
            :round-name="currentRoundInfo.name"
            :facts="currentRoundFactsList"
            :slide-index="currentRoundSlide"
            @select="selectRoundSlide"
            @prev="prevRoundSlide"
            @next="nextRoundSlide"
          />
        </Transition>

        <!-- PLAYER VIEW: Waiting during round intro (Docked bottom white sheet) -->
        <Transition name="fade">
          <PlayerWaitSheet
            v-if="currentScene === 'round_intro' && !isHostMode"
            tone="indigo"
            tight
            :kicker="currentRoundTheme.numberLabel"
            title="Смотри на экран!"
            subtitle="Ведущий объясняет правила раунда"
            status="Приготовьтесь отвечать"
            status-dot="bg-amber-500 animate-ping"
          >
            <template #icon>
              <svg class="w-8 h-8 text-indigo-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
              </svg>
            </template>
          </PlayerWaitSheet>
        </Transition>

        <!-- VIEW: QUESTION INTRO (Host uses teleported HostTopicWheel above) -->

        <!-- PLAYER VIEW: Waiting during question intro / Q1 entrance (Docked bottom white sheet) -->
        <Transition name="fade">
          <PlayerWaitSheet
            v-if="(currentScene === 'question_intro' || (currentScene === 'question' && !isQuestionLive)) && !isHostMode"
            tone="sky"
            :title="categoryText ? 'Тема выбрана!' : 'Выбираем тему…'"
            :subtitle="categoryText ? 'Вопрос сейчас появится здесь' : 'Смотрите на экран — колесо крутится'"
            subtitle-class="mb-3"
            :status="categoryText ? 'Приготовьтесь отвечать' : 'Приготовьтесь отвечать со смартфона'"
            status-dot="bg-sky-500 animate-ping"
          >
            <template #icon>
              <svg class="w-8 h-8 text-sky-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="10"></circle>
                <circle cx="12" cy="12" r="6"></circle>
                <circle cx="12" cy="12" r="2"></circle>
              </svg>
            </template>
            <PlayerTopicTicker :topic="categoryText" />
          </PlayerWaitSheet>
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
          <PlayerChoiceQuestion
            v-if="showQuestion && !isHostMode && gameHasQuestion(game) && !isPlayerSliderHud"
            :game="game"
            :round="currentRoundInfo"
            :progress-percent="(questionsAnsweredSoFar + 1) / totalQuestions * 100"
            :has-guessed="hasGuessed"
            :current-player-id="currentPlayerId"
            :ordering-items="orderingItems"
            @choose="submitHigherLower"
            @move="moveOrderItem"
            @submit="submitGuess"
          />
        </Transition>

        <!-- VIEW: ROUND RESULTS - The Jackbox Survey Scramble Authentic Presentation -->
        <HostRoundResults
          v-if="currentScene === 'results' && (isHostMode || !mainActivitiesOnlyOnHost) && game"
          ref="resultsViewRef"
          :game="game"
          :ranked-players="resultsRankedPlayers"
          :topic="resultsTopic"
          :reveal-ready="resultsRevealReady"
          :falling="resultsScreenFalling"
          :bg-glitch-on="bgGlitchOn"
          :revealed-percentage="revealedPercentage"
          :percent-target="percentTarget"
          :arc-percent="radialArcPercent"
          :slammed="isPercentageSlammed"
          :revealed-player-index="revealedPlayerIndex"
          :spotlight-id="spotlightId"
          :hl-reveal-phase="hlRevealPhase"
          :order-reveal-index="orderRevealIndex"
          :active-points-badge="activePointsBadge"
          :score-slammed="scoreSlammed"
          :display-scores="displayScores"
          @drift="onResultsDrift"
        />

        <!-- PLAYER VIEW: Waiting during results (Docked bottom white sheet) -->
        <Transition name="fade">
          <PlayerWaitSheet
            v-if="currentScene === 'results' && !isHostMode && mainActivitiesOnlyOnHost && !isPlayerSliderHud"
            tone="amber"
            title="Смотри на экран!"
            subtitle="Результаты показываются на главном экране"
            status="Идёт подсчёт баллов..."
            status-dot="bg-sky-500 animate-pulse"
          >
            <template #icon>
              <svg class="w-8 h-8 text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"></path>
                <circle cx="12" cy="12" r="3"></circle>
              </svg>
            </template>
          </PlayerWaitSheet>
        </Transition>

        <!-- VIEW: ROUND LEADERBOARD (Jackbox 3D Scoreboard after each round) -->
        <Transition name="fade">
          <div v-if="currentScene === 'round_leaderboard'" class="w-full flex-1 flex flex-col items-center">
            <div v-if="isHostMode" class="w-full">
              <JackboxScoreBoard
                :players="game?.players || []"
                :title="'счёт'"
                :subtitle="`Раунд ${(game?.currentRound || 0) + 1}`"
                :room-code="game?.roomCode"
                :is-host="true"
                :leader-changed="leaderChangedThisQuestion"
                :is-last-round="isLastRound"
                :muted="isMuted"
                @advance="advanceFromLeaderboard"
              />
            </div>
            <PlayerWaitSheet
              v-else
              tone="amber"
              tight
              title="Итоги раунда"
              subtitle="Смотри своё место на большом экране!"
              status="Скоро следующий раунд"
              status-dot="bg-emerald-500 animate-pulse"
            >
              <template #icon>
                <svg class="w-8 h-8 text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"></path>
                  <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"></path>
                  <path d="M4 22h16"></path>
                  <path d="M10 14.66V17c0 .55-.45 1-1 1H7v4h10v-4h-2c-.55 0-1-.45-1-1v-2.34"></path>
                  <path d="M6 4h12a2 2 0 0 1 2 2v3a6 6 0 0 1-6 6h0a6 6 0 0 1-6-6V6a2 2 0 0 1 2-2Z"></path>
                </svg>
              </template>
              <div v-if="myPlacement" class="player-placement-card">
                <div class="text-xs font-bold text-[#5b7390] mb-0.5">Ваше текущее место</div>
                <div class="text-3xl font-black text-[#16385c] font-mono">#{{ myPlacement.rank }}</div>
                <div class="text-sm font-bold text-emerald-600 font-mono">{{ myPlacement.score }} очков</div>
              </div>
            </PlayerWaitSheet>
          </div>
        </Transition>

        <!-- VIEW: RESEARCH SURVEY (Before final results and podium) -->
        <Transition name="fade">
          <div v-if="currentScene === 'survey'" class="w-full flex flex-col items-center justify-center">
            
            <!-- HOST VIEW: Progress & Player readiness -->
            <HostSurveyProgress
              v-if="isHostMode"
              :players="game?.players || []"
              :survey-ready="game?.surveyReady"
              :finishing="surveyFinishing"
              @finish="finishSurveyAndShowResults"
            />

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
                :title="'счёт'"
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
            <PlayerWaitSheet
              v-else
              tone="amber"
              title="Игра завершена!"
              subtitle="Победитель объявляется на главном экране!"
            >
              <template #icon>
                <svg class="w-8 h-8 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
                </svg>
              </template>
              <div v-if="myPlacement" class="player-placement-card">
                <div class="text-xs font-bold text-[#5b7390] mb-1">Ваш результат</div>
                <div class="text-4xl font-black text-[#16385c] font-mono mb-1">#{{ myPlacement.rank }}</div>
                <div class="text-base font-black text-emerald-600 font-mono">{{ myPlacement.score }} очков</div>
              </div>
              <template #footer>
                <button
                  type="button"
                  class="btn-jackbox btn-blue px-6 py-2.5 text-sm font-black w-full"
                  @click="returnToMenu"
                >
                  ← В главное меню
                </button>
              </template>
            </PlayerWaitSheet>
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

/* Crop the source clips' bottom-right corner (generator watermark). Anchored top-right so the host stays in frame. */
.question-bg-video {
  transform: scale(1.085);
  transform-origin: 100% 0%;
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
