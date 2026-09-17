<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';

interface ResearchFile {
  filename: string;
  room_code: string;
  condition: 'treatment' | 'control';
  group_name?: string;
  group_type?: string;
  facilitator?: string;
  irb_protocol?: string;
  started_at?: string;
  total_players?: number;
  completed_surveys_count?: number;
  cta_clicks_count?: number;
  size_bytes: number;
  source: 'local' | 's3' | 'both';
  updated_at: string;
}

const passwordInput = ref('');
const savedPassword = ref('');
const isAuthenticated = ref(false);
const errorMsg = ref('');
const isLoading = ref(false);
const files = ref<ResearchFile[]>([]);
const searchQuery = ref('');
const filterCondition = ref<'all' | 'treatment' | 'control'>('all');

const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const formatDate = (isoStr: string) => {
  if (!isoStr) return '—';
  try {
    const d = new Date(isoStr);
    return d.toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return isoStr;
  }
};

const fetchFiles = async (pwd: string) => {
  isLoading.value = true;
  errorMsg.value = '';
  try {
    const res = await $fetch<{ success: boolean; files: ResearchFile[] }>('/api/research/files', {
      query: { password: pwd },
    });
    files.value = res.files || [];
    isAuthenticated.value = true;
    savedPassword.value = pwd;
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem('hse_research_pwd', pwd);
    }
  } catch (err: any) {
    isAuthenticated.value = false;
    errorMsg.value = err?.data?.statusMessage || 'Неверный пароль доступа';
  } finally {
    isLoading.value = false;
  }
};

const submitPassword = () => {
  if (!passwordInput.value) return;
  fetchFiles(passwordInput.value);
};

const logout = () => {
  isAuthenticated.value = false;
  savedPassword.value = '';
  files.value = [];
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.removeItem('hse_research_pwd');
  }
};

const filteredFiles = computed(() => {
  return files.value.filter((f) => {
    if (filterCondition.value !== 'all' && f.condition !== filterCondition.value) {
      return false;
    }
    if (searchQuery.value) {
      const q = searchQuery.value.toLowerCase().trim();
      const matchRoom = f.room_code.toLowerCase().includes(q);
      const matchGroup = (f.group_name || '').toLowerCase().includes(q);
      const matchFacilitator = (f.facilitator || '').toLowerCase().includes(q);
      const matchFilename = f.filename.toLowerCase().includes(q);
      return matchRoom || matchGroup || matchFacilitator || matchFilename;
    }
    return true;
  });
});

const treatmentCount = computed(() => files.value.filter(f => f.condition === 'treatment').length);
const controlCount = computed(() => files.value.filter(f => f.condition === 'control').length);

const downloadUrl = (filename: string) => {
  return `/api/research/download?file=${encodeURIComponent(filename)}&password=${encodeURIComponent(savedPassword.value)}`;
};

onMounted(() => {
  if (typeof sessionStorage !== 'undefined') {
    const cached = sessionStorage.getItem('hse_research_pwd');
    if (cached) {
      passwordInput.value = cached;
      fetchFiles(cached);
    }
  }
});
</script>

<template>
  <div class="min-h-screen text-white font-sans bg-[#0a0515] p-4 sm:p-6 md:p-8">
    <div class="max-w-6xl mx-auto">
      
      <!-- Top Bar -->
      <div class="flex flex-col sm:flex-row items-center justify-between gap-4 pb-6 border-b border-white/10 mb-6">
        <div class="flex items-center gap-3">
          <NuxtLink to="/" class="hover:opacity-80 transition-opacity">
            <img src="~/assets/images/logo.png" alt="ВШЭшпионаж" class="h-10 sm:h-12 w-auto object-contain" />
          </NuxtLink>
          <div>
            <h1 class="text-xl sm:text-2xl font-black text-white flex items-center gap-2">
              <span>📊</span>
              <span>Исследовательский архив</span>
            </h1>
            <p class="text-xs sm:text-sm text-purple-300">
              IRB Protocol: HSE-IRB-2026-RCT-01 • S3 & Local JSONL Data
            </p>
          </div>
        </div>

        <div class="flex items-center gap-3">
          <NuxtLink
            to="/create"
            class="px-3.5 py-2 rounded-xl bg-purple-600/30 hover:bg-purple-600/50 border border-purple-400/40 text-xs font-bold text-white transition-all"
          >
            + Создать сессию
          </NuxtLink>
          <NuxtLink
            to="/"
            class="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-xs font-bold text-white transition-all"
          >
            В игру →
          </NuxtLink>
        </div>
      </div>

      <!-- PASSWORD GATE -->
      <div v-if="!isAuthenticated" class="max-w-md mx-auto my-16">
        <div class="game-card p-6 sm:p-8 text-center border-2 border-purple-500/40 shadow-2xl">
          <div class="w-16 h-16 rounded-2xl bg-yellow-400/20 border-2 border-yellow-400/50 flex items-center justify-center text-3xl mx-auto mb-4 shadow-[0_0_20px_rgba(250,204,21,0.3)]">
            <span>🔒</span>
          </div>
          <h2 class="text-2xl font-black text-white mb-2">Вход в архив</h2>
          <p class="text-sm text-purple-200 mb-6">
            Доступ к выгрузкам телеметрии и анкетам защищён паролем исследователя.
          </p>

          <form @submit.prevent="submitPassword" class="space-y-4">
            <div>
              <input
                v-model="passwordInput"
                type="password"
                placeholder="Введите пароль доступа"
                class="w-full px-4 py-3 rounded-xl bg-black/40 border-2 border-white/20 text-white font-mono text-center text-lg focus:border-yellow-400 focus:outline-none transition-colors"
                autofocus
              />
            </div>

            <div v-if="errorMsg" class="text-sm font-bold text-red-400 bg-red-500/15 py-2 px-3 rounded-lg border border-red-400/30">
              {{ errorMsg }}
            </div>

            <button
              type="submit"
              :disabled="isLoading"
              class="btn-jackbox btn-yellow w-full py-3 text-base font-black flex items-center justify-center gap-2"
            >
              <span v-if="isLoading" class="animate-spin">⏳</span>
              <span>{{ isLoading ? 'Проверка...' : 'Открыть архив' }}</span>
            </button>
          </form>
        </div>
      </div>

      <!-- AUTHENTICATED DASHBOARD -->
      <div v-else class="space-y-6">

        <!-- Metrics Overview -->
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
          <div class="p-4 rounded-2xl bg-white/5 border border-white/10 backdrop-blur">
            <div class="text-xs font-bold text-purple-300">Всего сессий</div>
            <div class="text-3xl font-black text-white font-mono mt-1">{{ files.length }}</div>
            <div class="text-[11px] text-white/50 mt-1">файлов данных</div>
          </div>

          <div class="p-4 rounded-2xl bg-sky-500/10 border border-sky-400/30 backdrop-blur">
            <div class="text-xs font-bold text-sky-300">🧪 Эксперимент (Treatment)</div>
            <div class="text-3xl font-black text-sky-400 font-mono mt-1">{{ treatmentCount }}</div>
            <div class="text-[11px] text-sky-200/70 mt-1">Нормализация самозванца</div>
          </div>

          <div class="p-4 rounded-2xl bg-amber-500/10 border border-amber-400/30 backdrop-blur">
            <div class="text-xs font-bold text-amber-300">🏛️ Контроль (Active Control)</div>
            <div class="text-3xl font-black text-amber-400 font-mono mt-1">{{ controlCount }}</div>
            <div class="text-[11px] text-amber-200/70 mt-1">Факты кампуса</div>
          </div>

          <div class="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-400/30 backdrop-blur flex flex-col justify-between">
            <div>
              <div class="text-xs font-bold text-emerald-300">Облако S3</div>
              <div class="text-xs font-black text-emerald-400 font-mono mt-1 truncate">s3.twcstorage.ru</div>
              <div class="text-[11px] text-emerald-200/70 mt-0.5">ru-1 / hsespionage-data</div>
            </div>
            <div class="flex items-center gap-1.5 mt-2">
              <span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
              <span class="text-[10px] font-bold text-emerald-300 uppercase">Синхронизировано</span>
            </div>
          </div>
        </div>

        <!-- Controls & Filter Bar -->
        <div class="flex flex-col md:flex-row items-center justify-between gap-3 p-4 rounded-2xl bg-white/5 border border-white/10">
          <!-- Search box -->
          <div class="relative w-full md:w-80">
            <input
              v-model="searchQuery"
              type="text"
              placeholder="Поиск по комнате, группе, школе..."
              class="w-full pl-9 pr-4 py-2 rounded-xl bg-black/40 border border-white/15 text-sm text-white placeholder-white/40 focus:border-yellow-400 focus:outline-none"
            />
            <span class="absolute left-3 top-2.5 text-white/40 text-sm">🔍</span>
          </div>

          <!-- Condition Filter -->
          <div class="flex items-center gap-2 w-full md:w-auto overflow-x-auto">
            <button
              type="button"
              class="px-3 py-1.5 rounded-lg text-xs font-bold transition-colors"
              :class="filterCondition === 'all' ? 'bg-yellow-400 text-black font-black' : 'bg-white/10 text-white hover:bg-white/20'"
              @click="filterCondition = 'all'"
            >
              Все ({{ files.length }})
            </button>
            <button
              type="button"
              class="px-3 py-1.5 rounded-lg text-xs font-bold transition-colors"
              :class="filterCondition === 'treatment' ? 'bg-sky-500 text-white font-black' : 'bg-white/10 text-white hover:bg-white/20'"
              @click="filterCondition = 'treatment'"
            >
              🧪 Treatment ({{ treatmentCount }})
            </button>
            <button
              type="button"
              class="px-3 py-1.5 rounded-lg text-xs font-bold transition-colors"
              :class="filterCondition === 'control' ? 'bg-amber-500 text-black font-black' : 'bg-white/10 text-white hover:bg-white/20'"
              @click="filterCondition = 'control'"
            >
              🏛️ Control ({{ controlCount }})
            </button>
          </div>

          <!-- Refresh & Logout -->
          <div class="flex items-center gap-2 w-full md:w-auto justify-end">
            <button
              type="button"
              class="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold flex items-center gap-1.5 text-purple-200 transition-colors"
              :disabled="isLoading"
              @click="fetchFiles(savedPassword)"
            >
              <span :class="{ 'animate-spin': isLoading }">🔄</span>
              <span>Обновить</span>
            </button>
            <button
              type="button"
              class="px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-xs font-bold text-red-300 transition-colors"
              @click="logout"
            >
              Выйти
            </button>
          </div>
        </div>

        <!-- Empty State -->
        <div v-if="filteredFiles.length === 0" class="game-card p-10 text-center border border-white/10">
          <div class="text-4xl mb-3">📁</div>
          <h3 class="text-lg font-black text-white">Файлы не найдены</h3>
          <p class="text-sm text-purple-300 mt-1 max-w-sm mx-auto">
            {{ searchQuery ? 'По вашему запросу ничего не найдено.' : 'Пока нет сохранённых сессий. Сыграйте раунд, и файл автоматически запишется на S3!' }}
          </p>
        </div>

        <!-- Files Table / List -->
        <div v-else class="space-y-3">
          <div
            v-for="file in filteredFiles"
            :key="file.filename"
            class="p-4 sm:p-5 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 transition-all flex flex-col md:flex-row items-start md:items-center justify-between gap-4"
          >
            <!-- Left Info -->
            <div class="flex items-start gap-3 min-w-0 flex-1">
              <div
                class="w-10 h-10 rounded-xl flex items-center justify-center text-xl flex-shrink-0 mt-0.5"
                :class="file.condition === 'treatment' ? 'bg-sky-500/20 border border-sky-400/40 text-sky-400' : 'bg-amber-500/20 border border-amber-400/40 text-amber-400'"
              >
                <span>{{ file.condition === 'treatment' ? '🧪' : '🏛️' }}</span>
              </div>

              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2 mb-1">
                  <!-- Condition pill -->
                  <span
                    class="text-[10px] font-black uppercase px-2 py-0.5 rounded-full tracking-wider"
                    :class="file.condition === 'treatment' ? 'bg-sky-500/20 text-sky-300 border border-sky-400/30' : 'bg-amber-500/20 text-amber-300 border border-amber-400/30'"
                  >
                    {{ file.condition === 'treatment' ? 'Treatment' : 'Active Control' }}
                  </span>

                  <!-- Room code -->
                  <span class="font-mono text-xs font-black bg-yellow-400 text-black px-2 py-0.5 rounded-md">
                    КОД: {{ file.room_code }}
                  </span>

                  <!-- Source badge -->
                  <span
                    class="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md"
                    :class="file.source === 'both' ? 'bg-emerald-500/20 text-emerald-300' : file.source === 's3' ? 'bg-blue-500/20 text-blue-300' : 'bg-white/10 text-white/70'"
                  >
                    {{ file.source === 'both' ? 'S3 + Local' : file.source.toUpperCase() }}
                  </span>
                </div>

                <div class="text-sm font-black text-white flex items-center gap-2 truncate">
                  <span>{{ file.group_name || 'Группа без названия' }}</span>
                  <span v-if="file.group_type" class="text-xs font-normal text-purple-300">
                    ({{ file.group_type }})
                  </span>
                </div>

                <div class="text-xs text-white/50 flex flex-wrap items-center gap-x-4 gap-y-1 mt-1">
                  <span>📅 {{ formatDate(file.started_at || file.updated_at) }}</span>
                  <span v-if="file.total_players !== undefined">👥 {{ file.total_players }} участников</span>
                  <span v-if="file.facilitator">👤 {{ file.facilitator }}</span>
                  <span class="font-mono text-[11px]">💾 {{ formatBytes(file.size_bytes) }}</span>
                </div>
              </div>
            </div>

            <!-- Right Actions -->
            <div class="flex items-center gap-2 w-full md:w-auto justify-end flex-shrink-0">
              <a
                :href="downloadUrl(file.filename)"
                download
                class="btn-jackbox btn-green !py-2 !px-4 text-xs font-black flex items-center gap-1.5 shadow-md hover:scale-105 transition-transform"
              >
                <span>⬇ Скачать .jsonl</span>
              </a>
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
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
}
</style>
