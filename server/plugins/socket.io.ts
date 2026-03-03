import { Server as SocketServer } from 'socket.io';
import { gameManager } from '../utils/gameState';

let io: SocketServer;
let gameLoopInterval: NodeJS.Timeout | null = null;

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('request', (event) => {
    // @ts-ignore
    if (!event.node.res.socket?.server.io) {
       // @ts-ignore
      const httpServer = event.node.res.socket?.server;
      
      // Initialize Socket.io only once
      if (!io && httpServer) {
        io = new SocketServer(httpServer, {
            path: '/socket.io/',
            transports: ['websocket'],
            cors: {
                origin: '*',
                methods: ['GET', 'POST']
            }
        });
        
        // @ts-ignore
        event.node.res.socket.server.io = io;

        // Engine.IO-level transport errors (upgrade/transport lifecycle).
        io.engine.on('connection_error', (err: any) => {
          console.warn(`[Socket.io] Engine connection error: ${err?.code || err?.message || err}`);
        });

        // Handle errors on the underlying HTTP server to prevent crashes
        httpServer.on('clientError', (err: any, socket: any) => {
          console.warn(`[Socket.io] Client error: ${err.code || err.message}`);
          if (socket && !socket.destroyed) {
            socket.destroy();
          }
        });

        // Catch ECONNRESET at the source: attach error handler to every new TCP socket
        httpServer.on('connection', (socket: any) => {
          socket.on('error', (err: any) => {
            console.warn(`[Socket.io] TCP socket error: ${err.code || err.message}`);
          });
        });

        // Start game loop for autonomous game flow
        if (!gameLoopInterval) {
            gameLoopInterval = setInterval(() => {
                const games = gameManager.getAllGames();
                games.forEach((game, roomCode) => {
                    const { changed, game: updatedGame } = gameManager.tickTimer(roomCode);
                    if (changed && updatedGame) {
                        try {
                          io.to(roomCode).emit('update-game', updatedGame);
                        } catch (err) {
                          console.warn(`[Socket.io] emit(update-game) failed for ${roomCode}: ${(err as any)?.message || err}`);
                        }
                    }
                    
                    // Auto-reveal early if all players guessed
                    if (updatedGame?.status === 'PLAYING' && gameManager.allPlayersGuessed(roomCode)) {
                        if (updatedGame.timer > 3) {
                            updatedGame.timer = 3; // Speed up to 3 seconds
                            try {
                              io.to(roomCode).emit('update-game', updatedGame);
                            } catch (err) {
                              console.warn(`[Socket.io] emit(update-game) failed for ${roomCode}: ${(err as any)?.message || err}`);
                            }
                        }
                    }
                });
            }, 1000);
            console.log('[Socket.io] Game loop started');
        }

        io.on('connection', (socket) => {
            console.log('[Socket.io] User connected:', socket.id);

            // Handle per-socket errors gracefully
            socket.on('error', (err) => {
              console.warn(`[Socket.io] Socket error for ${socket.id}: ${err.message}`);
            });

            socket.on('create-game', (options?: { preset?: string }) => {
                console.log(`[Socket.io] create-game event from ${socket.id} (spectator host)${options?.preset ? `, preset: ${options.preset}` : ''}`);
                const roomCode = gameManager.createGame(socket.id, options?.preset);
                socket.join(roomCode);
                
                const game = gameManager.getGame(roomCode);
                socket.emit('update-game', game);
                socket.emit('host-mode', true); // Tell client they're the host/spectator
                console.log(`[Socket.io] Game created: ${roomCode}, host: ${socket.id}`);
            });

            socket.on('join-game', ({ roomCode, name, avatar }) => {
                console.log(`[Socket.io] join-game event from ${socket.id}, code: ${roomCode}, name: ${name}, avatar: ${avatar}`);
                const game = gameManager.getGame(roomCode);
                
                if (!game) {
                    console.log(`[Socket.io] Join failed for ${roomCode}`);
                    socket.emit('error', 'Комната не найдена');
                    return;
                }
                
                // Check if this is the host reconnecting
                const isHost = gameManager.isHost(roomCode, socket.id);
                
                const success = gameManager.joinGame(roomCode, { 
                    id: socket.id, 
                    name, 
                    isHost: isHost, 
                    score: 0,
                    avatar: avatar || 'default'
                });
                
                if (success) {
                    socket.join(roomCode);
                    const updatedGame = gameManager.getGame(roomCode);
                    io.to(roomCode).emit('update-game', updatedGame);
                    socket.emit('host-mode', isHost);
                    console.log(`[Socket.io] ${name} joined ${roomCode} (isHost: ${isHost})`);
                }
            });

            socket.on('start-game', (roomCode) => {
                // Only host can start
                if (!gameManager.isHost(roomCode, socket.id)) {
                    return;
                }
                
                const game = gameManager.startGame(roomCode);
                if (game) {
                    io.to(roomCode).emit('update-game', game);
                    console.log(`[Socket.io] Game started: ${roomCode}`);
                }
            });

            socket.on('submit-guess', ({ roomCode, guess, windowSize }) => {
                const success = gameManager.submitGuess(roomCode, socket.id, guess, windowSize);
                if (success) {
                    const game = gameManager.getGame(roomCode);
                    io.to(roomCode).emit('update-game', game);
                }
            });

            // Manual override for host (optional - game is autonomous)
            socket.on('reveal-round', (roomCode) => {
                if (!gameManager.isHost(roomCode, socket.id)) return;
                const game = gameManager.endRound(roomCode);
                if (game) {
                    io.to(roomCode).emit('update-game', game);
                }
            });

            socket.on('next-question', (roomCode) => {
                if (!gameManager.isHost(roomCode, socket.id)) return;
                const game = gameManager.nextQuestion(roomCode);
                if (game) {
                    io.to(roomCode).emit('update-game', game);
                }
            });

            // Reconnect a player who lost connection
            socket.on('reconnect-player', ({ roomCode, playerName }) => {
                console.log(`[Socket.io] Reconnect attempt: ${playerName} to ${roomCode}`);
                const player = gameManager.reconnectPlayer(roomCode, playerName, socket.id);
                
                if (player) {
                    socket.join(roomCode);
                    const game = gameManager.getGame(roomCode);
                    socket.emit('reconnect-success', { player, game });
                    io.to(roomCode).emit('update-game', game);
                    console.log(`[Socket.io] ${playerName} reconnected to ${roomCode}`);
                } else {
                    socket.emit('reconnect-failed', 'Не удалось переподключиться');
                }
            });

            // Reconnect host
            socket.on('reconnect-host', ({ roomCode }) => {
                console.log(`[Socket.io] Host reconnect attempt to ${roomCode}`);
                const game = gameManager.getGame(roomCode);
                
                if (game) {
                    // Update host ID to new socket
                    game.hostId = socket.id;
                    socket.join(roomCode);
                    socket.emit('host-mode', true);
                    socket.emit('update-game', game);
                    console.log(`[Socket.io] Host reconnected to ${roomCode}`);
                } else {
                    socket.emit('reconnect-failed', 'Игра не найдена');
                }
            });
            
            socket.on('disconnect', () => {
                const roomCode = gameManager.removePlayer(socket.id);
                if (roomCode) {
                     const game = gameManager.getGame(roomCode);
                     if (game) {
                        io.to(roomCode).emit('update-game', game);
                     } else {
                        // Game was deleted (host left)
                        io.to(roomCode).emit('game-ended');
                     }
                }
                console.log('User disconnected:', socket.id);
            });
        });

        console.log('Socket.io server initialized');
      }
    }
  });
});
