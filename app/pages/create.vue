<script setup lang="ts">
const { $socket } = useNuxtApp();
const socket = $socket;
const router = useRouter();

// Preset state
const usePreset = ref(false);
const selectedPreset = ref('sci-belonging');
const isCreating = ref(false);
const errorMsg = ref('');

// Available presets (matches server/data/presets.ts)
const presets = [
  {
    id: 'sci-belonging',
    name: 'Наука принадлежности',
    emoji: '🧪',
    description: 'Вопросы, подобранные для абитуриентов: неожиданные ответы создают ощущение «я свой» через механизм prediction error',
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
  
  const options = usePreset.value ? { preset: selectedPreset.value } : undefined;
  
  socket.emit('create-game', options);
  
  // Wait for game creation confirmation
  socket.once('update-game', (gameData: { roomCode: string }) => {
    saveSession({ roomCode: gameData.roomCode, isHost: true });
    // Navigate to main game page — reconnection will pick up the session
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
onMounted(() => {
  if (!socket.connected) {
    socket.connect();
  }
});
</script>

<template>
  <div class="min-h-screen text-white font-sans overflow-hidden relative bg-[#0a0515]">
    <!-- Background Image -->
    <div class="fixed inset-0 z-0 min-h-screen min-w-full">
      <img 
        src="/images/backgrounds/host_bg.jpg" 
        alt="" 
        class="w-full h-full min-w-full min-h-full scale-[1.06] object-cover object-center blur-[2px]"
      >
      <div class="absolute inset-0 center-spotlight"></div>
      <div class="absolute inset-0 bg-gradient-to-b from-black/25 via-transparent to-black/35"></div>
    </div>
    
    <!-- Animated light effects -->
    <div class="fixed inset-0 overflow-hidden pointer-events-none z-1">
      <div class="absolute -top-1/2 -left-1/2 w-full h-full bg-gradient-to-br from-pink-500/10 to-transparent rounded-full blur-3xl animate-pulse"></div>
      <div class="absolute -bottom-1/2 -right-1/2 w-full h-full bg-gradient-to-tl from-cyan-500/10 to-transparent rounded-full blur-3xl animate-pulse" style="animation-delay: 1s;"></div>
    </div>

    <div class="relative z-10 min-h-screen flex flex-col items-center p-4">
      <!-- Header -->
      <header class="w-full flex justify-center items-center max-w-6xl relative">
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
            class="relative z-10 h-44 md:h-44 lg:h-56 w-auto max-w-[96vw] object-contain drop-shadow-2xl hover:scale-105 transition-transform"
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
      <div class="mt-4 md:mt-8 w-full max-w-lg px-4">
        <div class="game-card p-5 md:p-8">
          <div class="text-center mb-6">
            <h1 class="text-2xl md:text-3xl font-black mb-2">
              <span class="emo">📺</span> Создать игру
            </h1>
            <p class="text-purple-200 text-sm md:text-base">Настрой игру перед запуском</p>
          </div>

          <!-- Preset Section -->
          <div class="space-y-4">
            <div class="text-yellow-300 font-black text-sm md:text-base uppercase tracking-wider">
              Пресеты вопросов
            </div>
            
            <!-- Preset toggle -->
            <label 
              class="flex items-center gap-3 p-3 md:p-4 rounded-xl cursor-pointer transition-all border-2"
              :class="usePreset ? 'bg-purple-600/30 border-purple-400' : 'bg-white/5 border-white/10 hover:bg-white/10'"
            >
              <div class="relative flex-shrink-0">
                <input 
                  type="checkbox" 
                  v-model="usePreset"
                  class="sr-only"
                >
                <div 
                  class="w-6 h-6 rounded-md border-2 transition-all flex items-center justify-center"
                  :class="usePreset ? 'bg-purple-500 border-purple-400' : 'bg-white/10 border-white/30'"
                >
                  <svg v-if="usePreset" class="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"></path>
                  </svg>
                </div>
              </div>
              <div class="flex-1">
                <div class="font-bold text-white text-sm md:text-base">Использовать пресет</div>
                <div class="text-purple-300 text-xs md:text-sm">Вопросы подобраны вручную вместо случайных</div>
              </div>
            </label>

            <!-- Preset selection (shown when toggle is on) -->
            <Transition name="slide">
              <div v-if="usePreset" class="space-y-3 pl-2">
                <div 
                  v-for="preset in presets"
                  :key="preset.id"
                  @click="selectedPreset = preset.id"
                  class="p-3 md:p-4 rounded-xl cursor-pointer transition-all border-2"
                  :class="selectedPreset === preset.id ? 'bg-yellow-500/20 border-yellow-400 shadow-[0_0_20px_rgba(250,204,21,0.2)]' : 'bg-white/5 border-white/10 hover:bg-white/10'"
                >
                  <div class="flex items-start gap-3">
                    <div class="text-3xl flex-shrink-0">
                      <span class="emo">{{ preset.emoji }}</span>
                    </div>
                    <div class="flex-1">
                      <div class="font-black text-white text-sm md:text-base">{{ preset.name }}</div>
                      <div class="text-purple-200 text-xs md:text-sm mt-1 leading-relaxed">{{ preset.description }}</div>
                      <div class="mt-2 flex items-center gap-2">
                        <span class="text-[10px] md:text-xs bg-white/10 px-2 py-0.5 rounded-full text-purple-300 font-bold">
                          {{ preset.questionCount }} вопросов
                        </span>
                        <span class="text-[10px] md:text-xs bg-purple-500/30 px-2 py-0.5 rounded-full text-purple-200 font-bold">
                          фиксированный порядок
                        </span>
                      </div>
                    </div>
                    <!-- Radio indicator -->
                    <div 
                      class="w-5 h-5 rounded-full border-2 flex-shrink-0 flex items-center justify-center mt-1"
                      :class="selectedPreset === preset.id ? 'border-yellow-400' : 'border-white/30'"
                    >
                      <div v-if="selectedPreset === preset.id" class="w-3 h-3 rounded-full bg-yellow-400"></div>
                    </div>
                  </div>
                </div>
                
                <!-- Hint about future presets -->
                <div class="text-center text-purple-400/60 text-xs italic py-2">
                  Больше пресетов появятся в будущем...
                </div>
              </div>
            </Transition>

            <!-- No preset info -->
            <div v-if="!usePreset" class="p-3 rounded-xl bg-white/5 border border-white/10">
              <div class="flex items-center gap-2 text-purple-300 text-xs md:text-sm">
                <span class="emo">🎲</span>
                <span>Вопросы будут выбраны <span class="font-bold text-white">случайно</span> из базы ({{ 539 }}+ вопросов)</span>
              </div>
            </div>
          </div>

          <!-- Create button -->
          <div class="mt-8 space-y-3">
            <button 
              @click="createGame"
              :disabled="isCreating"
              class="btn-jackbox btn-green w-full text-base md:text-xl py-3 md:py-4 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <template v-if="isCreating">
                <span class="animate-spin inline-block emo">⏳</span> Создаём...
              </template>
              <template v-else>
                <span class="emo">🚀</span> Создать игру
              </template>
            </button>
            
            <div class="flex items-center justify-center gap-4 pt-2">
              <NuxtLink 
                to="/"
                class="text-purple-300 hover:text-white text-sm font-bold transition-colors"
              >
                ← Назад
              </NuxtLink>
              <NuxtLink 
                to="/simulate"
                class="text-purple-400/80 hover:text-yellow-300 text-xs font-bold transition-colors"
              >
                Simulate 100 players
              </NuxtLink>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* Game card - matches main game style */
.game-card {
  background: linear-gradient(180deg, #1a1040 0%, #0d0a20 100%);
  border-radius: 1.5rem;
  border: 4px solid #3a2a6a;
  box-shadow: 
    0 8px 0 #0a0515,
    0 12px 24px rgba(0, 0, 0, 0.4);
}

/* Jackbox-style buttons */
.btn-jackbox {
  font-weight: 900;
  border-radius: 1rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  transition: all 0.15s;
  position: relative;
  cursor: pointer;
}

.btn-jackbox:hover {
  transform: translateY(-2px);
  filter: brightness(1.1);
}

.btn-jackbox:active {
  transform: translateY(2px);
}

.btn-green {
  background: linear-gradient(180deg, #22c55e 0%, #16a34a 100%);
  color: white;
  border: 4px solid #15803d;
  box-shadow: 0 6px 0 #14532d, 0 8px 16px rgba(0, 0, 0, 0.3);
}

.btn-green:active {
  box-shadow: 0 2px 0 #14532d, 0 4px 8px rgba(0, 0, 0, 0.3);
}

.btn-pink {
  background: linear-gradient(180deg, #ec4899 0%, #db2777 100%);
  color: white;
  border: 4px solid #be185d;
  box-shadow: 0 6px 0 #9d174d, 0 8px 16px rgba(0, 0, 0, 0.3);
}

.btn-pink:active {
  box-shadow: 0 2px 0 #9d174d, 0 4px 8px rgba(0, 0, 0, 0.3);
}

/* Emoji fix */
.emo {
  font-family: "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif;
}

/* Center spotlight */
.center-spotlight {
  background: radial-gradient(ellipse at center, transparent 30%, rgba(0,0,0,0.6) 70%);
}

/* Transitions */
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

.slide-enter-active, .slide-leave-active {
  transition: all 0.3s ease;
}
.slide-enter-from {
  opacity: 0;
  transform: translateY(-10px);
}
.slide-leave-to {
  opacity: 0;
  transform: translateY(-10px);
}
</style>
