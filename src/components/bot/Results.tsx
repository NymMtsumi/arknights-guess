import { ModeArt } from '@/components/ModeArt';
import { RewardNotice } from '@/components/achievements/RewardNotice';
import { useI18n } from '@/lib/i18n';
import { drawArtIndex } from '@/lib/round-art';

export interface RoundWin {
  winner: 'me' | 'bot' | null;
  targetName: string;
  score: string;
}

// 玩家主动开始下一局，停在结算卡期间不计时。
export function BotRoundResult({ roundWin, newRound }: { roundWin: RoundWin; newRound: () => void }) {
  const { t } = useI18n();
  return (
    <div data-testid="bot-round-end" className="card text-center w-full max-w-[400px] mt-4">
      <ModeArt src={
        roundWin.winner === 'me' ? '/icons/right.png'
          : roundWin.winner === 'bot' ? '/icons/error.png'
            : `/icons/draw-${drawArtIndex(roundWin)}.png`
      } />
      <div className="emoji-lg sm" data-testid="bot-round-result">
        {roundWin.winner === 'me' ? t('multi.youWinRound')
          : roundWin.winner === 'bot' ? t('multi.oppWinRound')
            : t('multi.roundDraw')}
      </div>
      <p className="sec-note" data-testid="bot-answer">{t('multi.answerWithScore', { name: roundWin.targetName, score: roundWin.score })}</p>
      <p className="sec-note mt-3">{t('bot.nextRoundHint')}</p>
      <button
        type="button"
        onClick={newRound}
        data-testid="bot-next-round"
        className="btn-p w-full mt-3"
      >
        ▶ {t('bot.nextRound')}
      </button>
    </div>
  );
}

interface MatchProps {
  won: boolean;
  roundWin: RoundWin | null;
  myWins: number;
  botWins: number;
  startMatch: () => void;
  backToMenu: () => void;
}

export function BotMatchResult({ won, roundWin, myWins, botWins, startMatch, backToMenu }: MatchProps) {
  const { t } = useI18n();
  return (
    <div className="card text-center w-full max-w-[400px] mt-4" data-testid="bot-match-end">
      <ModeArt src={won ? '/icons/happy.png' : '/icons/error.png'} />
      <h2 className="scr-ttl mb-2" data-testid="bot-match-result">{won ? t('bot.matchWin') : t('bot.matchLose')}</h2>
      <RewardNotice mode="bot" />
      {roundWin && (
        <p className="sec-note" data-testid="bot-final-answer">
          {t('multi.answerWithScore', { name: roundWin.targetName, score: roundWin.score })}
        </p>
      )}
      <p className="sec-note mb-4" data-testid="bot-match-score">{t('bot.matchScore', { mine: myWins, theirs: botWins })}</p>
      <div className="bar-actions justify-center">
        <button onClick={startMatch} data-testid="bot-restart" className="btn-p">🔄 {t('multi.playAgain')}</button>
        <button onClick={backToMenu} data-testid="bot-exit" className="btn-o">{t('multi.exit')}</button>
      </div>
    </div>
  );
}
