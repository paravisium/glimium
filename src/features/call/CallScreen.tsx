/**
 * Écran d'appel plein écran : sonnerie entrante, « ça sonne », appel vocal et visio.
 * Toujours monté au-dessus de l'appli ; invisible quand aucun appel n'est en cours.
 */
import { useEffect, useRef, useState } from 'react';
import { useCall } from '@/store/call';
import { useApp } from '@/store/app';
import { useChat } from '@/store/chat';
import { displayName } from '@/lib/display';
import { Avatar } from '@/ui/avatar';
import { Icon } from '@/ui/icons';
import { t } from '@/lib/i18n';

function Video({ stream, muted, className }: { stream: MediaStream | null; muted?: boolean; className: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (v.srcObject !== stream) v.srcObject = stream;
    if (stream) void v.play().catch(() => undefined);
  }, [stream]);
  return <video ref={ref} className={className} autoPlay playsInline muted={muted} />;
}

/** Son distant pour les appels vocaux (pas d'élément vidéo affiché). */
function RemoteAudio({ stream }: { stream: MediaStream | null }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const a = ref.current;
    if (!a) return;
    if (a.srcObject !== stream) a.srcObject = stream;
    if (stream) void a.play().catch(() => undefined);
  }, [stream]);
  return <audio ref={ref} autoPlay />;
}

function Timer({ since }: { since: number | null }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, []);
  if (!since) return null;
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
  return <span className="call-timer">{h ? `${h}:` : ''}{mm}:{String(s % 60).padStart(2, '0')}</span>;
}

function Ctl({ icon, label, on, danger, big, onClick }: { icon: Parameters<typeof Icon>[0]['name']; label: string; on?: boolean; danger?: boolean; big?: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={`call-ctl ${on ? 'on' : ''} ${danger ? 'danger' : ''} ${big ? 'big' : ''}`} aria-label={label} aria-pressed={on}>
      <Icon name={icon} className={big ? 'h-7 w-7' : 'h-6 w-6'} />
      <span className="call-ctl-label">{label}</span>
    </button>
  );
}

export function CallScreen() {
  const c = useCall();
  const profiles = useApp((s) => s.profiles);
  const [small, setSmall] = useState(false);

  useEffect(() => {
    if (c.phase === 'idle') setSmall(false);
  }, [c.phase]);

  if (c.phase === 'idle' || !c.peer) return null;
  const peer = c.peer;
  const name = displayName(profiles[peer], peer);
  const picture = profiles[peer]?.picture;
  const video = c.media === 'video';
  const hasRemoteVideo = video && !!c.remote?.getVideoTracks().some((tr) => tr.readyState === 'live');
  const live = c.phase === 'active';

  // Bulle réduite : on peut continuer à écrire pendant l'appel.
  if (small && (live || c.phase === 'connecting' || c.phase === 'outgoing')) {
    return (
      <div className="call-pip" role="status">
        <RemoteAudio stream={video ? null : c.remote} />
        {hasRemoteVideo ? <Video stream={c.remote} className="call-pip-video" /> : <Avatar pubkey={peer} picture={picture} name={name} size={44} />}
        <button type="button" className="call-pip-open" onClick={() => setSmall(false)}>
          <span className="block truncate font-bold">{name}</span>
          {live ? <Timer since={c.startedAt} /> : <span className="call-timer">{t('call.calling')}</span>}
        </button>
        <button type="button" className="call-ctl danger mini" onClick={c.hangup} aria-label={t('call.hangup')}>
          <Icon name="phone" className="h-5 w-5 rotate-[135deg]" />
        </button>
      </div>
    );
  }

  const status =
    c.phase === 'incoming'
      ? t(video ? 'call.incoming.video' : 'call.incoming.audio')
      : c.phase === 'outgoing'
        ? t('call.calling')
        : c.phase === 'connecting'
          ? t('call.connecting')
          : c.phase === 'ended'
            ? c.endText || t('call.ended')
            : null;

  return (
    <div className={`call-screen ${hasRemoteVideo ? 'has-video' : ''} phase-${c.phase}`} role="dialog" aria-modal="true" aria-label={status || name}>
      <div className="call-backdrop" aria-hidden>
        {picture ? <img src={picture} alt="" /> : null}
      </div>
      {hasRemoteVideo ? <Video stream={c.remote} className="call-remote" /> : <RemoteAudio stream={c.remote} />}

      <div className="call-top">
        {live || c.phase === 'connecting' || c.phase === 'outgoing' ? (
          <button type="button" className="icon-btn call-shrink" onClick={() => setSmall(true)} aria-label="Réduire">
            <Icon name="back" className="h-5 w-5 -rotate-90" />
          </button>
        ) : (
          <span />
        )}
        <span className="call-badge">
          🔒 {t('call.e2e')}
          {live ? ` · ${c.path === 'relay' ? t('call.relayed') : c.path === 'ipv6' ? t('call.ipv6') : t('call.direct')}` : ''}
        </span>
        <span />
      </div>

      {!hasRemoteVideo ? (
        <div className="call-who">
          <div className={`call-avatar ${c.phase === 'incoming' || c.phase === 'outgoing' ? 'ringing' : ''}`}>
            <span className="call-wave" />
            <span className="call-wave w2" />
            <Avatar pubkey={peer} picture={picture} name={name} size={128} />
          </div>
          <h2 className="call-name">{name}</h2>
          <p className="call-status">{live ? <Timer since={c.startedAt} /> : status}</p>
          {c.unreachable ? <p className="call-hint">{t('call.unreachable.hint')}</p> : null}
        </div>
      ) : (
        <div className="call-who over-video">
          <h2 className="call-name">{name}</h2>
          <p className="call-status">{live ? <Timer since={c.startedAt} /> : status}</p>
        </div>
      )}

      {video && c.local && c.phase !== 'incoming' && c.phase !== 'ended' ? (
        <Video stream={c.local} muted className={`call-local ${c.facing === 'user' ? 'mirror' : ''} ${c.camOff ? 'off' : ''}`} />
      ) : null}

      <div className="call-controls">
        {c.phase === 'incoming' ? (
          <>
            <Ctl icon="phone" label={t('call.decline')} danger big onClick={c.decline} />
            {video ? <Ctl icon="video-off" label={t('call.acceptAudio')} onClick={() => void c.accept(false)} /> : null}
            <Ctl icon={video ? 'video' : 'phone'} label={t('call.accept')} big onClick={() => void c.accept(video)} />
          </>
        ) : c.phase === 'ended' ? (
          c.unreachable ? (
            <>
              <Ctl icon="back" label={t('call.close')} onClick={c.dismiss} />
              <Ctl
                icon="mic"
                label={t('call.voice')}
                big
                onClick={() => {
                  c.dismiss();
                  useChat.setState({ voiceFor: peer });
                  useApp.setState({ tab: 'messages', dmPeer: peer });
                }}
              />
            </>
          ) : null
        ) : (
          <>
            <Ctl icon="mic-off" label={t('call.mute')} on={c.muted} onClick={c.toggleMute} />
            {video ? <Ctl icon="video-off" label={t('call.cam')} on={c.camOff} onClick={c.toggleCam} /> : null}
            {video ? <Ctl icon="flip" label={t('call.flip')} onClick={() => void c.flipCam()} /> : null}
            <Ctl icon="phone" label={t('call.hangup')} danger big onClick={c.hangup} />
          </>
        )}
      </div>
    </div>
  );
}
