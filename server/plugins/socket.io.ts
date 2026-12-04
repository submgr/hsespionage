import { Server as SocketServer } from 'socket.io';
import type { Socket } from 'socket.io';
import { gameManager, MAX_ACTIVE_GAMES } from '../utils/gameState';
import { RESEARCH_PASSWORD } from '../utils/researchAuth';
import { PRESETS } from '../data/presets';
import { checkPack } from '../utils/packCheck';

const ROOM_CREATE_WINDOW_MS = 60_000;
const ROOM_CREATE_MAX = 3;
const roomCreateAttempts = new Map<string, number[]>();

function isTrustedProxyAddress(ip: string): boolean {
  const normalized = ip.trim().replace(/^::ffff:/, '').toLowerCase();
  if (!normalized || normalized === '::1' || normalized === 'localhost') return true;
  if (normalized.startsWith('127.') || normalized.startsWith('10.') || normalized.startsWith('192.168.')) return true;
  if (normalized.startsWith('172.')) {
    const second = Number(normalized.split('.')[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe80:');
}

function clientIp(socket: Socket): string {
  const remote = String(socket.handshake.address || '').replace(/^::ffff:/, '');
  // Traefik (and any other reverse proxy on a private docker/loopback address)
  // is the TCP peer. The player IP is in X-Forwarded-For, which Traefik sets
  // from the real connection when forwardedHeaders.insecure stays false.
  if (isTrustedProxyAddress(remote)) {
    const forwarded = socket.handshake.headers['x-forwarded-for'];
    const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    const ip = raw?.split(',')[0]?.trim().replace(/^::ffff:/, '');
    if (ip) return ip;
  }
  return remote || 'unknown';
}

function allowRoomCreate(ip: string): boolean {
  const now = Date.now();
  const recent = (roomCreateAttempts.get(ip) || []).filter((ts) => now - ts < ROOM_CREATE_WINDOW_MS);
  if (recent.length >= ROOM_CREATE_MAX) {
    roomCreateAttempts.set(ip, recent);
    return false;
  }
  recent.push(now);
  roomCreateAttempts.set(ip, recent);
  return true;
}

let io: SocketServer;
let gameLoopInterval: NodeJS.Timeout | null = null;

// Debounce lobby broadcasts so 100+ joins don't flood the network (each broadcast = full state to N clients)
const LOBBY_DEBOUNCE_MS = 150;
const lobbyBroadcastTimeouts = new Map<string, NodeJS.Timeout>();

function cancelLobbyBroadcast(roomCode: string) {
  const existing = lobbyBroadcastTimeouts.get(roomCode);
  if (existing) clearTimeout(existing);
  lobbyBroadcastTimeouts.delete(roomCode);
}

function scheduleLobbyBroadcast(roomCode: string) {
  const existing = lobbyBroadcastTimeouts.get(roomCode);
  if (existing) clearTimeout(existing);
  const timeout = setTimeout(() => {
    lobbyBroadcastTimeouts.delete(roomCode);
    const game = gameManager.getGame(roomCode);
    // A start that landed during the debounce must not be overwritten by a lobby snapshot.
    if (game?.status === 'LOBBY') io.to(roomCode).emit('update-game', game);
  }, LOBBY_DEBOUNCE_MS);
  lobbyBroadcastTimeouts.set(roomCode, timeout);
}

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
        io.engine.on('connection', (raw: { on: (ev: string, cb: (err?: Error) => void) => void }) => {
          raw.on('error', (err) => {
            console.warn('[Socket.io] engine socket error:', err?.message || err);
          });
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
            let cleanupTicks = 0;
            gameLoopInterval = setInterval(() => {
                cleanupTicks += 1;
                if (cleanupTicks >= 30) {
                    cleanupTicks = 0;
                    for (const roomCode of gameManager.cleanupOldGames()) {
                        io.to(roomCode).emit('game-ended');
                    }
                }
                const games = gameManager.getAllGames();
                games.forEach((game, roomCode) => {
                    // tickTimer mutates this same object, so snapshot the phase before it runs
                    const before = {
                      status: game.status,
                      currentRound: game.currentRound,
                      currentQuestionInRound: game.currentQuestionInRound,
                      questionReady: game.questionReady,
                      players: game.players.length,
                      answers: Object.keys(game.answers).length,
                    };
                    const { changed, game: updatedGame } = gameManager.tickTimer(roomCode);
                    if (changed && updatedGame) {
                        try {
                          // Only timer changed (no phase transition) → send tiny payload instead of full state
                          const onlyTimer = before.status === updatedGame.status
                            && before.currentRound === updatedGame.currentRound
                            && before.currentQuestionInRound === updatedGame.currentQuestionInRound
                            && before.questionReady === updatedGame.questionReady
                            && before.players === updatedGame.players.length
                            && before.answers === Object.keys(updatedGame.answers).length;
                          if (onlyTimer) {
                            io.to(roomCode).emit('timer-update', { timer: updatedGame.timer });
                          } else {
                            io.to(roomCode).emit('update-game', updatedGame);
                          }
                        } catch (err) {
                          console.warn(`[Socket.io] emit failed for ${roomCode}: ${(err as any)?.message || err}`);
                        }
                    }

                    // Auto-reveal early if all players guessed (needs full state)
                    const current = gameManager.getGame(roomCode);
                    if (current?.status === 'PLAYING' && current.questionReady !== false && gameManager.allPlayersGuessed(roomCode)) {
                        if (current.timer > 3) {
                            current.timer = 3;
                            try {
                              io.to(roomCode).emit('update-game', current);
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
            socket.conn.on('error', (err: Error) => {
              console.warn(`[Socket.io] transport error for ${socket.id}: ${err.message}`);
            });

            socket.on('create-game', (options?: any) => {
                const password = (options && typeof options === 'object' ? options.password : undefined)
                  || socket.handshake.auth?.password;
                if (password !== RESEARCH_PASSWORD) {
                    socket.emit('error', 'Доступ запрещён: требуется пароль исследователя/ведущего');
                    return;
                }
                if (gameManager.activeGameCount() >= MAX_ACTIVE_GAMES) {
                    socket.emit('error', 'Сервер перегружен: слишком много активных комнат. Попробуйте позже.');
                    return;
                }
                const presetId = options && typeof options === 'object' ? options.preset : undefined;
                if (presetId !== undefined) {
                    const problems = PRESETS[presetId] ? checkPack(PRESETS[presetId].questions) : [`набор «${presetId}» не найден`];
                    if (problems.length) {
                        socket.emit('error', `Набор вопросов не прошёл проверку: ${problems.join('; ')}`);
                        return;
                    }
                }
                const ip = clientIp(socket);
                if (!allowRoomCreate(ip)) {
                    socket.emit('error', 'Превышен лимит создания комнат (не более 3 в минуту). Попробуйте позже.');
                    return;
                }
                console.log(`[Socket.io] create-game event from ${socket.id} (spectator host)${options?.preset ? `, preset: ${options.preset}` : ''}${options?.condition ? `, condition: ${options.condition}` : ''}`);
                const gameOptions = { ...((options && typeof options === 'object') ? options : {}) };
                delete gameOptions.password;
                const roomCode = gameManager.createGame(socket.id, gameOptions);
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
                    if (updatedGame?.status === 'LOBBY') {
                      scheduleLobbyBroadcast(roomCode);
                    } else {
                      io.to(roomCode).emit('update-game', updatedGame);
                    }
                    socket.emit('host-mode', isHost);
                    console.log(`[Socket.io] ${name} joined ${roomCode} (isHost: ${isHost})`);
                }
            });

            socket.on('rename-player', ({ roomCode, playerId }) => {
                if (!gameManager.isHost(roomCode, socket.id)) return;
                const game = gameManager.renamePlayer(roomCode, socket.id, playerId);
                if (game) scheduleLobbyBroadcast(roomCode);
            });

            socket.on('update-avatar', ({ roomCode, avatar }) => {
                if (!gameManager.isHost(roomCode, socket.id)) {
                    const game = gameManager.updateAvatar(roomCode, socket.id, avatar);
                    if (game) scheduleLobbyBroadcast(roomCode);
                }
            });

            socket.on('start-game', (roomCode) => {
                // Only host can start
                if (!gameManager.isHost(roomCode, socket.id)) {
                    return;
                }
                const existing = gameManager.getGame(roomCode);
                if (!existing || existing.status !== 'LOBBY') return;
                if (!existing.players.some((player) => player.connected !== false)) {
                    socket.emit('error', 'Нужен хотя бы один игрок в сети');
                    return;
                }

                cancelLobbyBroadcast(roomCode);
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

            // Demo match: ◀ / ▶ between stages (host only, demo rooms only).
            socket.on('demo-step', ({ roomCode, dir }: { roomCode: string; dir: number }) => {
                if (!gameManager.isHost(roomCode, socket.id)) return;
                const game = gameManager.demoStep(roomCode, dir < 0 ? -1 : 1);
                if (game) {
                    io.to(roomCode).emit('update-game', game);
                }
            });

            socket.on('start-round-questions', (roomCode) => {
                if (!gameManager.isHost(roomCode, socket.id)) return;
                const game = gameManager.startRoundQuestions(roomCode);
                if (game) {
                    io.to(roomCode).emit('update-game', game);
                }
            });

            socket.on('question-live', (roomCode) => {
                if (!gameManager.isHost(roomCode, socket.id)) return;
                const game = gameManager.markQuestionReady(roomCode);
                if (game) {
                    io.to(roomCode).emit('update-game', game);
                }
            });

            // Player submits research survey
            socket.on('submit-survey', ({ roomCode, survey }) => {
                const success = gameManager.submitSurvey(roomCode, socket.id, survey);
                if (success) {
                    const game = gameManager.getGame(roomCode);
                    if (game) {
                        io.to(roomCode).emit('update-game', game);
                        console.log(`[Socket.io] Player ${socket.id} submitted survey in room ${roomCode}`);
                    }
                }
            });

            // Track prospective student newsletter CTA click
            socket.on('track-cta-click', ({ roomCode }) => {
                const success = gameManager.trackCtaClick(roomCode, socket.id);
                if (success) {
                    const game = gameManager.getGame(roomCode);
                    if (game) {
                        io.to(roomCode).emit('update-game', game);
                        console.log(`[Socket.io] Player ${socket.id} clicked research CTA in room ${roomCode}`);
                    }
                }
            });

            // Host finishes survey and reveals final results
            socket.on('finish-survey-and-show-results', async (roomCode) => {
                if (!gameManager.isHost(roomCode, socket.id)) return;
                const game = await gameManager.finishSurveyAndShowResults(roomCode);
                if (game) {
                    io.to(roomCode).emit('update-game', game);
                    console.log(`[Socket.io] Host finished survey in room ${roomCode} -> showing game over`);
                }
            });

            // Host advances from round leaderboard to next round or survey
            socket.on('advance-round-leaderboard', (roomCode) => {
                if (!gameManager.isHost(roomCode, socket.id)) return;
                const game = gameManager.advanceFromRoundLeaderboard(roomCode);
                if (game) {
                    io.to(roomCode).emit('update-game', game);
                    console.log(`[Socket.io] Host advanced from round leaderboard in room ${roomCode}`);
                }
            });

            // Reconnect a player who lost connection
            socket.on('reconnect-player', ({ roomCode, playerName }) => {
                console.log(`[Socket.io] Reconnect attempt: ${playerName} to ${roomCode}`);
                const existing = gameManager.getGame(roomCode);
                if (existing?.status === 'GAME_OVER') {
                    socket.emit('reconnect-failed', 'Игра уже завершена');
                    return;
                }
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
                
                if (game?.status === 'GAME_OVER') {
                    socket.emit('reconnect-failed', 'Игра уже завершена');
                    return;
                }
                if (game) {
                    // Update host ID to new socket
                    game.hostId = socket.id;
                    game.hostConnected = true;
                    game.hostDisconnectedAt = undefined;
                    game.lastActivityAt = Date.now();
                    socket.join(roomCode);
                    socket.emit('host-mode', true);
                    socket.emit('reconnect-host-success', { game });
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
