import { randomTarget } from '../characters.js';
import { ROUND_TIME } from '../../shared/game-rules.js';
import { findCharByName } from '../game-engine.js';

/** 房间配置字段（自定义房带 attributes；标准房为 null） */
export function roomConfig(room) {
  return {
    maxGuesses: room.maxGuesses ?? 8,
    roundTime: room.roundTime ?? ROUND_TIME,
    attributes: room.attributes ?? null,
    custom: !!room.custom,
  };
}

export function createRounds({ io, roomPlayerIndex, onlinePlayers }) {
  // ===== 回合管理 =====
  function startRound(room) {
    if (room.finished) return;
    if (room._roundTimer) clearTimeout(room._roundTimer);
    // randomTarget 只返回 {id,name}，服务端对比需要完整干员数据，这里解析成完整对象（仅存服务端，不下发）
    const raw = randomTarget(room.difficulty || 'hard');
    const target = findCharByName(raw?.name) || raw;
    room.target = target;
    room.roundSettled = false;
    room.surrendered = new Set();
    room._roundStartAt = Date.now();
    // 跟踪本回合每位玩家的状态
    room._roundPlayers = new Map();
    for (const sid of room.players.keys()) {
      room._roundPlayers.set(sid, { guessed: false, exhausted: false, surrendered: false, guessChain: [], colorRows: [], alterFlags: [] });
    }

    const roundTime = room.roundTime ?? ROUND_TIME;
    const timer = setTimeout(() => {
      // 回合超时 = 平局（双方均未猜出且未放弃）
      if (room.roundSettled) return; // 防御：multi:guess 已先行结算
      room.roundSettled = true;
      room._roundStartAt = null;
      io.to(room.code).emit('round_end', {
        winner: null, winnerName: '', targetName: target.name,
        score: score(room), matchOver: false, reason: 'timeout',
      });
      room._nextRound = setTimeout(() => startRound(room), 5000);
    }, roundTime);
    room._roundTimer = timer;

    io.to(room.code).emit('round_start', {
      startTime: Date.now(), timeLimit: roundTime, bestOf: room.bestOf,
      score: score(room), difficulty: room.difficulty || 'hard',
      players: Array.from(room.players.entries()).map(([id, p]) => ({ id, name: p.name, wins: p.wins })),
      ...roomConfig(room),
    });
  }

  function endRound(room, winnerId, winnerName, targetName, matchOver) {
    if (room.roundSettled) return;
    room.roundSettled = true;
    room._roundStartAt = null; // 清除回合计时，防止重连时计算错误的 remainingTime
    if (room._roundTimer) { clearTimeout(room._roundTimer); room._roundTimer = null; }
    if (room._nextRound) { clearTimeout(room._nextRound); room._nextRound = null; }
    io.to(room.code).emit('round_end', { winner: winnerId, winnerName, targetName, score: score(room), matchOver });

    if (matchOver) {
      room.finished = true;
      room._finishedAt = Date.now();
      if (room._matchEndTimer) clearTimeout(room._matchEndTimer);
      room._matchEndTimer = setTimeout(() => {
        // Re-check: rematch_start may have reset finished flag
        if (!room.finished) return;
        io.to(room.code).emit('match_end', {
          winner: winnerId, winnerName, score: score(room),
          players: Array.from(room.players.entries()).map(([id, p]) => ({ id, name: p.name, wins: p.wins })),
        });
        for (const p of room.players.values()) {
          roomPlayerIndex.delete(p.playerKey);
          const e = onlinePlayers.get(p.playerKey);
          if (e && e.type === 'multi') { e.type = 'idle'; e.roomCode = null; }
        }
      }, 3000);
    } else {
      room._nextRound = setTimeout(() => startRound(room), 6000);
    }
  }

  function score(room) {
    // 按 playerKey 稳定排序，防止重连（delete+set 改变 Map 插入顺序）导致比分方向对调
    const arr = Array.from(room.players.values()).sort((a, b) => a.playerKey.localeCompare(b.playerKey));
    return `${arr[0]?.name || '?'} ${arr[0]?.wins || 0} - ${arr[1]?.wins || 0} ${arr[1]?.name || '?'}`;
  }

  /**
   * 重连快照载荷 —— 三处 reconnect_state（连接自动恢复 / join_room 重连 / reconnect_room）共用一份。
   *
   * ⚠️ 必须带上本回合的进度。原来这三处只发 code/bestOf/score/remainingTime/players，
   *    客户端重连后没有任何数据可以重建棋盘：自己猜过的行没了，对手的色块也没了。
   *    对手色块尤其没救 —— 唯一的推送通道是 opponent_update，而它只在**对手下一次猜测**
   *    时才发；对手若已猜完、已放弃或已断线，就永远补不回来。
   * @param scoreText 显式比分；join_room 分支在不足 2 人时要发空串，故留此口子。
   */
  function reconnectPayload(room, socketId, scoreText) {
    const hasActiveRound = !!room._roundStartAt;
    const roundTime = room.roundTime ?? ROUND_TIME;
    const remainingTime = hasActiveRound
      ? Math.max(0, Math.ceil((roundTime - (Date.now() - room._roundStartAt)) / 1000))
      : 0;
    const mine = room._roundPlayers?.get(socketId) || null;
    const oppId = Array.from(room.players.keys()).find((id) => id !== socketId) || null;
    const opp = oppId ? room._roundPlayers?.get(oppId) || null : null;
    return {
      code: room.code, bestOf: room.bestOf, winsNeeded: room.winsNeeded,
      score: scoreText !== undefined ? scoreText : score(room),
      remainingTime, hasActiveRound,
      difficulty: room.difficulty || 'hard',
      players: Array.from(room.players.entries()).map(([id, p]) => ({ id, name: p.name, wins: p.wins })),
      // 自己本回合的进度（客户端据此重建 GuessTable）
      myGuessChain: mine?.guessChain || [],
      myColorRows: mine?.colorRows || [],
      // 异格标记：与 myGuessChain 平行、只发本人。不入 myColorRows 的原因见
      // multi:guess 里 alterFlags 的注释（colorRows 会原样广播给对手）。
      // 服务端这侧先自证等长：客户端的兜底是「长度不等就整块不还原」，
      // 一份半截记录（chain 有、flags 短）会让整个快照作废、棋盘全空 —— 比只丢高亮更糟。
      // 这里不等长就直接回空数组，与 myColorRows 的失败形态保持一致。
      //
      // ⚠️ 开头的 `mine &&` 不是多余的：`mine?.a?.length === mine?.b?.length` 在 mine 为
      //    null 时两边都是 undefined，而 `undefined === undefined` 为 **true** → 取真分支 →
      //    求值 `mine.alterFlags` → 抛 TypeError。整个 reconnectPayload 随之抛出、被调用方
      //    catch 掉，**reconnect_state 一条都发不出去**（表现：重连后棋盘全空，且没有任何
      //    面向用户的报错）。mine 为 null 本身是异常状态（见 reconnect_room 的守卫），
      //    但快照函数不该因一个字段整体失效 —— 其余字段都已是 `mine?.x || []` 的降级口径。
      myAlterFlags: mine && mine.alterFlags?.length === mine.guessChain?.length ? mine.alterFlags : [],
      myGuessed: !!mine?.guessed,
      myExhausted: !!mine?.exhausted,
      mySurrendered: !!mine?.surrendered,
      // 对手本回合的进度（colorRows 与 opponent_update 的 allComparisons 同构）
      oppGuessCount: opp?.guessChain?.length || 0,
      oppColorRows: opp?.colorRows || [],
      oppSurrendered: !!opp?.surrendered,
      ...roomConfig(room),
    };
  }

  return { startRound, endRound, score, reconnectPayload };
}
