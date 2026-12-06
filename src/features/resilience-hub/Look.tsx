import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from '@/ui/icons';
import { toast } from '@/ui/toast';
import { t, LANGS, lang as activeLang, getLangPref, setLangPref } from '@/lib/i18n';
import {
  ACCENTS,
  STYLES,
  accentVars,
  getAccent,
  getStyle,
  getThemePref,
  resolveTheme,
  setAccent,
  setStyle,
  setThemePref,
  type StyleId,
  type ThemePref,
} from '@/lib/theme';
import { setSoundsOn, soundsOn, play } from '@/lib/sfx';
import { hasBackgroundInbox, openBatterySettings } from '@/lib/inbox-native';
import { useApp } from '@/store/app';
import { useStatus } from '@/store/status';
import { useChat } from '@/store/chat';
import { displayName } from '@/lib/display';
import { useSafety, type NsfwMode } from '@/store/safety';
import { getCustomServers, getMediaMode, setCustomServers, setMediaMode, type MediaMode } from '@/lib/media-prefs';
import { validServer } from '@/core/chat/blossom';
import { ghostPlatform, ghostStatus, installOrbot, onOrbotStatus, restartApp, setGhost, startOrbot, type GhostInfo } from '@/lib/ghost';
import type { Category } from '@/core/safety/labels';
import { nip19 } from 'nostr-tools';
import { getTurnPrefs, setTurnPrefs, testTurn, type TurnPrefs } from '@/core/call/ice';
import { peekSecretKey } from '@/core/crypto/vault';
import { relayCount } from '@/core/call/peer-relays';
import { relayHostAvailable, relayHostStatus, revokeRelayHost, setRelayHost, shareRelayIfNeeded, sharedCount, type RelayHostStatus } from '@/lib/relay-host';
import { ghostOn } from '@/lib/ghost';

function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  const i = Math.max(0, options.findIndex((o) => o.id === value));
  return (
    <div className="segmented" role="group" aria-label={label} style={{ ['--i' as string]: i, ['--n' as string]: options.length }}>
      <span className="seg-thumb" aria-hidden />
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Liste ou grille de choix (réglages). */
function PrefGroup({
  title,
  label,
  layout = 'list',
  children,
}: {
  title?: string;
  label?: string;
  layout?: 'list' | 'grid';
  children: ReactNode;
}) {
  return (
    <div className="pref-group">
      {title ? <p className="pref-group-title">{title}</p> : null}
      <div className={layout === 'grid' ? 'pref-grid' : 'pref-list'} role={label ? 'radiogroup' : undefined} aria-label={label}>
        {children}
      </div>
    </div>
  );
}

function PrefOption({
  label,
  selected,
  onSelect,
  swatch,
  trailing,
}: {
  label: string;
  selected: boolean;
  onSelect: () => void;
  swatch?: string | { gradient: string };
  trailing?: ReactNode;
}) {
  const bg = typeof swatch === 'string' ? swatch : swatch?.gradient;
  return (
    <button type="button" className="pref-row" role="radio" aria-checked={selected} aria-pressed={selected} onClick={onSelect}>
      {bg ? <span className="pref-swatch" style={{ background: bg }} aria-hidden /> : null}
      <span className="pref-row-label">{label}</span>
      {trailing}
      {selected ? <Icon name="check" className="pref-check h-[18px] w-[18px]" /> : <span className="pref-check-slot" aria-hidden />}
    </button>
  );
}

function PrefSwitch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      className="pref-switch"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
    >
      <span className="pref-switch-knob" aria-hidden />
    </button>
  );
}

/** Couleurs d’aperçu de chaque style (fond, bulle reçue). */
const PREVIEW: Record<StyleId, { dark: [string, string]; light: [string, string] }> = {
  lueur: { dark: ['linear-gradient(160deg,#0f3a40,#0b1016 70%)', '#131b24'], light: ['linear-gradient(160deg,#d7f5f0,#f4f7f9 70%)', '#ffffff'] },
  aero: { dark: ['linear-gradient(180deg,#0f3050,#0a1a2b)', '#10263d'], light: ['linear-gradient(180deg,#a9dcff,#f4faff)', '#ffffff'] },
  sobre: { dark: ['#111214', '#1a1b1e'], light: ['#ffffff', '#f3f4f6'] },
  catacombe: { dark: ['radial-gradient(120% 80% at 50% 0%,#2a2d36,#1a1c22 70%)', '#23262e'], light: ['#f5f1e8', '#fffdf8'] },
};

function StylePicker() {
  const [style, setS] = useState<StyleId>(getStyle());
  const [accent, setA] = useState<string | null>(getAccent());
  const theme = resolveTheme();
  const pickStyle = (id: StyleId) => {
    setS(id);
    setStyle(id);
  };
  const pickAccent = (hex: string | null) => {
    setA(hex);
    setAccent(hex);
  };
  const custom = accent && !ACCENTS.some((a) => a.hex === accent) ? accent : null;
  return (
    <>
      <p className="mt-4 font-bold">{t('settings.style')}</p>
      <p className="mt-1 text-[13px] text-mute">{t('settings.style.hint')}</p>
      <div className="style-grid" role="radiogroup" aria-label={t('settings.style')}>
        {STYLES.map((st) => {
          const v = accentVars(accent ?? st.accent, theme, st.id);
          const [bg, them] = PREVIEW[st.id][theme];
          const me = st.id === 'catacombe' || st.id === 'sobre' ? v['--color-brass'] : `linear-gradient(135deg, ${v['--color-brass-light']}, ${v['--accent-2']})`;
          return (
            <button key={st.id} type="button" role="radio" aria-pressed={style === st.id} aria-checked={style === st.id} className="style-card" onClick={() => pickStyle(st.id)}>
              <span className="sc-screen" style={{ background: bg }} aria-hidden>
                <span className="sc-b them" style={{ background: them }} />
                <span className="sc-b me" style={{ background: me }} />
                <span className="sc-b them" style={{ background: them, width: '40%' }} />
              </span>
              <span className="sc-name">
                {t(`style.${st.id}` as Parameters<typeof t>[0])}
                <span className="sc-sub">{t(`style.${st.id}.sub` as Parameters<typeof t>[0])}</span>
              </span>
            </button>
          );
        })}
      </div>
      <PrefGroup title={t('settings.accent')} label={t('settings.accent')} layout="grid">
        <PrefOption
          label={t('settings.accent.auto')}
          selected={!accent}
          onSelect={() => pickAccent(null)}
          swatch={{ gradient: `linear-gradient(135deg, ${STYLES.find((x) => x.id === style)!.accent} 50%, var(--color-panel) 50%)` }}
        />
        {ACCENTS.map((a) => (
          <PrefOption
            key={a.id}
            label={t(`accent.${a.id}` as Parameters<typeof t>[0])}
            selected={accent === a.hex}
            onSelect={() => pickAccent(a.hex)}
            swatch={a.hex}
          />
        ))}
        <label className={`pref-row pref-row-custom ${custom ? 'is-on' : ''}`}>
          <span className="pref-swatch pref-swatch-custom" style={custom ? { background: custom } : undefined} aria-hidden />
          <span className="pref-row-label">{t('settings.accent.custom')}</span>
          <input
            type="color"
            className="pref-color-input"
            aria-label={t('settings.accent.custom')}
            value={custom ?? '#a78bfa'}
            onChange={(e) => pickAccent(e.target.value)}
          />
          {custom ? <Icon name="check" className="pref-check h-[16px] w-[16px]" /> : <span className="pref-check-slot" aria-hidden />}
        </label>
      </PrefGroup>
    </>
  );
}

export function LookPanel() {
  const [theme, setTheme] = useState<ThemePref>(getThemePref());
  const [sounds, setSounds] = useState(soundsOn());
  const [langOpen, setLangOpen] = useState(false);
  const langPref = getLangPref();
  const activeLangLabel = LANGS.find((l) => l.id === activeLang)?.label ?? activeLang;
  const currentLangLabel =
    langPref === 'auto'
      ? `${t('settings.lang.auto')} (${activeLangLabel})`
      : LANGS.find((l) => l.id === langPref)?.label ?? activeLangLabel;
  return (
    <section className="panel">
      <div className="panel-head">
        <span className="panel-icon">
          <Icon name="palette" className="h-5 w-5" />
        </span>
        <h2>{t('settings.look')}</h2>
      </div>
      <div className="pref-group">
        <p className="pref-group-title">{t('settings.theme.mode')}</p>
        <div className="pref-segmented-wrap">
          <Segmented<ThemePref>
            label={t('settings.theme.mode')}
            value={theme}
            onChange={(id) => {
              setTheme(id);
              setThemePref(id);
            }}
            options={[
              { id: 'auto', label: t('settings.theme.auto') },
              { id: 'light', label: t('settings.theme.light') },
              { id: 'dark', label: t('settings.theme.dark') },
            ]}
          />
        </div>
        <p className="text-[13px] text-mute">{t('settings.theme.hint')}</p>
      </div>
      <StylePicker />
      <div className="pref-group">
        <p className="pref-group-title">{t('settings.lang')}</p>
        <div className={`pref-picker ${langOpen ? 'is-open' : ''}`}>
          <button
            type="button"
            className="pref-picker-trigger"
            aria-expanded={langOpen}
            aria-controls="pref-lang-panel"
            onClick={() => setLangOpen((o) => !o)}
          >
            <span className="pref-row-label">{currentLangLabel}</span>
            <Icon name="chevron" className="pref-picker-chevron h-4 w-4" />
          </button>
          {langOpen ? (
            <div id="pref-lang-panel" className="pref-lang-panel" role="radiogroup" aria-label={t('settings.lang')}>
              <PrefOption
                label={`${t('settings.lang.auto')} (${activeLangLabel})`}
                selected={langPref === 'auto'}
                onSelect={() => {
                  setLangOpen(false);
                  if (langPref !== 'auto') setLangPref('auto');
                }}
              />
              {LANGS.map((l) => (
                <PrefOption
                  key={l.id}
                  label={l.label}
                  selected={langPref === l.id}
                  onSelect={() => {
                    setLangOpen(false);
                    if (langPref !== l.id) setLangPref(l.id);
                  }}
                />
              ))}
            </div>
          ) : null}
        </div>
      </div>
      <PrefGroup>
        <div className="pref-row pref-row-static">
          <span className="pref-row-label">{t('settings.sounds')}</span>
          <PrefSwitch
            label={t('settings.sounds')}
            on={sounds}
            onChange={(v) => {
              setSounds(v);
              setSoundsOn(v);
              if (v) play('ping');
            }}
          />
        </div>
      </PrefGroup>
      {hasBackgroundInbox ? (
        <div className="mt-4">
          <span className="font-bold">{t('notif.battery')}</span>
          <p className="mt-1 text-[13px] text-mute">{t('notif.battery.hint')}</p>
          <button type="button" className="btn btn-ghost btn-sm mt-2" onClick={() => void openBatterySettings()}>
            {t('notif.battery.open')}
          </button>
        </div>
      ) : null}
    </section>
  );
}

export function StatusPanel() {
  const pubkey = useApp((s) => s.pubkey);
  const mine = useStatus((s) => (pubkey ? s.byPubkey[pubkey] : undefined));
  const publish = useStatus((s) => s.publish);
  const [mood, setMood] = useState('');
  const [music, setMusic] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (pubkey) void useStatus.getState().fetch([pubkey]);
  }, [pubkey]);
  useEffect(() => {
    setMood(mine?.mood ?? '');
    setMusic(mine?.music ?? '');
  }, [mine?.mood, mine?.music]);

  async function save(clear = false) {
    setBusy(true);
    try {
      await publish(clear ? '' : mood, clear ? '' : music);
      if (clear) {
        setMood('');
        setMusic('');
      }
      toast(t(clear ? 'status.cleared' : 'status.saved'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <span className="panel-icon">
          <Icon name="flame" className="h-5 w-5" />
        </span>
        <h2>{t('status.title')}</h2>
      </div>
      <p className="lead mt-1">{t('status.hint')}</p>
      <label className="mt-3 block">
        <span className="text-[13px] font-bold text-mute">{t('status.mood')}</span>
        <input className="field mt-1" value={mood} maxLength={80} onChange={(e) => setMood(e.target.value)} placeholder={t('status.mood.placeholder')} />
      </label>
      <label className="mt-3 block">
        <span className="text-[13px] font-bold text-mute">{t('status.music')}</span>
        <input className="field mt-1" value={music} maxLength={80} onChange={(e) => setMusic(e.target.value)} placeholder={t('status.music.placeholder')} />
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="btn btn-light btn-sm" disabled={busy} onClick={() => void save()}>
          {t('status.save')}
        </button>
        {mine?.mood || mine?.music ? (
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void save(true)}>
            {t('status.clear')}
          </button>
        ) : null}
      </div>
    </section>
  );
}

const CAT_KEY: Record<Category, Parameters<typeof t>[0]> = {
  csam: 'report.csam',
  gore: 'report.gore',
  illegal: 'report.illegal',
  nudity: 'report.nudity',
  spam: 'report.spam',
  harass: 'report.harass',
  other: 'report.action',
};

export function BlockedPanel() {
  const blocked = useChat((s) => s.blocked);
  const unblock = useChat((s) => s.unblock);
  const bans = useSafety((s) => s.bans);
  const unban = useSafety((s) => s.unban);
  const profiles = useApp((s) => s.profiles);
  const keys = [...new Set([...Object.keys(bans), ...Object.keys(blocked)])];
  return (
    <section className="panel">
      <div className="panel-head">
        <span className="panel-icon">
          <Icon name="shield" className="h-5 w-5" />
        </span>
        <h2>{t('blocked.title')}</h2>
      </div>
      {keys.length === 0 ? (
        <p className="lead mt-1">{t('blocked.empty')}</p>
      ) : (
        <ul className="mt-2 grid gap-2">
          {keys.map((k) => {
            const name = displayName(profiles[k], k);
            const ban = bans[k];
            return (
              <li key={k} className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate font-bold">
                  {name}
                  {ban ? (
                    <span className="ban-why">
                      {ban.auto ? `${t('blocked.auto')} · ${t('blocked.by', { n: ban.by.length })}` : t('blocked.reported')} · {t(CAT_KEY[ban.category])}
                    </span>
                  ) : null}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm shrink-0"
                  onClick={() => {
                    if (ban) void unban(k);
                    else unblock(k);
                    toast(t('blocked.done', { name }));
                  }}
                >
                  {t('blocked.unblock')}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function SafetyPanel() {
  const nsfw = useSafety((s) => s.nsfw);
  const scan = useSafety((s) => s.scan);
  const blurStrangers = useSafety((s) => s.blurStrangers);
  const moderators = useSafety((s) => s.moderators);
  const st = useSafety.getState();
  const profiles = useApp((s) => s.profiles);
  const [mod, setMod] = useState('');
  const onOff = [
    { id: 'on' as const, label: t('on') },
    { id: 'off' as const, label: t('off') },
  ];
  return (
    <section className="panel" id="safety">
      <div className="panel-head">
        <span className="panel-icon">
          <Icon name="flag" className="h-5 w-5" />
        </span>
        <h2>{t('safety.title')}</h2>
      </div>
      <div className="theme-row">
        <span>{t('safety.nsfw')}</span>
        <Segmented<NsfwMode>
          label={t('safety.nsfw')}
          value={nsfw}
          onChange={(v) => st.setNsfw(v)}
          options={[
            { id: 'hide', label: t('safety.nsfw.hide') },
            { id: 'blur', label: t('safety.nsfw.blur') },
            { id: 'show', label: t('safety.nsfw.show') },
          ]}
        />
      </div>
      <p className="mt-1 text-[13px] text-mute">{t('safety.nsfw.hint')}</p>
      <div className="theme-row">
        <span>{t('safety.scan')}</span>
        <Segmented label={t('safety.scan')} value={scan ? 'on' : 'off'} onChange={(v) => st.setScan(v === 'on')} options={onOff} />
      </div>
      <p className="mt-1 text-[13px] text-mute">{t('safety.scan.hint')}</p>
      <div className="theme-row">
        <span>{t('safety.strangers')}</span>
        <Segmented label={t('safety.strangers')} value={blurStrangers ? 'on' : 'off'} onChange={(v) => st.setBlurStrangers(v === 'on')} options={onOff} />
      </div>
      <p className="mt-1 text-[13px] text-mute">{t('safety.strangers.hint')}</p>

      <p className="mt-4 font-bold">{t('safety.auto')}</p>
      <p className="mt-1 text-[13px] text-mute">{t('safety.auto.hint')}</p>

      <p className="mt-4 font-bold">{t('safety.mods')}</p>
      <p className="mt-1 text-[13px] text-mute">{t('safety.mods.hint')}</p>
      {moderators.length ? (
        <ul className="mt-2 grid gap-2">
          {moderators.map((m) => (
            <li key={m} className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate font-bold">{profiles[m] ? displayName(profiles[m], m) : `${nip19.npubEncode(m).slice(0, 18)}…`}</span>
              <button type="button" className="btn btn-ghost btn-sm shrink-0" onClick={() => st.removeModerator(m)}>
                {t('safety.remove')}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-[13px] text-mute">{t('safety.mods.none')}</p>
      )}
      <form
        className="mod-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (st.addModerator(mod)) setMod('');
          else toast(t('safety.mods.bad'));
        }}
      >
        <input className="field min-w-0 flex-1" value={mod} onChange={(e) => setMod(e.target.value)} placeholder="npub1…" spellCheck={false} autoCapitalize="off" />
        <button type="submit" className="btn btn-light btn-sm" disabled={!mod.trim()}>
          {t('safety.mods.add')}
        </button>
      </form>
    </section>
  );
}

export function TurnPanel() {
  const init = getTurnPrefs();
  const fixed = init.servers?.[0];
  const [service, setService] = useState(init.service ?? '');
  const [url, setUrl] = useState(fixed ? (Array.isArray(fixed.urls) ? fixed.urls[0] : fixed.urls) : '');
  const [user, setUser] = useState(fixed?.username ?? '');
  const [pass, setPass] = useState(fixed?.credential ?? '');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [force, setForce] = useState(Boolean(init.forceRelay));
  const friends = relayCount();

  const build = (): TurnPrefs | null => {
    const sv = service.trim();
    const u = url.trim();
    if (sv && !/^https:\/\/[^\s/]+/.test(sv)) return null;
    if (u && !/^turns?:[^\s]+$/.test(u)) return null;
    return { service: sv || undefined, servers: u ? [{ urls: u, username: user.trim() || undefined, credential: pass || undefined }] : [], forceRelay: force || undefined };
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <span className="panel-icon">
          <Icon name="phone" className="h-5 w-5" />
        </span>
        <h2>{t('turn.title')}</h2>
      </div>
      <p className="mt-1 text-[13px] text-mute">{t('turn.lead')}</p>
      <p className={`mt-3 text-[13px] font-bold ${friends ? 'text-moss' : 'text-mute'}`}>{friends ? `🤝 ${t('relay.friends', { n: friends })}` : t('relay.friends.none')}</p>
      <label className="mt-4 block font-bold" htmlFor="turn-service">
        {t('turn.service')}
      </label>
      <input id="turn-service" className="field mt-1 w-full" value={service} onChange={(e) => setService(e.target.value)} placeholder="https://glimium-turn.pseudo.workers.dev" spellCheck={false} autoCapitalize="off" inputMode="url" />
      <p className="mt-1 text-[12px] text-mute">{t('turn.service.hint')}</p>
      <details className="mt-3">
        <summary className="cursor-pointer font-bold">{t('turn.server')}</summary>
        <input className="field mt-2 w-full" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="turn:turn.exemple.org:3478" spellCheck={false} autoCapitalize="off" />
        <div className="mt-2 flex gap-2">
          <input className="field min-w-0 flex-1" value={user} onChange={(e) => setUser(e.target.value)} placeholder={t('turn.user')} autoCapitalize="off" autoComplete="off" />
          <input className="field min-w-0 flex-1" type="password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder={t('turn.pass')} autoComplete="new-password" />
        </div>
      </details>
      <div className="theme-row mt-3">
        <span className="text-[14px]">{t('turn.forceRelay')}</span>
        <Segmented<'off' | 'on'>
          label={t('turn.forceRelay')}
          value={force ? 'on' : 'off'}
          onChange={(v) => {
            setForce(v === 'on');
            setTurnPrefs({ ...getTurnPrefs(), forceRelay: v === 'on' || undefined });
          }}
          options={[
            { id: 'off', label: 'Non' },
            { id: 'on', label: 'Oui' },
          ]}
        />
      </div>
      <p className="mt-1 text-[12px] text-mute">{t('turn.forceRelay.hint')}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="btn btn-light btn-sm"
          onClick={() => {
            const p = build();
            if (!p) return toast(t('turn.bad'));
            setTurnPrefs(p);
            toast(t('turn.saved'));
          }}
        >
          {t('turn.save')}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={busy || (!service.trim() && !url.trim())}
          onClick={async () => {
            const p = build();
            if (!p) return toast(t('turn.bad'));
            setBusy(true);
            setResult(null);
            const r = await testTurn(p, peekSecretKey());
            setBusy(false);
            setResult(r.ok ? t('turn.ok') : `${t('turn.ko')}${r.error ? ` · ${r.error}` : ''}`);
          }}
        >
          {busy ? '…' : t('turn.test')}
        </button>
        {result ? <span className={`text-[13px] font-bold ${result === t('turn.ok') ? 'text-moss' : 'text-ember'}`}>{result}</span> : null}
      </div>
    </section>
  );
}

export function RelayHostPanel() {
  const [st, setSt] = useState<RelayHostStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [shared, setShared] = useState(sharedCount());
  useEffect(() => {
    if (!relayHostAvailable()) return;
    let alive = true;
    const tick = () =>
      void relayHostStatus()
        .then((s) => {
          if (!alive) return;
          setSt(s);
          setShared(sharedCount());
        })
        .catch(() => {});
    tick();
    const id = window.setInterval(tick, 1500);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);
  if (!relayHostAvailable()) return null;
  const on = Boolean(st?.enabled);
  const state = st?.state ?? 'off';
  return (
    <section className="panel">
      <div className="panel-head">
        <span className="panel-icon">
          <span aria-hidden>🤝</span>
        </span>
        <h2>{t('relay.title')}</h2>
      </div>
      <p className="mt-1 text-[13px] text-mute">{t('relay.lead')}</p>
      <div className="theme-row mt-3">
        <span>{t('relay.on')}</span>
        <Segmented<'off' | 'on'>
          label={t('relay.on')}
          value={on ? 'on' : 'off'}
          onChange={async (v) => {
            if (busy) return;
            if (v === 'on' && ghostOn()) return toast(t('relay.ghost'));
            setBusy(true);
            try {
              setSt(await setRelayHost(v === 'on'));
              if (v === 'on') {
                // Dès qu'il est prêt, les contacts reçoivent leurs accès.
                const wait = window.setInterval(async () => {
                  const s = await relayHostStatus().catch(() => null);
                  if (!s || s.state === 'starting') return;
                  window.clearInterval(wait);
                  if (s.state === 'ready') setShared(await shareRelayIfNeeded(true).then(() => sharedCount()));
                }, 1000);
              }
            } catch (e) {
              toast(String(e));
            } finally {
              setBusy(false);
            }
          }}
          options={[
            { id: 'off', label: 'Non' },
            { id: 'on', label: 'Oui' },
          ]}
        />
      </div>
      {on ? (
        <div className="mt-3 grid gap-1 text-[13px]">
          <p className={`font-bold ${state === 'ready' ? 'text-moss' : state === 'starting' ? 'text-mute' : 'text-ember'}`}>
            {state === 'ready' ? `✓ ${t('relay.state.ready', { ip: st?.publicIp ?? '' })}` : t(`relay.state.${state}`)}
          </p>
          {state === 'ready' && st?.upnp ? <p className="text-mute">{t('relay.upnp')}</p> : null}
          {st?.error ? <p className="text-mute">{st.error}</p> : null}
          {state === 'ready' ? <p className="text-mute">{t('relay.active', { n: st?.active ?? 0 })} · {t('relay.shared', { n: shared })}</p> : null}
          <div className="mt-2">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={async () => {
                await revokeRelayHost();
                toast(t('relay.revoked'));
                window.setTimeout(() => void shareRelayIfNeeded(true).then(() => setShared(sharedCount())), 2500);
              }}
            >
              {t('relay.revoke')}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function MediaPanel() {
  const [mode, setMode] = useState<MediaMode>(getMediaMode());
  const [servers, setServers] = useState<string[]>(getCustomServers());
  const [draft, setDraft] = useState('');
  return (
    <section className="panel">
      <div className="panel-head">
        <span className="panel-icon">
          <Icon name="image" className="h-5 w-5" />
        </span>
        <h2>{t('media.title')}</h2>
      </div>
      <div className="theme-row">
        <span>{t('media.mode')}</span>
        <Segmented<MediaMode>
          label={t('media.mode')}
          value={mode}
          onChange={(v) => {
            setMode(v);
            setMediaMode(v);
          }}
          options={[
            { id: 'fast', label: `⚡ ${t('media.fast')}` },
            { id: 'private', label: `🛡️ ${t('media.private')}` },
          ]}
        />
      </div>
      <p className="mt-1 text-[13px] text-mute">{t(mode === 'fast' ? 'media.fast.hint' : 'media.private.hint')}</p>
      {mode === 'fast' ? (
        <>
          <p className="mt-4 font-bold">{t('media.servers')}</p>
          <p className="mt-1 text-[13px] text-mute">{t('media.servers.hint')}</p>
          {servers.length ? (
            <ul className="mt-2 grid gap-2">
              {servers.map((sv) => (
                <li key={sv} className="flex items-center justify-between gap-3">
                  <span className="min-w-0 truncate font-bold">{sv.replace(/^https?:\/\//, '')}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm shrink-0"
                    onClick={() => {
                      const next = servers.filter((x) => x !== sv);
                      setServers(next);
                      setCustomServers(next);
                    }}
                  >
                    {t('safety.remove')}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <form
            className="mod-row"
            onSubmit={(e) => {
              e.preventDefault();
              const v = draft.trim().replace(/\/+$/, '');
              if (!validServer(v)) {
                toast(t('media.servers.bad'));
                return;
              }
              const next = [...new Set([v, ...servers])];
              setServers(next);
              setCustomServers(next);
              setDraft('');
            }}
          >
            <input className="field min-w-0 flex-1" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="https://blossom.mondomaine.fr" spellCheck={false} autoCapitalize="off" inputMode="url" />
            <button type="submit" className="btn btn-light btn-sm" disabled={!draft.trim()}>
              {t('media.servers.add')}
            </button>
          </form>
        </>
      ) : null}
    </section>
  );
}

export function GhostPanel() {
  const platform = ghostPlatform();
  const [info, setInfo] = useState<GhostInfo | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (platform === 'web') return;
    let alive = true;
    const tick = () => void ghostStatus().then((s) => alive && setInfo(s)).catch(() => {});
    tick();
    const id = window.setInterval(tick, 1200);
    const off = onOrbotStatus(tick);
    return () => {
      alive = false;
      window.clearInterval(id);
      off();
    };
  }, [platform]);
  const on = Boolean(info?.enabled);
  const toggle = async (v: boolean) => {
    setBusy(true);
    try {
      setInfo(await setGhost(v));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const phase = info?.phase ?? 'off';
  return (
    <section className={`panel ghost-panel ${on ? 'on' : ''}`}>
      <div className="panel-head">
        <span className="panel-icon" aria-hidden>
          👻
        </span>
        <h2>{t('ghost.title')}</h2>
      </div>
      <p className="lead mt-1">{t('ghost.lead')}</p>
      {platform === 'web' ? (
        <p className="mt-2 text-[13px] text-mute">{t('ghost.web')}</p>
      ) : (
        <>
          <div className="theme-row">
            <span>Tor</span>
            <Segmented
              label={t('ghost.title')}
              value={on ? 'on' : 'off'}
              onChange={(v) => !busy && void toggle(v === 'on')}
              options={[
                { id: 'off', label: t('ghost.off') },
                { id: 'on', label: `👻 ${t('ghost.on')}` },
              ]}
            />
          </div>
          <p className="mt-1 text-[13px] text-mute">{t('ghost.cost')}</p>
          {phase === 'restart' ? (
            <div className="ghost-state">
              <span>{t('ghost.restart')}</span>
              <button type="button" className="btn btn-light btn-sm" onClick={() => void restartApp()}>
                {t('ghost.restart.btn')}
              </button>
            </div>
          ) : phase === 'starting' ? (
            <div className="ghost-state">
              <span>{t('ghost.starting', { p: info?.progress ?? 0 })}</span>
              <span className="ghost-bar" style={{ ['--p' as string]: `${info?.progress ?? 0}%` }} />
            </div>
          ) : phase === 'ready' ? (
            <div className="ghost-state ok">✅ {t('ghost.ready')}</div>
          ) : phase === 'error' ? (
            <div className="ghost-state bad">
              <span>⚠️ {t('ghost.error')}</span>
              {info?.error ? <code className="text-[11px] opacity-70">{info.error.slice(0, 140)}</code> : null}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void restartApp()}>
                {t('ghost.retry')}
              </button>
            </div>
          ) : phase === 'needs-orbot' ? (
            <div className="ghost-state">
              <span>{t('ghost.needsOrbot')}</span>
              <button type="button" className="btn btn-light btn-sm" onClick={() => void installOrbot()}>
                {t('ghost.installOrbot')}
              </button>
            </div>
          ) : phase === 'orbot-off' ? (
            <div className="ghost-state bad">
              <span>{t('ghost.orbotOff')}</span>
              <button type="button" className="btn btn-light btn-sm" onClick={() => void startOrbot()}>
                {t('ghost.startOrbot')}
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
