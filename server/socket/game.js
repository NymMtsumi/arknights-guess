// 双人房间生命周期、排队和断线恢复
import { createRounds, roomConfig } from './rounds.js';
import { registerGuessHandlers } from './guesses.js';
import { sanitizeString } from '../utils.js';
import { ROUND_TIME, ROUND_TIME_PRESETS, ALL_ATTR_KEYS } from '../../shared/game-rules.js';
import { createRoomCodeGuard } from './rate-limit.js';

const DISCONNECT = 30_000;
const DISBAND_COOLDOWN = 120_000; // 解散房间后 120 秒内不能创建新房间

export function registerGameHandlers({
  io, rooms, roomPlayerIndex,
  findRoomByPlayerKey, findRoomByIdentityKey,
  genCode,
  onlinePlayers, onlineSockets, ONLINE_TIMEOUT,
  handleJoinQueue, handleLeaveQueue, removeFromQueue, cleanupStaleQueue,
}) {

  const roomCooldowns = new Map(); // playerKey → expiry timestamp (ms)
  // 房间码枚举防护：join_room / reconnect_room 都拿房间码当查询键（见 rate-limit.js 顶部注释）
  const roomCodeGuard = createRoomCodeGuard();

  const { startRound, endRound, score, reconnectPayload } = createRounds({ io, roomPlayerIndex, onlinePlayers });

  // ===== 注册所有 Socket 事件 =====
  io.on('connection', (socket) => {

    // 在线追踪（保留已有的 type/roomCode，避免多标签页覆盖游戏状态）
    const pk = socket.data.playerKey;
    if (!onlineSockets.has(pk)) onlineSockets.set(pk, new Set());
    onlineSockets.get(pk).add(socket.id);
    const existingEntry = onlinePlayers.get(pk);
    onlinePlayers.set(pk, {
      playerKey: pk,
      displayName: socket.data.displayName || existingEntry?.displayName || '',
      username: socket.data.username || existingEntry?.username || null,
      userId: socket.data.userId || existingEntry?.userId || null,
      type: existingEntry?.type || 'idle',
      roomCode: existingEntry?.roomCode || null,
      lastSeen: Date.now(),
      lastIp: socket.data.ip || existingEntry?.lastIp || null,
    });

    // === 自动恢复：连接时查旧房 ===
    try {
    const existing = findRoomByPlayerKey(socket.data.playerKey);
    if (existing) {
      for (const [pid, player] of existing.players) {
        if (player.playerKey === socket.data.playerKey || player.identityKey === socket.data.identityKey) {
          // 旧 socket 仍被判定为在线 —— 有两种可能，服务端无法区分：
          //   (1) 真的是另一个标签页在玩；
          //   (2) 网络抖动：客户端 1s 就重连了（reconnectionDelay: 1000），而服务端
          //       要等 pingTimeout(15s) 才判定旧连接死亡，此刻那个「在线」的旧 socket
          //       只是个僵尸。1s~15s 的任意一次网络抖动都会落进这个窗口。
          //
          // 🔴 原先这里是 `socket.emit('error_msg', ...); return;` —— 那个 return 退出的是
          //    整个 io.on('connection') 回调，而下面所有 socket.on(...) 注册都在它后面。
          //    新连接于是「连着但一个事件都不监听」：客户端发得出 multi:guess 但永远收不到
          //    guess_result（表现为输入后毫无反应），重连也没有任何回执。
          //    雪上加霜的是客户端的 error_msg 处理器会 s.disconnect() 关掉自动重连，
          //    而 error 只在菜单/大厅渲染 —— 游戏界面看起来一切正常，只是全哑。
          //
          // 改为让新连接接管，并通知旧连接让位：僵尸收不到这条消息（无害），
          // 真正的第二个标签页会照旧收到 error_msg 并自行断开。
          // 通知放在接管之前发送即可 —— 客户端断开是异步的，届时接管早已完成。
          const oldSocket = io.sockets.sockets.get(pid);
          if (oldSocket && !player.dcTimer) {
            oldSocket.emit('error_msg', { message: '你已在另一标签页的游戏中' });
          }
          if (player.dcTimer) { clearTimeout(player.dcTimer); player.dcTimer = null; }
          player.identityKey = socket.data.identityKey;
          player.lastSocketId = pid;
          existing.players.delete(pid);
          existing.players.set(socket.id, player);
          // 重连后 socket.id 变化，同步迁移本回合玩家状态映射，否则重连者本回合无法继续猜
          // ⚠️ 先证 pid !== socket.id —— 见 reconnect_room 里同一惯用法的长注释：
          //    set 完同一把 key 紧接着 delete 掉 = 自我删除，且失败形态是静默的。
          //    本处 pid 取自旧连接、当前路径下恒不等，这里只是把这个惯用法钉死。
          if (pid !== socket.id && existing._roundPlayers?.has(pid)) {
            existing._roundPlayers.set(socket.id, existing._roundPlayers.get(pid));
            existing._roundPlayers.delete(pid);
          }
          socket.join(existing.code);
          socket.data.roomCode = existing.code;
          socket.to(existing.code).emit('opponent_reconnected', { playerName: player.name });
          socket.emit('existing_room', {
            code: existing.code, bestOf: existing.bestOf, difficulty: existing.difficulty || 'hard',
            started: existing.started, wins: player.wins, _createdAt: existing._createdAt,
            ...roomConfig(existing),
          });
          if (existing.started) {
            socket.emit('reconnect_state', reconnectPayload(existing, socket.id));
          }
          const reEntry = onlinePlayers.get(socket.data.playerKey);
          if (reEntry) { reEntry.type = 'multi'; reEntry.roomCode = existing.code; }
          break;
        }
      }
    }
    } catch (e) { console.error('[game] connection auto-restore error:', e.message); }

    // === room:sync ===
    socket.on('room:sync', () => {
      const room = findRoomByIdentityKey(socket.data.identityKey);
      if (room && !room.finished) {
        socket.emit('room:sync', {
          room: { code: room.code, bestOf: room.bestOf, difficulty: room.difficulty || 'hard', started: room.started, status: room.started ? 'playing' : 'waiting', ...roomConfig(room) },
        });
      } else {
        socket.emit('room:sync', { room: null });
      }
    });

    // === matchmaking:join ===
    socket.on('matchmaking:join', (data) => {
      const existingR = findRoomByPlayerKey(socket.data.playerKey);
      if (existingR) {
        // 通过 playerKey/identityKey 查找玩家信息，而非 socket.id（重连后 id 会变）
        let wins = 0;
        for (const [, p] of existingR.players) {
          if (p.playerKey === socket.data.playerKey || p.identityKey === socket.data.identityKey) {
            wins = p.wins; break;
          }
        }
        socket.emit('existing_room', {
          code: existingR.code, bestOf: existingR.bestOf,
          difficulty: existingR.difficulty || 'hard', started: existingR.started,
          wins, _createdAt: existingR._createdAt,
          ...roomConfig(existingR),
        });
        return;
      }
      // 检查解散冷却
      const cooldownUntil = roomCooldowns.get(socket.data.playerKey);
      if (cooldownUntil && Date.now() < cooldownUntil) {
        const remaining = Math.ceil((cooldownUntil - Date.now()) / 1000);
        socket.emit('error_msg', { message: `解散房间后需等待 ${remaining} 秒才能进行快速匹配`, cooldown: remaining });
        return;
      }
      handleJoinQueue(socket, data);
    });

    // === matchmaking:leave ===
    socket.on('matchmaking:leave', () => handleLeaveQueue(socket));

    // === create_room ===
    socket.on('create_room', (data) => {
      try {
      const hasRoom = findRoomByPlayerKey(socket.data.playerKey);
      if (hasRoom) {
        socket.emit('existing_room', {
          code: hasRoom.code, bestOf: hasRoom.bestOf,
          difficulty: hasRoom.difficulty || 'hard', started: hasRoom.started,
          _createdAt: hasRoom._createdAt,
          ...roomConfig(hasRoom),
        });
        return;
      }

      // 检查解散冷却
      const cooldownUntil = roomCooldowns.get(socket.data.playerKey);
      if (cooldownUntil && Date.now() < cooldownUntil) {
        const remaining = Math.ceil((cooldownUntil - Date.now()) / 1000);
        socket.emit('error_msg', { message: `解散房间后需等待 ${remaining} 秒才能创建新房间`, cooldown: remaining });
        return;
      }

      if (data?._fromQuickRejoin) {
        socket.emit('room_expired', { message: '原房间已过期，已为您创建新房间' });
      }

      const code = genCode();
      const bestOf = Number.isInteger(data?.bestOf) && data?.bestOf >= 1 && data?.bestOf <= 7 ? data?.bestOf : 5;
      const difficulty = ['easy', 'medium', 'hard'].includes(data?.difficulty) ? data?.difficulty : 'hard';
      const maxGuesses = Number.isInteger(data?.maxGuesses) && data?.maxGuesses >= 1 && data?.maxGuesses <= 15 ? data?.maxGuesses : 8;
      const roundTime = ROUND_TIME_PRESETS.includes(data?.roundTime) ? data?.roundTime : ROUND_TIME;
      // 至少 3 个合法属性才算自定义房；否则退化为标准房（attributes = null）
      const rawAttrs = Array.isArray(data?.attributes)
        ? [...new Set(data.attributes.filter(a => ALL_ATTR_KEYS.includes(a)))] : [];
      const custom = rawAttrs.length >= 3;
      const attributes = custom ? rawAttrs : null;

      rooms.set(code, {
        code, bestOf, winsNeeded: Math.ceil(bestOf / 2), difficulty, _createdAt: Date.now(),
        maxGuesses, roundTime, attributes, custom,
        players: new Map([[socket.id, {
          name: sanitizeString(data?.playerName || '玩家', 20), wins: 0, dcTimer: null,
          lastSocketId: null, playerKey: socket.data.playerKey,
          identityKey: socket.data.identityKey, ready: false,
        }]]),
        started: false, finished: false,
      });
      socket.join(code);
      socket.data.roomCode = code;
      roomPlayerIndex.set(socket.data.playerKey, code);

      const entry = onlinePlayers.get(socket.data.playerKey);
      if (entry) { entry.type = 'multi'; entry.roomCode = code; }

      socket.emit('room_created', { code, bestOf, difficulty, ...roomConfig({ maxGuesses, roundTime, attributes, custom }) });
      } catch (e) { console.error('[game] create_room error:', e.message); }
    });

    // === join_room ===
    socket.on('join_room', (data) => {
      if (roomCodeGuard.blocked(socket, (msg) => socket.emit('error_msg', { message: msg }), 'join_room')) return;
      try {
      const code = (data?.code || '').toUpperCase();
      const room = rooms.get(code);
      if (!room) { socket.emit('error_msg', { message: '房间不存在' }); return; }
      if (room.players.size >= 2) {
        for (const [pid, p] of room.players) {
          if (p.dcTimer && (p.playerKey === socket.data.playerKey || p.identityKey === socket.data.identityKey)) {
            if (p.dcTimer) clearTimeout(p.dcTimer);
            p.lastSocketId = pid;
            room.players.delete(pid);
            room.players.set(socket.id, p);
            // ⚠️ 同 reconnect_room：pid === socket.id 时下面两行会自我删除，先证不等。
            //    本处 pid 来自「带 dcTimer 的旧连接」，当前路径下恒不等。
            if (pid !== socket.id && room._roundPlayers?.has(pid)) {
              room._roundPlayers.set(socket.id, room._roundPlayers.get(pid));
              room._roundPlayers.delete(pid);
            }
            socket.join(code);
            socket.data.roomCode = code;
            roomPlayerIndex.set(socket.data.playerKey, code);
            const entry2 = onlinePlayers.get(socket.data.playerKey);
            if (entry2) { entry2.type = 'multi'; entry2.roomCode = code; }
            socket.to(code).emit('opponent_reconnected', { playerName: p.name });
            socket.emit('existing_room', { code, bestOf: room.bestOf, difficulty: room.difficulty || 'hard', started: room.started, wins: p.wins, _createdAt: room._createdAt, ...roomConfig(room) });
            if (room.started) {
              // 不足 2 人时比分留空（沿用原行为）
              socket.emit('reconnect_state', reconnectPayload(room, socket.id, room.players.size >= 2 ? score(room) : ''));
            }
            return;
          }
        }
        socket.emit('error_msg', { message: '房间已满' }); return;
      }

      room.players.set(socket.id, {
        name: sanitizeString(data?.playerName || '玩家', 20), wins: 0, dcTimer: null,
        lastSocketId: null, playerKey: socket.data.playerKey,
        identityKey: socket.data.identityKey, ready: false,
      });
      socket.join(code);
      socket.data.roomCode = code;
      roomPlayerIndex.set(socket.data.playerKey, code);

      const entry3 = onlinePlayers.get(socket.data.playerKey);
      if (entry3) { entry3.type = 'multi'; entry3.roomCode = code; }

      room.started = true;
      startRound(room);
      } catch (e) { console.error('[game] join_room error:', e.message); }
    });

    registerGuessHandlers(socket, { rooms, endRound });

    // === rematch_ready ===
    socket.on('rematch_ready', () => {
      try {
      const room = rooms.get(socket.data.roomCode);
      if (!room || !room.finished) return;
      const player = room.players.get(socket.id);
      if (!player) return;
      player.ready = true;

      if (room._rematchTimer) clearTimeout(room._rematchTimer);
      room._rematchTimer = setTimeout(() => {
        if (!room.finished) return;
        for (const p of room.players.values()) p.ready = false;
        io.to(room.code).emit('rematch_cancelled', { playerName: '系统', reason: 'timeout' });
      }, 60_000);

      if (Array.from(room.players.values()).every(p => p.ready) && room.players.size >= 2) {
        if (room._rematchTimer) { clearTimeout(room._rematchTimer); room._rematchTimer = null; }
        if (room._matchEndTimer) { clearTimeout(room._matchEndTimer); room._matchEndTimer = null; }
        room.players.forEach(p => { p.wins = 0; p.ready = false; });
        room.finished = false; room.target = null;
        for (const p of room.players.values()) roomPlayerIndex.set(p.playerKey, room.code);
        for (const p of room.players.values()) {
          const entry = onlinePlayers.get(p.playerKey);
          if (entry) { entry.type = 'multi'; entry.roomCode = room.code; }
        }
        io.to(room.code).emit('rematch_start', { bestOf: room.bestOf, winsNeeded: room.winsNeeded, difficulty: room.difficulty || 'hard', ...roomConfig(room) });
        setTimeout(() => startRound(room), 1500);
      }
      } catch (e) { console.error('[game] rematch_ready error:', e.message); }
    });

    // === rematch_cancel ===
    socket.on('rematch_cancel', () => {
      const room = rooms.get(socket.data.roomCode);
      if (!room || !room.finished) return;
      // 重置双方 ready 标志，防止一方取消后另一方 stale ready 导致误启动
      for (const p of room.players.values()) p.ready = false;
      if (room._rematchTimer) { clearTimeout(room._rematchTimer); room._rematchTimer = null; }
      socket.to(room.code).emit('rematch_cancelled', { playerName: room.players.get(socket.id)?.name });
    });

    // === disconnect ===
    socket.on('disconnect', () => {
      const pk = socket.data.playerKey;
      const sockSet = onlineSockets.get(pk);
      if (sockSet) {
        sockSet.delete(socket.id);
        if (sockSet.size === 0) {
          const entry = onlinePlayers.get(pk);
          if (entry) entry.lastSeen = Date.now();
        }
      }

      removeFromQueue(socket.id);

      const room = rooms.get(socket.data.roomCode);
      if (!room) return;
      // P1 fix: finished but rematch pending — still handle disconnect
      if (room.finished) {
        if (room._rematchTimer) {
          const p = room.players.get(socket.id);
          if (p) {
            p.dcTimer = null;
            p.ready = false; // R3: 防止断线后 rematch 带幽灵玩家启动
            io.to(room.code).emit('opponent_disconnected', { playerName: p.name });
            // B9 fix: 断线立即取消 rematch，不等待超时
            const other = Array.from(room.players.values()).find(x => x.playerKey !== p.playerKey);
            if (other) other.ready = false;
            clearTimeout(room._rematchTimer);
            room._rematchTimer = null;
            io.to(room.code).emit('rematch_cancelled', { playerName: '系统', reason: 'opponent_left' });
          }
        }
        return;
      }
      const player = room.players.get(socket.id);
      if (!player) return;
      player.lastSocketId = socket.id;
      player.identityKey = socket.data.identityKey;
      io.to(room.code).emit('opponent_disconnected', { playerName: player.name });

      player.dcTimer = setTimeout(() => {
        // 检查对方是否也离线了
        const otherId = Array.from(room.players.keys()).find(id => id !== socket.id);
        const otherPlayer = otherId ? room.players.get(otherId) : null;
        let bothOffline = false;
        if (otherPlayer) {
          const otherPk = otherPlayer.playerKey;
          const otherSocks = onlineSockets.get(otherPk);
          if (!otherSocks || otherSocks.size === 0) {
            bothOffline = true;
          }
        }

        if (bothOffline) {
          // 双方离线 → 解散房间，双方判负
          if (room._roundTimer) { clearTimeout(room._roundTimer); room._roundTimer = null; }
          if (room._nextRound) { clearTimeout(room._nextRound); room._nextRound = null; }
          io.to(room.code).emit('match_end', {
            winner: null, winnerName: '', score: score(room), reason: 'both_disconnected',
            players: Array.from(room.players.entries()).map(([id, p]) => ({ id, name: p.name, wins: p.wins })),
          });
          room.finished = true;
          room._finishedAt = Date.now();
          for (const p of room.players.values()) roomPlayerIndex.delete(p.playerKey);
          for (const p of room.players.values()) {
            const entry = onlinePlayers.get(p.playerKey);
            if (entry && entry.type === 'multi') { entry.type = 'idle'; entry.roomCode = null; }
          }
          return;
        }

        // 单方离线 → 离线方判负
        if (room.finished) return; // 比赛已正常结束，match_end 流程已处理
        if (room.roundSettled) {
          // 回合刚结束（等待下一回合），延长宽限期让玩家有机会重连
          if (player.dcTimer) clearTimeout(player.dcTimer);
          player.dcTimer = setTimeout(() => {
            if (room.finished) return;
            if (room._roundTimer) { clearTimeout(room._roundTimer); room._roundTimer = null; }
            if (room._nextRound) { clearTimeout(room._nextRound); room._nextRound = null; }
            io.to(room.code).emit('match_end', {
              winner: otherId, winnerName: otherPlayer?.name || '对手',
              score: score(room), reason: 'disconnect',
              players: Array.from(room.players.entries()).map(([id, p]) => ({ id, name: p.name, wins: p.wins })),
            });
            room.finished = true;
            room._finishedAt = Date.now();
            for (const p of room.players.values()) roomPlayerIndex.delete(p.playerKey);
            for (const p of room.players.values()) {
              const entry = onlinePlayers.get(p.playerKey);
              if (entry && entry.type === 'multi') { entry.type = 'idle'; entry.roomCode = null; }
            }
          }, DISCONNECT);
          return;
        }
        if (room._roundTimer) { clearTimeout(room._roundTimer); room._roundTimer = null; }
        if (room._nextRound) { clearTimeout(room._nextRound); room._nextRound = null; }
        io.to(room.code).emit('match_end', {
          winner: otherId, winnerName: otherPlayer?.name || '对手',
          score: score(room), reason: 'disconnect',
          players: Array.from(room.players.entries()).map(([id, p]) => ({ id, name: p.name, wins: p.wins })),
        });
        room.finished = true;
        room._finishedAt = Date.now();
        for (const p of room.players.values()) roomPlayerIndex.delete(p.playerKey);
        for (const p of room.players.values()) {
          const entry = onlinePlayers.get(p.playerKey);
          if (entry && entry.type === 'multi') { entry.type = 'idle'; entry.roomCode = null; }
        }
      }, DISCONNECT);
    });

    // === reconnect_room ===
    socket.on('reconnect_room', (data) => {
      if (roomCodeGuard.blocked(socket, (msg) => socket.emit('room_expired', { message: msg }), 'reconnect_room')) return;
      try {
      const code = (data?.code || '').toUpperCase();
      const room = rooms.get(code);

      if (!room) {
        socket.emit('room_expired', { message: '房间不存在或已过期' });
        return;
      }
      if (room.finished) {
        socket.emit('room_expired', { message: '比赛已结束' });
        return;
      }

      let foundPid = null;
      for (const [pid, p] of room.players) {
        if (p.playerKey === socket.data.playerKey || p.identityKey === socket.data.identityKey) {
          foundPid = pid; break;
        }
      }
      if (!foundPid) {
        socket.emit('room_expired', { message: '你不在该房间中' });
        return;
      }
      const player = room.players.get(foundPid);
      if (player.dcTimer) { clearTimeout(player.dcTimer); player.dcTimer = null; }
      room.players.delete(foundPid);
      room.players.set(socket.id, player);
      // ⚠️🔴 foundPid === socket.id 时必须**整块跳过**，否则下面两行会自我删除：
      //    自动恢复（本文件 connection 里的 [恢复] 分支）已经把该玩家挂到当前 socket.id
      //    名下了；浏览器重连后 mount 会再发一次 reconnect_room，此刻 foundPid 恰好 ===
      //    socket.id —— set 进去的那条紧接着被 delete 掉，玩家本回合状态凭空消失。
      //    失败形态全是**静默**的，线上没有面向用户的报错：
      //      ① reconnectPayload 的 mine 变 null → myAlterFlags 抛异常 → reconnect_state
      //         一条都发不出去 → 重连后棋盘全空；
      //      ② multi:guess 的 `const rp = ...?.get(socket.id); if (!rp) return;`
      //         → 本回合剩下的时间一次都猜不了（输入毫无反应）。
      //    2026-09-22 引入（7e79b3f）。回归脚本：tests/multi-reconnect-smoke.mjs
      if (foundPid !== socket.id && room._roundPlayers?.has(foundPid)) {
        room._roundPlayers.set(socket.id, room._roundPlayers.get(foundPid));
        room._roundPlayers.delete(foundPid);
      }
      socket.join(code);
      socket.data.roomCode = code;
      socket.to(code).emit('opponent_reconnected', { playerName: player.name });

      if (room.started) {
        socket.emit('reconnect_state', reconnectPayload(room, socket.id));
      } else {
        socket.emit('existing_room', {
          code, bestOf: room.bestOf, difficulty: room.difficulty || 'hard',
          started: false, wins: player.wins, _createdAt: room._createdAt,
          ...roomConfig(room),
        });
      }

      const reEntry = onlinePlayers.get(socket.data.playerKey);
      if (reEntry) { reEntry.type = 'multi'; reEntry.roomCode = code; }
      } catch (e) { console.error('[game] reconnect_room error:', e.message); }
    });

    // === disband_room ===
    socket.on('disband_room', () => {
      try {
        const room = findRoomByPlayerKey(socket.data.playerKey);
        if (!room) { socket.emit('error_msg', { message: '你没有正在进行的房间' }); return; }
        if (room.started) { socket.emit('error_msg', { message: '游戏已开始，无法解散' }); return; }
        if (room.finished) return;

        const code = room.code;

        // 清理房间定时器
        if (room._roundTimer) clearTimeout(room._roundTimer);
        if (room._nextRound) clearTimeout(room._nextRound);
        if (room._matchEndTimer) clearTimeout(room._matchEndTimer);
        if (room._rematchTimer) clearTimeout(room._rematchTimer);

        // 清理玩家索引
        for (const p of room.players.values()) {
          roomPlayerIndex.delete(p.playerKey);
          const entry = onlinePlayers.get(p.playerKey);
          if (entry && entry.type === 'multi') { entry.type = 'idle'; entry.roomCode = null; }
        }

        // 通知房间内其他人（如果有）
        socket.to(code).emit('room_disbanded', { code, reason: 'host_disbanded' });

        // 删除房间
        rooms.delete(code);

        // 设置冷却时间（仅对房主）
        roomCooldowns.set(socket.data.playerKey, Date.now() + DISBAND_COOLDOWN);

        socket.emit('room_disbanded', { code, reason: 'disbanded', cooldown: DISBAND_COOLDOWN });
      } catch (e) { console.error('[game] disband_room error:', e.message); }
    });
  });

  // ===== 周期清理（由 index.js 中统一的 setInterval 调用） =====
  function runPeriodicCleanup() {
    // 清理空/过期房间
    for (const [code, room] of rooms) {
      const socks = io.sockets.adapter.rooms.get(code);
      const cnt = socks ? socks.size : 0;
      if (cnt === 0) {
        // 跳过有 dcTimer 的房间（玩家在重连窗口内）
        let hasPendingDC = false;
        for (const p of room.players.values()) {
          if (p.dcTimer) { hasPendingDC = true; break; }
        }
        if (!hasPendingDC) {
          if (room._roundTimer) clearTimeout(room._roundTimer);
          if (room._nextRound) clearTimeout(room._nextRound);
          if (room._matchEndTimer) clearTimeout(room._matchEndTimer);
          if (room._rematchTimer) clearTimeout(room._rematchTimer);
          for (const p of room.players.values()) roomPlayerIndex.delete(p.playerKey);
          rooms.delete(code);
        }
      }
      if (!room.started && !room.finished && room._createdAt && Date.now() - room._createdAt > 300_000) {
        if (room._roundTimer) clearTimeout(room._roundTimer);
        if (room._matchEndTimer) clearTimeout(room._matchEndTimer);
        if (room._rematchTimer) clearTimeout(room._rematchTimer);
        for (const p of room.players.values()) roomPlayerIndex.delete(p.playerKey);
        rooms.delete(code);
      }
      if (room.finished && room._finishedAt && Date.now() - room._finishedAt > 300_000) {
        if (room._roundTimer) clearTimeout(room._roundTimer);
        if (room._matchEndTimer) clearTimeout(room._matchEndTimer);
        if (room._rematchTimer) clearTimeout(room._rematchTimer);
        for (const p of room.players.values()) roomPlayerIndex.delete(p.playerKey);
        rooms.delete(code);
      }
    }

    // 清理超时离线玩家
    const _now = Date.now();
    for (const [pk, entry] of onlinePlayers) {
      const sockSet = onlineSockets.get(pk);
      if ((!sockSet || sockSet.size === 0) && _now - entry.lastSeen > ONLINE_TIMEOUT) {
        onlinePlayers.delete(pk);
        onlineSockets.delete(pk);
      }
    }

    // 清理超时排队（委托给 matchmaking 模块，避免代码重复）
    cleanupStaleQueue();

    // 清理过期冷却
    for (const [pk, expiry] of roomCooldowns) {
      if (Date.now() >= expiry) roomCooldowns.delete(pk);
    }
  }

  return { startRound, endRound, score, runPeriodicCleanup, roomCooldowns };
}
