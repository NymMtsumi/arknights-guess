'use client';

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { useCountdown } from './useCountdown';
import { useBrowserValue } from './useBrowserValue';
import { usePlayerName } from './usePlayerName';
import { defaultRoom } from '@/components/multiplayer/CustomRoomForm';
import type { RoundEndPayload } from '@/components/multiplayer/Results';
import { restoreRound } from '@/lib/multiplayer/reconnect';
import { ROUND_TIME } from '@/lib/party-constants';
import type { Character, GuessResult } from '@/types/character';
import { getToken, getPlayerKey } from '@/lib/auth';
import { io, Socket } from 'socket.io-client';
import { useGameStore } from '@/stores/game-store';
import { saveMultiGameStats, saveCustomGameStats, type MultiRoundResult } from '@/lib/stats';
import { useI18n } from '@/lib/i18n';
import { findCharacterByName } from '@/lib/game-engine';
import charactersData from '@/data/characters.json';

import { serverEndpoints } from '@/config/endpoints';
const allChars = charactersData as Character[];
const ROOM_KEY = 'liyiba-room';
function saveRoomCode(code: string) { try { localStorage.setItem(ROOM_KEY, code); } catch {} }
function loadRoomCode(): string { try { return localStorage.getItem(ROOM_KEY) || ''; } catch { return ''; } }
function clearRoomCode() { try { localStorage.removeItem(ROOM_KEY); } catch {} }

type Stage = 'menu' | 'lobby' | 'custom' | 'waiting' | 'playing' | 'roundEnd' | 'matchEnd' | 'matchmaking';

interface RoomPlayerPayload { id: string; name: string; wins: number }
interface ConfigPayload {
  custom?: boolean | null;
  attributes?: string[];
  maxGuesses?: number;
  roundTime?: number;
  difficulty?: string;
}
interface ExistingRoomPayload extends ConfigPayload {
  code: string;
  bestOf: number;
  started?: boolean;
  wins?: number;
  _createdAt?: number;
}
interface ErrorMessagePayload { message?: string }

export function useMultiplayer() {
  const { t: translate } = useI18n();
  const latest = useRef(translate);
  useLayoutEffect(() => { latest.current = translate; }, [translate]);
  const t: typeof translate = (key, params) => latest.current(key, params);
  const { playerName } = usePlayerName(false);
  const lastRoomCode = useBrowserValue(loadRoomCode, '');
  const { timeLeft, start: startRound, stop: stopRound, reset: resetRound } = useCountdown();
  const { timeLeft: expiry, start: startExpiry, stop: stopExpiry } = useCountdown();
  const { timeLeft: cooldown, start: startCooldown } = useCountdown();
  const [custom, setCustom] = useState(defaultRoom);

  const [stage, setStage] = useState<Stage>('menu');
  const [socket, setSocket] = useState<Socket | null>(null);
  const [roomCode, setRoomCode] = useState('');
  const [bestOf, setBestOf] = useState(5);
  const [difficulty, setDifficulty] = useState<string>('hard');
  const [oppName, setOppName] = useState('');
  const [oppWins, setOppWins] = useState(0);
  const [myWins, setMyWins] = useState(0);
  const [oppGuessCount, setOppGuessCount] = useState(0);
  const [oppGrid, setOppGrid] = useState<string[][]>([]);
  const [error, setError] = useState('');
  const [endMsg, setEndMsg] = useState('');
  const [matchWon, setMatchWon] = useState(false);
  const [roundEndData, setRoundEndData] = useState<RoundEndPayload | null>(null);
  const [iSurrendered, setISurrendered] = useState(false);
  const [oppSurrendered, setOppSurrendered] = useState(false);
  const [showSurrenderConfirm, setShowSurrenderConfirm] = useState(false);
  const [connecting, setConnecting] = useState('');
  const [oppDisconnected, setOppDisconnected] = useState(false);
  const [rematchReady, setRematchReady] = useState(false);
  const [queuePosition, setQueuePosition] = useState(0);
  const [matchDifficulty, setMatchDifficulty] = useState('');
  const [displayAttributes, setDisplayAttributes] = useState<string[] | null>(null);
  const connectTimer = useRef<NodeJS.Timeout | null>(null);
  const rematchTimer = useRef<NodeJS.Timeout | null>(null);
  const roundResultsRef = useRef<MultiRoundResult[]>([]);
  const customConfigRef = useRef<{ attributes: string[]; maxGuesses: number; roundTime: number; difficulty: string } | null>(null);
  const bestOfRef = useRef(5);
  const oppNameRef = useRef('');
  const roomCodeRef = useRef('');
  const socketRef = useRef<Socket | null>(null);
  /** 上一次连接失败的横幅是不是我们设的（连上后只清这一种，不误清别的报错） */
  const connErrRef = useRef(false);
  useEffect(() => { bestOfRef.current = bestOf; }, [bestOf]);
  useEffect(() => { oppNameRef.current = oppName; }, [oppName]);

  const applyConfig = (d: ConfigPayload) => {
    if (d.custom && Array.isArray(d.attributes)) {
      const cfg = {
        attributes: d.attributes,
        maxGuesses: typeof d.maxGuesses === 'number' ? d.maxGuesses : 8,
        roundTime: typeof d.roundTime === 'number' ? d.roundTime : ROUND_TIME,
        difficulty: d.difficulty || 'hard',
      };
      customConfigRef.current = cfg;
      setDisplayAttributes(cfg.attributes);
    } else {
      customConfigRef.current = null;
      setDisplayAttributes(null);
    }
  };

  const clearConnecting = () => {
    if (connectTimer.current) { clearTimeout(connectTimer.current); connectTimer.current = null; }
    setConnecting('');
  };

  const connect = () => {
    if (socketRef.current) {
      socketRef.current.removeAllListeners();
      socketRef.current.disconnect();
    }
    connErrRef.current = false;
    const { origin, path } = serverEndpoints();
    const s = io(origin, {
      path,
      // 🔴 顺序不能反，理由与 src/hooks/useSocket.ts 同：engine.io-client 只认 transports[0]，
      //    ['websocket','polling'] 的第二项永不生效 = WS 被中间设备挡掉时没有兜底。
      transports: ['polling', 'websocket'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      reconnectionAttempts: 10,
      autoConnect: false,
      auth: { token: getToken() || '', pk: getPlayerKey() || '' },
    });

    // Register event listeners before connecting
    s.on('connect_error', (err) => {
      clearConnecting();
      connErrRef.current = true;
      setError(t('multi.serverConnectFail', { msg: err?.message || '' }));
      // 🔴 不调 s.disconnect()：它会置 skipReconnect=true，废掉 reconnection*（同 useSocket.ts）
    });
    // 自动重连成功后清掉上一次「连接失败」横幅：本页原本没有 connect 处理器，
    // 报错只在用户下次操作时被 setError('') 覆盖，留着会一直挂在等待房里。
    s.on('connect', () => {
      if (!connErrRef.current) return;
      connErrRef.current = false;
      setError('');
    });
    s.on('connect_timeout', () => { clearConnecting(); setError(t('multi.connectTimeout')); });
    s.on('error_msg', (d: ErrorMessagePayload) => { clearConnecting(); setError(d.message || ''); s.disconnect(); });
    s.on('room_expired', (d: ErrorMessagePayload | null) => {
      clearConnecting();
      clearRoomCode();
      stopExpiry();
      setStage('menu');
      setError(d?.message || t('multi.roomExpired'));
    });
    s.on('existing_room', (d: ExistingRoomPayload) => {
      clearConnecting();
      setRoomCode(d.code); roomCodeRef.current = d.code; saveRoomCode(d.code);
      setBestOf(d.bestOf); if (d.difficulty) setDifficulty(d.difficulty);
      applyConfig(d);
      if (d.started) { setStage('playing'); setMyWins(d.wins||0); }
      else {
        // 基于服务端 _createdAt 计算剩余倒计时，防止重连时倒计时重置
        const createdAt = d._createdAt || Date.now();
        startExpiry(Math.ceil((createdAt + 120_000 - Date.now()) / 1000));
        setStage('waiting');
      }
    });

    s.on('set_cookie', (d: { value: string }) => {
      if (typeof document !== 'undefined') {
        try { localStorage.setItem('player_key', d.value); } catch {}
      }
    });
    s.io.on('reconnect', () => {
      const code = roomCodeRef.current;
      if (code) s.emit('reconnect_room', { code });
    });

    s.on('room_created', (d: ExistingRoomPayload) => {
      clearConnecting();
      setRoomCode(d.code);
      roomCodeRef.current = d.code;
      saveRoomCode(d.code);
      setBestOf(d.bestOf);
      if (d.difficulty) setDifficulty(d.difficulty);
      applyConfig(d);
      startExpiry(120);
      setStage('waiting');
    });

    s.on('room_disbanded', (d: { cooldown?: number; reason?: string }) => {
      clearRoomCode();
      stopExpiry();
      if (d.cooldown) {
        startCooldown(Math.ceil(d.cooldown / 1000));
      }
      setStage('menu');
      setConnecting('');
      if (d.reason === 'host_disbanded') {
        setError(t('multi.roomClosed'));
        setTimeout(() => setError(''), 4000);
      }
    });

    s.on("reconnect_state", (d) => {
      clearConnecting();
      setRoomCode(d.code); roomCodeRef.current = d.code; saveRoomCode(d.code);
      setBestOf(d.bestOf); if (d.difficulty) setDifficulty(d.difficulty);
      applyConfig(d);
      setStage("playing");
      const hasActiveRound = d.hasActiveRound !== false;
      const remaining = typeof d.remainingTime === 'number' ? Math.max(0, d.remainingTime) : 120;
      stopExpiry();
      startRound(hasActiveRound ? remaining : 0);
      const me = s.id;
      const opp = d.players.find((p: RoomPlayerPayload) => p.id !== me);
      if (opp) { setOppName(opp.name); setOppWins(opp.wins); }
      const meP = d.players.find((p: RoomPlayerPayload) => p.id === me);
      if (meP) setMyWins(meP.wins);

      const roundSettledGap = d.hasActiveRound === false;
      setOppGuessCount(roundSettledGap ? 0 : (typeof d.oppGuessCount === 'number' ? d.oppGuessCount : 0));
      setOppGrid(roundSettledGap ? [] : (Array.isArray(d.oppColorRows) ? d.oppColorRows : []));
      setISurrendered(!!d.mySurrendered);
      setOppSurrendered(!!d.oppSurrendered);
      setOppDisconnected(false);
      setRoundEndData(null);
      useGameStore.setState(restoreRound(d, allChars, Date.now()));
    });

    s.on('round_start', (d) => {
      clearConnecting();
      // 加入方在服务端确认开局后再记房间码，输错的号码不会污染下次自动重连。
      if (roomCodeRef.current) saveRoomCode(roomCodeRef.current);
      if (d.bestOf) setBestOf(d.bestOf);
      if (d.difficulty) setDifficulty(d.difficulty);
      applyConfig(d);
      setStage('playing');
      const roundSec = typeof d.timeLimit === 'number' ? Math.ceil(d.timeLimit / 1000) : 120;
      stopExpiry();
      startRound(roundSec);
      setOppGuessCount(0); setOppGrid([]);
      setISurrendered(false); setOppSurrendered(false);
      setOppDisconnected(false);
      setRoundEndData(null);
      const me = s.id;
      const opp = d.players.find((p: RoomPlayerPayload) => p.id !== me);
      if (opp) { setOppName(opp.name); setOppWins(opp.wins); }
      const meP = d.players.find((p: RoomPlayerPayload) => p.id === me);
      if (meP) setMyWins(meP.wins);
      // 服务端不下发答案：客户端不持有 target，对比结果由服务端回传 guess_result
      useGameStore.setState({ status: 'playing', target: null, guesses: [], remainingGuesses: d.maxGuesses ?? 8, difficulty: 'hard' });
    });

    s.on('opponent_update', (d) => { setOppGuessCount(d.guessCount); if (d.allComparisons?.length) setOppGrid(d.allComparisons); });

    // 服务端回传的猜测结果（对比 + 胜负标记；答案仍保密，仅存服务端）
    s.on('guess_result', (d) => {
      const gs = useGameStore.getState();
      if (gs.status !== 'playing') return;
      const char = findCharacterByName(allChars, d.name);
      if (!char) return;
      if (gs.guesses.some(g => g.character.id === char.id)) return;
      const result: GuessResult = {
        character: char,
        comparisons: d.comparisons,
        timestamp: Date.now(),
        ...(d.correct ? { correct: true } : {}),
        ...(d.isAlter ? { isAlter: true } : {}),
      };
      useGameStore.setState({
        guesses: [...gs.guesses, result],
        remainingGuesses: typeof d.remainingGuesses === 'number' ? d.remainingGuesses : 0,
        status: d.correct ? 'won' : (d.exhausted ? 'lost' : 'playing'),
      });
    });
    s.on('opponent_surrendered', () => { setOppSurrendered(true); });
    s.on('opponent_disconnected', () => { setOppDisconnected(true); });
    s.on('opponent_reconnected', () => { setOppDisconnected(false); });

    s.on('round_end', (d) => {
      setStage('roundEnd'); setRoundEndData(d);
      const mySid = s.id as string;
      const state = useGameStore.getState();
      roundResultsRef.current.push({
        targetName: d.targetName || '?',
        won: d.winner === mySid,
        guessCount: state.guesses.length,
      });
      stopRound();
    });

    s.on('match_end', (d) => {
      const mySid = s.id as string;
      const players = d.players || [];
      const me = players.find((p: { id: string }) => p.id === mySid);
      const opp = players.find((p: { id: string }) => p.id !== mySid);
      const myScore = me?.wins || 0;
      const oppScore = opp?.wins || 0;
      const won = d.winner === mySid;
      const rounds = [...roundResultsRef.current];
      const customCfg = customConfigRef.current;
      const result = {
        won, bestOf: bestOfRef.current || 1, myScore, opponentScore: oppScore,
        opponentName: oppNameRef.current || t('multi.opponent'), rounds,
      };
      if (customCfg) saveCustomGameStats({ ...result, custom: customCfg });
      else saveMultiGameStats(result);
      roundResultsRef.current = [];
      clearRoomCode();
      setStage('matchEnd');
      setMatchWon(won);
      setEndMsg(
        d.reason === 'both_disconnected' ? t('multi.matchEndBothDisconnected')
        : d.reason === 'disconnect' ? t('multi.matchEndDisconnect', { name: d.winnerName })
        : d.winner === null ? t('multi.matchEndDraw')
        : t('multi.matchEndWin', { name: d.winnerName, score: d.score })
      );
      stopRound();
    });

    s.on('rematch_start', (d) => {
      if (rematchTimer.current) clearTimeout(rematchTimer.current);
      saveRoomCode(roomCodeRef.current);
      setStage('playing'); setMyWins(0); setOppWins(0);
      setRematchReady(false);
      setBestOf(d.bestOf);
      if (d.difficulty) setDifficulty(d.difficulty);
      applyConfig(d);
      resetRound(Math.ceil((d.roundTime ?? ROUND_TIME) / 1000)); setOppGuessCount(0); setOppGrid([]);
      setISurrendered(false); setOppSurrendered(false);
      roundResultsRef.current = [];
      setOppDisconnected(false); setRoundEndData(null);
      useGameStore.setState({ status: 'idle', target: null, guesses: [], remainingGuesses: d.maxGuesses ?? 8, difficulty: 'hard' });
    });

    s.on('rematch_cancelled', (d: { playerName?: string } | null) => {
      setError(t('multi.rematchCancelled', { name: d?.playerName || '' }));
      setTimeout(() => setError(''), 3000);
    });

    // Matchmaking queue events
    s.on('matchmaking:status', (d: { queued: boolean; position: number; difficulty: string }) => {
      if (d.queued) {
        setQueuePosition(d.position);
        setMatchDifficulty(d.difficulty);
        setStage('matchmaking');
        clearConnecting();
      } else {
        setStage('menu');
        setQueuePosition(0);
        setMatchDifficulty('');
      }
    });

    s.on('matchmaking:matched', (d: { roomCode: string; bestOf: number; difficulty?: string; opponent: { name: string } }) => {
      clearConnecting();
      setRoomCode(d.roomCode);
      roomCodeRef.current = d.roomCode;
      saveRoomCode(d.roomCode);
      setBestOf(d.bestOf);
      if (d.difficulty) setDifficulty(d.difficulty);
      applyConfig({});
      setOppName(d.opponent.name);
      setMyWins(0); setOppWins(0);
      setOppGuessCount(0); setOppGrid([]);
      resetRound(120);
      setISurrendered(false); setOppSurrendered(false);
      setOppDisconnected(false);
      setRoundEndData(null);
      setQueuePosition(0); setMatchDifficulty('');
    });

    s.connect();
    setSocket(s); socketRef.current = s;
    return s;
  };

  const reconnect = (code: string, manual: boolean) => {
    clearConnecting();
    if (manual) setConnecting('join');
    const s = connect();
    s.emit('reconnect_room', { code });
    connectTimer.current = setTimeout(() => {
      s.disconnect();
      setConnecting('');
      if (manual) setError(t('multi.reconnectTimeout'));
    }, manual ? 30_000 : 15_000);
  };

  const autoReconnect = useEffectEvent(() => {
    const code = loadRoomCode();
    if (code && !socketRef.current) reconnect(code, false);
  });
  useEffect(() => {
    const timer = setTimeout(autoReconnect, 0);
    return () => {
      clearTimeout(timer);
      if (connectTimer.current) clearTimeout(connectTimer.current);
      if (rematchTimer.current) clearTimeout(rematchTimer.current);
      socketRef.current?.removeAllListeners();
      socketRef.current?.disconnect();
      socketRef.current = null;
      useGameStore.getState().resetGame();
    };
  }, []);

  const handleRejoin = () => reconnect(lastRoomCode, true);
  const disband = () => {
    if (socketRef.current?.connected) socketRef.current.emit('disband_room');
  };

  function createRoom(isCustom: boolean) {
    clearConnecting();
    if (isCustom && custom.attributes.length < 3) {
      setError(t('multi.custom.minAttrs'));
      return;
    }
    if (cooldown > 0) {
      setError(t('multi.cooldownMsg', { seconds: cooldown }));
      return;
    }
    setError('');
    setConnecting('create');
    const s = connect();
    s.emit('create_room', {
      playerName: playerName.trim() || undefined,
      ...(isCustom ? custom : { bestOf, difficulty }),
    });
    connectTimer.current = setTimeout(() => {
      s.disconnect();
      setConnecting('');
      setError(t('multi.createTimeout'));
    }, 30_000);
  }
  const handleCreate = () => createRoom(false);
  const handleCreateCustom = () => createRoom(true);

  const handleJoin = () => {
    clearConnecting();
    if (!roomCode.trim()) { setError(t('multi.enterRoomCode')); return; }
    setError(''); setConnecting('join');
    roomCodeRef.current = roomCode.trim().toUpperCase();
    const s = connect();
    s.emit('join_room', { code: roomCodeRef.current, playerName: playerName.trim() });
    connectTimer.current = setTimeout(() => { s.disconnect(); setConnecting(''); setError(t('multi.joinTimeout')); }, 30000);
  };

  const handleQuickMatch = () => {
    clearConnecting();
    if (cooldown > 0) {
      setError(t('multi.cooldownMsg', { seconds: cooldown }));
      return;
    }
    setError(''); setConnecting('quickmatch');
    const s = connect();
    s.emit('matchmaking:join', { playerName: playerName.trim() || undefined, difficulty, bestOf });
    connectTimer.current = setTimeout(() => { s.disconnect(); setConnecting(''); setError(t('multi.matchTimeout')); }, 60000);
  };

  const handleLeaveQueue = () => {
    const s = socketRef.current;
    if (s?.connected) { s.emit('matchmaking:leave'); }
    setStage('menu'); setQueuePosition(0); setMatchDifficulty(''); setConnecting('');
    if (connectTimer.current) { clearTimeout(connectTimer.current); connectTimer.current = null; }
  };

  const handleGuess = (char: Character) => {
    if (useGameStore.getState().status !== 'playing') return;
    // 本地去重防御（服务端亦去重，防止快速双击重复计数）
    if (useGameStore.getState().guesses.some(g => g.character.id === char.id)) return;
    const sock = socketRef.current;
    if (!sock?.connected) return;
    // 只发名字：对比在服务端完成，客户端不持有答案（结果由 guess_result 回传）
    sock.emit('multi:guess', { name: char.name });
  };

  const handleSurrender = () => setShowSurrenderConfirm(true);
  const confirmSurrender = () => {
    setShowSurrenderConfirm(false);
    const sock = socketRef.current;
    if (!sock?.connected || useGameStore.getState().status !== 'playing') return;
    setISurrendered(true);
    sock.emit('surrender_round', {}); // 答案由服务端持有，无需上报 targetName
  };

  const handleRematch = () => {
    setRematchReady(true);
    socketRef.current?.emit('rematch_ready');
    if (rematchTimer.current) clearTimeout(rematchTimer.current);
    rematchTimer.current = setTimeout(() => {
      setRematchReady(false);
      socketRef.current?.emit('rematch_cancel');
    }, 60000);
  };

  const handleCancelRematch = () => {
    setRematchReady(false);
    if (rematchTimer.current) { clearTimeout(rematchTimer.current); rematchTimer.current = null; }
    socketRef.current?.emit('rematch_cancel');
  };

  // 离开比赛 / 房间过期后回到大厅：断开 socket 并复位全部对局状态
  const resetToMenu = () => {
    const sock = socketRef.current;
    if (sock) {
      sock.removeAllListeners();
      sock.disconnect();
      socketRef.current = null;
      setSocket(null);
    }
    clearRoomCode();
    clearConnecting();
    if (rematchTimer.current) clearTimeout(rematchTimer.current);
    stopRound();
    stopExpiry();
    roomCodeRef.current = '';
    setStage('menu');
    setRoomCode('');
    setOppGrid([]);
    setOppGuessCount(0);
    setMyWins(0);
    setOppWins(0);
    setOppName('');
    setEndMsg('');
    setRoundEndData(null);
    setRematchReady(false);
    setISurrendered(false);
    setOppSurrendered(false);
    setOppDisconnected(false);
    setError('');
    setConnecting('');
    roundResultsRef.current = [];
    customConfigRef.current = null;
    setDisplayAttributes(null);
    useGameStore.getState().resetGame();
  };

  const playerId = socket?.id;
  return {
    stage, setStage, roomCode, setRoomCode, lastRoomCode, playerName, bestOf, setBestOf,
    difficulty, setDifficulty, oppName, oppWins, myWins, oppGuessCount, oppGrid, timeLeft, error,
    setError, endMsg, matchWon, roundEndData, iSurrendered, oppSurrendered, showSurrenderConfirm,
    setShowSurrenderConfirm, connecting, oppDisconnected, expiry, rematchReady, queuePosition,
    matchDifficulty, cooldown, displayAttributes, custom, setCustom, handleCreate, handleCreateCustom,
    handleJoin, handleQuickMatch, handleLeaveQueue, handleGuess, handleSurrender, confirmSurrender,
    handleRematch, handleCancelRematch, resetToMenu, handleRejoin, disband, playerId,
  };
}
