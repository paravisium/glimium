// Bot de rappels : « /rappel 10m sortir le gâteau » → il t'écrit (et te wizze) dans 10 minutes.
// Les rappels sont gardés dans rappels.json : ils survivent à un redémarrage.
//   node --env-file=.env exemples/rappel.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { Bot } from '../glimium-bot.mjs';

const FILE = 'rappels.json';
const bot = new Bot({ name: 'Rappel', about: 'Je te rappelle ce que tu veux, quand tu veux. Ex. : /rappel 2h appeler maman' });
let rappels = [];
try { rappels = JSON.parse(await readFile(FILE, 'utf8')); } catch { /* aucun */ }
const save = () => writeFile(FILE, JSON.stringify(rappels));
const UNITS = { s: 1, m: 60, min: 60, h: 3600, j: 86400, d: 86400 };

bot.command('rappel', async (m) => {
  const hit = m.rest.match(/^(\d+)\s*(s|min|m|h|j|d)\s+(.+)$/i);
  if (!hit) return m.reply('Exemple : /rappel 10m sortir le gâteau (s, m, h ou j)');
  const delay = Number(hit[1]) * UNITS[hit[2].toLowerCase()];
  if (delay > 365 * 86400) return m.reply('Un an maximum 🙂');
  rappels.push({ to: m.from, at: Date.now() + delay * 1000, text: hit[3] });
  await save();
  return m.reply(`C’est noté, je te le rappelle dans ${hit[1]} ${hit[2]} ⏰`);
}, 'programmer un rappel (/rappel 10m texte)');

bot.command('liste', (m) => {
  const mine = rappels.filter((r) => r.to === m.from);
  return m.reply(mine.length ? mine.map((r) => `• ${new Date(r.at).toLocaleString('fr-FR')} — ${r.text}`).join('\n') : 'Aucun rappel en attente.');
}, 'mes rappels en attente');

setInterval(async () => {
  const due = rappels.filter((r) => r.at <= Date.now());
  if (!due.length) return;
  rappels = rappels.filter((r) => r.at > Date.now());
  await save();
  for (const r of due) {
    await bot.effect(r.to, 'wizz');
    await bot.send(r.to, `⏰ Rappel : ${r.text}`);
  }
}, 15_000);

await bot.start();
