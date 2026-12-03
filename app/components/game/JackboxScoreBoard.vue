<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onUnmounted, watch } from 'vue';
import type { Player } from '~/server/utils/gameState';
import PlayerGameAvatar from '~/components/player/GameAvatar.vue';
import ScrollingName from '~/components/player/ScrollingName.vue';
import { useVoiceHost } from '~/composables/useVoiceHost';
import { playSfxSample, synthWhoosh } from '~/utils/soundSynthesizer';

const props = withDefaults(defineProps<{
  players: Player[];
  title?: string;
  subtitle?: string;
  roomCode?: string;
  isFinal?: boolean;
  isHost?: boolean;
  autoBreakout?: boolean;
  /** Did the leader change on the last question (drives the "new leader" comment). */
  leaderChanged?: boolean;
  /** After the last round the next stop is the survey, so the "next round!" line is skipped. */
  isLastRound?: boolean;
  /** Host muted the sound: skip narrator lines (timeline still runs). */
  muted?: boolean;
}>(), {
  title: 'счёт',
  subtitle: 'Раунд 1',
  roomCode: '',
  isFinal: false,
  isHost: true,
  autoBreakout: false,
  leaderChanged: false,
  isLastRound: false,
  muted: false,
});

const emit = defineEmits<{
  advance: [];
  menu: [];
  celebrate: [];
}>();

let firstPlaceAudio: HTMLAudioElement | null = null;

function playFirstPlaceSting() {
  if (props.muted || !props.isHost) return;
  if (!firstPlaceAudio) firstPlaceAudio = new Audio('/audio/sfx/first-place.mp3');
  firstPlaceAudio.currentTime = 0;
  firstPlaceAudio.volume = 0.92;
  void firstPlaceAudio.play().catch(() => {});
  emit('celebrate');
}

const voiceHost = useVoiceHost({ isMuted: () => props.muted || !props.isHost });

// Round scoreboard timeline (ms): rank digits are visible immediately, the players pop in
// PLAYERS_REVEAL_DELAY_MS after the narrator starts, then we hold HOLD_AFTER_PLAYERS_MS more.
// The actual advance also waits for every voice line to finish, so nothing gets cut.
const PLAYERS_REVEAL_DELAY_MS = 6000;
const HOLD_AFTER_PLAYERS_MS = 15000;

const playersRevealed = ref(false);
const advancing = ref(false);
let mounted = true;
let timelineGen = 0;
let timelineTimers: number[] = [];

const clearTimeline = () => {
  timelineTimers.forEach((t) => window.clearTimeout(t));
  timelineTimers = [];
};
const wait = (ms: number) => new Promise<void>((r) => {
  timelineTimers.push(window.setTimeout(r, ms));
});

// Sort players by score descending
const ranked = computed(() => {
  return [...props.players].sort((a, b) => b.score - a.score);
});

// Row 1: Places 1, 2, 3 (Hierarchical podium: 1 > 2 > 3)
const row1Players = computed(() => ranked.value.slice(0, 3));

// Row 2: Places 4, 5, 6 (and 7, 8) - All uniform compact size
const row2Players = computed(() => ranked.value.slice(3, 8));

// Places 9..32 (For up to 32 players)
const restPlayers = computed(() => ranked.value.slice(8));

// Tilts for natural quirky Jackbox character poses
const row1Tilts = [-5, 6, -4];
const row2Tilts = [5, -6, 4, -5, 6];

// Final Winner Reveal flow
// In final: Show dramatic unboxed winner reveal FIRST (without buttons), then automatically proceed to the full scoreboard
const showWinnerReveal = ref(false);
const revealSecondsLeft = ref(7);
let revealTimer: ReturnType<typeof setInterval> | null = null;
const showAllDrawer = ref(false);

const winnerWaitingForVoice = ref(false);

// ── Payoff: Ворона gives her pink glasses to the winner ─────────────────────
// Optional cutscene (Ворона holds the glasses out to the camera, ending with them centred in frame);
// the coded glasses take off from that spot. Without the file the glasses just float in and fly.
const CROW_GLASSES_VIDEO = '/video/crow-glasses.webm';
/** Glasses box inside a 512² avatar (measured from avatars/glasses/sunglasses.png). */
const GLASSES_ON_AVATAR = { cx: 0.496, cy: 0.479, w: 0.75 };
const WINNER_AVATAR_SIZE = 250;
/** Fallback (no video): where in the line the glasses take off — on «…новый любимый агент!». */
const GIFT_FLY_AT_MS = 5200;
const GIFT_FLY_MS = 760;

type GiftPhase = 'off' | 'video' | 'hover' | 'fly' | 'landed';
const giftPhase = ref<GiftPhase>('off');
/** Once given, the winner keeps the glasses on the final podium too. */
const giftGiven = ref(false);
const glassesVideoReady = ref(false);
const glassesVideo = ref<HTMLVideoElement | null>(null);
const winnerAvatarEl = ref<HTMLElement | null>(null);
const flyStyle = ref<Record<string, string>>({});

/** Winner's own glasses come off once Ворона's are on. */
const winnerAvatarForGift = computed(() => {
  const avatar = ranked.value[0]?.avatar ?? '';
  if (!giftGiven.value) return avatar;
  const parts = avatar.split('|');
  if (parts.length === 6) parts[4] = 'none';
  else if (parts.length === 5) parts[3] = 'none';
  return parts.join('|');
});

const giftSfx = (key: 'glasses_ting' | 'whoosh', volume: number) => {
  if (props.muted || !props.isHost) return;
  playSfxSample(key, volume, key === 'whoosh' ? () => synthWhoosh(0.2) : undefined);
};

const glassesTargetRect = () => {
  const el = winnerAvatarEl.value;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const w = r.width * GLASSES_ON_AVATAR.w;
  return { x: r.left + r.width * GLASSES_ON_AVATAR.cx, y: r.top + r.height * GLASSES_ON_AVATAR.cy, w };
};

const playGlassesGift = async (isLive: () => boolean) => {
  if (!isLive()) return;
  const line = voiceHost.playSlot('ending_glasses');
  const started = performance.now();

  // Start pose: big and centred (where the video leaves them), or small, hovering above the winner.
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const fromVideo = glassesVideoReady.value;
  flyStyle.value = fromVideo
    ? { left: `${vw / 2}px`, top: `${vh * 0.46}px`, width: `${Math.min(vw * 0.42, 620)}px`, transform: 'translate(-50%, -50%) rotate(0deg)' }
    : { left: `${vw / 2}px`, top: `${vh * 0.14}px`, width: '150px', transform: 'translate(-50%, -50%) rotate(-8deg)' };

  if (fromVideo) {
    giftPhase.value = 'video';
    await nextTick();
    const video = glassesVideo.value;
    if (video) {
      video.currentTime = 0;
      video.muted = props.muted;
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        video.addEventListener('ended', done, { once: true });
        video.addEventListener('error', done, { once: true });
        window.setTimeout(done, 16000);
        void video.play().catch(done);
      });
    }
  } else {
    giftPhase.value = 'hover';
    await wait(Math.max(0, GIFT_FLY_AT_MS - (performance.now() - started)));
  }
  if (!isLive()) return;

  // Fly onto the winner's eyes.
  giftPhase.value = 'fly';
  await nextTick();
  const target = glassesTargetRect();
  giftSfx('whoosh', 0.35);
  if (target) {
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    flyStyle.value = { left: `${target.x}px`, top: `${target.y}px`, width: `${target.w}px`, transform: 'translate(-50%, -50%) rotate(360deg)' };
  }
  await wait(GIFT_FLY_MS);
  if (!isLive()) return;
  giftPhase.value = 'landed';
  giftGiven.value = true;
  giftSfx('glasses_ting', 0.7);

  await line.catch(() => {});
  if (!isLive()) return;
  await wait(2600);
};

let giftGen = 0;

const startWinnerSequence = () => {
  giftGen += 1;
  giftPhase.value = 'off';
  if (!props.isFinal || !ranked.value[0]) {
    showWinnerReveal.value = false;
    return;
  }
  showWinnerReveal.value = true;
  winnerWaitingForVoice.value = false;
  revealSecondsLeft.value = 7;
  playFirstPlaceSting();
  playersRevealed.value = true; // final board: everyone is shown as soon as the curtain lifts
  const shout = voiceHost.playWinnerShout();

  if (revealTimer) clearInterval(revealTimer);
  revealTimer = setInterval(() => {
    revealSecondsLeft.value--;
    if (revealSecondsLeft.value <= 0) {
      if (revealTimer) clearInterval(revealTimer);
      revealTimer = null;
      // Some winner takes run ~12s: hold the spotlight until the narrator has finished.
      winnerWaitingForVoice.value = true;
      const gen = ++giftGen;
      const live = () => mounted && showWinnerReveal.value && gen === giftGen;
      void shout.then(async () => {
        if (!live()) return;
        await playGlassesGift(live);
        if (!live()) return;
        goToScoreboard();
      });
    }
  }, 1000);
};

const goToScoreboard = () => {
  if (revealTimer) {
    clearInterval(revealTimer);
    revealTimer = null;
  }
  winnerWaitingForVoice.value = false;
  if (!showWinnerReveal.value) return;
  giftGen += 1;
  glassesVideo.value?.pause();
  showWinnerReveal.value = false;
  void voiceHost.playWinnerToScoreboard();
};

const replayWinner = () => {
  startWinnerSequence();
};

/** Manual skip by the host: advance right away (intentionally cuts whatever is playing). */
const handleAdvance = () => {
  if (advancing.value) return;
  advancing.value = true;
  timelineGen += 1;
  clearTimeline();
  emit('advance');
};

const handleMenu = () => {
  void voiceHost.playGameGoodbye();
  emit('menu');
};

/**
 * Round scoreboard: enter line → (players at +6s) → comment line → hold → "next round" line → advance.
 * Every step is gated on audio completion, with the fixed delays as minimums, not maximums.
 */
const runRoundTimeline = async () => {
  const gen = ++timelineGen;
  const live = () => mounted && gen === timelineGen && !props.isFinal;
  playersRevealed.value = false;
  advancing.value = false;

  const enter = voiceHost.playLeaderboardEnter();
  const revealAt = wait(PLAYERS_REVEAL_DELAY_MS).then(() => {
    if (live()) playersRevealed.value = true;
  });

  await enter;
  if (!live()) return;
  await voiceHost.playLeaderboardComment(props.leaderChanged);
  if (!live()) return;

  // Players must be on screen for HOLD_AFTER_PLAYERS_MS, measured from the moment they appeared.
  await revealAt;
  if (!live()) return;
  await wait(HOLD_AFTER_PLAYERS_MS);
  if (!live()) return;
  await voiceHost.whenIdle();
  if (!live()) return;

  if (!props.isLastRound) {
    await voiceHost.playLeaderboardNextRound();
    if (!live()) return;
  }
  advancing.value = true;
  emit('advance');
};

onMounted(() => {
  mounted = true;
  if (props.isFinal) {
    void fetch(CROW_GLASSES_VIDEO, { method: 'HEAD' })
      .then((res) => {
        glassesVideoReady.value = res.ok && (res.headers.get('content-type') ?? '').startsWith('video/');
      })
      .catch(() => {});
    startWinnerSequence();
  } else {
    void runRoundTimeline();
  }
});

watch(() => props.isFinal, (val) => {
  if (val) {
    timelineGen += 1;
    clearTimeline();
    startWinnerSequence();
  } else {
    showWinnerReveal.value = false;
  }
});

onUnmounted(() => {
  mounted = false;
  timelineGen += 1;
  firstPlaceAudio?.pause();
  clearTimeline();
  if (revealTimer) {
    clearInterval(revealTimer);
    revealTimer = null;
  }
});
</script>

<template>
  <div class="jackbox-board-root board-studio-bg">
    <!-- Ворона's glasses (shared by the gift and the podium) -->
    <svg width="0" height="0" class="absolute" aria-hidden="true">
      <defs>
        <symbol id="crow-glasses-shape" viewBox="0 0 220 80">
          <path d="M8 22 Q4 10 18 8 L92 12 Q104 14 102 30 Q98 62 66 66 Q30 68 16 50 Q8 38 8 22 Z" fill="rgba(255, 190, 220, 0.45)" stroke="#ff3b8d" stroke-width="9" stroke-linejoin="round" />
          <path d="M212 22 Q216 10 202 8 L128 12 Q116 14 118 30 Q122 62 154 66 Q190 68 204 50 Q212 38 212 22 Z" fill="rgba(255, 190, 220, 0.45)" stroke="#ff3b8d" stroke-width="9" stroke-linejoin="round" />
          <path d="M100 24 Q110 14 120 24" fill="none" stroke="#ff3b8d" stroke-width="8" stroke-linecap="round" />
          <path d="M30 22 L52 20" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity="0.9" />
          <path d="M140 22 L162 20" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity="0.9" />
        </symbol>
      </defs>
    </svg>
    
    <!-- SUNBURST WATERMARK BACKGROUND (Classic Jackbox Style Edge-to-Edge) -->
    <div class="board-studio-rays" aria-hidden="true"></div>
    <div class="board-studio-dots" aria-hidden="true"></div>
    <div class="jackbox-vignette" aria-hidden="true"></div>

    <!-- ============================================================= -->
    <!-- VIEW A: WINNER REVEAL (Final Winner Spotlight without buttons) -->
    <!-- ============================================================= -->
    <Transition name="winner-curtain">
      <div
        v-if="showWinnerReveal && isFinal && ranked[0]"
        class="winner-reveal-stage"
        @click="goToScoreboard"
      >
        <!-- Gold Flash on appearance -->
        <div class="winner-flash" aria-hidden="true"></div>

        <!-- Confetti Particles -->
        <div class="confetti-container" aria-hidden="true">
          <span v-for="c in 36" :key="c" :class="`confetti-piece c-${c % 6}`"></span>
        </div>

        <!-- Taped Winner Header Stamp -->
        <div class="winner-tape-stamp">
          <span class="winner-stamp-star">★</span>
          <span class="winner-stamp-text">ПОБЕДИТЕЛЬ ИГРЫ</span>
          <span class="winner-stamp-star">★</span>
        </div>

        <!-- Giant Character in action (Unboxed, natural silhouette) -->
        <div class="winner-hero-mount">
          <div class="winner-avatar-glow">
            <div ref="winnerAvatarEl" class="winner-avatar-box">
              <PlayerGameAvatar
                :avatar="winnerAvatarForGift"
                :alt="ranked[0].name"
                :size="WINNER_AVATAR_SIZE"
              />
              <!-- Ворона's glasses, once they've landed (sway with the avatar) -->
              <svg
                v-if="giftPhase === 'landed'"
                class="crow-glasses is-worn"
                :style="{ left: `${GLASSES_ON_AVATAR.cx * 100}%`, top: `${GLASSES_ON_AVATAR.cy * 100}%`, width: `${GLASSES_ON_AVATAR.w * 100}%` }"
                viewBox="0 0 220 80"
                aria-hidden="true"
              ><use href="#crow-glasses-shape" /></svg>
              <span v-if="giftPhase === 'landed'" class="crow-glasses-sparkle" aria-hidden="true">✦</span>
            </div>
            <span class="winner-crown">👑</span>
          </div>
          <div v-if="giftPhase === 'landed'" class="crow-glasses-chip">🕶 ОЧКИ ВОРОНЫ</div>
        </div>

        <!-- Bold Comic Winner Name -->
        <h1 class="winner-title-name">
          <ScrollingName :name="ranked[0].name" />
        </h1>

        <!-- Solid Black Score Tape -->
        <div class="winner-score-plaque">
          <span class="winner-score-label">ИТОГОВЫЙ СЧЁТ</span>
          <span class="winner-score-num">{{ ranked[0].score }}</span>
        </div>

        <!-- The gift: optional cutscene, then the glasses flying onto the winner -->
        <Transition name="fade">
          <video
            v-if="glassesVideoReady && giftPhase === 'video'"
            ref="glassesVideo"
            class="crow-glasses-video"
            :src="CROW_GLASSES_VIDEO"
            playsinline
            preload="auto"
          />
        </Transition>
        <svg
          v-if="giftPhase === 'hover' || giftPhase === 'fly'"
          class="crow-glasses is-flying"
          :class="`is-${giftPhase}`"
          :style="flyStyle"
          viewBox="0 0 220 80"
          aria-hidden="true"
        ><use href="#crow-glasses-shape" /></svg>

        <!-- Auto-progress indicator (Click anywhere to skip, NO intrusive buttons!) -->
        <div v-show="giftPhase === 'off'" class="winner-auto-bar">
          <div class="winner-bar-text">
            <span v-if="revealSecondsLeft > 0">Общий счёт через {{ revealSecondsLeft }}с</span>
            <span v-else>🎙 Секунду...</span>
            <span class="winner-tap-hint">• нажмите в любое место, чтобы перейти сразу →</span>
          </div>
          <div class="winner-progress-track">
            <div
              class="winner-progress-fill"
              :style="{ width: `${((6 - revealSecondsLeft) / 6) * 100}%` }"
            ></div>
          </div>
        </div>

      </div>
    </Transition>

    <!-- ============================================================= -->
    <!-- VIEW B: FULL SCOREBOARD (2 Rows: 1>2>3 on top, 4 5 6 on bottom)-->
    <!-- ============================================================= -->
    <div v-show="!showWinnerReveal" class="full-scoreboard-content" :class="{ 'players-hidden': !playersRevealed }">
      
      <!-- TOP-LEFT: VINTAGE TAPE STAMP -->
      <div class="stamp-container">
        <div class="paper-stamp">
          <span class="stamp-sub">{{ subtitle }}</span>
          <span class="stamp-title">{{ title }}</span>
        </div>
      </div>

      <!-- MAIN STAGE: 2 ROWS PODIUM -->
      <div class="stage-grid-wrapper">
        
        <!-- ROW 1: TOP 3 PODIUM (1 is biggest, 2 is smaller than 1, 3 is smaller than 2) -->
        <div class="numbers-row top-podium-row">
          
          <!-- #1 CHAMPION (BIGGEST) -->
          <div
            v-if="row1Players[0]"
            class="number-col rank-col-1"
          >
            <div class="number-pillar">
              <div class="giant-3d-num rank-1-num">
                1
              </div>
              <div
                class="avatar-mount rank-1-mount"
                :style="{ transform: `rotate(${row1Tilts[0]}deg)` }"
              >
                <div class="avatar-halo is-first">
                  <div class="winner-avatar-box">
                    <PlayerGameAvatar
                      :avatar="isFinal && giftGiven ? winnerAvatarForGift : row1Players[0].avatar"
                      :alt="row1Players[0].name"
                      :size="145"
                    />
                    <svg
                      v-if="isFinal && giftGiven"
                      class="crow-glasses is-worn is-podium"
                      :style="{ left: `${GLASSES_ON_AVATAR.cx * 100}%`, top: `${GLASSES_ON_AVATAR.cy * 100}%`, width: `${GLASSES_ON_AVATAR.w * 100}%` }"
                      viewBox="0 0 220 80"
                      aria-hidden="true"
                    ><use href="#crow-glasses-shape" /></svg>
                  </div>
                  <span class="crown-badge">👑</span>
                </div>
              </div>
              <div class="black-nameplate rank-1-plate">
                <div class="nameplate-name">
                  <ScrollingName :name="row1Players[0].name" />
                </div>
                <div class="nameplate-score rank-1-score">
                  {{ row1Players[0].score }}
                </div>
              </div>
            </div>
          </div>

          <!-- #2 RUNNER UP (SMALLER THAN 1) -->
          <div
            v-if="row1Players[1]"
            class="number-col rank-col-2"
          >
            <div class="number-pillar">
              <div class="giant-3d-num rank-2-num">
                2
              </div>
              <div
                class="avatar-mount rank-2-mount"
                :style="{ transform: `rotate(${row1Tilts[1]}deg)` }"
              >
                <div class="avatar-halo">
                  <PlayerGameAvatar
                    :avatar="row1Players[1].avatar"
                    :alt="row1Players[1].name"
                    :size="115"
                  />
                </div>
              </div>
              <div class="black-nameplate rank-2-plate">
                <div class="nameplate-name">
                  <ScrollingName :name="row1Players[1].name" />
                </div>
                <div class="nameplate-score rank-2-score">
                  {{ row1Players[1].score }}
                </div>
              </div>
            </div>
          </div>

          <!-- #3 THIRD PLACE (SMALLER THAN 2) -->
          <div
            v-if="row1Players[2]"
            class="number-col rank-col-3"
          >
            <div class="number-pillar">
              <div class="giant-3d-num rank-3-num">
                3
              </div>
              <div
                class="avatar-mount rank-3-mount"
                :style="{ transform: `rotate(${row1Tilts[2]}deg)` }"
              >
                <div class="avatar-halo">
                  <PlayerGameAvatar
                    :avatar="row1Players[2].avatar"
                    :alt="row1Players[2].name"
                    :size="95"
                  />
                </div>
              </div>
              <div class="black-nameplate rank-3-plate">
                <div class="nameplate-name">
                  <ScrollingName :name="row1Players[2].name" />
                </div>
                <div class="nameplate-score rank-3-score">
                  {{ row1Players[2].score }}
                </div>
              </div>
            </div>
          </div>

        </div>

        <!-- ROW 2: PLACES 4, 5, 6 (AND 7, 8) - ALL UNIFORM SIZE -->
        <div v-if="row2Players.length > 0" class="numbers-row bottom-uniform-row">
          <div
            v-for="(player, idx) in row2Players"
            :key="player.id"
            class="number-col rank-col-uniform"
          >
            <div class="number-pillar">
              <!-- Uniform 3D Number Glyph -->
              <div class="giant-3d-num rank-uniform-num">
                {{ idx + 4 }}
              </div>

              <!-- Uniform Avatar -->
              <div
                class="avatar-mount rank-uniform-mount"
                :style="{ transform: `rotate(${row2Tilts[idx % row2Tilts.length]}deg)` }"
              >
                <div class="avatar-halo">
                  <PlayerGameAvatar
                    :avatar="player.avatar"
                    :alt="player.name"
                    :size="95"
                  />
                </div>
              </div>

              <!-- Uniform Solid Black Tape Nameplate & Score -->
              <div class="black-nameplate rank-uniform-plate">
                <div class="nameplate-name">
                  <ScrollingName :name="player.name" />
                </div>
                <div class="nameplate-score rank-uniform-score">
                  {{ player.score }}
                </div>
              </div>
            </div>
          </div>
        </div>

      </div>

      <!-- BOTTOM RIBBON: PLACES 9..32 (For up to 32 players) -->
      <div v-if="restPlayers.length > 0" class="rest-players-ribbon">
        <div class="flex items-center justify-between px-4 py-2 bg-black/70 backdrop-blur-md rounded-2xl border border-white/20 shadow-xl">
          <div class="flex items-center gap-2 sm:gap-3 min-w-0">
            <span class="text-xs sm:text-sm font-black text-white uppercase whitespace-nowrap">
              Места 9–{{ ranked.length }}:
            </span>
            <div class="flex items-center gap-2 overflow-x-auto max-w-[50vw] sm:max-w-[65vw] custom-scrollbar py-0.5">
              <div
                v-for="(p, rIdx) in restPlayers"
                :key="p.id"
                class="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/10 text-xs whitespace-nowrap border border-white/15"
              >
                <span class="font-mono font-bold text-white/50">#{{ rIdx + 9 }}</span>
                <span class="font-black text-white inline-block w-[90px] shrink-0">
                  <ScrollingName :name="p.name" />
                </span>
                <span class="font-mono font-black text-white">{{ p.score }}</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            class="text-xs font-black uppercase text-white hover:text-white/80 px-3 py-1.5 rounded-xl bg-yellow-500/20 border border-yellow-400/50 ml-3 whitespace-nowrap active:scale-95 transition-transform"
            @click="showAllDrawer = !showAllDrawer"
          >
            {{ showAllDrawer ? '✕ Закрыть' : `Все ${ranked.length} мест ▾` }}
          </button>
        </div>

        <!-- Expandable full list modal/drawer -->
        <div v-if="showAllDrawer" class="mt-2 p-4 bg-[#0a051d]/95 backdrop-blur-2xl rounded-2xl border-2 border-yellow-400/40 max-h-60 overflow-y-auto custom-scrollbar shadow-2xl">
          <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
            <div
              v-for="(p, i) in ranked"
              :key="p.id"
              class="flex items-center justify-between p-2 rounded-xl bg-white/5 border border-white/10 text-xs"
              :class="i === 0 ? 'border-yellow-400 bg-yellow-400/15' : ''"
            >
              <div class="flex items-center gap-2 min-w-0">
                <span class="font-mono font-black text-white/50 text-[11px]">#{{ i + 1 }}</span>
                <span class="font-bold text-white min-w-0 flex-1">
                  <ScrollingName :name="p.name" />
                </span>
              </div>
              <span class="font-mono font-black text-white ml-2">{{ p.score }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- CONTROLS BAR (Bottom Center) -->
      <div v-if="isHost" class="host-advance-bar">
        <!-- Round mode: Advance to next round -->
        <div v-if="!isFinal" class="flex flex-col items-center gap-2">
          <button
            type="button"
            class="btn-jackbox btn-yellow px-10 py-3.5 sm:px-14 sm:py-4 text-lg sm:text-xl font-black shadow-[0_0_35px_rgba(250,204,21,0.5)] active:scale-95 transition-transform disabled:opacity-60"
            :disabled="advancing"
            @click="handleAdvance"
          >
            {{ advancing ? 'ПЕРЕХОДИМ...' : (isLastRound ? 'К ОПРОСУ →' : 'К СЛЕДУЮЩЕМУ РАУНДУ →') }}
          </button>
          <span v-if="!advancing" class="text-[11px] font-bold uppercase tracking-wider text-white/55">
            🎙 Дальше автоматически, когда ведущий закончит
          </span>
        </div>

        <!-- Final mode: Menu return + Optional Winner replay -->
        <div v-else class="flex items-center gap-4">
          <button
            type="button"
            class="px-5 py-3 rounded-2xl bg-white/15 hover:bg-white/25 border border-white/25 text-white font-bold text-sm transition-all active:scale-95 flex items-center gap-2"
            @click="replayWinner"
          >
            <span>👑</span>
            <span>Показать победителя</span>
          </button>
          <button
            type="button"
            class="btn-jackbox btn-blue px-8 py-3.5 sm:px-10 sm:py-4 text-base sm:text-lg font-black shadow-[0_0_30px_rgba(59,130,246,0.5)] active:scale-95 transition-transform"
            @click="handleMenu"
          >
            ← В главное меню
          </button>
        </div>
      </div>

    </div>

  </div>
</template>

<style scoped>
/* Complete edge-to-edge full-screen wrapper */
.jackbox-board-root {
  position: fixed;
  inset: 0;
  z-index: 35;
  width: 100vw;
  height: 100vh;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 60px 24px 20px;
  overflow: hidden;
  user-select: none;
  /* Background: global .board-studio-bg (pages/index.vue), the same studio blue as the results. */
  box-sizing: border-box;
}

.jackbox-vignette {
  position: absolute;
  inset: 0;
  background: radial-gradient(circle at center, transparent 55%, rgba(6, 14, 40, 0.45) 100%);
  pointer-events: none;
  z-index: 1;
}

/* ── Ворона's glasses (the payoff) ─────────────────────────────────────── */
.winner-avatar-box {
  position: relative;
  line-height: 0;
}

.crow-glasses {
  position: fixed;
  z-index: 70;
  height: auto;
  overflow: visible;
  pointer-events: none;
  filter: drop-shadow(0 6px 10px rgba(0, 0, 0, 0.45));
}

.crow-glasses.is-hover {
  animation: crow-glasses-in 700ms cubic-bezier(0.2, 0.9, 0.3, 1.3) both, crow-glasses-bob 1.6s ease-in-out 700ms infinite;
  filter: drop-shadow(0 0 22px rgba(255, 59, 141, 0.8)) drop-shadow(0 6px 10px rgba(0, 0, 0, 0.45));
}

.crow-glasses.is-fly {
  transition:
    left 760ms cubic-bezier(0.5, 0, 0.3, 1),
    top 760ms cubic-bezier(0.3, -0.4, 0.4, 1),
    width 760ms ease-in-out,
    transform 760ms ease-in-out;
}

.crow-glasses.is-worn {
  position: absolute;
  z-index: 2;
  transform: translate(-50%, -50%);
  animation: crow-glasses-land 420ms cubic-bezier(0.2, 0.9, 0.3, 1.5) both;
}

@keyframes crow-glasses-in {
  from { opacity: 0; scale: 0.3; }
  to { opacity: 1; scale: 1; }
}

@keyframes crow-glasses-bob {
  0%, 100% { translate: 0 0; }
  50% { translate: 0 -10px; }
}

@keyframes crow-glasses-land {
  0% { scale: 1.25; }
  100% { scale: 1; }
}

.crow-glasses-sparkle {
  position: absolute;
  right: 8%;
  top: 30%;
  color: #fff;
  font-size: 46px;
  line-height: 1;
  text-shadow: 0 0 18px #ff8fc4;
  animation: crow-sparkle 900ms ease-out both;
  pointer-events: none;
}

@keyframes crow-sparkle {
  0% { opacity: 0; transform: scale(0.2) rotate(0deg); }
  40% { opacity: 1; transform: scale(1.3) rotate(90deg); }
  100% { opacity: 0; transform: scale(0.6) rotate(180deg); }
}

.crow-glasses-chip {
  position: absolute;
  left: 50%;
  bottom: -18px;
  padding: 6px 18px 7px;
  border: 4px solid #0c234a;
  border-radius: 999px;
  background: #ff3b8d;
  box-shadow: 0 5px 0 #0c234a;
  color: #fff;
  font-size: 18px;
  font-weight: 900;
  letter-spacing: 0.12em;
  white-space: nowrap;
  transform: translateX(-50%) rotate(-3deg);
  animation: crow-chip-in 480ms cubic-bezier(0.2, 0.9, 0.3, 1.4) 200ms both;
  z-index: 3;
}

@keyframes crow-chip-in {
  from { opacity: 0; transform: translateX(-50%) rotate(-3deg) scale(0.3); }
  to { opacity: 1; transform: translateX(-50%) rotate(-3deg) scale(1); }
}

.crow-glasses-video {
  position: fixed;
  inset: 0;
  z-index: 65;
  width: 100%;
  height: 100%;
  object-fit: cover;
  background: #050b1e;
}

/* ================================================================= */
/* VIEW A: WINNER REVEAL (Jackbox Cartoon Poster Style - NO AI GLOW BOX) */
/* ================================================================= */
.winner-reveal-stage {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 30px 20px;
  cursor: pointer;
  background: radial-gradient(circle at 50% 45%, #1e3a8a 0%, #0c1432 50%, #04020e 100%);
}

.winner-flash {
  position: absolute;
  inset: 0;
  background: #ffffff;
  animation: flash-fade 0.7s ease-out forwards;
  pointer-events: none;
}

@keyframes flash-fade {
  0% { opacity: 0.95; }
  100% { opacity: 0; }
}

/* Vintage Paper Tape Stamp on top */
.winner-tape-stamp {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  background: #fbf0d9;
  color: #1a162b;
  padding: 8px 24px;
  border-radius: 4px;
  transform: rotate(-2.5deg);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.6);
  border: 1px solid rgba(0, 0, 0, 0.2);
  margin-bottom: 24px;
  animation: stamp-drop 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275) forwards;
}

@keyframes stamp-drop {
  0% { transform: rotate(-10deg) scale(1.6); opacity: 0; }
  100% { transform: rotate(-2.5deg) scale(1); opacity: 1; }
}

.winner-stamp-star {
  color: #ca8a04;
  font-size: 16px;
}

.winner-stamp-text {
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.15em;
  text-transform: uppercase;
}

/* Giant Unboxed Winner Avatar */
.winner-hero-mount {
  position: relative;
  margin-bottom: 16px;
  opacity: 0;
  animation: hero-fade-in 1.35s ease-out forwards;
}

@keyframes hero-fade-in {
  0% { opacity: 0; transform: translateY(22px) scale(0.96); }
  100% { opacity: 1; transform: none; }
}

.winner-avatar-glow {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  transform-origin: 50% 85%;
  filter: drop-shadow(0 0 35px rgba(250, 204, 21, 0.85)) drop-shadow(0 16px 25px rgba(0, 0, 0, 0.8));
  animation: character-live-sway 3.6s ease-in-out infinite alternate;
}

.winner-crown {
  position: absolute;
  top: -32px;
  right: 15%;
  font-size: 64px;
  filter: drop-shadow(0 6px 12px rgba(0, 0, 0, 0.7));
  animation: crown-wiggle 3s ease-in-out infinite;
}

/* Bold Comic Title */
.winner-title-name {
  font-size: 52px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: -0.02em;
  line-height: 1.05;
  color: #ffffff;
  margin: 0 0 16px 0;
  text-align: center;
  width: min(92vw, 920px);
  max-width: 100%;
  text-shadow: 
    2px 2px 0px #000,
    4px 4px 0px #1e3a8a,
    6px 6px 0px #0f172a,
    0 20px 40px rgba(0, 0, 0, 0.9);
}

@media (min-width: 640px) {
  .winner-title-name {
    font-size: 68px;
  }
}

/* Solid Black Score Plaque */
.winner-score-plaque {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  background: #000000;
  border: 3px solid rgba(255, 255, 255, 0.3);
  padding: 8px 36px;
  border-radius: 12px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.95);
  margin-bottom: 30px;
}

.winner-score-label {
  font-size: 11px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.15em;
  color: rgba(255, 255, 255, 0.7);
}

.winner-score-num {
  font-size: 38px;
  font-weight: 900;
  font-family: 'Unbounded', 'Rubik', sans-serif;
  letter-spacing: -0.03em;
  font-variant-numeric: tabular-nums;
  color: #ffffff;
  line-height: 1.05;
}

/* Auto-bar progress line (Zero buttons!) */
.winner-auto-bar {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: 100%;
  max-width: 440px;
}

.winner-bar-text {
  font-size: 13px;
  font-weight: 900;
  color: #ffffff;
  text-shadow: 0 2px 8px rgba(0, 0, 0, 0.8);
  display: flex;
  gap: 6px;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
}

.winner-tap-hint {
  color: #ffffff;
  font-weight: bold;
}

.winner-progress-track {
  width: 100%;
  height: 6px;
  background: rgba(255, 255, 255, 0.2);
  border-radius: 999px;
  overflow: hidden;
}

.winner-progress-fill {
  height: 100%;
  background: #facc15;
  border-radius: 999px;
  transition: width 0.3s linear;
}

/* Confetti particles */
.confetti-container {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
}

.confetti-piece {
  position: absolute;
  top: -20px;
  width: 12px;
  height: 18px;
  border-radius: 3px;
  animation: confetti-fall 3.5s ease-in-out infinite;
}

.c-0 { left: 8%; background: #facc15; animation-delay: 0.1s; }
.c-1 { left: 22%; background: #ec4899; animation-delay: 0.5s; }
.c-2 { left: 42%; background: #38bdf8; animation-delay: 0.2s; }
.c-3 { left: 62%; background: #a855f7; animation-delay: 0.7s; }
.c-4 { left: 82%; background: #10b981; animation-delay: 0.3s; }
.c-5 { left: 94%; background: #f97316; animation-delay: 0.6s; }

@keyframes confetti-fall {
  0% { transform: translateY(0) rotate(0deg); opacity: 1; }
  100% { transform: translateY(110vh) rotate(720deg); opacity: 0; }
}

/* ================================================================= */
/* VIEW B: FULL SCOREBOARD CONTENT (Row 1: 1>2>3, Row 2: 4, 5, 6 uniform) */
/* ================================================================= */
.full-scoreboard-content {
  position: relative;
  z-index: 10;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}

/* Round scoreboard: rank digits are on stage from the first frame; the characters, nameplates and
   the 9+ ribbon pop in later (see PLAYERS_REVEAL_DELAY_MS). We animate `opacity` + the standalone
   `scale`/`translate` properties so the existing inline rotate() and sway keyframes stay intact. */
.avatar-mount,
.black-nameplate,
.rest-players-ribbon {
  transition:
    opacity 0.55s cubic-bezier(0.175, 0.885, 0.32, 1.275),
    scale 0.55s cubic-bezier(0.175, 0.885, 0.32, 1.275),
    translate 0.55s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}

.players-hidden .avatar-mount,
.players-hidden .black-nameplate,
.players-hidden .rest-players-ribbon {
  opacity: 0;
  scale: 0.55;
  translate: 0 40px;
  pointer-events: none;
}

.rank-col-2 .avatar-mount,
.rank-col-2 .black-nameplate { transition-delay: 0.08s; }
.rank-col-3 .avatar-mount,
.rank-col-3 .black-nameplate { transition-delay: 0.16s; }
.bottom-uniform-row .number-col:nth-child(1) .avatar-mount,
.bottom-uniform-row .number-col:nth-child(1) .black-nameplate { transition-delay: 0.22s; }
.bottom-uniform-row .number-col:nth-child(2) .avatar-mount,
.bottom-uniform-row .number-col:nth-child(2) .black-nameplate { transition-delay: 0.28s; }
.bottom-uniform-row .number-col:nth-child(3) .avatar-mount,
.bottom-uniform-row .number-col:nth-child(3) .black-nameplate { transition-delay: 0.34s; }
.bottom-uniform-row .number-col:nth-child(4) .avatar-mount,
.bottom-uniform-row .number-col:nth-child(4) .black-nameplate { transition-delay: 0.4s; }
.bottom-uniform-row .number-col:nth-child(5) .avatar-mount,
.bottom-uniform-row .number-col:nth-child(5) .black-nameplate { transition-delay: 0.46s; }
.rest-players-ribbon { transition-delay: 0.5s; }

/* Vintage paper stamp in top left */
.stamp-container {
  position: absolute;
  top: 4px;
  left: 8px;
  z-index: 20;
}

@media (min-width: 640px) {
  .stamp-container {
    top: 8px;
    left: 16px;
  }
}

.paper-stamp {
  display: inline-flex;
  flex-direction: column;
  padding: 8px 22px 10px;
  background: #fbf0d9;
  color: #1a162b;
  border-radius: 4px;
  transform: rotate(-3.5deg);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55);
  border: 1px solid rgba(0, 0, 0, 0.2);
  position: relative;
}

.paper-stamp::before {
  content: '';
  position: absolute;
  top: -9px;
  left: 20%;
  width: 50px;
  height: 18px;
  background: rgba(255, 255, 255, 0.45);
  backdrop-filter: blur(1px);
  transform: rotate(-2deg);
  border: 1px dashed rgba(0, 0, 0, 0.18);
}

.stamp-sub {
  font-size: 12px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.12em;
  color: #5c4e38;
}

.stamp-title {
  font-size: 30px;
  font-weight: 900;
  text-transform: lowercase;
  letter-spacing: -0.02em;
  font-family: 'Courier New', Courier, monospace;
  line-height: 1;
  color: #1a162b;
}

/* Main stage grid */
.stage-grid-wrapper {
  position: relative;
  z-index: 5;
  width: 100%;
  max-width: 1550px;
  margin: auto;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 16px;
  flex: 1;
}

@media (min-height: 800px) {
  .stage-grid-wrapper {
    gap: 28px;
  }
}

.numbers-row {
  display: flex;
  justify-content: center;
  align-items: flex-end;
  width: 100%;
  flex-wrap: nowrap;
}

/* ROW 1: TOP 3 PODIUM */
.top-podium-row {
  gap: 20px;
}

@media (min-width: 768px) {
  .top-podium-row {
    gap: 40px;
  }
}

@media (min-width: 1280px) {
  .top-podium-row {
    gap: 64px;
  }
}

/* ROW 2: BOTTOM UNIFORM (4, 5, 6, 7, 8) */
.bottom-uniform-row {
  gap: 12px;
}

@media (min-width: 768px) {
  .bottom-uniform-row {
    gap: 20px;
  }
}

.number-col {
  display: flex;
  flex-direction: column;
  align-items: center;
}

.rank-col-1 {
  flex: 1.2;
  max-width: 340px;
}

.rank-col-2 {
  flex: 1.05;
  max-width: 280px;
}

.rank-col-3 {
  flex: 0.95;
  max-width: 240px;
}

.rank-col-uniform {
  flex: 1;
  max-width: 240px;
}

.number-pillar {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
}

/* Giant 3D Numbers base */
.giant-3d-num {
  font-weight: 900;
  line-height: 0.82;
  font-family: 'Arial Black', Impact, 'Montserrat', sans-serif;
  letter-spacing: -0.05em;
  transform: perspective(700px) rotateX(8deg);
  opacity: 0.95;
  transition: all 0.3s ease;
}

/* #1 NUMBER: BIGGEST */
.rank-1-num {
  font-size: 170px;
  color: #3b82f6;
  text-shadow: 
    1px 1px 0px #2563eb,
    2px 2px 0px #2563eb,
    3px 3px 0px #1d4ed8,
    4px 4px 0px #1d4ed8,
    5px 5px 0px #1e40af,
    6px 6px 0px #1e40af,
    7px 7px 0px #1e3a8a,
    8px 8px 0px #1e3a8a,
    9px 9px 0px #172554,
    10px 10px 0px #172554,
    11px 11px 0px #0f172a,
    12px 12px 0px #090d16,
    0 28px 60px rgba(59, 130, 246, 0.5);
}

@media (min-width: 640px) { .rank-1-num { font-size: 220px; } }
@media (min-width: 768px) { .rank-1-num { font-size: 270px; } }
@media (min-width: 1024px) { .rank-1-num { font-size: 310px; } }

/* #2 NUMBER: SMALLER THAN 1 */
.rank-2-num {
  font-size: 135px;
  color: #2563eb;
  text-shadow: 
    1px 1px 0px #1d4ed8,
    2px 2px 0px #1d4ed8,
    3px 3px 0px #1e40af,
    4px 4px 0px #1e40af,
    5px 5px 0px #1e3a8a,
    6px 6px 0px #1e3a8a,
    7px 7px 0px #172554,
    8px 8px 0px #172554,
    9px 9px 0px #0f172a,
    10px 10px 0px #090d16,
    0 22px 45px rgba(37, 99, 235, 0.4);
}

@media (min-width: 640px) { .rank-2-num { font-size: 175px; } }
@media (min-width: 768px) { .rank-2-num { font-size: 215px; } }
@media (min-width: 1024px) { .rank-2-num { font-size: 245px; } }

/* #3 NUMBER: SMALLER THAN 2 */
.rank-3-num {
  font-size: 110px;
  color: #1d4ed8;
  text-shadow: 
    1px 1px 0px #1e40af,
    2px 2px 0px #1e40af,
    3px 3px 0px #1e3a8a,
    4px 4px 0px #1e3a8a,
    5px 5px 0px #172554,
    6px 6px 0px #172554,
    7px 7px 0px #0f172a,
    8px 8px 0px #090d16,
    0 18px 36px rgba(29, 78, 216, 0.35);
}

@media (min-width: 640px) { .rank-3-num { font-size: 140px; } }
@media (min-width: 768px) { .rank-3-num { font-size: 170px; } }
@media (min-width: 1024px) { .rank-3-num { font-size: 195px; } }

/* ROW 2: UNIFORM NUMBERS (4, 5, 6, 7, 8) - SAME SIZE AS 3 */
.rank-uniform-num {
  font-size: 110px;
  color: #1e3a8a;
  text-shadow: 
    1px 1px 0px #172554,
    2px 2px 0px #172554,
    3px 3px 0px #172554,
    4px 4px 0px #172554,
    5px 5px 0px #0f172a,
    6px 6px 0px #0f172a,
    7px 7px 0px #090d16,
    8px 8px 0px #090d16,
    0 18px 36px rgba(0, 0, 0, 0.85);
}

@media (min-width: 640px) { .rank-uniform-num { font-size: 140px; } }
@media (min-width: 768px) { .rank-uniform-num { font-size: 170px; } }
@media (min-width: 1024px) { .rank-uniform-num { font-size: 195px; } }

/* Avatar mount positions */
.avatar-mount {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: center;
  z-index: 8;
  filter: drop-shadow(0 10px 22px rgba(0, 0, 0, 0.85));
  transition:
    transform 0.3s ease,
    opacity 0.55s cubic-bezier(0.175, 0.885, 0.32, 1.275),
    scale 0.55s cubic-bezier(0.175, 0.885, 0.32, 1.275),
    translate 0.55s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}

.rank-1-mount { top: 4%; }
.rank-2-mount { top: 6%; }
.rank-3-mount { top: 8%; }
.rank-uniform-mount { top: 8%; }

/* Lively gentle swaying for avatars so they feel alive */
.avatar-halo {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  transform-origin: 50% 85%;
}

.rank-col-1 .avatar-halo {
  animation: character-live-sway 3.2s ease-in-out infinite alternate;
  animation-delay: 0s;
}

.rank-col-2 .avatar-halo {
  animation: character-live-sway 3.8s ease-in-out infinite alternate-reverse;
  animation-delay: -0.9s;
}

.rank-col-3 .avatar-halo {
  animation: character-live-sway 3.4s ease-in-out infinite alternate;
  animation-delay: -1.7s;
}

.bottom-uniform-row .number-col:nth-child(1) .avatar-halo {
  animation: character-live-sway 3.5s ease-in-out infinite alternate-reverse;
  animation-delay: -0.4s;
}

.bottom-uniform-row .number-col:nth-child(2) .avatar-halo {
  animation: character-live-sway 3.9s ease-in-out infinite alternate;
  animation-delay: -1.3s;
}

.bottom-uniform-row .number-col:nth-child(3) .avatar-halo {
  animation: character-live-sway 3.3s ease-in-out infinite alternate-reverse;
  animation-delay: -2.1s;
}

.bottom-uniform-row .number-col:nth-child(4) .avatar-halo {
  animation: character-live-sway 3.6s ease-in-out infinite alternate;
  animation-delay: -0.7s;
}

.bottom-uniform-row .number-col:nth-child(5) .avatar-halo {
  animation: character-live-sway 3.8s ease-in-out infinite alternate-reverse;
  animation-delay: -1.5s;
}

.avatar-halo.is-first {
  filter: drop-shadow(0 0 24px rgba(250, 204, 21, 0.85));
}

.crown-badge {
  position: absolute;
  top: -24px;
  right: -12px;
  font-size: 36px;
  filter: drop-shadow(0 4px 8px rgba(0, 0, 0, 0.7));
  animation: crown-wiggle 3s ease-in-out infinite;
}

@keyframes crown-wiggle {
  0%, 100% { transform: rotate(0deg) translateY(0); }
  50% { transform: rotate(-8deg) translateY(-3px); }
}

@keyframes character-live-sway {
  0% {
    transform: rotate(-3deg) translateY(0);
  }
  50% {
    transform: rotate(0.5deg) translateY(-3px);
  }
  100% {
    transform: rotate(3deg) translateY(0);
  }
}

/* Black Tape Nameplates */
.black-nameplate {
  position: relative;
  z-index: 10;
  background: #000000;
  border: 2px solid rgba(255, 255, 255, 0.25);
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.95);
  width: 92%;
}

.nameplate-name {
  font-weight: 900;
  text-transform: uppercase;
  color: #ffffff;
  line-height: 1.15;
  align-self: stretch;
  width: 100%;
  min-width: 0;
  text-align: center;
}

.nameplate-score {
  font-weight: 900;
  font-family: 'Unbounded', 'Rubik', sans-serif;
  letter-spacing: -0.03em;
  font-variant-numeric: tabular-nums;
  color: #ffffff;
  line-height: 1.05;
}

/* Hierarchical Nameplate Sizing */
.rank-1-plate {
  margin-top: -36px;
  padding: 8px 16px;
  max-width: 270px;
  border-width: 3px;
}
.rank-1-plate .nameplate-name { font-size: 16px; letter-spacing: 0.1em; }
.rank-1-plate .nameplate-score { font-size: 34px; margin-top: 2px; }

.rank-2-plate {
  margin-top: -28px;
  padding: 6px 14px;
  max-width: 215px;
}
.rank-2-plate .nameplate-name { font-size: 14px; letter-spacing: 0.08em; }
.rank-2-plate .nameplate-score { font-size: 26px; }

.rank-3-plate {
  margin-top: -22px;
  padding: 5px 12px;
  max-width: 180px;
}
.rank-3-plate .nameplate-name { font-size: 12px; letter-spacing: 0.06em; }
.rank-3-plate .nameplate-score { font-size: 22px; }

.rank-uniform-plate {
  margin-top: -22px;
  padding: 5px 12px;
  max-width: 180px;
}
.rank-uniform-plate .nameplate-name { font-size: 12px; letter-spacing: 0.06em; }
.rank-uniform-plate .nameplate-score { font-size: 22px; }

/* Rest players ribbon */
.rest-players-ribbon {
  position: relative;
  z-index: 20;
  width: 100%;
  max-width: 1300px;
  margin: 0 auto 6px;
}

/* Host advance button */
.host-advance-bar {
  position: relative;
  z-index: 20;
  display: flex;
  justify-content: center;
  margin-top: 6px;
  padding-bottom: 6px;
}

/* Custom scrollbar */
.custom-scrollbar::-webkit-scrollbar {
  height: 6px;
  width: 6px;
}
.custom-scrollbar::-webkit-scrollbar-track {
  background: rgba(0, 0, 0, 0.3);
  border-radius: 999px;
}
.custom-scrollbar::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.3);
  border-radius: 999px;
}
</style>
