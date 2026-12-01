<script setup lang="ts">
import { io } from 'socket.io-client';
import ResearchAuthWall from '~/components/ResearchAuthWall.vue';
import type { Socket } from 'socket.io-client';
import { MAX_PLAYERS } from '~~/shared/roomMembership';

const { isAuthenticated, restore } = useResearchAuth();
const authReady = ref(false);

// Simulator state
const roomCode = ref('');
const playerCount = ref(MAX_PLAYERS);
const status = ref<'idle' | 'connecting' | 'done' | 'error'>('idle');
const joinedCount = ref(0);
const errorMessage = ref('');
const botSockets = ref<Socket[]>([]);

// Default avatar string (same format as main game: seed|backgroundColor|eyes|mouth)
const DEFAULT_AVATAR = 'default|48dbfb|default|smile';

const joinAsBots = async () => {
  const code = roomCode.value.trim().toUpperCase();
  const count = Math.min(MAX_PLAYERS, Math.max(1, playerCount.value));

  if (!code || code.length !== 4) {
    errorMessage.value = 'Введите 4-буквенный код комнаты';
    return;
  }

  status.value = 'connecting';
  joinedCount.value = 0;
  errorMessage.value = '';

  // Disconnect any previous batch
  botSockets.value.forEach((s) => {
    s.removeAllListeners();
    s.disconnect();
  });
  botSockets.value = [];

  const sockets: Socket[] = [];
  let resolved = 0;

  for (let i = 0; i < count; i++) {
    const name = `Player ${i + 1}`;
    const socket = io({
      path: '/socket.io/',
      transports: ['websocket'],
      autoConnect: false,
    });

    socket.on('connect', () => {
      socket.emit('join-game', {
        roomCode: code,
        name,
        avatar: DEFAULT_AVATAR,
      });
      resolved++;
      joinedCount.value = resolved;
      if (resolved === count) {
        status.value = 'done';
      }
    });

    socket.on('error', (msg: string) => {
      errorMessage.value = msg || 'Ошибка от сервера';
      status.value = 'error';
    });

    sockets.push(socket);
    botSockets.value = sockets;

    // Stagger connections slightly to avoid overwhelming the server
    await new Promise((r) => setTimeout(r, 15));
    socket.connect();
  }
};

const disconnectAll = () => {
  botSockets.value.forEach((s) => {
    s.removeAllListeners();
    s.disconnect();
  });
  botSockets.value = [];
  status.value = 'idle';
  joinedCount.value = 0;
};

onMounted(async () => {
  await restore();
  authReady.value = true;
});

onUnmounted(() => {
  disconnectAll();
});
</script>

<template>
  <div v-if="!authReady" class="min-h-screen bg-[#0a0515]" />
  <ResearchAuthWall
    v-else-if="!isAuthenticated"
    subtitle="Симулятор игроков доступен только исследователю."
  />
  <div v-else class="min-h-screen text-white font-sans bg-[#0a0515] flex flex-col items-center justify-center p-4">
    <div class="w-full max-w-md space-y-6">
      <div class="text-center">
        <h1 class="text-2xl font-black text-yellow-300 uppercase tracking-wider">
          Simulate players
        </h1>
        <p class="text-purple-300 text-sm mt-1">
          One device → many fake players (for load testing)
        </p>
      </div>

      <div class="game-card p-6 space-y-4">
        <div>
          <label class="block text-purple-200 text-sm font-bold mb-1">Room code</label>
          <input
            v-model="roomCode"
            type="text"
            maxlength="4"
            class="game-input w-full text-center tracking-widest text-lg uppercase"
            placeholder="ABCD"
            :disabled="status === 'connecting'"
          >
        </div>
        <div>
          <label class="block text-purple-200 text-sm font-bold mb-1">Number of players (1–{{ MAX_PLAYERS }})</label>
          <input
            v-model.number="playerCount"
            type="number"
            min="1"
            :max="MAX_PLAYERS"
            class="game-input w-full text-center"
            :disabled="status === 'connecting'"
          >
        </div>

        <div v-if="errorMessage" class="text-red-400 text-sm font-bold">
          {{ errorMessage }}
        </div>

        <div v-if="status === 'connecting'" class="text-center text-purple-200">
          Connecting… <span class="font-black text-yellow-300">{{ joinedCount }} / {{ playerCount }}</span> joined
        </div>
        <div v-else-if="status === 'done'" class="text-center text-green-400 font-bold">
          Done. {{ joinedCount }} players in room {{ roomCode }}.
        </div>

        <div class="flex gap-3">
          <button
            type="button"
            class="btn-jackbox btn-green flex-1 py-3"
            :disabled="status === 'connecting'"
            @click="joinAsBots"
          >
            {{ status === 'connecting' ? 'Joining…' : 'Join as N players' }}
          </button>
          <button
            v-if="botSockets.length"
            type="button"
            class="btn-jackbox btn-pink px-4 py-3"
            @click="disconnectAll"
          >
            Disconnect all
          </button>
        </div>
      </div>

      <NuxtLink to="/" class="block text-center text-purple-400 hover:text-white text-sm font-bold">
        ← Back to game
      </NuxtLink>
    </div>
  </div>
</template>

<style scoped>
.game-card {
  background: linear-gradient(180deg, #1a1040 0%, #0d0a20 100%);
  border-radius: 1.5rem;
  border: 4px solid #3a2a6a;
  box-shadow: 0 8px 0 #0a0515, 0 12px 24px rgba(0, 0, 0, 0.4);
}
.game-input {
  background: rgba(255, 255, 255, 0.08);
  border: 2px solid rgba(255, 255, 255, 0.2);
  border-radius: 0.75rem;
  padding: 0.75rem 1rem;
  color: white;
  font-weight: 700;
}
.btn-jackbox {
  font-weight: 900;
  border-radius: 1rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  transition: all 0.15s;
  cursor: pointer;
}
.btn-jackbox:hover:not(:disabled) {
  transform: translateY(-2px);
  filter: brightness(1.1);
}
.btn-green {
  background: linear-gradient(180deg, #22c55e 0%, #16a34a 100%);
  color: white;
  border: 4px solid #15803d;
  box-shadow: 0 6px 0 #14532d;
}
.btn-pink {
  background: linear-gradient(180deg, #ec4899 0%, #db2777 100%);
  color: white;
  border: 4px solid #be185d;
  box-shadow: 0 6px 0 #9d174d;
}
</style>
