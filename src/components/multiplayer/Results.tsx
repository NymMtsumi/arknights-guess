import { ModeArt } from '@/components/ModeArt';
import { RewardNotice } from '@/components/achievements/RewardNotice';
import { useI18n } from '@/lib/i18n';
import { drawArtIndex } from '@/lib/round-art';

export interface RoundEndPayload {
  winner: string | null;
  targetName: string;
  score: string;
  matchOver?: boolean;
}

export function RoundResult({ round, playerId }: { round: RoundEndPayload; playerId?: string }) {
  const { t } = useI18n();
  return (
    <div className="card text-center w-full max-w-[400px] mt-4">
      <ModeArt src={
        !round.winner ? `/icons/draw-${drawArtIndex(round)}.png`
          : round.winner === playerId ? '/icons/right.png'
            : '/icons/error.png'
      } />
      <div className="emoji-lg sm">
        {round.winner ? (round.winner === playerId ? t('multi.youWinRound') : t('multi.oppWinRound')) : t('multi.roundDraw')}
      </div>
      <p className="sec-note">{t('multi.answerWithScore', { name: round.targetName, score: round.score })}</p>
      {round.matchOver
        ? <div className="mt-3"><p className="sec-note">{t('multi.matchOver', { score: round.score })}</p></div>
        : <p className="sec-note">{t('multi.waitingServer')}</p>
      }
    </div>
  );
}

interface MatchProps {
  won: boolean;
  message: string;
  ready: boolean;
  onRematch: () => void;
  onCancel: () => void;
  onExit: () => void;
}

export function MatchResult({ won, message, ready, onRematch, onCancel, onExit }: MatchProps) {
  const { t } = useI18n();
  return (
    <div className="card text-center w-full max-w-[400px] mt-4">
      <ModeArt src={won ? '/icons/happy.png' : '/icons/error.png'} />
      <h2 className="scr-ttl whitespace-pre-line">{message}</h2>
      <RewardNotice mode="multi" />
      <div className="bar-actions justify-center">
        <button onClick={onRematch} disabled={ready} className="btn-p">
          {ready ? '⏳ ' + t('multi.waitingOpp') : '🔄 ' + t('multi.playAgain')}
        </button>
        {ready && (
          <button onClick={onCancel} className="btn-o">{t('multi.cancelReady')}</button>
        )}
        <button onClick={onExit} className="btn-o">{t('multi.exit')}</button>
      </div>
    </div>
  );
}
