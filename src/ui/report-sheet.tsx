import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useSafety } from '@/store/safety';
import type { Category } from '@/core/safety/labels';
import { t, type I18nKey } from '@/lib/i18n';
import { toast } from '@/ui/toast';
import { Icon } from '@/ui/icons';
import { useBackLayer } from '@/lib/back';

const CHOICES: { id: Category; key: I18nKey; emoji: string }[] = [
  { id: 'csam', key: 'report.csam', emoji: '🛑' },
  { id: 'gore', key: 'report.gore', emoji: '🩸' },
  { id: 'illegal', key: 'report.illegal', emoji: '⚖️' },
  { id: 'nudity', key: 'report.nudity', emoji: '🔞' },
  { id: 'spam', key: 'report.spam', emoji: '📢' },
  { id: 'harass', key: 'report.harass', emoji: '💢' },
];

/**
 * Signaler une personne (et éventuellement une publication).
 * `privateMsg` : on vient d’une conversation privée → le message n’est jamais publié.
 */
export function ReportSheet({
  pubkey,
  name,
  eventId,
  privateMsg = false,
  onClose,
  onDone,
}: {
  pubkey: string;
  name: string;
  eventId?: string;
  privateMsg?: boolean;
  onClose: () => void;
  onDone?: (blocked: boolean) => void;
}) {
  const report = useSafety((s) => s.report);
  const [pick, setPick] = useState<Category | null>(null);
  const [publish, setPublish] = useState(true);
  const [busy, setBusy] = useState(false);
  useBackLayer(true, onClose);
  const postOnly = pick === 'nudity' && Boolean(eventId) && !privateMsg;

  async function send() {
    if (!pick) return;
    setBusy(true);
    try {
      await report({ pubkey, eventId, category: pick, publish, privateMsg });
      toast(postOnly ? t('report.done.post') : t('report.done', { name }));
      onDone?.(!postOnly);
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <div className="report-layer" onClick={onClose}>
      <div className="report-card" role="dialog" aria-modal="true" aria-label={t('report.title', { name })} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <Icon name="flag" className="h-5 w-5 text-ember" />
          <h2 className="min-w-0 flex-1 truncate text-[17px] font-bold">{t('report.title', { name })}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('chat.cancel')}>
            <Icon name="close" className="h-5 w-5" />
          </button>
        </div>
        <p className="mt-2 text-[13px] font-bold text-mute">{t('report.why')}</p>
        <div className="report-choices" role="radiogroup">
          {CHOICES.map((c) => (
            <button key={c.id} type="button" role="radio" aria-checked={pick === c.id} className={pick === c.id ? 'on' : ''} onClick={() => setPick(c.id)}>
              <span aria-hidden>{c.emoji}</span>
              {t(c.key)}
            </button>
          ))}
        </div>
        {pick === 'csam' ? (
          <div className="report-warn">
            <p>{t('report.csam.warn')}</p>
            <p className="mt-1 flex flex-wrap gap-x-3">
              <a href="https://www.internet-signalement.gouv.fr" target="_blank" rel="noreferrer">PHAROS (France)</a>
              <a href="https://www.inhope.org" target="_blank" rel="noreferrer">INHOPE</a>
            </p>
          </div>
        ) : null}
        <label className="report-publish">
          <input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} />
          <span>
            {t('report.publish')}
            {privateMsg ? <span className="block text-[12px] text-mute">{t('report.publish.dm')}</span> : null}
          </span>
        </label>
        <button type="button" className="btn btn-danger mt-3 w-full" disabled={!pick || busy} onClick={() => void send()}>
          {postOnly ? t('report.send.post') : t('report.send')}
        </button>
      </div>
    </div>,
    document.body,
  );
}
