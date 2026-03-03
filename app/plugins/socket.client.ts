import { io } from 'socket.io-client';

export default defineNuxtPlugin(() => {
  const socket = io({
    path: '/socket.io/',
    transports: ['websocket'],
    autoConnect: false
  });

  return {
    provide: {
      socket
    }
  };
});

