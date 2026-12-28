import { useI18n } from '@/lib/i18n';
import { ROUND_TIME, ROUND_TIME_PRESETS as ROUND_TIME_OPTIONS, ALL_ATTR_KEYS, ATTR_LABEL_KEYS } from '@/lib/party-constants';

export type CustomRoom = {
  difficulty: string;
  bestOf: number;
  attributes: string[];
  maxGuesses: number;
  roundTime: number;
};

export const defaultRoom: CustomRoom = {
  difficulty: 'hard', bestOf: 5, attributes: ['class', 'faction', 'rarity'],
  maxGuesses: 8, roundTime: ROUND_TIME,
};

interface Props {
  room: CustomRoom;
  onChange: (room: CustomRoom) => void;
  onCreate: () => void;
  onBack: () => void;
  connecting: boolean;
  error: string;
}

export function CustomRoomForm({ room, onChange, onCreate, onBack, connecting, error }: Props) {
  const { t } = useI18n();
  function update(patch: Partial<CustomRoom>) {
    onChange({ ...room, ...patch });
  }

  return (
    <div className="card text-center w-full max-w-[460px]">
      <button onClick={onBack} className="btn-o mb-3">
        ← {t('multi.back')}
      </button>
      <h2 className="scr-ttl mb-1">🎨 {t('multi.custom.title')}</h2>
      <p className="sec-note mb-3.5">{t('multi.custom.desc')}</p>

      <div className="multi-select-row">
        <label className="multi-select-wrapper">
          <span className="multi-select-label">{t('multi.difficultyLabel')}</span>
          <select value={room.difficulty} onChange={e => update({ difficulty: e.target.value })} className="multi-select">
            <option value="easy">{t('multi.difficultyEasy')}</option>
            <option value="medium">{t('multi.difficultyMedium')}</option>
            <option value="hard">{t('multi.difficultyHard')}</option>
          </select>
        </label>
        <label className="multi-select-wrapper">
          <span className="multi-select-label">{t('multi.formatLabel')}</span>
          <select value={room.bestOf} onChange={e => update({ bestOf: Number(e.target.value) })} className="multi-select">
            {[1, 2, 3, 4, 5, 6, 7].map(n => <option key={n} value={n}>BO{n}</option>)}
          </select>
        </label>
        <label className="multi-select-wrapper">
          <span className="multi-select-label">{t('multi.custom.maxGuesses')}</span>
          <select value={room.maxGuesses} onChange={e => update({ maxGuesses: Number(e.target.value) })} className="multi-select">
            {Array.from({ length: 15 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <label className="multi-select-wrapper">
          <span className="multi-select-label">{t('multi.custom.roundTime')}</span>
          <select value={room.roundTime} onChange={e => update({ roundTime: Number(e.target.value) })} className="multi-select">
            {ROUND_TIME_OPTIONS.map(ms => <option key={ms} value={ms}>{Math.round(ms / 1000)}s</option>)}
          </select>
        </label>
      </div>

      <div className="mt-3.5 text-left">
        <p className="cfg-lb">
          {t('multi.custom.attributes')} <span className="cfg-hint">({room.attributes.length}/{ALL_ATTR_KEYS.length})</span>
        </p>
        <div className="flex flex-wrap gap-2">
          {ALL_ATTR_KEYS.map(a => {
            const on = room.attributes.includes(a);
            return (
              <button
                key={a}
                onClick={() => update({ attributes: on ? room.attributes.filter(x => x !== a) : [...room.attributes, a] })}
                className={on ? 'tchip on' : 'tchip off'}
              >
                {t(ATTR_LABEL_KEYS[a])}
              </button>
            );
          })}
        </div>
      </div>

      <button
        onClick={onCreate}
        disabled={connecting || room.attributes.length < 3}
        className="btn-p w-full mt-4"
      >
        {connecting ? t('multi.connecting') : t('multi.createRoom')}
      </button>
      {error && <p className="formmsg err">{error}</p>}
    </div>
  );
}
