<script setup lang="ts">
import ResearchAuthWall from '~/components/ResearchAuthWall.vue'

const { $socket } = useNuxtApp();
const socket = $socket;
const router = useRouter();
const { isAuthenticated, savedPassword, restore } = useResearchAuth();
const authReady = ref(false);

// Experiment Condition & Preset state
const condition = ref<'treatment' | 'control'>('treatment');
const isCreating = ref(false);
const errorMsg = ref('');

// Research cluster & IRB metadata
const groupName = ref('');
const groupType = ref('10 класс');
const facilitator = ref('Арам Вирабян');
const notes = ref('');
const irbProtocol = ref('HSE-IRB-2026-RCT-01');

// Available presets (matches server/data/presets.ts)
const presets = [
  {
    id: 'sci-belonging',
    condition: 'treatment' as const,
    name: 'Наука принадлежности',
    emoji: '🧪',
    badge: 'Эксперимент (Treatment)',
    description: 'Вопросы про синдром самозванца и сомнения: разрушают ощущение «я хуже других» через ошибку предсказания (prediction error).',
    questionCount: 11,
  },
  {
    id: 'control-trivia',
    condition: 'control' as const,
    name: 'Факты о кампусе',
    emoji: '🏛️',
    badge: 'Контроль (Active Control)',
    description: 'Эмоционально нейтральные факты об аудиториях, библиотеке и инфраструктуре кампуса (контролирует эффект геймификации).',
    questionCount: 11,
  },
];

// Session storage helpers
const saveSession = (data: { roomCode: string; isHost: boolean }) => {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('hse-game-session', JSON.stringify(data));
  }
};

const createGame = () => {
  if (isCreating.value) return;
  isCreating.value = true;
  
  const selectedPreset = condition.value === 'treatment' ? 'sci-belonging' : 'control-trivia';
  const options = {
    preset: selectedPreset,
    condition: condition.value,
    groupName: groupName.value.trim() || undefined,
    groupType: groupType.value || undefined,
    facilitator: facilitator.value.trim() || undefined,
    notes: notes.value.trim() || undefined,
    irbProtocol: irbProtocol.value || 'HSE-IRB-2026-RCT-01',
    password: savedPassword.value,
  };
  
  socket.emit('create-game', options);
  
  // Wait for game creation confirmation
  socket.once('update-game', (gameData: { roomCode: string }) => {
    saveSession({ roomCode: gameData.roomCode, isHost: true });
    router.push('/');
  });
  
  // Handle errors
  socket.once('error', (msg: string) => {
    errorMsg.value = msg;
    isCreating.value = false;
    setTimeout(() => errorMsg.value = '', 3000);
  });
  
  // Timeout fallback
  setTimeout(() => {
    if (isCreating.value) {
      isCreating.value = false;
      errorMsg.value = 'Не удалось создать игру. Попробуйте ещё раз.';
      setTimeout(() => errorMsg.value = '', 3000);
    }
  }, 5000);
};

// Ensure socket is connected
onMounted(async () => {
  await restore();
  authReady.value = true;
  if (!socket.connected) {
    socket.connect();
  }
});
</script>

<template>
  <div v-if="!authReady" class="min-h-screen bg-[#0a0515]" />
  <ResearchAuthWall
    v-else-if="!isAuthenticated"
    subtitle="Создание исследовательской комнаты доступно только ведущему."
  />
  <div v-else class="min-h-screen text-white font-sans overflow-x-hidden relative bg-[#0a0515] pb-12">
    <!-- Background Image -->
    <div class="fixed inset-0 z-0 min-h-screen min-w-full pointer-events-none">
      <img 
        src="/images/backgrounds/host_bg.jpg" 
        alt="" 
        class="w-full h-full min-w-full min-h-full scale-[1.06] object-cover object-center blur-[2px]"
      >
      <div class="absolute inset-0 center-spotlight"></div>
      <div class="absolute inset-0 bg-gradient-to-b from-black/35 via-black/15 to-black/45"></div>
    </div>

    <div class="relative z-10 min-h-screen flex flex-col items-center p-4">
      <!-- Header -->
      <header class="w-full flex justify-center items-center max-w-6xl relative pt-2 md:pt-4">
        <NuxtLink to="/" class="relative inline-flex items-center justify-center">
          <span
            class="pointer-events-none absolute left-1/2 top-[58%] z-0 h-[70%] w-[90%] -translate-x-1/2 -translate-y-1/2 rounded-[46%] bg-[#070418]/70 blur-2xl md:blur-3xl"
            aria-hidden="true"
          ></span>
          <img 
            src="~/assets/images/logo.png" 
            alt="ВШЭшпионаж" 
            width="673"
            height="475"
            class="relative z-10 h-28 md:h-36 w-auto max-w-[96vw] object-contain drop-shadow-2xl hover:scale-105 transition-transform"
          >
        </NuxtLink>
      </header>

      <!-- Error Toast -->
      <Transition name="bounce">
        <div v-if="errorMsg" class="fixed top-24 bg-red-500/90 backdrop-blur px-8 py-4 rounded-2xl shadow-2xl z-50 border border-red-400">
          <span class="font-bold">{{ errorMsg }}</span>
        </div>
      </Transition>

      <!-- CREATE GAME FORM -->
      <div class="mt-4 w-full max-w-xl px-2 sm:px-4">
        <div class="game-card p-5 sm:p-7 md:p-8">
          <div class="text-center mb-6">
            <h1 class="text-2xl md:text-3xl font-black mb-1">
              <span class="emo">📺</span> Создать комнату игры
            </h1>
            <p class="text-purple-200 text-xs sm:text-sm">Параметры выборки и этического протокола IRB</p>
          </div>

          <!-- Section 1: RCT Condition -->
          <div class="space-y-3 mb-6">
            <div class="flex items-center justify-between">
              <span class="text-yellow-300 font-black text-xs sm:text-sm uppercase tracking-wider">
                1. Экспериментальная группа (IRB Condition)
              </span>
              <span class="text-[10px] font-mono text-purple-300 font-bold bg-white/10 px-2 py-0.5 rounded-full">
                Cluster RCT
              </span>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <!-- Treatment Option -->
              <div
                @click="condition = 'treatment'"
                class="p-4 rounded-2xl cursor-pointer transition-all border-2 flex flex-col justify-between"
                :class="condition === 'treatment' ? 'bg-sky-500/20 border-sky-400 shadow-[0_0_20px_rgba(56,189,248,0.25)] ring-2 ring-sky-400/50' : 'bg-white/5 border-white/10 hover:bg-white/10'"
              >
                <div>
                  <div class="flex items-center justify-between mb-2">
                    <span class="text-2xl">🧪</span>
                    <span class="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-sky-500/30 text-sky-200">
                      Эксперимент
                    </span>
                  </div>
                  <div class="font-black text-white text-base">Наука принадлежности</div>
                  <div class="text-purple-200 text-xs mt-1 leading-relaxed">
                    Вопросы про синдром самозванца: эффект prediction error нормализует переживания.
                  </div>
                </div>
                <div class="mt-3 text-[11px] font-mono font-bold text-sky-300">
                  Treatment Group (11 вопр.)
                </div>
              </div>

              <!-- Control Option -->
              <div
                @click="condition = 'control'"
                class="p-4 rounded-2xl cursor-pointer transition-all border-2 flex flex-col justify-between"
                :class="condition === 'control' ? 'bg-amber-500/20 border-amber-400 shadow-[0_0_20px_rgba(245,158,11,0.25)] ring-2 ring-amber-400/50' : 'bg-white/5 border-white/10 hover:bg-white/10'"
              >
                <div>
                  <div class="flex items-center justify-between mb-2">
                    <span class="text-2xl">🏛️</span>
                    <span class="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/30 text-amber-200">
                      Контроль
                    </span>
                  </div>
                  <div class="font-black text-white text-base">Факты кампуса</div>
                  <div class="text-purple-200 text-xs mt-1 leading-relaxed">
                    Нейтральные вопросы об аудиториях, библиотеке и коворкингах кампуса.
                  </div>
                </div>
                <div class="mt-3 text-[11px] font-mono font-bold text-amber-300">
                  Active Control (11 вопр.)
                </div>
              </div>
            </div>
          </div>

          <!-- Section 2: Research & Sampling Details -->
          <div class="space-y-4 mb-6 pt-4 border-t border-white/10">
            <div class="flex items-center justify-between">
              <span class="text-yellow-300 font-black text-xs sm:text-sm uppercase tracking-wider">
                2. Данные группы и выборки (IRB Metadata)
              </span>
              <span class="text-[11px] text-white/50">Пишется в заголовок .jsonl</span>
            </div>

            <!-- Group / School Name -->
            <div>
              <label class="block text-xs font-bold text-purple-200 mb-1.5">
                Название группы / Номер школы (Cluster ID) <span class="text-yellow-400">*</span>
              </label>
              <input
                v-model="groupName"
                type="text"
                placeholder="Например: Лицей НИУ ВШЭ 10А, Школа №1535, Экскурсия #4"
                class="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/20 text-sm text-white placeholder-white/40 focus:border-yellow-400 focus:outline-none transition-colors"
              />
            </div>

            <!-- Group Cohort Chips -->
            <div>
              <label class="block text-xs font-bold text-purple-200 mb-1.5">
                Тип аудитории (Cohort)
              </label>
              <div class="flex flex-wrap gap-2">
                <button
                  v-for="type in ['10 класс', '11 класс', 'Абитуриенты (смешанная)', 'Олимпиадники', 'День открытых дверей']"
                  :key="type"
                  type="button"
                  class="px-3 py-1.5 rounded-lg text-xs font-bold transition-all"
                  :class="groupType === type ? 'bg-yellow-400 text-black font-black' : 'bg-white/10 text-white hover:bg-white/20'"
                  @click="groupType = type"
                >
                  {{ type }}
                </button>
              </div>
            </div>

            <!-- Facilitator & IRB Protocol Row -->
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-bold text-purple-200 mb-1">
                  Ведущий / Экскурсовод
                </label>
                <input
                  v-model="facilitator"
                  type="text"
                  placeholder="Арам Вирабян"
                  class="w-full px-3.5 py-2 rounded-xl bg-black/40 border border-white/20 text-xs sm:text-sm text-white focus:border-yellow-400 focus:outline-none"
                />
              </div>

              <div>
                <label class="block text-xs font-bold text-purple-200 mb-1">
                  Протокол IRB
                </label>
                <input
                  v-model="irbProtocol"
                  type="text"
                  class="w-full px-3.5 py-2 rounded-xl bg-black/40 border border-white/20 text-xs sm:text-sm font-mono text-emerald-400 focus:border-yellow-400 focus:outline-none"
                />
              </div>
            </div>

            <!-- Notes -->
            <div>
              <label class="block text-xs font-bold text-purple-200 mb-1">
                Заметки к сессии (опционально)
              </label>
              <input
                v-model="notes"
                type="text"
                placeholder="Например: Аудитория R401, экскурсия началась в 14:15"
                class="w-full px-3.5 py-2 rounded-xl bg-black/40 border border-white/20 text-xs sm:text-sm text-white placeholder-white/30 focus:border-yellow-400 focus:outline-none"
              />
            </div>
          </div>

          <!-- Create button -->
          <div class="space-y-3 pt-2">
            <button 
              @click="createGame"
              :disabled="isCreating"
              class="btn-jackbox btn-green w-full text-base sm:text-lg py-3.5 disabled:opacity-50 disabled:cursor-not-allowed shadow-[0_0_25px_rgba(16,185,129,0.35)]"
            >
              <template v-if="isCreating">
                <span class="animate-spin inline-block emo">⏳</span> Создаём комнату...
              </template>
              <template v-else>
                <span class="emo">🚀</span> Запустить комнату с этими параметрами
              </template>
            </button>
            
            <div class="flex items-center justify-between pt-2 px-1 text-xs">
              <NuxtLink 
                to="/"
                class="text-purple-300 hover:text-white font-bold transition-colors"
              >
                ← В главное меню
              </NuxtLink>
              <NuxtLink 
                to="/admin"
                class="text-yellow-300 hover:text-yellow-200 font-bold flex items-center gap-1 transition-colors"
              >
                <span>📥</span>
                <span>Админка данных (/admin)</span>
              </NuxtLink>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.game-card {
  background: linear-gradient(180deg, #1a1040 0%, #0d0a20 100%);
  border-radius: 1.5rem;
  border: 3px solid #3a2a6a;
  box-shadow: 
    0 10px 40px rgba(0, 0, 0, 0.6),
    0 0 30px rgba(100, 50, 150, 0.2);
}
</style>
