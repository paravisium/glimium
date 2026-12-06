// Bot de diffusion (une chaîne façon Telegram, mais en messages privés chiffrés) :
// les gens s'abonnent avec /abonner ; toi seul (ADMIN) publies avec /annonce.
//   ADMIN=npub1… node --env-file=.env exemples/diffusion.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { Bot } from '../glimium-bot.mjs';

const FILE = 'abonnes.json';
const bot = new Bot({ name: 'Les nouvelles', about: 'Les annonces du club. /abonner pour les recevoir.' });
let abonnes = new Set();
try { abonnes = new Set(JSON.parse(await readFile(FILE, 'utf8'))); } catch { /* aucun */ }
const save = () => writeFile(FILE, JSON.stringify([...abonnes]));

bot.command('abonner', async (m) => { abonnes.add(m.from); await save(); return m.reply('✅ Tu recevras les annonces. /desabonner pour arrêter.'); }, 'recevoir les annonces');
bot.command('desabonner', async (m) => { abonnes.delete(m.from); await save(); return m.reply('C’est fait, plus d’annonces.'); }, 'ne plus les recevoir');
bot.command('annonce', async (m) => {
  if (m.npub !== process.env.ADMIN && m.from !== process.env.ADMIN) return m.reply('Seul l’administrateur peut annoncer.');
  let n = 0;
  for (const to of abonnes) {
    await bot.send(to, `📣 ${m.rest}`);
    n++;
    await new Promise((r) => setTimeout(r, 300)); // politesse envers les relais
  }
  return m.reply(`Envoyé à ${n} abonné(s).`);
});

await bot.start();
