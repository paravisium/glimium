/**
 * Mode discret hors de Glimium : cacher un secret dans un texte banal à coller n'importe où
 * (SMS, e-mail, autre messagerie), ou révéler un texte reçu ailleurs.
 */
import { useMemo, useState } from 'react';
import { t, lang } from '@/lib/i18n';
import { toast } from '@/ui/toast';
import { hideMessage, revealMessage, estimateSentences, conversationKey, type CoverLang, type CoverStyle, type DiscretKey } from '@/core/crypto/discret';
import { getSecretKey } from '@/core/crypto/vault';
import { useChat } from '@/store/chat';
import { useApp } from '@/store/app';
import { displayName } from '@/lib/display';

export function DiscretTool() {
  const [key, setKey] = useState('');
  // Sélectionner l'objet puis en tirer la liste : un nouveau tableau à chaque lecture ferait boucler React.
  const threads = useChat((s) => s.threads);
  const peers = useMemo(() => Object.keys(threads), [threads]);
  const profiles = useApp((s) => s.profiles);
  const [withPeer, setWithPeer] = useState<string>(''); // '' = phrase secrète

  /** Clé utilisée : celle de la conversation avec le contact choisi, sinon la phrase secrète. */
  function currentKey(): DiscretKey | null {
    if (withPeer) {
      try {
        return conversationKey(getSecretKey(), withPeer);
      } catch {
        return null;
      }
    }
    return key.trim() ? key : null;
  }
  const ready = withPeer ? true : !!key.trim();
  const [secret, setSecret] = useState('');
  const [cover, setCover] = useState('');
  const [incoming, setIncoming] = useState('');
  const [found, setFound] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  async function hide() {
    if (!withPeer && key.trim().length < 6) return toast(t('discret.keyShort'));
    const k = currentKey();
    if (!k) return toast(t('discret.noDefault'));
    setBusy(true);
    try {
      // Même règle que dans les conversations : court → discussion, long → extrait de roman.
      const L: CoverLang = lang === 'fr' ? 'fr' : 'en';
      const style: CoverStyle = estimateSentences(secret.trim(), L, 'chat') <= 6 ? 'chat' : 'roman';
      setCover(await hideMessage(secret.trim(), k, L, style));
    } catch (e) {
      toast(e instanceof Error && e.message === 'discret:too-long' ? t('discret.tooLong') : t('discret.failed'));
    } finally {
      setBusy(false);
    }
  }

  async function reveal() {
    setBusy(true);
    try {
      const k = currentKey();
      setFound(k ? await revealMessage(incoming, k) : null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <span className="panel-icon" aria-hidden>
          🕵️
        </span>
        <h2>{t('discret.tool.title')}</h2>
      </div>
      <p className="lead mt-1">{t('discret.tool.lead')}</p>

      <label className="mt-3 block text-[13px] font-semibold" htmlFor="discret-with">
        {t('discret.tool.with')}
      </label>
      <select id="discret-with" className="field mt-1 w-full" value={withPeer} onChange={(e) => setWithPeer(e.target.value)}>
        <option value="">{t('discret.tool.withKey')}</option>
        {peers.map((p) => (
          <option key={p} value={p}>
            {displayName(profiles[p], p)}
          </option>
        ))}
      </select>
      {withPeer ? (
        <p className="mt-1 text-[12px] text-mute">{t('discret.tool.withPeer')}</p>
      ) : (
        <input className="field mt-2 w-full" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={t('discret.key')} autoComplete="off" aria-label={t('discret.key')} />
      )}

      <h3 className="mt-4 text-[14px] font-bold">{t('discret.tool.hide')}</h3>
      <textarea className="field mt-1 w-full" rows={2} maxLength={280} value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={t('discret.placeholder')} />
      <button type="button" className="btn btn-light btn-sm mt-2" disabled={busy || !secret.trim() || !ready} onClick={() => void hide()}>
        {t('discret.tool.hideBtn')}
      </button>
      {cover ? (
        <div className="discret-out mt-2">
          <p className="whitespace-pre-wrap">{cover}</p>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void navigator.clipboard.writeText(cover).then(() => toast(t('discret.tool.copied')))}
          >
            {t('discret.tool.copy')}
          </button>
        </div>
      ) : null}

      <h3 className="mt-4 text-[14px] font-bold">{t('discret.tool.reveal')}</h3>
      <textarea className="field mt-1 w-full" rows={5} value={incoming} onChange={(e) => { setIncoming(e.target.value); setFound(undefined); }} placeholder={t('discret.tool.paste')} />
      <button type="button" className="btn btn-light btn-sm mt-2" disabled={busy || !incoming.trim() || !ready} onClick={() => void reveal()}>
        {t('discret.tool.revealBtn')}
      </button>
      {found !== undefined ? (
        found === null ? (
          <p className="mt-2 text-[13px] text-mute">{t('discret.tool.none')}</p>
        ) : (
          <div className="discret-reveal theirs mt-2">
            <span className="discret-tag">🔓</span>
            <span className="discret-secret">{found}</span>
          </div>
        )
      ) : null}
    </section>
  );
}
