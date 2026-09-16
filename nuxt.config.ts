// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2024-11-01',
  devtools: { enabled: true },
  modules: ['@nuxtjs/tailwindcss'],
  
  app: {
    head: {
      viewport: 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no',
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no' }
      ]
    }
  },
  
  nitro: {
    // plugins: ['~/server/plugins/socket.io.ts']
  },

  vite: {
    optimizeDeps: {
      include: ['qr-scanner'],
    },
    server: {
      allowedHosts: ['.loca.lt']
    }
  }
})
