'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { Header } from '@/components/Header';
import { GameSearch } from '@/components/GameSearch';
import { ModeArt } from '@/components/ModeArt';
import { useGameStore } from '@/stores/game-store';
import { useI18n } from '@/lib/i18n';
import { useMultiplayer } from '@/hooks/useMultiplayer';
import { Boards } from '@/components/multiplayer/Boards';
import { CustomRoomForm } from '@/components/multiplayer/CustomRoomForm';
import { RoundResult, MatchResult } from '@/components/multiplayer/Results';

const DIFF_KEY_MAP: Record<string, string> = {
  easy: 'multi.difficultyEasy',
  medium: 'multi.difficultyMedium',
  hard: 'multi.difficultyHard',
};

export default function MultiplayerPage() {
  const { t } = useI18n();
  const router = useRouter();

  const store = useGameStore();
  const {
    stage, setStage, roomCode, setRoomCode, lastRoomCode, playerName, bestOf, setBestOf,
    difficulty, setDifficulty, oppName, oppWins, myWins, oppGuessCount, oppGrid, timeLeft, error,
    setError, endMsg, matchWon, roundEndData, iSurrendered, oppSurrendered, showSurrenderConfirm,
    setShowSurrenderConfirm, connecting, oppDisconnected, expiry, rematchReady, queuePosition,
    matchDifficulty, cooldown, displayAttributes, custom, setCustom, handleCreate, handleCreateCustom,
    handleJoin, handleQuickMatch, handleLeaveQueue, handleGuess, handleSurrender, confirmSurrender,
    handleRematch, handleCancelRematch, resetToMenu, handleRejoin, disband, playerId,
  } = useMultiplayer();
  const guessedIds = useMemo(() => new Set(store.guesses.map(g => g.character.id)), [store.guesses]);
  const inputDisabled = store.status !== 'playing' || iSurrendered;
  const winTarget = Math.ceil(bestOf / 2);

  return (
    <div className="page" data-mode="multi">
      <Header />
      <div className="page-scroll flex flex-col items-center">

        {/* ===== Menu ===== */}
        {stage === 'menu' && (
          <div className="card text-center w-full max-w-[450px]">
            <button onClick={() => router.push('/')} className="btn-o mb-3">
              ← {t('game.back')}
            </button>
            {/* 顶部装饰插画 —— 稿子 index-v12-modes.html:975 的 .mode-art wide */}
            <ModeArt src="/icons/menu-multi.png" />
            <h1 className="scr-ttl mb-4">⚔️ {t('multi.title')}</h1>
            <p className="sec-note mb-3.5">{t('multi.description')}</p>
            <div className="multi-select-row">
              <label className="multi-select-wrapper">
                <span className="multi-select-label">{t('multi.difficultyLabel')}</span>
                <select value={difficulty} onChange={e => setDifficulty(e.target.value)} className="multi-select">
                  <option value="easy">{t('multi.difficultyEasy')}</option>
                  <option value="medium">{t('multi.difficultyMedium')}</option>
                  <option value="hard">{t('multi.difficultyHard')}</option>
                </select>
              </label>
              <label className="multi-select-wrapper">
                <span className="multi-select-label">{t('multi.formatLabel')}</span>
                <select value={bestOf} onChange={e => setBestOf(Number(e.target.value))} className="multi-select">
                  <option value={3}>BO3</option>
                  <option value={5}>BO5</option>
                  <option value={7}>BO7</option>
                </select>
              </label>
            </div>
            <button onClick={handleQuickMatch} disabled={!!connecting} className="btn-p w-full mt-1">{connecting ? t('multi.connecting') : '⚡ ' + t('multi.quickMatch')}</button>
            <button onClick={() => router.push('/bot')} disabled={!!connecting} className="btn-p mt-2">🤖 {t('bot.title')}</button>
            {error && <p className="formmsg err">{error}</p>}
            {lastRoomCode && (
              <div className="card w-full max-w-[320px] mx-auto my-3">
                <p className="sec-note">📋 {t('multi.lastRoom')}</p>
                <p className="code-big sm">{lastRoomCode}</p>
                <button onClick={handleRejoin} className="btn-o btn-sm mt-2">🚪 {t('multi.quickRejoin')}</button>
              </div>
            )}
            <button onClick={() => setStage('lobby')} className="btn-p mt-2">🏠 {t('multi.createJoinRoom')}</button>
            <button onClick={() => { setError(''); setStage('custom'); }} className="btn-o mt-2">🎨 {t('multi.custom.title')}</button>
          </div>
        )}

        {/* ===== Lobby ===== */}
        {stage === 'lobby' && (
          <div className="card text-center w-full max-w-[400px]">
            <button onClick={() => { setStage('menu'); setError(''); }} className="btn-o mb-3">
              ← {t('multi.back')}
            </button>
            <h2 className="scr-ttl mb-3">
              BO{bestOf} · {t('multi.winFormat', { n: winTarget })}
            </h2>
            <div className="mt-3">
              <button onClick={handleCreate} className="btn-p" disabled={cooldown > 0}>{t('multi.createRoom')}</button>
              {cooldown > 0 && (
                <p className="formmsg warn">
                  ⏳ {t('multi.cooldownMsg', { seconds: cooldown })}
                </p>
              )}
            </div>
            <div className="div-top">
              <input value={roomCode} onChange={e => setRoomCode(e.target.value.replace(/\D/g,''))} placeholder={t('multi.roomCodePlaceholder')} className="search-input text-center mb-2" maxLength={4} inputMode="numeric" />
              <button onClick={handleJoin} className="btn-p">{t('multi.joinRoom')}</button>
            </div>
            {error && <p className="formmsg err">{error}</p>}
          </div>
        )}

        {stage === 'custom' && (
          <CustomRoomForm room={custom} onChange={setCustom} onCreate={handleCreateCustom}
            onBack={() => { setStage('menu'); setError(''); }} connecting={!!connecting} error={error} />
        )}

        {/* ===== Waiting ===== */}
        {stage === 'waiting' && (
          <div className="card text-center w-full max-w-[440px]">
            {expiry <= 0 ? (
              <>
                <p className="alert alert-dan mb-4">{t('multi.roomExpired')}</p>
                <button onClick={resetToMenu} className="btn-p">{t('multi.back')}</button>
              </>
            ) : (
              <>
                <p>⏳ {t('multi.waitingOpponent')}</p>
                <p className="code-big">{roomCode}</p>
                <p className="sec-note">{t('multi.shareRoom', { bo: bestOf })}</p>
                <p className="sec-note">
                  {t('multi.roomExpireIn', { seconds: expiry })}
                </p>
                <button
                  onClick={disband}
                  className="btn-o btn-dan mt-5"
                >
                  {t('multi.disbandRoom')}
                </button>
              </>
            )}
          </div>
        )}

        {/* ===== Matchmaking ===== */}
        {stage === 'matchmaking' && (
          <div className="card text-center w-full max-w-[440px]">
            <div className="emoji-lg animate-[neon-pulse_1.5s_infinite]">⚡</div>
            <h2 className="scr-ttl mb-2">
              {t('multi.searching')}
            </h2>
            <p className="sec-note mb-2">
              {t('multi.matchDifficultyAndBo', { difficulty: t(DIFF_KEY_MAP[matchDifficulty] || 'multi.difficultyHard'), bo: bestOf })}
            </p>
            {queuePosition > 0 && (
              <p className="sec-note mb-4">
                {t('multi.queuePosition', { position: queuePosition })}
              </p>
            )}
            <button onClick={handleLeaveQueue} className="btn-o">{t('multi.cancelMatch')}</button>
          </div>
        )}

        {/* ===== Playing ===== */}
        {stage === 'playing' && (
          <div className="w-full">
            <div className="hud mb-3">
              <span className="lb2">{playerName} <span className="n">{myWins}</span></span>
              <span className={timeLeft <= 30 ? 'n low' : 'n'}>
                {String(Math.floor(timeLeft/60)).padStart(2,'0')}:{String(timeLeft%60).padStart(2,'0')}
              </span>
              <span className="lb2 sp">{oppName} <span className="n">{oppWins}</span></span>
            </div>
            {oppDisconnected && (
              <div className="formmsg warn justify-center">
                ⚠ {t('multi.oppDisconnected', { name: oppName })}
              </div>
            )}
            <div className="flex justify-center gap-2 mb-3 flex-wrap">
              <GameSearch onGuess={handleGuess} disabled={inputDisabled} guessedIds={guessedIds} remainingGuesses={store.remainingGuesses} />
              {!inputDisabled && <button onClick={handleSurrender} className="btn-o btn-dan">{t('multi.surrender')}</button>}
              {iSurrendered && <span className="bdg bdg-warn self-center">{t('multi.youSurrendered')}</span>}
              {oppSurrendered && <span className="bdg bdg-warn self-center">{t('multi.oppSurrendered')}</span>}
            </div>
            <Boards guesses={store.guesses} target={store.target} hideRarity={difficulty === 'hard'} displayAttributes={displayAttributes} oppName={oppName}
              oppGuessCount={oppGuessCount} oppGrid={oppGrid} />
          </div>
        )}

        {stage === 'roundEnd' && roundEndData && <RoundResult round={roundEndData} playerId={playerId} />}
        {stage === 'matchEnd' && (
          <MatchResult won={matchWon} message={endMsg} ready={rematchReady}
            onRematch={handleRematch} onCancel={handleCancelRematch} onExit={resetToMenu} />
        )}

        {/* ===== Surrender Confirm Dialog ===== */}
        {showSurrenderConfirm && (
          <div className="modal-mask">
            <div className="dlg dan text-center">
              <p className="dt justify-center">{t('multi.confirmSurrenderTitle')}</p>
              <p className="db">{t('multi.confirmSurrenderDesc')}</p>
              <div className="df justify-center">
                <button onClick={()=>setShowSurrenderConfirm(false)} className="btn-o">{t('multi.cancel')}</button>
                <button onClick={confirmSurrender} className="btn-bandan">{t('multi.confirmSurrender')}</button>
              </div>
            </div>
          </div>
        )}

        {/* ===== Connecting Dialog ===== */}
        {connecting && (
          <div className="modal-mask">
            <div className="dlg mc text-center">
              <div className="emoji-lg sm animate-[neon-pulse_1.5s_infinite]">{connecting==='create'?'🏠':connecting==='quickmatch'?'⚡':'🚪'}</div>
              <p className="dt justify-center">{connecting==='create' ? t('multi.creating') : connecting==='quickmatch' ? t('multi.searchingOpp') : t('multi.joining')}</p>
              <p className="db">{connecting==='quickmatch' ? t('multi.connectingTimeout60') : t('multi.connectingTimeout30')}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
