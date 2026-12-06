#!/usr/bin/env node
/**
 * Orchestrateur des 5 bots animateurs pour Glimium (prévu pour tourner sur un LXC Proxmox).
 *
 * Commandes :
 *   node animateurs.mjs init                   Crée .env avec 5 clés Nostr (ne remplace pas l'existant)
 *   node animateurs.mjs --dry-run              Teste la collecte de 1 post par bot sans rien publier
 *   node --env-file=.env animateurs.mjs --once Publie immédiatement 1 post par bot puis quitte
 *   node --env-file=.env animateurs.mjs        Lance les 5 bots en continu (profils, statuts, posts planifiés, DM)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Bot, generateKeyPair } from '../glimium-bot.mjs';
import { PERSONAS } from './personas.mjs';
import { fetchNewRappelConso, fetchNewFrenchBreaches, refetchGrokReply } from './sources.mjs';
import { resolveBotPicture } from './avatar.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_DIR = process.env.ANIMATEURS_STATE_DIR || path.join(__dirname, 'state');
const STATE_FILE = path.join(STATE_DIR, 'animateurs-state.json');
const MIN_HOURS = Number(process.env.ANIMATEURS_MIN_HOURS ?? 24);
const MAX_HOURS = Number(process.env.ANIMATEURS_MAX_HOURS ?? 72);
const DAY_START_HOUR = Number(process.env.ANIMATEURS_DAY_START ?? 9);
const DAY_END_HOUR = Number(process.env.ANIMATEURS_DAY_END ?? 21);
const RAPPELCONSO_POLL_MIN = Number(process.env.RAPPELCONSO_POLL_MIN ?? 30);
const BREACHES_POLL_MIN = Number(process.env.BREACHES_POLL_MIN ?? 30);
const NITTER_POLL_MIN = Number(process.env.NITTER_POLL_MIN ?? 30);
const MARK_AS_BOT = process.env.ANIMATEURS_MARK_BOT !== 'false';

function log(scope, ...args) {
  const ts = new Date().toISOString().slice(11, 19);
  console.log(`[${ts}] [${scope}]`, ...args);
}

function pickRandom(list) {
  return list[Math.floor(Math.random() * list.length)] ?? '';
}

/** Calcule le prochain horaire de publication entre minH et maxH heures, recadré en journée (9h–21h). */
function scheduleNext(minH = MIN_HOURS, maxH = MAX_HOURS) {
  const span = Math.max(1, maxH - minH);
  const delayMs = (minH + Math.random() * span) * 3600_000;
  const target = new Date(Date.now() + delayMs);
  const h = target.getHours();
  if (h < DAY_START_HOUR) {
    target.setHours(DAY_START_HOUR + Math.floor(Math.random() * 3), Math.floor(Math.random() * 60), 0, 0);
  } else if (h >= DAY_END_HOUR) {
    target.setDate(target.getDate() + 1);
    target.setHours(DAY_START_HOUR + Math.floor(Math.random() * 3), Math.floor(Math.random() * 60), 0, 0);
  }
  return target.getTime();
}

async function loadState() {
  try {
    const raw = JSON.parse(await fs.readFile(STATE_FILE, 'utf8'));
    return {
      seen: new Set(Array.isArray(raw.seen) ? raw.seen : []),
      nextPostAt: raw.nextPostAt && typeof raw.nextPostAt === 'object' ? raw.nextPostAt : {},
      rappelConsoSince: typeof raw.rappelConsoSince === 'string' ? raw.rappelConsoSince : null,
      breachesSince: typeof raw.breachesSince === 'string' ? raw.breachesSince : null,
      pendingGrok: Array.isArray(raw.pendingGrok) ? raw.pendingGrok : [],
      nitterNoteIds: raw.nitterNoteIds && typeof raw.nitterNoteIds === 'object' ? raw.nitterNoteIds : {},
    };
  } catch {
    return {
      seen: new Set(),
      nextPostAt: {},
      rappelConsoSince: null,
      breachesSince: null,
      pendingGrok: [],
      nitterNoteIds: {},
    };
  }
}

async function saveState(state) {
  await fs.mkdir(STATE_DIR, { recursive: true });
  const noteEntries = Object.entries(state.nitterNoteIds ?? {}).slice(-150);
  const payload = {
    seen: [...state.seen].slice(-3000),
    nextPostAt: state.nextPostAt,
    rappelConsoSince: state.rappelConsoSince,
    breachesSince: state.breachesSince,
    pendingGrok: (state.pendingGrok ?? []).slice(-80),
    nitterNoteIds: Object.fromEntries(noteEntries),
  };
  await fs.writeFile(STATE_FILE, JSON.stringify(payload, null, 2));
}

/* ───────────── Commande : init ───────────── */

async function cmdInit(envPath = path.join(__dirname, '.env')) {
  try {
    await fs.access(envPath);
    console.log(`${envPath} existe déjà : aucune clé écrasée.`);
    return;
  } catch {
    /* on crée le fichier */
  }
  const lines = [
    '# Clés secrètes des 5 bots animateurs Glimium — NE JAMAIS PARTAGER NI COMMITER',
    '# Relais Nostr (optionnel, séparés par des virgules)',
    '# GLIMIUM_BOT_RELAYS=wss://relay.damus.io,wss://nos.lol,wss://relay.primal.net,wss://offchain.pub',
    '# Clé API NASA gratuite (optionnelle, DEMO_KEY par défaut) : https://api.nasa.gov',
    '# NASA_API_KEY=DEMO_KEY',
    '# Mettre à false si tu ne veux pas du badge robot 🤖 dans la messagerie',
    'ANIMATEURS_MARK_BOT=true',
    '',
  ];
  console.log('Génération des 5 identités Nostr :\n');
  for (const p of PERSONAS) {
    const kp = generateKeyPair();
    lines.push(`# ${p.name} — ${p.about}`);
    lines.push(`${p.envKey}=${kp.nsec}`);
    lines.push('');
    console.log(`  • ${p.name.padEnd(18)} (${p.id.padEnd(9)}) → ${kp.npub}`);
  }
  await fs.writeFile(envPath, lines.join('\n'), { mode: 0o600 });
  console.log(`\nFichier créé : ${envPath} (droits 600).`);
  console.log('Teste d’abord sans publier : node animateurs.mjs --dry-run');
  console.log('Puis lance en continu      : node --env-file=.env animateurs.mjs');
}

/* ───────────── Commande : --dry-run ───────────── */

async function cmdDryRun() {
  const seen = new Set();
  console.log('=== MODE DRY-RUN (aucune publication sur les relais) ===\n');
  for (const p of PERSONAS) {
    try {
      const post = await p.fetch(seen);
      console.log(`─── ${p.name} (${p.id}) ───`);
      if (!post) {
        console.log('(aucun contenu récupéré pour le moment)\n');
      } else {
        console.log(post.text);
        console.log(`[tags: ${post.tags.map((t) => `#${t[1]}`).join(' ')} | clé: ${post.key}]\n`);
      }
    } catch (e) {
      console.log(`─── ${p.name} (${p.id}) : ERREUR ${e instanceof Error ? e.message : e} ───\n`);
    }
  }
}

/* ───────────── Démarrage des 5 bots ───────────── */

async function bootBots() {
  await fs.mkdir(STATE_DIR, { recursive: true });
  const active = [];
  for (const persona of PERSONAS) {
    const key = (process.env[persona.envKey] ?? '').trim();
    if (!key) {
      log(persona.id, `ignoré (${persona.envKey} absente dans .env)`);
      continue;
    }
    let picture = persona.picture;
    try {
      picture = (await resolveBotPicture(persona, STATE_DIR)) ?? picture;
    } catch (e) {
      log(persona.id, 'avatar inline :', e instanceof Error ? e.message : e);
    }
    const bot = new Bot({
      key,
      name: persona.name,
      about: persona.about,
      picture,
      bot: MARK_AS_BOT,
      statePath: path.join(STATE_DIR, `${persona.id}-dm.json`),
      log: (...a) => log(persona.id, ...a),
    });
    bot.on('text', (m) => m.reply(persona.dmReply));
    bot.command('statut', (m) => m.reply(`En ligne ! Je publie sur le fil Glimium (${persona.about}).`), 'vérifier si le bot est actif');
    await bot.start();
    await bot.setStatus(pickRandom(persona.moods), pickRandom(persona.music));
    active.push({ persona, bot });
  }
  if (!active.length) {
    throw new Error('Aucun bot configuré. Lance d’abord : node animateurs.mjs init');
  }
  return active;
}

async function publishGrokReplyIfAny(bot, post, state, scope) {
  if (!post?.grokReplyKey || state.seen.has(post.grokReplyKey)) return;
  let grokText = post.grokReply;
  if (!grokText && post.grokStatusPath) {
    const hit = await refetchGrokReply(post.grokAccount, post.grokStatusPath, post.grokStatusId);
    grokText = hit?.grokReply;
    if (hit?.grokReplyKey) post.grokReplyKey = hit.grokReplyKey;
  }
  if (!grokText || !post.parentNoteId) {
    state.pendingGrok = state.pendingGrok ?? [];
    state.pendingGrok.push({
      botId: scope,
      noteId: post.parentNoteId,
      grokReplyKey: post.grokReplyKey,
      grokReply: grokText,
      grokAccount: post.grokAccount,
      grokStatusPath: post.grokStatusPath,
      grokStatusId: post.grokStatusId,
    });
    await saveState(state);
    return;
  }
  await new Promise((r) => setTimeout(r, 2000));
  try {
    const rev = await bot.publishReply(post.parentNoteId, grokText);
    state.seen.add(post.grokReplyKey);
    state.pendingGrok = (state.pendingGrok ?? []).filter(
      (p) => p.grokReplyKey !== post.grokReplyKey || p.noteId !== post.parentNoteId,
    );
    await saveState(state);
    log(scope, `réponse @Grok publiée (${rev.id.slice(0, 10)}…)`);
  } catch (e) {
    log(scope, 'réponse @Grok échouée :', e instanceof Error ? e.message : e);
    state.pendingGrok = state.pendingGrok ?? [];
    state.pendingGrok.push({
      botId: scope,
      noteId: post.parentNoteId,
      grokReplyKey: post.grokReplyKey,
      grokReply: grokText,
      grokAccount: post.grokAccount,
      grokStatusPath: post.grokStatusPath,
      grokStatusId: post.grokStatusId,
    });
    await saveState(state);
  }
}

function grokMetaFromPost(post, personaId) {
  const parts = (post.key ?? '').split(':');
  const account =
    parts[1] ?? (personaId === 'iifbs' ? 'IIFBS_' : personaId === 'kuptokosmos' ? 'KuptoKosmos' : null);
  const statusId = parts.length >= 3 ? parts[parts.length - 1] : null;
  return {
    grokAccount: account,
    grokStatusPath: account && statusId ? `/${account}/status/${statusId}` : null,
    grokStatusId: statusId,
  };
}

async function processPendingGrok(active, state) {
  const queue = [...(state.pendingGrok ?? [])];
  if (!queue.length) return;
  for (const item of queue) {
    if (state.seen.has(item.grokReplyKey)) continue;
    const entry = active.find((e) => e.persona.id === item.botId);
    if (!entry) continue;
    let grokText = item.grokReply;
    if (!grokText && item.grokAccount && item.grokStatusPath) {
      const hit = await refetchGrokReply(item.grokAccount, item.grokStatusPath, item.grokStatusId);
      grokText = hit?.grokReply;
      if (hit?.grokReplyKey) item.grokReplyKey = hit.grokReplyKey;
    }
    if (!grokText || !item.noteId) continue;
    try {
      await new Promise((r) => setTimeout(r, 1500));
      const rev = await entry.bot.publishReply(item.noteId, grokText);
      state.seen.add(item.grokReplyKey);
      state.pendingGrok = (state.pendingGrok ?? []).filter((p) => p.grokReplyKey !== item.grokReplyKey);
      await saveState(state);
      log(item.botId, `réponse @Grok (file) publiée (${rev.id.slice(0, 10)}…)`);
    } catch (e) {
      log(item.botId, 'file @Grok encore en attente :', e instanceof Error ? e.message : e);
    }
  }
}

async function publishSelfReplies(bot, parentNoteId, selfReplies, state, scope) {
  if (!Array.isArray(selfReplies) || !selfReplies.length || !parentNoteId) return;
  for (const sr of selfReplies) {
    if (!sr?.text || state.seen.has(sr.key)) continue;
    if (Array.isArray(sr.altKeys) && sr.altKeys.some((k) => state.seen.has(k))) continue;
    try {
      await new Promise((r) => setTimeout(r, 1500));
      const rev = await bot.publishReply(parentNoteId, sr.text);
      state.seen.add(sr.key);
      for (const k of sr.altKeys ?? []) state.seen.add(k);
      await saveState(state);
      log(scope, `commentaire source publié (${rev.id.slice(0, 10)}…) : ${sr.text.split('\n')[0].slice(0, 70)}`);
    } catch (e) {
      log(scope, 'commentaire source échoué :', e instanceof Error ? e.message : e);
    }
  }
}

async function publishOne(entry, state) {
  const { persona, bot } = entry;
  const post = await persona.fetch(state.seen, {
    knownParentIds: new Set(Object.keys(state.nitterNoteIds ?? {})),
  });
  if (!post) {
    log(persona.id, 'aucun nouveau contenu trouvé pour ce créneau');
    return false;
  }
  const ev = await bot.publishNote(post.text, post.tags);
  state.seen.add(post.key);
  if (post.statusId) {
    state.nitterNoteIds = state.nitterNoteIds ?? {};
    state.nitterNoteIds[String(post.statusId)] = ev.id;
  }
  await saveState(state);
  await publishSelfReplies(bot, ev.id, post.selfReplies, state, persona.id);
  const grokMeta = grokMetaFromPost(post, persona.id);
  if (post.grokReplyKey && !state.seen.has(post.grokReplyKey)) {
    await publishGrokReplyIfAny(
      bot,
      { ...post, ...grokMeta, parentNoteId: ev.id },
      state,
      persona.id,
    );
  } else if (/@grok\b/i.test(post.text)) {
    await publishGrokReplyIfAny(
      bot,
      { ...post, ...grokMeta, grokReplyKey: post.grokReplyKey ?? `nitter:${grokMeta.grokAccount}:grok:${grokMeta.grokStatusId}`, parentNoteId: ev.id },
      state,
      persona.id,
    );
  }
  await saveState(state);
  await bot.setStatus(pickRandom(persona.moods), pickRandom(persona.music));
  log(persona.id, `note publiée (${ev.id.slice(0, 10)}…) : ${post.text.split('\n')[0].slice(0, 70)}`);
  return true;
}

async function cmdOnce() {
  const state = await loadState();
  const active = await bootBots();
  // Petit délai pour laisser les connexions WebSocket s'établir
  await new Promise((r) => setTimeout(r, 2500));
  for (const entry of active) {
    try {
      await publishOne(entry, state);
    } catch (e) {
      log(entry.persona.id, 'erreur publication :', e instanceof Error ? e.message : e);
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  for (const { bot } of active) bot.stop();
  log('system', 'mode --once terminé.');
}

async function cmdDaemon() {
  const state = await loadState();
  const active = await bootBots();

  // Initialise le prochain créneau (étalé sur 6h–48h au premier démarrage) si absent
  let changed = false;
  const pollBots = active.filter((e) => e.persona.fetchNew && e.persona.pollMin);

  for (const { persona } of active) {
    if (persona.liveOnly || persona.pollMin) continue;
    if (!state.nextPostAt[persona.id]) {
      state.nextPostAt[persona.id] = scheduleNext(6, Math.min(48, MAX_HOURS));
      changed = true;
    }
    const when = new Date(state.nextPostAt[persona.id]).toLocaleString('fr-FR');
    log(persona.id, `prochaine publication prévue vers ${when}`);
  }
  // Veilles en direct (sans attente 1-3 jours) : RappelConso + French Breaches
  const sophie = active.find((e) => e.persona.id === 'quotidien');
  if (sophie && !state.rappelConsoSince) {
    state.rappelConsoSince = new Date().toISOString();
    changed = true;
  }
  const breaches = active.find((e) => e.persona.id === 'breaches');
  if (breaches && !state.breachesSince) {
    state.breachesSince = new Date().toISOString();
    changed = true;
  }
  if (changed) await saveState(state);

  log(
    'system',
    `${active.length} animateurs en ligne (rythme : 1 post tous les ${MIN_HOURS}h–${MAX_HOURS}h, ${DAY_START_HOUR}h–${DAY_END_HOUR}h` +
      `${sophie ? ` ; RappelConso direct / ${RAPPELCONSO_POLL_MIN} min` : ''}` +
      `${breaches ? ` ; French Breaches direct / ${BREACHES_POLL_MIN} min` : ''}` +
      `${pollBots.length ? ` ; relais X / ${NITTER_POLL_MIN} min (${pollBots.map((e) => e.persona.id).join(', ')})` : ''}).`,
  );

  const checkRappelConso = async () => {
    if (!sophie) return;
    try {
      const fresh = await fetchNewRappelConso(state.seen, state.rappelConsoSince);
      for (const post of fresh) {
        const ev = await sophie.bot.publishNote(post.text, post.tags);
        state.seen.add(post.key);
        if (post.publishedAt && (!state.rappelConsoSince || Date.parse(post.publishedAt) > Date.parse(state.rappelConsoSince))) {
          state.rappelConsoSince = post.publishedAt;
        }
        await saveState(state);
        log('quotidien', `RappelConso direct publié (${ev.id.slice(0, 10)}…) : ${post.text.split('\n')[0].slice(0, 70)}`);
        if (fresh.length > 1) await new Promise((r) => setTimeout(r, 15_000));
      }
    } catch (e) {
      log('quotidien', 'erreur veille RappelConso :', e instanceof Error ? e.message : e);
    }
  };

  const checkPollBot = async (entry) => {
    const { persona, bot } = entry;
    if (!persona.fetchNew) return;
    try {
      const fresh = await persona.fetchNew(state.seen, {
        knownParentIds: new Set(Object.keys(state.nitterNoteIds ?? {})),
      });
      for (const post of fresh) {
        if (post.parentStatusId) {
          const parentNoteId = state.nitterNoteIds?.[String(post.parentStatusId)];
          if (!parentNoteId) continue;
          const rev = await bot.publishReply(parentNoteId, post.text);
          state.seen.add(post.key);
          if (post.statusId) {
            state.seen.add(`nitter:${persona.id}:${post.statusId}`);
          }
          await saveState(state);
          log(persona.id, `commentaire source rattaché (${rev.id.slice(0, 10)}…) : ${post.text.split('\n')[0].slice(0, 70)}`);
          if (fresh.length > 1) await new Promise((r) => setTimeout(r, 8_000));
          continue;
        }
        const ev = await bot.publishNote(post.text, post.tags);
        state.seen.add(post.key);
        if (post.statusId) {
          state.nitterNoteIds = state.nitterNoteIds ?? {};
          state.nitterNoteIds[String(post.statusId)] = ev.id;
        }
        await saveState(state);
        log(persona.id, `relais X publié (${ev.id.slice(0, 10)}…) : ${post.text.split('\n')[0].slice(0, 70)}`);
        await publishSelfReplies(bot, ev.id, post.selfReplies, state, persona.id);
        const grokMeta = grokMetaFromPost(post, persona.id);
        if (post.grokReplyKey && !state.seen.has(post.grokReplyKey)) {
          await publishGrokReplyIfAny(
            bot,
            { ...post, ...grokMeta, parentNoteId: ev.id },
            state,
            persona.id,
          );
        } else if (/@grok\b/i.test(post.text)) {
          await publishGrokReplyIfAny(
            bot,
            {
              ...post,
              ...grokMeta,
              grokReplyKey:
                post.grokReplyKey ?? `nitter:${grokMeta.grokAccount}:grok:${grokMeta.grokStatusId}`,
              parentNoteId: ev.id,
            },
            state,
            persona.id,
          );
        }
        if (fresh.length > 1) await new Promise((r) => setTimeout(r, 15_000));
      }
    } catch (e) {
      log(persona.id, 'erreur veille X :', e instanceof Error ? e.message : e);
    }
  };

  const checkPollBots = async () => {
    for (const entry of pollBots) await checkPollBot(entry);
    await processPendingGrok(active, state);
  };

  const checkFrenchBreaches = async () => {
    if (!breaches) return;
    try {
      const fresh = await fetchNewFrenchBreaches(state.seen, state.breachesSince);
      for (const post of fresh) {
        const ev = await breaches.bot.publishNote(post.text, post.tags);
        state.seen.add(post.key);
        if (post.publishedAt && (!state.breachesSince || Date.parse(post.publishedAt) > Date.parse(state.breachesSince))) {
          state.breachesSince = post.publishedAt;
        }
        await saveState(state);
        log('breaches', `alerte publiée (${ev.id.slice(0, 10)}…) : ${post.text.split('\n')[0].slice(0, 70)}`);
        if (fresh.length > 1) await new Promise((r) => setTimeout(r, 15_000));
      }
    } catch (e) {
      log('breaches', 'erreur veille French Breaches :', e instanceof Error ? e.message : e);
    }
  };

  const tick = async () => {
    const now = Date.now();
    for (const entry of active) {
      const { persona } = entry;
      if (persona.liveOnly || persona.pollMin) continue;
      const due = state.nextPostAt[persona.id] ?? 0;
      if (now < due) continue;

      state.nextPostAt[persona.id] = scheduleNext(MIN_HOURS, MAX_HOURS);
      await saveState(state);
      try {
        await publishOne(entry, state);
      } catch (e) {
        log(persona.id, 'erreur pendant la publication :', e instanceof Error ? e.message : e);
      }
      const nextStr = new Date(state.nextPostAt[persona.id]).toLocaleString('fr-FR');
      log(persona.id, `prochaine publication prévue vers ${nextStr}`);
    }
  };

  setTimeout(() => void tick(), 15_000);
  setTimeout(() => void checkRappelConso(), 25_000);
  setTimeout(() => void checkFrenchBreaches(), 35_000);
  setTimeout(() => {
    void checkPollBots();
    void processPendingGrok(active, state);
  }, 45_000);
  const timer = setInterval(() => void tick(), 5 * 60_000);
  const rcTimer = setInterval(() => void checkRappelConso(), Math.max(5, RAPPELCONSO_POLL_MIN) * 60_000);
  const brTimer = setInterval(() => void checkFrenchBreaches(), Math.max(5, BREACHES_POLL_MIN) * 60_000);
  const ntTimer = pollBots.length
    ? setInterval(() => void checkPollBots(), Math.max(5, NITTER_POLL_MIN) * 60_000)
    : null;

  const shutdown = () => {
    clearInterval(timer);
    clearInterval(rcTimer);
    clearInterval(brTimer);
    if (ntTimer) clearInterval(ntTimer);
    for (const { bot } of active) bot.stop();
    log('system', 'arrêt propre.');
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

/* ───────────── Point d'entrée ───────────── */

const args = process.argv.slice(2);
if (args[0] === 'init') {
  await cmdInit(args[1]);
} else if (args.includes('--dry-run')) {
  await cmdDryRun();
} else if (args.includes('--once')) {
  await cmdOnce();
} else {
  await cmdDaemon();
}
