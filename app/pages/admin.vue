<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import ResearchAuthWall from '~/components/ResearchAuthWall.vue';

definePageMeta({
  layout: false,
});

interface ResearchFile {
  filename: string;
  room_code: string;
  condition: 'treatment' | 'control';
  group_name?: string;
  group_type?: string;
  facilitator?: string;
  irb_protocol?: string;
  started_at?: string;
  finished_at?: string;
  total_players?: number;
  completed_surveys_count?: number;
  cta_clicks_count?: number;
  actions_count?: number;
  size_bytes: number;
  source: 'local' | 's3' | 'both';
  updated_at: string;
  s3_key?: string;
}

type Tab = 'files' | 'analytics';

const studioLocal = ref(false);
const authReady = ref(false);
const { isAuthenticated, savedPassword, logout: clearResearchAuth, restore } = useResearchAuth();
const errorMsg = ref('');
const isLoading = ref(false);
const analyticsLoading = ref(false);
const files = ref<ResearchFile[]>([]);
const searchQuery = ref('');
const filterCondition = ref<'all' | 'treatment' | 'control'>('all');
const filterSource = ref<'all' | 'local' | 's3' | 'both'>('all');
const tab = ref<Tab>('files');
const analytics = ref<any>(null);
const preview = ref<any>(null);
const previewOpen = ref(false);
const previewLoading = ref(false);
const previewTab = ref<'summary' | 'actions' | 'surveys' | 'raw'>('summary');

const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const formatDate = (isoStr?: string) => {
  if (!isoStr) return '—';
  try {
    return new Date(isoStr).toLocaleString('ru-RU', {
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

const fmt = (n: number | null | undefined, digits = 2) => {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return Number(n).toFixed(digits);
};

const pct = (n: number | null | undefined) => {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return `${Math.round(n * 100)}%`;
};

const dLabel = (d: number | null | undefined) => {
  if (d === null || d === undefined) return 'мало данных';
  const a = Math.abs(d);
  if (a < 0.2) return 'пренебрежимо';
  if (a < 0.5) return 'малый';
  if (a < 0.8) return 'средний';
  return 'большой';
};

const authHeaders = () => ({ 'x-research-password': savedPassword.value });

const fetchFiles = async (pwd: string) => {
  isLoading.value = true;
  errorMsg.value = '';
  try {
    const res = await $fetch<{ success: boolean; files: ResearchFile[] }>('/api/research/files', {
      query: { password: pwd, hydrate: '1' },
    });
    files.value = res.files || [];
    // Drop selections that disappeared after refresh
    selectedExperiments.value = selectedExperiments.value.filter((f) =>
      files.value.some((file) => file.filename === f),
    );
  } catch (err: any) {
    const status = err?.statusCode || err?.status;
    if (status === 401) clearResearchAuth();
    errorMsg.value = err?.data?.statusMessage || 'Неверный пароль доступа';
  } finally {
    isLoading.value = false;
  }
};

const fetchAnalytics = async () => {
  if (!savedPassword.value) return;
  analyticsLoading.value = true;
  try {
    const res = await $fetch<{ success: boolean; analytics: any }>('/api/research/analytics', {
      query: { password: savedPassword.value },
    });
    analytics.value = res.analytics;
  } catch (err: any) {
    errorMsg.value = err?.data?.statusMessage || 'Не удалось посчитать аналитику';
  } finally {
    analyticsLoading.value = false;
  }
};

const openPreview = async (filename: string) => {
  previewOpen.value = true;
  previewLoading.value = true;
  previewTab.value = 'summary';
  preview.value = null;
  try {
    preview.value = await $fetch('/api/research/preview', {
      query: { password: savedPassword.value, file: filename },
    });
  } catch (err: any) {
    errorMsg.value = err?.data?.statusMessage || 'Не удалось открыть файл';
    previewOpen.value = false;
  } finally {
    previewLoading.value = false;
  }
};

const logout = () => {
  clearResearchAuth();
  files.value = [];
  analytics.value = null;
  preview.value = null;
  selectedExperiments.value = [];
  aiContextMsg.value = '';
};

const switchTab = (next: Tab) => {
  tab.value = next;
  if (next === 'analytics' && !analytics.value) fetchAnalytics();
};

const filteredFiles = computed(() => {
  return files.value.filter((f) => {
    if (filterCondition.value !== 'all' && f.condition !== filterCondition.value) return false;
    if (filterSource.value !== 'all') {
      if (filterSource.value === 's3' && f.source === 'local') return false;
      if (filterSource.value === 'local' && f.source === 's3') return false;
      if (filterSource.value === 'both' && f.source !== 'both') return false;
    }
    if (searchQuery.value) {
      const q = searchQuery.value.toLowerCase().trim();
      return [f.room_code, f.group_name, f.facilitator, f.filename, f.s3_key]
        .filter(Boolean)
        .some(v => String(v).toLowerCase().includes(q));
    }
    return true;
  });
});

const treatmentCount = computed(() => files.value.filter(f => f.condition === 'treatment').length);
const controlCount = computed(() => files.value.filter(f => f.condition === 'control').length);
const s3Count = computed(() => files.value.filter(f => f.source === 's3' || f.source === 'both').length);
const localCount = computed(() => files.value.filter(f => f.source === 'local' || f.source === 'both').length);

const downloadUrl = (filename: string) =>
  `/api/research/download?file=${encodeURIComponent(filename)}&password=${encodeURIComponent(savedPassword.value)}`;

const exportUrl = (kind: string) =>
  `/api/research/export?kind=${encodeURIComponent(kind)}&password=${encodeURIComponent(savedPassword.value)}`;

const aiContextBusy = ref(false);
const aiContextMsg = ref('');
const includeQuestionBank = ref(true);
const selectedExperiments = ref<string[]>([]);
const experimentPickerQuery = ref('');

const experimentPickerFiles = computed(() => {
  const q = experimentPickerQuery.value.toLowerCase().trim();
  return files.value.filter((f) => {
    if (!q) return true;
    return [f.room_code, f.group_name, f.group_type, f.facilitator, f.filename, f.condition]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(q));
  });
});

const selectedExperimentCount = computed(() => selectedExperiments.value.length);

const isExperimentSelected = (filename: string) => selectedExperiments.value.includes(filename);

const toggleExperiment = (filename: string) => {
  if (isExperimentSelected(filename)) {
    selectedExperiments.value = selectedExperiments.value.filter((f) => f !== filename);
  } else {
    selectedExperiments.value = [...selectedExperiments.value, filename];
  }
};

const selectAllVisibleExperiments = () => {
  const set = new Set(selectedExperiments.value);
  for (const f of experimentPickerFiles.value) set.add(f.filename);
  selectedExperiments.value = Array.from(set);
};

const clearSelectedExperiments = () => {
  selectedExperiments.value = [];
};

const playersLabel = (file: ResearchFile) => {
  const played = file.total_players;
  const done = file.completed_surveys_count;
  if (played == null && done == null) return 'игроки: —';
  if (played == null) return `завершили анкету: ${done}`;
  if (done == null) return `играло: ${played}`;
  return `играло: ${played} · завершили: ${done}`;
};

const fetchAiContext = async (format: 'json' | 'download' = 'json') => {
  return $fetch<any>('/api/research/ai-context', {
    method: 'POST',
    headers: authHeaders(),
    query: { password: savedPassword.value },
    body: {
      format,
      includeQuestionBank: includeQuestionBank.value ? 1 : 0,
      sessions: selectedExperiments.value,
    },
  });
};

const copyAiContext = async () => {
  if (!savedPassword.value || aiContextBusy.value) return;
  aiContextBusy.value = true;
  aiContextMsg.value = '';
  try {
    const res = await fetchAiContext('json');
    const text = JSON.stringify(res.context, null, 2);
    await navigator.clipboard.writeText(text);
    const n = res.context?.meta?.selectedExperimentCount ?? selectedExperimentCount.value;
    aiContextMsg.value = `Скопировано (~${Math.round(text.length / 1024)} KB, сессий: ${n}). Вставьте в Claude / ChatGPT.`;
  } catch (err: any) {
    const status = err?.statusCode || err?.status;
    if (status === 401) clearResearchAuth();
    aiContextMsg.value = err?.data?.statusMessage || 'Не удалось собрать JSON для ИИ';
  } finally {
    aiContextBusy.value = false;
  }
};

const downloadAiContext = async () => {
  if (!savedPassword.value || aiContextBusy.value) return;
  aiContextBusy.value = true;
  aiContextMsg.value = '';
  try {
    const text = await fetchAiContext('download');
    const blob = new Blob([typeof text === 'string' ? text : JSON.stringify(text, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hsejackbox_ai_context_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    aiContextMsg.value = `Скачано (сессий: ${selectedExperimentCount.value}).`;
  } catch (err: any) {
    const status = err?.statusCode || err?.status;
    if (status === 401) clearResearchAuth();
    aiContextMsg.value = err?.data?.statusMessage || 'Не удалось скачать JSON для ИИ';
  } finally {
    aiContextBusy.value = false;
  }
};

const dayMax = computed(() => {
  const days = analytics.value?.sessions?.by_day || {};
  let m = 1;
  for (const v of Object.values(days) as any[]) {
    m = Math.max(m, (v.treatment || 0) + (v.control || 0));
  }
  return m;
});

const histMax = (h: Record<string, number> | undefined) => {
  if (!h) return 1;
  return Math.max(1, ...Object.values(h));
};

onMounted(async () => {
  studioLocal.value = ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);
  await restore();
  authReady.value = true;
  if (isAuthenticated.value) fetchFiles(savedPassword.value);
});
</script>

<template>
  <div class="min-h-screen text-white font-sans bg-[#0a0515] p-4 sm:p-6 md:p-8">
    <div class="max-w-7xl mx-auto">
      <div class="flex flex-col sm:flex-row items-center justify-between gap-4 pb-6 border-b border-white/10 mb-6">
        <div class="flex items-center gap-3">
          <NuxtLink to="/" class="hover:opacity-80 transition-opacity">
            <img src="~/assets/images/logo.png" alt="ВШЭшпионаж" class="h-10 sm:h-12 w-auto object-contain" />
          </NuxtLink>
          <div>
            <h1 class="text-xl sm:text-2xl font-black text-white">Админка исследования</h1>
            <p class="text-xs sm:text-sm text-purple-300">
              /admin · локальные JSONL + S3 · IRB HSE-IRB-2026-RCT-01
            </p>
          </div>
        </div>
        <div class="flex items-center gap-3">
          <NuxtLink v-if="studioLocal" to="/studio" class="px-3.5 py-2 rounded-xl bg-yellow-400/20 hover:bg-yellow-400/30 border border-yellow-400/40 text-xs font-bold">
            Студия ведущего
          </NuxtLink>
          <NuxtLink to="/create" class="px-3.5 py-2 rounded-xl bg-purple-600/30 hover:bg-purple-600/50 border border-purple-400/40 text-xs font-bold">
            + Сессия
          </NuxtLink>
          <NuxtLink to="/" class="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-xs font-bold">
            В игру →
          </NuxtLink>
        </div>
      </div>

      <div v-if="!authReady" class="py-16 text-center text-purple-300 font-bold">Проверка доступа...</div>
      <ResearchAuthWall
        v-else-if="!isAuthenticated"
        embedded
        class="my-10"
        subtitle="Архив сессий, S3 и аналитика RCT закрыты общим паролем исследователя."
        @success="fetchFiles(savedPassword)"
      />

      <div v-else class="space-y-6">
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="px-4 py-2 rounded-xl text-sm font-black"
            :class="tab === 'files' ? 'bg-yellow-400 text-black' : 'bg-white/10 hover:bg-white/20'"
            @click="switchTab('files')"
          >
            Файлы данных
          </button>
          <button
            type="button"
            class="px-4 py-2 rounded-xl text-sm font-black"
            :class="tab === 'analytics' ? 'bg-yellow-400 text-black' : 'bg-white/10 hover:bg-white/20'"
            @click="switchTab('analytics')"
          >
            Аналитика RCT
          </button>
          <div class="ml-auto flex gap-2">
            <button type="button" class="px-3 py-1.5 rounded-lg bg-white/10 text-xs font-bold" :disabled="isLoading" @click="fetchFiles(savedPassword); if (tab==='analytics') fetchAnalytics()">
              🔄 Обновить
            </button>
            <button type="button" class="px-3 py-1.5 rounded-lg bg-red-500/20 text-xs font-bold text-red-300" @click="logout">Выйти</button>
          </div>
        </div>

        <div class="p-4 rounded-2xl bg-violet-500/10 border border-violet-400/30 space-y-3">
          <div class="flex flex-col sm:flex-row sm:items-start gap-3">
            <div class="min-w-0 flex-1">
              <div class="text-sm font-black">JSON для ИИ (Claude / ChatGPT)</div>
              <p class="text-xs text-violet-200/90 mt-1 leading-relaxed">
                Контекст проекта + выбранные эксперименты: метаданные сессии, анонимные анкеты,
                сводка геймплея и блок <code class="text-violet-100">annotations</code>.
                Имена игроков не включаются.
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2 flex-shrink-0">
              <label class="flex items-center gap-2 px-3 py-2 rounded-xl bg-black/20 text-[11px] font-bold cursor-pointer">
                <input v-model="includeQuestionBank" type="checkbox" class="accent-violet-400" />
                + банк вопросов
              </label>
              <button
                type="button"
                class="px-3 py-2 rounded-xl bg-violet-500/30 hover:bg-violet-500/45 border border-violet-300/40 text-xs font-black disabled:opacity-50"
                :disabled="aiContextBusy"
                @click="copyAiContext"
              >
                {{ aiContextBusy ? 'Собираю…' : '📋 Копировать' }}
              </button>
              <button
                type="button"
                class="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-xs font-black disabled:opacity-50"
                :disabled="aiContextBusy"
                @click="downloadAiContext"
              >
                ⬇ Скачать .json
              </button>
            </div>
          </div>

          <div class="rounded-xl bg-black/25 border border-white/10 p-3 space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-center gap-2">
              <div class="text-xs font-black text-violet-100">
                Эксперименты в экспорт
                <span class="font-mono text-violet-300">· {{ selectedExperimentCount }} / {{ files.length }}</span>
              </div>
              <div class="sm:ml-auto flex flex-wrap gap-2">
                <button type="button" class="px-2.5 py-1 rounded-lg bg-white/10 text-[11px] font-bold" @click="selectAllVisibleExperiments">
                  Выбрать видимые
                </button>
                <button type="button" class="px-2.5 py-1 rounded-lg bg-white/10 text-[11px] font-bold" @click="clearSelectedExperiments">
                  Снять все
                </button>
              </div>
            </div>
            <input
              v-model="experimentPickerQuery"
              type="text"
              placeholder="Фильтр: школа, ведущий, комната, condition…"
              class="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/15 text-xs focus:border-violet-300 focus:outline-none"
            />
            <div v-if="files.length === 0" class="text-xs text-violet-200/80 py-2">
              Сессий пока нет — экспортируется только описание игры.
            </div>
            <div v-else class="max-h-72 overflow-y-auto space-y-2 pr-1">
              <label
                v-for="file in experimentPickerFiles"
                :key="`ai-${file.filename}`"
                class="flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors"
                :class="isExperimentSelected(file.filename)
                  ? 'bg-violet-500/20 border-violet-300/50'
                  : 'bg-white/5 border-white/10 hover:bg-white/10'"
              >
                <input
                  type="checkbox"
                  class="mt-1 accent-violet-400"
                  :checked="isExperimentSelected(file.filename)"
                  @change="toggleExperiment(file.filename)"
                />
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-1.5 mb-1">
                    <span
                      class="text-[10px] font-black uppercase px-2 py-0.5 rounded-full"
                      :class="file.condition === 'treatment' ? 'bg-sky-500/20 text-sky-300' : 'bg-amber-500/20 text-amber-300'"
                    >{{ file.condition }}</span>
                    <span class="font-mono text-[11px] font-black bg-yellow-400 text-black px-1.5 py-0.5 rounded">{{ file.room_code }}</span>
                    <span class="text-[11px] font-bold truncate">{{ file.group_name || 'Без школы / группы' }}</span>
                    <span v-if="file.group_type" class="text-[11px] text-violet-200">({{ file.group_type }})</span>
                  </div>
                  <div class="text-[11px] text-white/70 flex flex-wrap gap-x-3 gap-y-0.5">
                    <span>ведущий: <b class="text-white/90">{{ file.facilitator || '—' }}</b></span>
                    <span>{{ playersLabel(file) }}</span>
                    <span v-if="file.cta_clicks_count != null">CTA: {{ file.cta_clicks_count }}</span>
                    <span v-if="file.actions_count != null">действий: {{ file.actions_count }}</span>
                    <span>{{ formatDate(file.started_at || file.updated_at) }}</span>
                  </div>
                  <div class="text-[10px] font-mono text-white/40 mt-1 truncate">{{ file.filename }}</div>
                </div>
              </label>
              <div v-if="experimentPickerFiles.length === 0" class="text-xs text-violet-200/80 py-2">
                Ничего не найдено по фильтру.
              </div>
            </div>
          </div>

          <p v-if="aiContextMsg" class="text-xs font-bold" :class="aiContextMsg.includes('Скопировано') || aiContextMsg.includes('Скачано') ? 'text-emerald-300' : 'text-rose-300'">
            {{ aiContextMsg }}
          </p>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div class="p-4 rounded-2xl bg-white/5 border border-white/10">
            <div class="text-xs text-purple-300 font-bold">Сессии</div>
            <div class="text-3xl font-black font-mono">{{ files.length }}</div>
          </div>
          <div class="p-4 rounded-2xl bg-sky-500/10 border border-sky-400/30">
            <div class="text-xs text-sky-300 font-bold">Treatment</div>
            <div class="text-3xl font-black font-mono text-sky-400">{{ treatmentCount }}</div>
          </div>
          <div class="p-4 rounded-2xl bg-amber-500/10 border border-amber-400/30">
            <div class="text-xs text-amber-300 font-bold">Control</div>
            <div class="text-3xl font-black font-mono text-amber-400">{{ controlCount }}</div>
          </div>
          <div class="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-400/30">
            <div class="text-xs text-emerald-300 font-bold">На S3</div>
            <div class="text-3xl font-black font-mono text-emerald-400">{{ s3Count }}</div>
          </div>
          <div class="p-4 rounded-2xl bg-white/5 border border-white/10">
            <div class="text-xs text-white/60 font-bold">Локально</div>
            <div class="text-3xl font-black font-mono">{{ localCount }}</div>
          </div>
        </div>

        <!-- FILES -->
        <div v-if="tab === 'files'" class="space-y-4">
          <div class="flex flex-col md:flex-row gap-3 p-4 rounded-2xl bg-white/5 border border-white/10">
            <input
              v-model="searchQuery"
              type="text"
              placeholder="Поиск: комната, группа, файл, ключ S3"
              class="flex-1 px-4 py-2 rounded-xl bg-black/40 border border-white/15 text-sm focus:border-yellow-400 focus:outline-none"
            />
            <div class="flex flex-wrap gap-2">
              <button v-for="c in (['all','treatment','control'] as const)" :key="c" type="button" class="px-3 py-1.5 rounded-lg text-xs font-bold" :class="filterCondition===c ? 'bg-yellow-400 text-black' : 'bg-white/10'" @click="filterCondition=c">
                {{ c === 'all' ? 'Все' : c }}
              </button>
              <button v-for="s in (['all','s3','local','both'] as const)" :key="s" type="button" class="px-3 py-1.5 rounded-lg text-xs font-bold" :class="filterSource===s ? 'bg-emerald-500 text-black' : 'bg-white/10'" @click="filterSource=s">
                {{ s === 'all' ? 'источник' : s.toUpperCase() }}
              </button>
            </div>
          </div>

          <div v-if="filteredFiles.length === 0" class="game-card p-10 text-center">
            <div class="text-4xl mb-3">📁</div>
            <h3 class="text-lg font-black">Файлы не найдены</h3>
            <p class="text-sm text-purple-300 mt-1">Локально: <code>data/sessions</code> · удалённо: бакет <code>hsespionage-data/sessions</code></p>
          </div>

          <div v-else class="space-y-3">
            <div
              v-for="file in filteredFiles"
              :key="file.filename"
              class="p-4 sm:p-5 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 flex flex-col lg:flex-row gap-4"
            >
              <div class="flex items-start gap-3 min-w-0 flex-1">
                <div class="w-10 h-10 rounded-xl flex items-center justify-center text-xl flex-shrink-0" :class="file.condition === 'treatment' ? 'bg-sky-500/20 border border-sky-400/40' : 'bg-amber-500/20 border border-amber-400/40'">
                  {{ file.condition === 'treatment' ? '🧪' : '🏛️' }}
                </div>
                <div class="min-w-0">
                  <div class="flex flex-wrap gap-2 mb-1">
                    <span class="text-[10px] font-black uppercase px-2 py-0.5 rounded-full" :class="file.condition === 'treatment' ? 'bg-sky-500/20 text-sky-300' : 'bg-amber-500/20 text-amber-300'">{{ file.condition }}</span>
                    <span class="font-mono text-xs font-black bg-yellow-400 text-black px-2 py-0.5 rounded-md">{{ file.room_code }}</span>
                    <span class="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md" :class="file.source === 'both' ? 'bg-emerald-500/20 text-emerald-300' : file.source === 's3' ? 'bg-blue-500/20 text-blue-300' : 'bg-white/10'">
                      {{ file.source === 'both' ? 'S3 + local' : file.source.toUpperCase() }}
                    </span>
                  </div>
                  <div class="text-sm font-black truncate">{{ file.group_name || 'Без названия группы' }} <span v-if="file.group_type" class="font-normal text-purple-300">({{ file.group_type }})</span></div>
                  <div class="text-xs text-white/50 flex flex-wrap gap-x-4 gap-y-1 mt-1">
                    <span>{{ formatDate(file.started_at || file.updated_at) }}</span>
                    <span v-if="file.total_players != null">{{ file.total_players }} игроков</span>
                    <span v-if="file.completed_surveys_count != null">{{ file.completed_surveys_count }} анкет</span>
                    <span v-if="file.actions_count != null">{{ file.actions_count }} действий</span>
                    <span>{{ formatBytes(file.size_bytes) }}</span>
                  </div>
                  <div v-if="file.s3_key" class="text-[11px] font-mono text-blue-300/80 mt-1 truncate">s3://hsespionage-data/{{ file.s3_key }}</div>
                </div>
              </div>
              <div class="flex items-center gap-2 flex-shrink-0">
                <button type="button" class="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-black" @click="openPreview(file.filename)">Смотреть</button>
                <a :href="downloadUrl(file.filename)" download class="btn-jackbox btn-green !py-2 !px-4 text-xs font-black">⬇ JSONL</a>
              </div>
            </div>
          </div>
        </div>

        <!-- ANALYTICS -->
        <div v-else class="space-y-6">
          <div class="flex flex-wrap gap-2">
            <a :href="exportUrl('players')" class="px-3 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/30 text-xs font-bold">CSV игроки</a>
            <a :href="exportUrl('surveys')" class="px-3 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/30 text-xs font-bold">CSV анкеты</a>
            <a :href="exportUrl('actions')" class="px-3 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/30 text-xs font-bold">CSV телеметрия</a>
            <a :href="exportUrl('sessions')" class="px-3 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/30 text-xs font-bold">CSV сессии</a>
          </div>

          <div v-if="analyticsLoading" class="game-card p-10 text-center text-purple-200">Считаю паттерны по локальным файлам и S3…</div>
          <div v-else-if="!analytics" class="game-card p-8 text-center">
            <button type="button" class="btn-jackbox btn-yellow px-6 py-3 font-black" @click="fetchAnalytics">Посчитать аналитику</button>
          </div>
          <template v-else>
            <p class="text-sm text-purple-200">{{ analytics.rct.note }}</p>

            <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div class="p-4 rounded-2xl bg-white/5 border border-white/10">
                <div class="text-xs text-white/60">Игроки</div>
                <div class="text-2xl font-black font-mono">{{ analytics.sessions.players_total }}</div>
              </div>
              <div class="p-4 rounded-2xl bg-white/5 border border-white/10">
                <div class="text-xs text-white/60">Анкеты / отклик</div>
                <div class="text-2xl font-black font-mono">{{ analytics.sessions.surveys_total }} <span class="text-sm text-white/50">{{ pct(analytics.sessions.survey_rate) }}</span></div>
              </div>
              <div class="p-4 rounded-2xl bg-white/5 border border-white/10">
                <div class="text-xs text-white/60">CTA (подача)</div>
                <div class="text-2xl font-black font-mono">{{ analytics.sessions.cta_total }} <span class="text-sm text-white/50">{{ pct(analytics.sessions.cta_rate_among_surveys) }}</span></div>
              </div>
              <div class="p-4 rounded-2xl bg-white/5 border border-white/10">
                <div class="text-xs text-white/60">Ходы в игре</div>
                <div class="text-2xl font-black font-mono">{{ analytics.sessions.actions_total }}</div>
              </div>
            </div>

            <div class="grid md:grid-cols-2 gap-4">
              <div v-for="row in analytics.rct.survey_completion" :key="row.condition" class="p-4 rounded-2xl border" :class="row.condition==='treatment' ? 'bg-sky-500/10 border-sky-400/30' : 'bg-amber-500/10 border-amber-400/30'">
                <div class="text-xs font-black uppercase mb-2">{{ row.condition }}</div>
                <div class="text-sm">Игроки: <b>{{ row.players }}</b> · анкеты: <b>{{ row.surveys }}</b> ({{ pct(row.survey_rate) }})</div>
                <div class="text-sm">CTA: <b>{{ row.cta }}</b> ({{ pct(row.cta_rate) }} среди заполнивших)</div>
              </div>
            </div>

            <h2 class="text-lg font-black pt-2">Исходы опроса: treatment vs control</h2>
            <div class="space-y-4">
              <div v-for="scale in analytics.rct.scales" :key="scale.key" class="p-4 rounded-2xl bg-white/5 border border-white/10">
                <div class="flex flex-wrap justify-between gap-2 mb-3">
                  <div>
                    <div class="font-black">{{ scale.label }}</div>
                    <div class="text-xs text-white/50">шкала {{ scale.range[0] }}–{{ scale.range[1] }}</div>
                  </div>
                  <div class="text-right text-xs">
                    <div>Δ mean = <b>{{ fmt(scale.mean_diff) }}</b></div>
                    <div>Cohen’s d = <b>{{ fmt(scale.cohens_d) }}</b> ({{ dLabel(scale.cohens_d) }})</div>
                  </div>
                </div>
                <div class="grid sm:grid-cols-2 gap-4">
                  <div v-for="arm in (['treatment','control'] as const)" :key="arm">
                    <div class="text-xs font-bold mb-1" :class="arm==='treatment' ? 'text-sky-300' : 'text-amber-300'">
                      {{ arm }} · n={{ scale[arm].n }} · M={{ fmt(scale[arm].mean) }} · SD={{ fmt(scale[arm].sd) }}
                    </div>
                    <div class="flex items-end gap-1 h-16">
                      <div
                        v-for="(count, bucket) in scale.histogram[arm]"
                        :key="bucket"
                        class="flex-1 rounded-t"
                        :class="arm==='treatment' ? 'bg-sky-400' : 'bg-amber-400'"
                        :style="{ height: `${Math.max(6, (count / histMax(scale.histogram[arm])) * 100)}%`, opacity: count ? 1 : 0.15 }"
                        :title="`${bucket}: ${count}`"
                      />
                    </div>
                    <div class="flex justify-between text-[10px] text-white/40 mt-1">
                      <span>{{ scale.range[0] }}</span><span>{{ scale.range[1] }}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <h2 class="text-lg font-black pt-2">Что происходит в игре</h2>
            <div class="grid md:grid-cols-2 gap-3">
              <div v-for="g in analytics.gameplay.by_condition" :key="g.condition" class="p-4 rounded-2xl bg-white/5 border border-white/10">
                <div class="font-black mb-2">{{ g.condition }} · {{ g.n_actions }} ответов</div>
                <div class="text-sm space-y-1 text-white/80">
                  <div>Prediction error: M={{ fmt(g.prediction_error.mean) }} SD={{ fmt(g.prediction_error.sd) }}</div>
                  <div>Время ответа: M={{ fmt(g.response_time_ms.mean, 0) }} мс</div>
                  <div>Очки за ход: M={{ fmt(g.points.mean, 0) }}</div>
                </div>
              </div>
            </div>
            <div class="overflow-x-auto rounded-2xl border border-white/10">
              <table class="w-full text-sm">
                <thead class="bg-white/5 text-xs text-white/60">
                  <tr>
                    <th class="text-left p-3">Раунд</th>
                    <th class="text-right p-3">n</th>
                    <th class="text-right p-3">ошибка</th>
                    <th class="text-right p-3">мс</th>
                    <th class="text-right p-3">очки</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(v, k) in analytics.gameplay.by_round_type" :key="k" class="border-t border-white/5">
                    <td class="p-3 font-mono">{{ k }}</td>
                    <td class="p-3 text-right">{{ v.n }}</td>
                    <td class="p-3 text-right">{{ fmt(v.prediction_error.mean) }}</td>
                    <td class="p-3 text-right">{{ fmt(v.response_time_ms.mean, 0) }}</td>
                    <td class="p-3 text-right">{{ fmt(v.points.mean, 0) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <h3 class="font-black">Самые «трудные» вопросы (по prediction error)</h3>
            <div class="space-y-2">
              <div v-for="q in analytics.gameplay.hardest_questions" :key="q.label" class="p-3 rounded-xl bg-white/5 text-xs">
                <div class="flex justify-between gap-3">
                  <span class="font-mono text-purple-200">{{ q.condition }} · {{ q.round_type }} · n={{ q.n }}</span>
                  <span class="font-black">PE {{ fmt(q.mean_prediction_error) }}</span>
                </div>
                <div class="text-white/80 mt-1">{{ q.label }}</div>
              </div>
              <p v-if="!analytics.gameplay.hardest_questions?.length" class="text-sm text-white/50">Пока недостаточно ходов с ошибкой предсказания.</p>
            </div>

            <h2 class="text-lg font-black pt-2">Демография и группы</h2>
            <div class="grid md:grid-cols-2 gap-4">
              <div class="p-4 rounded-2xl bg-white/5 border border-white/10">
                <div class="font-black mb-2 text-sm">Возраст</div>
                <div v-for="arm in (['treatment','control'] as const)" :key="'age'+arm" class="mb-2">
                  <div class="text-xs font-bold mb-1" :class="arm==='treatment'?'text-sky-300':'text-amber-300'">{{ arm }}</div>
                  <div v-for="(n, k) in analytics.demographics.age[arm]" :key="k" class="flex justify-between text-xs text-white/70">
                    <span>{{ k }}</span><span>{{ n }}</span>
                  </div>
                </div>
              </div>
              <div class="p-4 rounded-2xl bg-white/5 border border-white/10">
                <div class="font-black mb-2 text-sm">Гендер</div>
                <div v-for="arm in (['treatment','control'] as const)" :key="'g'+arm" class="mb-2">
                  <div class="text-xs font-bold mb-1" :class="arm==='treatment'?'text-sky-300':'text-amber-300'">{{ arm }}</div>
                  <div v-for="(n, k) in analytics.demographics.gender[arm]" :key="k" class="flex justify-between text-xs text-white/70">
                    <span>{{ k }}</span><span>{{ n }}</span>
                  </div>
                </div>
              </div>
            </div>
            <div class="grid md:grid-cols-2 gap-4">
              <div class="p-4 rounded-2xl bg-white/5 border border-white/10">
                <div class="font-black mb-2 text-sm">Тип группы</div>
                <div v-for="(n, k) in analytics.sessions.by_group_type" :key="k" class="flex justify-between text-xs">
                  <span>{{ k }}</span><span class="font-mono">{{ n }}</span>
                </div>
              </div>
              <div class="p-4 rounded-2xl bg-white/5 border border-white/10">
                <div class="font-black mb-2 text-sm">Фасилитатор</div>
                <div v-for="(n, k) in analytics.sessions.by_facilitator" :key="k" class="flex justify-between text-xs">
                  <span>{{ k }}</span><span class="font-mono">{{ n }}</span>
                </div>
              </div>
            </div>

            <h2 class="text-lg font-black pt-2">Сессии по дням</h2>
            <div class="flex items-end gap-2 h-28 p-4 rounded-2xl bg-white/5 border border-white/10 overflow-x-auto">
              <div v-for="(v, day) in analytics.sessions.by_day" :key="day" class="flex flex-col items-center min-w-[36px]">
                <div class="flex items-end gap-0.5 h-20">
                  <div class="w-3 bg-sky-400 rounded-t" :style="{ height: `${((v.treatment||0)/dayMax)*100}%` }" />
                  <div class="w-3 bg-amber-400 rounded-t" :style="{ height: `${((v.control||0)/dayMax)*100}%` }" />
                </div>
                <div class="text-[9px] text-white/40 mt-1 rotate-[-45deg] origin-top-left whitespace-nowrap">{{ String(day).slice(5) }}</div>
              </div>
            </div>
          </template>
        </div>
      </div>
    </div>

    <!-- FILE VIEWER -->
    <div v-if="previewOpen" class="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm p-3 sm:p-8 overflow-y-auto" @click.self="previewOpen=false">
      <div class="max-w-5xl mx-auto game-card border border-white/15 p-4 sm:p-6">
        <div class="flex justify-between items-start gap-3 mb-4">
          <div>
            <h2 class="text-lg font-black">Просмотр сессии</h2>
            <p class="text-xs font-mono text-purple-300 break-all">{{ preview?.file?.filename }}</p>
            <p v-if="preview?.file?.s3_key" class="text-[11px] font-mono text-blue-300">s3://hsespionage-data/{{ preview.file.s3_key }}</p>
          </div>
          <button type="button" class="px-3 py-1 rounded-lg bg-white/10 text-sm font-bold" @click="previewOpen=false">Закрыть</button>
        </div>
        <div v-if="previewLoading" class="py-12 text-center text-purple-200">Загрузка с диска / S3…</div>
        <template v-else-if="preview">
          <div class="flex flex-wrap gap-2 mb-4">
            <button v-for="t in (['summary','actions','surveys','raw'] as const)" :key="t" type="button" class="px-3 py-1.5 rounded-lg text-xs font-bold" :class="previewTab===t ? 'bg-yellow-400 text-black' : 'bg-white/10'" @click="previewTab=t">
              {{ { summary: 'Сводка', actions: `Ходы (${preview.actions?.length||0})`, surveys: `Анкеты (${preview.surveys?.length||0})`, raw: 'JSONL' }[t] }}
            </button>
            <a :href="downloadUrl(preview.file.filename)" class="ml-auto text-xs font-bold text-emerald-300">Скачать</a>
          </div>

          <div v-if="previewTab==='summary'" class="space-y-3 text-sm">
            <div class="grid sm:grid-cols-2 gap-3">
              <div class="p-3 rounded-xl bg-black/30" v-for="(val, key) in {
                condition: preview.start?.condition,
                group: preview.start?.group_name,
                type: preview.start?.group_type,
                facilitator: preview.start?.facilitator,
                players: preview.start?.total_players,
                started: formatDate(preview.start?.started_at),
                finished: formatDate(preview.end?.finished_at),
                surveys: preview.end?.completed_surveys_count,
                cta: preview.end?.cta_clicks_count,
                protocol: preview.start?.irb_protocol,
              }" :key="String(key)">
                <div class="text-[10px] uppercase text-white/40">{{ key }}</div>
                <div class="font-bold">{{ val ?? '—' }}</div>
              </div>
            </div>
            <div v-if="preview.start?.notes" class="p-3 rounded-xl bg-black/30"><span class="text-white/40">Заметки:</span> {{ preview.start.notes }}</div>
            <div>
              <div class="text-xs font-black mb-2">Игроки</div>
              <div v-for="p in preview.start?.players || []" :key="p.id" class="flex justify-between text-xs py-1 border-b border-white/5">
                <span>{{ p.name }} <span class="text-white/40 font-mono">{{ p.id.slice(0,8) }}</span></span>
                <span class="font-mono">{{ p.final_score }}</span>
              </div>
            </div>
            <p v-if="preview.parse_errors" class="text-amber-300 text-xs">Битых строк JSON: {{ preview.parse_errors }}</p>
          </div>

          <div v-else-if="previewTab==='actions'" class="overflow-x-auto max-h-[60vh]">
            <table class="w-full text-xs">
              <thead class="text-white/50">
                <tr>
                  <th class="p-2 text-left">r</th>
                  <th class="p-2 text-left">тип</th>
                  <th class="p-2 text-left">игрок</th>
                  <th class="p-2 text-right">PE</th>
                  <th class="p-2 text-right">мс</th>
                  <th class="p-2 text-right">очки</th>
                  <th class="p-2 text-left">вопрос</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(a, i) in preview.actions" :key="i" class="border-t border-white/5 align-top">
                  <td class="p-2 font-mono">{{ a.round_index }}</td>
                  <td class="p-2">{{ a.round_type }}</td>
                  <td class="p-2 font-mono">{{ String(a.player_id).slice(0,8) }}</td>
                  <td class="p-2 text-right">{{ a.prediction_error ?? '—' }}</td>
                  <td class="p-2 text-right">{{ a.response_time_ms ?? '—' }}</td>
                  <td class="p-2 text-right">{{ a.points_awarded ?? '—' }}</td>
                  <td class="p-2 max-w-xs truncate">{{ a.question_text }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div v-else-if="previewTab==='surveys'" class="space-y-3 max-h-[60vh] overflow-y-auto">
            <div v-for="s in preview.surveys" :key="s.player_id" class="p-3 rounded-xl bg-black/30 text-xs">
              <div class="font-mono mb-2">{{ s.player_id }} · {{ formatDate(s.submitted_at) }} · CTA {{ s.cta_clicked ? 'да' : 'нет' }}</div>
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div v-for="k in ['retrospective_doubt','belonging_succeed','belonging_fit','imposter_fear','identity_threat','ios_overlap','intent_to_apply','age_category','gender']" :key="k">
                  <div class="text-white/40">{{ k }}</div>
                  <div class="font-bold">{{ s[k] ?? '—' }}</div>
                </div>
              </div>
            </div>
            <p v-if="!preview.surveys?.length" class="text-white/50">Анкет в этом файле нет.</p>
          </div>

          <pre v-else class="text-[11px] bg-black/50 p-3 rounded-xl overflow-auto max-h-[60vh] whitespace-pre-wrap">{{ preview.raw }}</pre>
        </template>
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
