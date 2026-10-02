const STORAGE_KEY = 'hse_research_pwd'

export function useResearchAuth() {
  const savedPassword = useState('hse-research-password', () => '')
  const isAuthenticated = computed(() => savedPassword.value.length > 0)

  const logout = () => {
    savedPassword.value = ''
    if (import.meta.client) sessionStorage.removeItem(STORAGE_KEY)
  }

  const login = async (password: string) => {
    await $fetch('/api/research/verify', {
      method: 'POST',
      headers: { 'x-research-password': password },
    })
    savedPassword.value = password
    if (import.meta.client) sessionStorage.setItem(STORAGE_KEY, password)
  }

  const restore = async () => {
    if (!import.meta.client || savedPassword.value) return
    const cached = sessionStorage.getItem(STORAGE_KEY)
    if (!cached) return
    try {
      await login(cached)
    } catch {
      logout()
    }
  }

  return { savedPassword, isAuthenticated, login, logout, restore }
}
