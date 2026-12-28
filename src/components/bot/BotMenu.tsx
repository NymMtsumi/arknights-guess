import { useRouter } from 'next/navigation';
import { ModeArt } from '@/components/ModeArt';
import { useI18n } from '@/lib/i18n';
import type { BotTier } from '@/lib/bot-engine';

const TIER_LABEL_KEY: Record<BotTier, string> = {
  easy: 'bot.tierEasy',
  medium: 'bot.tierMedium',
  hard: 'bot.tierHard',
  nightmare: 'bot.tierNightmare',
};
const TIER_ORDER: readonly BotTier[] = ['easy', 'medium', 'hard', 'nightmare'];

interface Props {
  tier: BotTier;
  setTier: (tier: BotTier) => void;
  startMatch: () => void;
}

export function BotMenu({ tier, setTier, startMatch }: Props) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <div className="card text-center w-full max-w-[450px]">
      <button onClick={() => router.push('/multiplayer')} className="btn-o mb-3">
        ← {t('multi.back')}
      </button>
      <ModeArt src="/icons/menu-multi.png" />
      <h1 className="scr-ttl mb-3.5">🤖 {t('bot.title')}</h1>

      <div className="sec-note mb-2">{t('bot.tierLabel')}</div>
      <div className="flex justify-center gap-2 mb-2 flex-wrap">
        {TIER_ORDER.map(k => (
          <button
            key={k}
            data-testid={`bot-tier-${k}`}
            onClick={() => setTier(k)}
            className={tier === k ? 'tchip on' : 'tchip off'}
          >
            {t(TIER_LABEL_KEY[k])}
          </button>
        ))}
      </div>
      <button onClick={startMatch} data-testid="bot-start" className="btn-p w-full">🤖 {t('bot.start')}</button>
    </div>
  );
}
