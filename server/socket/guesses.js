import { sanitizeString } from '../utils.js';
import { findCharByName, compareGuess, isAlterRelation, isWin } from '../game-engine.js';

export function registerGuessHandlers(socket, { rooms, endRound }) {
  // === multi:guess ===（服务端权威对比：答案绝不下发客户端）
  socket.on('multi:guess', (data) => {
    try {
      const room = rooms.get(socket.data.roomCode);
      if (!room || room.finished || room.roundSettled) return;
      if (!room.players.has(socket.id)) return; // 防止 stale roomCode 跨房间数据泄露
      const player = room.players.get(socket.id);
      if (!room.target || !player) return;

      const rawName = sanitizeString(data?.name, 40);
      if (!rawName) return;
      const char = findCharByName(rawName);
      if (!char) return;
      const guessedName = char.name;

      const rp = room._roundPlayers?.get(socket.id);
      if (!rp) return;
      // 已猜出/已耗尽/已放弃 → 本回合不再受理任何猜测（防绕过 maxGuesses 的恶意续猜）
      // ⚠️ `surrendered` 这一项是**纵深防御**，不是主闸：客户端放弃后本地已经
      //    `inputDisabled`（multiplayer/page.tsx 的 iSurrendered）。但那是客户端的，
      //    而需求⑥之后「放弃」不再立刻结算本回合 —— 少这道闸，一个放弃了的玩家
      //    就能在回合继续的这段时间里继续猜，甚至把这一局赢回来。
      if (rp.guessed || rp.exhausted || rp.surrendered) return;
      // 去重：同一干员本回合只计一次
      if (rp.guessChain.includes(guessedName)) return;

      rp.guessChain.push(guessedName);
      const guessCount = rp.guessChain.length;
      const maxGuesses = room.maxGuesses ?? 8;
      const remaining = Math.max(0, maxGuesses - guessCount);

      // artist 只在房主选了画师词条时才算、才下发。标准房的 attributes 是 null，
      // 上面那一列本来就不渲染 —— 但载荷里带着它等于凭空开一条侧信道，见 compareGuess 的注释。
      const comparisons = compareGuess(room.target, char, {
        includeArtist: !!room.attributes?.includes('artist'),
      });
      const isAlter = isAlterRelation(room.target, char);
      const isCorrect = isWin(room.target, char);

      // 对手棋盘颜色行（与前端 ALL_ATTR_KEYS / displayCols.dataIdx 顺序一致，含 name 列）
      // 定长位置数组：[0]=name，[1..9]=9 个标准词条，[10]=artist（可选词条）。
      // ⚠️ 只能**末尾追加**。历史上就是靠「新增放末尾」保持前后端可分别部署：
      //    新前端+旧服务端 → row[10] 为 undefined，只有自定义房会去读它，标准房不受影响。
      //    槽位**恒定 11 个**：房间没开画师时第 11 槽置 null（前端 s() 兜成 'wrong'），
      //    不能因为 comparisons 少了 artist 就把数组缩成 10 —— 定长是这条契约的前提。
      const row = [
        isCorrect ? 'correct' : 'wrong',
        comparisons.class, comparisons.subclass, comparisons.faction,
        comparisons.rarity, comparisons.race, comparisons.gender,
        comparisons.releaseYear, comparisons.position, comparisons.tags,
        comparisons.artist ?? null,
      ];
      rp.colorRows.push(row);
      // 异格标记与 colorRows 平行、且**只回给本人**（见 reconnectPayload 的 myAlterFlags）。
      // ⚠️ 绝不能并进 colorRows：那一份经 opponent_update 原样广播给对手，
      //    而 isAlterRelation(target, guess) 直接告诉对手「答案是 X 的异格」——
      //    属性对比是刻意只给颜色的，多加一列等于给对手开一条侧信道。
      rp.alterFlags.push(isAlter);

      // 回执给猜测者（不下发答案，仅对比结果 + 胜负标记）
      socket.emit('guess_result', {
        name: guessedName,
        comparisons,
        correct: isCorrect,
        isAlter,
        guessCount,
        remainingGuesses: remaining,
        exhausted: !isCorrect && remaining <= 0,
      });

      // 广播给对手（只发颜色行，不发名字，防止从对手视角反推答案）
      socket.to(room.code).emit('opponent_update', {
        guessCount,
        allComparisons: rp.colorRows,
      });

      if (isCorrect) {
        // 已猜出：判胜（防重复上报）
        if (rp.guessed) return;
        rp.guessed = true;
        player.wins++;
        const won = player.wins >= room.winsNeeded;
        endRound(room, socket.id, player.name, room.target.name, won);
        return;
      }

      // 出局检查：**其余所有玩家**都已出局（耗尽或放弃）→ 本回合无人可赢 → 平局。
      // 🔴 必须遍历**全部**对手，不能用 `find(id => id !== socket.id)` 只取一个：
      //    房间允许 >2 人（加入的判定下限只是 `players.size >= 2`，见 server/index.js），
      //    3 人房里「A 已放弃 + B 刚耗尽 + C 还在猜」会被这个 find 误判成「都出局了」，
      //    直接掐掉 C 的回合。需求⑥把「放弃」也并进出局条件之后，这条误判的触发面更大。
      // 🔴 出局 = 耗尽 **或** 放弃：需求⑥之后 A 放弃不再立刻结算，若这里只认 exhausted，
      //    「A 放弃 + B 耗尽」这条组合将**永远**不结算 —— 只能等 90 秒超时兜底。
      if (remaining <= 0) {
        rp.exhausted = true;
        const others = Array.from(room.players.keys()).filter(id => id !== socket.id);
        const allOthersOut = others.length > 0 && others.every((id) => {
          const o = room._roundPlayers?.get(id);
          return !!(o && (o.exhausted || o.surrendered));
        });
        if (allOthersOut) {
          endRound(room, null, '', room.target.name, false);
        }
      }
    } catch (e) { console.error('[game] multi:guess error:', e.message); }
  });

  // === surrender_round ===
  socket.on('surrender_round', () => {
    try {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.finished || room.roundSettled) return;
    const player = room.players.get(socket.id);
    if (!player) return;

    const rp = room._roundPlayers?.get(socket.id);
    if (rp) rp.surrendered = true;

    // 通知对方你已放弃
    socket.to(room.code).emit('opponent_surrendered', { playerName: player.name });

    // 判断胜负：
    // 注：不存在「对方已猜出」分支——multi:guess 猜对会立即 endRound 置 roundSettled=true，
    // 此处已因顶部 roundSettled 检查提前返回，故该分支不可达。

    // 其余玩家**全部**已出局（放弃或耗尽）→ 本回合无人可赢 → 立刻平局。
    // 🔴 遍历全部对手而非 `find(id => id !== socket.id)`：3 人房里 A 放弃、B 还在猜时
    //    只看一个对手会误判成「都出局了」，把 B 的回合掐掉。
    // KNOWN EDGE CASE: If two players surrender_round within the same event-loop tick,
    // the second emit may see the first's surrender flag set and take this "all out → draw"
    // branch. This is rare (< ~1ms race window) and the outcome is the same (draw),
    // so it is accepted without a setTimeout defense.
    const others = Array.from(room.players.keys()).filter(id => id !== socket.id);
    const allOthersOut = others.length > 0 && others.every((id) => {
      const o = room._roundPlayers?.get(id);
      return !!(o && (o.surrendered || o.exhausted));
    });
    if (allOthersOut) {
      endRound(room, null, '', room.target?.name || '', false);
      return;
    }

    // 🔴 这里**故意没有任何 endRound** —— 需求⑥：A 放弃后本回合**不立即结算**。
    //    之前这里有一句无条件的 `endRound(..., null, ...)`（判平局），它就是
    //    「A 一放弃这局立刻结束」的来源。删掉之后：
    //      · A 已放弃 → 上面那道 `rp.surrendered` 闸挡住它再猜，它只能等；
    //      · B 猜中 → multi:guess 里的 isCorrect 分支照常 endRound，**B 赢下该局**；
    //      · B 耗尽 → 上面出局检查看到 A 已出局 → 平局；
    //      · 都不发生 → startRound 里那个 90 秒（房主可选）回合定时器兜底判平局。
    //    ⚠️ 别忘了 `startRound` 里那个回合定时器是本文件里这条新语义的**唯一兜底出口**。
    } catch (e) { console.error('[game] surrender_round error:', e.message); }
  });

}
