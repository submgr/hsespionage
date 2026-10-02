<script setup lang="ts">
const emit = defineEmits<{ success: [] }>()

withDefaults(defineProps<{
  title?: string
  subtitle?: string
  embedded?: boolean
}>(), {
  title: 'Вход исследователя / ведущего',
  subtitle: 'Создание комнат, админка и симулятор закрыты общим паролем.',
  embedded: false,
})

const { login } = useResearchAuth()
const passwordInput = ref('')
const errorMsg = ref('')
const isLoading = ref(false)

const submit = async () => {
  if (!passwordInput.value || isLoading.value) return
  isLoading.value = true
  errorMsg.value = ''
  try {
    await login(passwordInput.value)
    emit('success')
  } catch (err: any) {
    errorMsg.value = err?.data?.statusMessage || 'Неверный пароль доступа'
  } finally {
    isLoading.value = false
  }
}
</script>

<template>
  <div
    class="text-white font-sans flex items-center justify-center"
    :class="embedded ? 'w-full' : 'min-h-screen bg-[#0a0515] p-4'"
  >
    <div class="w-full max-w-md rounded-3xl border-2 border-purple-500/40 bg-[#140c28] p-6 sm:p-8 text-center">
      <div class="w-16 h-16 rounded-2xl bg-yellow-400/20 border-2 border-yellow-400/50 flex items-center justify-center text-3xl mx-auto mb-4">🔒</div>
      <h2 class="text-2xl font-black mb-2">{{ title }}</h2>
      <p class="text-sm text-purple-200 mb-6">{{ subtitle }}</p>
      <form class="space-y-4" @submit.prevent="submit">
        <input
          v-model="passwordInput"
          type="password"
          placeholder="Пароль доступа"
          class="w-full px-4 py-3 rounded-xl bg-black/40 border-2 border-white/20 text-white font-mono text-center text-lg focus:border-yellow-400 focus:outline-none"
          autofocus
        />
        <div v-if="errorMsg" class="text-sm font-bold text-red-400 bg-red-500/15 py-2 px-3 rounded-lg">{{ errorMsg }}</div>
        <button
          type="submit"
          :disabled="isLoading"
          class="w-full py-3 rounded-xl bg-yellow-400 text-black text-base font-black disabled:opacity-60"
        >
          {{ isLoading ? 'Проверка...' : 'Войти' }}
        </button>
      </form>
    </div>
  </div>
</template>
