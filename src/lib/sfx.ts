/**
 * Sons de la messagerie : nouveau message, envoi, wizz,
 * et un petit son synthétisé pour chaque effet. La danse a sa musique dans sa vidéo.
 * Désactivables dans Moi → Apparence. Les navigateurs exigent un premier geste de
 * l'utilisateur avant de jouer un son : on « arme » l'audio au premier toucher.
 */
import ping from '@/assets/sfx/ping.ogg';
import send from '@/assets/sfx/send.ogg';
import wizzMp3 from '@/assets/sfx/wizz.mp3';

export type Sound = 'ping' | 'send' | 'wizz';
/** Même wizz.mp3 que sur l’APK (pas le vieux wizz.ogg). */
const SRC: Record<Sound, string> = { ping, send, wizz: wizzMp3 };
const KEY = 'glimium.sfx';
const cache = new Map<Sound, HTMLAudioElement>();
let armed = false;
let lastPing = 0;
let wizzBuf: AudioBuffer | null = null;
let wizzLoad: Promise<AudioBuffer | null> | null = null;

export function soundsOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== '0';
  } catch {
    return true;
  }
}

export function setSoundsOn(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* stockage indisponible */
  }
}

function audio(s: Sound): HTMLAudioElement {
  let a = cache.get(s);
  if (!a) {
    a = new Audio(SRC[s]);
    a.preload = 'auto';
    cache.set(s, a);
  }
  return a;
}

/** À appeler au premier geste : précharge et débloque l'audio. */
export function armSounds(): void {
  if (armed) return;
  armed = true;
  audioCtx();
  for (const s of Object.keys(SRC) as Sound[]) audio(s).load();
  void loadWizzBuffer();
}

/** Bureau WebKit : `<audio mp3>` échoue parfois ; decodeAudioData joue le même fichier que l’APK. */
function loadWizzBuffer(): Promise<AudioBuffer | null> {
  if (wizzBuf) return Promise.resolve(wizzBuf);
  if (wizzLoad) return wizzLoad;
  wizzLoad = (async () => {
    const c = audioCtx();
    if (!c) return null;
    try {
      const res = await fetch(wizzMp3);
      const ab = await res.arrayBuffer();
      wizzBuf = await c.decodeAudioData(ab);
      return wizzBuf;
    } catch {
      return null;
    }
  })();
  return wizzLoad;
}

function playWizzBuffer(): void {
  const c = audioCtx();
  if (!c) return;
  void loadWizzBuffer().then((buf) => {
    if (!buf || !c) return;
    try {
      const src = c.createBufferSource();
      src.buffer = buf;
      const g = c.createGain();
      g.gain.value = 0.9;
      src.connect(g);
      g.connect(c.destination);
      src.start(0);
    } catch {
      /* audio indisponible */
    }
  });
}

function playWizz(): void {
  try {
    const a = audio('wizz');
    a.currentTime = 0;
    a.volume = 0.9;
    void a.play().catch(() => playWizzBuffer());
  } catch {
    playWizzBuffer();
  }
}

export function play(s: Sound): void {
  if (!soundsOn()) return;
  if (s === 'ping') {
    if (Date.now() - lastPing < 750) return;
    lastPing = Date.now();
  }
  if (!armed) armSounds();
  void audioCtx()?.resume();
  if (s === 'wizz') {
    playWizz();
    return;
  }
  try {
    const a = audio(s);
    a.currentTime = 0;
    a.volume = 0.9;
    void a.play().catch(() => {});
  } catch {
    /* pas de son disponible */
  }
}

export function vibrate(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* pas de vibreur */
  }
}

// ───── Petits sons synthétisés par effet ─────
let ctx: AudioContext | null = null;

function audioCtx(): AudioContext | null {
  if (!soundsOn()) return null;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx ??= new AC();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function tone(c: AudioContext, freq: number, at: number, dur: number, type: OscillatorType = 'square', vol = 0.12): void {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(vol, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g);
  g.connect(c.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}

/** Souffle de poussière (bruit filtré qui monte puis s’éteint) pour la disparition. */
function whoosh(c: AudioContext, at: number): void {
  const len = Math.floor(c.sampleRate * 1.1);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'bandpass';
  f.Q.value = 1.4;
  f.frequency.setValueAtTime(600, at);
  f.frequency.exponentialRampToValueAtTime(5200, at + 0.9);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(0.09, at + 0.35);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 1.05);
  src.connect(f);
  f.connect(g);
  g.connect(c.destination);
  src.start(at);
  src.stop(at + 1.1);
}

/** Son court propre à chaque effet. Le wizz a son fichier, la danse sa vidéo. */
export function playFxTone(kind: string): void {
  const c = audioCtx();
  if (!c) return;
  const t = c.currentTime;
  try {
    switch (kind) {
      case 'knock': tone(c, 180, t, 0.07, 'sine', 0.16); tone(c, 160, t + 0.16, 0.07, 'sine', 0.14); tone(c, 150, t + 0.32, 0.09, 'sine', 0.12); break;
      case 'kiss': tone(c, 620, t, 0.08, 'sine', 0.08); tone(c, 880, t + 0.1, 0.12, 'sine', 0.07); break;
      case 'laugh': tone(c, 420, t, 0.06, 'square', 0.05); tone(c, 520, t + 0.1, 0.06, 'square', 0.05); tone(c, 380, t + 0.2, 0.08, 'square', 0.05); tone(c, 560, t + 0.3, 0.1, 'square', 0.04); break;
      case 'smash': tone(c, 90, t, 0.18, 'sawtooth', 0.16); tone(c, 140, t + 0.05, 0.22, 'square', 0.08); break;
      case 'idea': tone(c, 784, t, 0.1, 'triangle', 0.08); tone(c, 1175, t + 0.12, 0.18, 'triangle', 0.09); break;
      case 'peek': tone(c, 330, t, 0.12, 'sine', 0.07); tone(c, 262, t + 0.18, 0.16, 'sine', 0.06); break;
      case 'ufo': tone(c, 880, t, 0.4, 'sine', 0.07); tone(c, 990, t + 0.12, 0.4, 'sine', 0.05); break;
      case 'splash': tone(c, 240, t, 0.05, 'sine', 0.1); tone(c, 180, t + 0.08, 0.12, 'triangle', 0.08); break;
      case 'bow': tone(c, 196, t, 0.2, 'sine', 0.08); break;
      case 'boom': tone(c, 90, t, 0.28, 'sawtooth', 0.18); tone(c, 55, t + 0.04, 0.32, 'square', 0.1); break;
      case 'disco': tone(c, 523, t, 0.08, 'triangle', 0.09); tone(c, 659, t + 0.1, 0.08, 'triangle', 0.09); tone(c, 784, t + 0.2, 0.12, 'triangle', 0.1); break;
      case 'vanish': whoosh(c, t); tone(c, 1760, t + 0.32, 0.25, 'sine', 0.025); tone(c, 2349, t + 0.42, 0.3, 'sine', 0.02); break;
      case 'hearts': tone(c, 698, t, 0.1, 'sine', 0.08); tone(c, 880, t + 0.12, 0.14, 'sine', 0.08); break;
      default: tone(c, 1200, t, 0.05, 'triangle', 0.06); tone(c, 1600, t + 0.08, 0.05, 'triangle', 0.05); tone(c, 2000, t + 0.16, 0.08, 'triangle', 0.05);
    }
  } catch {
    /* audio indisponible */
  }
}

// ───── Sonneries d'appel (synthétisées, sans fichier) ─────
let ringCtx: AudioContext | null = null;
function callCtx(): AudioContext | null {
  // Un appel sonne même si les petits sons sont coupés : c'est un appel.
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ringCtx ??= new AC();
  if (ringCtx.state === 'suspended') void ringCtx.resume();
  return ringCtx;
}

/**
 * 'ring' : appel entrant (deux notes qui montent, façon messagerie des années 2000).
 * 'ringback' : « ça sonne chez l'autre ». Renvoie la fonction qui arrête.
 */
export function startTone(kind: 'ring' | 'ringback'): () => void {
  const c = callCtx();
  if (!c) return () => {};
  const once = () => {
    const t = c.currentTime + 0.02;
    try {
      if (kind === 'ring') {
        for (let k = 0; k < 2; k++) {
          const o = t + k * 0.55;
          tone(c, 784, o, 0.16, 'triangle', 0.16);
          tone(c, 988, o + 0.17, 0.16, 'triangle', 0.16);
          tone(c, 1319, o + 0.34, 0.2, 'triangle', 0.14);
        }
      } else {
        tone(c, 440, t, 1.0, 'sine', 0.07);
        tone(c, 480, t, 1.0, 'sine', 0.05);
      }
    } catch {
      /* audio indisponible */
    }
  };
  once();
  const id = window.setInterval(once, kind === 'ring' ? 2200 : 4000);
  if (kind === 'ring') vibrate([400, 200, 400, 1200]);
  const vib = kind === 'ring' ? window.setInterval(() => vibrate([400, 200, 400]), 2200) : 0;
  return () => {
    window.clearInterval(id);
    if (vib) window.clearInterval(vib);
    vibrate(0);
  };
}

/** Petit « bip » de fin d'appel. */
export function endTone(): void {
  const c = callCtx();
  if (!c) return;
  const t = c.currentTime + 0.02;
  tone(c, 620, t, 0.12, 'sine', 0.1);
  tone(c, 460, t + 0.15, 0.18, 'sine', 0.1);
}
