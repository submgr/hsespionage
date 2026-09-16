<script setup lang="ts">
const props = defineProps<{ error: { statusCode: number; message: string } }>();

const handleError = () => {
  clearError({ redirect: '/' });
};
</script>

<template>
  <div class="min-h-screen text-white font-sans overflow-hidden relative bg-[#0a0515] flex items-center justify-center">
    <div class="fixed inset-0 z-0">
      <img 
        src="/images/backgrounds/host_bg.jpg" 
        alt="" 
        class="w-full h-full scale-[1.06] object-cover object-center blur-[2px]"
      >
      <div class="absolute inset-0 bg-black/60"></div>
    </div>
    <div class="relative z-10 text-center p-8">
      <div class="text-6xl mb-4">{{ error.statusCode === 404 ? '🔍' : '⚠️' }}</div>
      <h1 class="text-3xl font-black mb-2">
        {{ error.statusCode === 404 ? 'Страница не найдена' : 'Что-то пошло не так' }}
      </h1>
      <p class="text-purple-300 mb-8">{{ error.message }}</p>
      <button 
        @click="handleError" 
        class="bg-gradient-to-b from-pink-500 to-pink-700 text-white font-black px-8 py-3 rounded-xl border-4 border-pink-800 uppercase tracking-wider hover:brightness-110 transition-all"
      >
        На главную
      </button>
    </div>
  </div>
</template>
