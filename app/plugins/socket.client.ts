import { io } from 'socket.io-client';

export default defineNuxtPlugin(() => {
  const socket = io({
    path: '/socket.io/',
    transports: ['websocket'],
    autoConnect: false
  });

  socket.on('connect_error', (err) => {
    console.warn('[socket] connect_error', err.message);
  });
  socket.io.on('error', (err) => {
    console.warn('[socket] io error', (err as Error)?.message || err);
  });

  return {
    provide: {
      socket
    }
  };
});

