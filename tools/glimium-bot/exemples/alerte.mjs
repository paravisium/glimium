/**
 * Bot d'alertes (ex. veille Leboncoin) : remplace un bot Telegram.
 *
 * - Écoute les DM Glimium (profil bot: true).
 * - HTTP : POST /notify { "text": "…", "images": [{ "data": "<base64>", "mime", "name" }] } → DM.
 *
 *   node --env-file=.env exemples/alerte.mjs
 *
 * Variables :
 *   GLIMIUM_BOT_KEY          nsec… (obligatoire)
 *   GLIMIUM_OWNER_NPUB       destinataire des alertes (npub1… ou hex) — sinon 1er DM
 *   GLIMIUM_NOTIFY_BIND      défaut 127.0.0.1 (0.0.0.0 si veille est sur une autre machine)
 *   GLIMIUM_NOTIFY_PORT      défaut 8788
 *   GLIMIUM_NOTIFY_TOKEN     jeton Bearer obligatoire si bind ≠ localhost
 *   GLIMIUM_BOT_RELAYS       relais séparés par des virgules (facultatif)
 *   GLIMIUM_EPHEMERAL_TTL    secondes après lecture (60 ou 300) — défaut 300 pour images alerte
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const _here = dirname(fileURLToPath(import.meta.url));
const _botMod =
  existsSync(join(_here, 'glimium-bot.mjs')) ? join(_here, 'glimium-bot.mjs') : join(_here, '..', 'glimium-bot.mjs');
const { Bot } = await import(pathToFileURL(_botMod).href);

const ownerFile = process.env.GLIMIUM_OWNER_FILE ?? '.glimium-owner';
function loadOwner() {
  const fromEnv = (process.env.GLIMIUM_OWNER_NPUB ?? '').trim();
  if (fromEnv) return fromEnv;
  try {
    return readFileSync(ownerFile, 'utf8').trim();
  } catch {
    return '';
  }
}
function saveOwner(npub) {
  writeFileSync(ownerFile, `${npub}\n`, { mode: 0o600 });
}

/** Destinataire des alertes : npub1… / hex, mis à jour au 1er DM si vide. */
let owner = loadOwner();
const bind = process.env.GLIMIUM_NOTIFY_BIND ?? '127.0.0.1';
const port = Number(process.env.GLIMIUM_NOTIFY_PORT ?? '8788') || 8788;
const token = (process.env.GLIMIUM_NOTIFY_TOKEN ?? '').trim();
const needToken = bind !== '127.0.0.1' && bind !== '::1';
const EPHEMERAL_TTL = (() => {
  const v = Number(process.env.GLIMIUM_EPHEMERAL_TTL ?? '300');
  return v === 60 || v === 300 ? v : 300;
})();

if (needToken && !token) {
  console.error('GLIMIUM_NOTIFY_TOKEN obligatoire quand le bind n’est pas localhost.');
  process.exit(1);
}

const bot = new Bot({
  name: 'Alerte Leboncoin',
  about: 'Alertes logements · écris /ping pour tester. Les nouvelles annonces arrivent ici.',
  statePath: process.env.GLIMIUM_BOT_STATE ?? '.glimium-bot-state.json',
  // Si le proprio est connu : uniquement lui. Sinon ouvert le temps du 1er contact.
  allow: owner ? [owner] : [],
});

bot.command('ping', async (m) => {
  await m.reply('pong — bot en ligne.');
}, 'vérifie que le bot répond');

bot.command('qui', async (m) => {
  await m.reply(
    `Je suis ${bot.npub}\nAlertes → ${owner || '(personne — envoie-moi un message pour t’enregistrer)'}`,
  );
}, 'affiche mon npub et le destinataire des alertes');

bot.on('text', async (m) => {
  if (!owner) {
    owner = m.npub;
    saveOwner(owner);
    bot.opts.log(`propriétaire enregistré : ${owner}`);
    await m.reply(`OK — tu es le destinataire des alertes.\nMon npub : ${bot.npub}\nEssaie /ping.`);
    return;
  }
  // Comparer en hex (m.from) ou npub selon ce qui est stocké.
  if (m.from !== owner && m.npub !== owner) return;
  await m.reply('Reçu. Les alertes partent automatiquement ; /ping pour tester.');
});

bot.on('ready', () => {
  const server = createServer(async (req, res) => {
    const ok = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'GET' && (req.url === '/' || req.url === '/health')) {
      return ok(200, { ok: true, bot: bot.npub, owner: owner || null });
    }
    if (req.method !== 'POST' || req.url?.split('?')[0] !== '/notify') {
      return ok(404, { ok: false, error: 'not found' });
    }
    if (token) {
      const auth = req.headers.authorization ?? '';
      const got = auth.startsWith('Bearer ') ? auth.slice(7) : String(req.headers['x-glimium-token'] ?? '');
      if (got !== token) return ok(401, { ok: false, error: 'unauthorized' });
    } else if (needToken) {
      return ok(401, { ok: false, error: 'unauthorized' });
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let text = '';
    let to = owner;
    let images = [];
    let msgTtl = 0;
    try {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (req.headers['content-type']?.includes('application/json')) {
        const j = JSON.parse(raw || '{}');
        text = String(j.text ?? j.message ?? '');
        if (j.to) to = String(j.to).trim();
        if (Array.isArray(j.images)) images = j.images;
        const t = Number(j.ttl ?? 0);
        if (t === 60 || t === 300) msgTtl = t;
        else if (images.length || String(j.text ?? j.message ?? '').trim()) msgTtl = EPHEMERAL_TTL;
      } else {
        text = raw;
      }
    } catch {
      return ok(400, { ok: false, error: 'json invalide' });
    }
    text = text.trim();
    if (!text && !images.length) return ok(400, { ok: false, error: 'text ou images requis' });
    if (!to) {
      return ok(503, {
        ok: false,
        error: 'pas de propriétaire (écris d’abord au bot dans Glimium, ou GLIMIUM_OWNER_NPUB)',
      });
    }
    try {
      let sent = 0;
      for (const img of images.slice(0, 6)) {
        const b64 = String(img?.data ?? '').trim();
        if (!b64) continue;
        const buf = Buffer.from(b64, 'base64');
        if (buf.length < 32) continue;
        const mime = String(img?.mime ?? 'image/jpeg').trim() || 'image/jpeg';
        const name = String(img?.name ?? 'photo.jpg').trim() || 'photo.jpg';
        const imgTtl = Number(img?.ttl ?? msgTtl);
        const ttl = imgTtl === 60 || imgTtl === 300 ? imgTtl : images.length ? EPHEMERAL_TTL : 0;
        await bot.sendFile(to, new Uint8Array(buf), mime, name, { ttl });
        sent += 1;
      }
      const capTtl = msgTtl === 60 || msgTtl === 300 ? msgTtl : 0;
      if (text) await bot.send(to, text.slice(0, 20000), { ttl: capTtl || undefined });
      return ok(200, { ok: true, images: sent });
    } catch (e) {
      bot.opts.log('notify fail :', e instanceof Error ? e.message : e);
      return ok(502, { ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  });
  server.listen(port, bind, () => {
    bot.opts.log(`notify HTTP → http://${bind}:${port}/notify`);
  });
});

await bot.start();
if (owner) bot.opts.log(`alertes → ${owner}`);
else bot.opts.log('aucun propriétaire : écris au bot depuis Glimium pour t’enregistrer');
