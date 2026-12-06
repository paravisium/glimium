/**
 * Exemple multi-instances : le MÊME bot (même clé GLIMIUM_BOT_KEY) lancé
 * à plusieurs endroits différents en même temps — zéro conflit (contrairement à Telegram) !
 *
 * Scénario 1 — Envoi depuis plusieurs scripts / crons / serveurs (mode: 'send') :
 *   node --env-file=.env glimium-bot.mjs send npub1... "☀️ Paris : 15°C"
 *   node --env-file=.env glimium-bot.mjs send npub1... "₿ BTC vient de passer 100 000 $"
 *
 * Scénario 2 — Commandes réparties sur plusieurs machines (mode: 'worker') :
 *   • Machine A (météo)   : node --env-file=.env exemples/multi-instances.mjs meteo
 *   • Machine B (bitcoin) : node --env-file=.env exemples/multi-instances.mjs btc
 *   Tu parles au MÊME bot dans Glimium : `/meteo` est traité par A, `/btc` par B !
 */
import { Bot } from '../glimium-bot.mjs';

const role = process.argv[2] ?? 'meteo';

const bot = new Bot({
  mode: 'worker', // Ne touche pas au profil du bot, n'envoie pas /aide en double
  statePath: `.state-${role}.json`,
});

if (role === 'meteo') {
  bot.command('meteo', async (m) => {
    const ville = m.rest || 'Paris';
    const res = await fetch(`https://wttr.in/${encodeURIComponent(ville)}?format=3&lang=fr`);
    await m.reply(res.ok ? `🌤️ ${(await res.text()).trim()}` : 'Météo indisponible.');
  }, 'météo d’une ville');
} else if (role === 'btc') {
  bot.command('btc', async (m) => {
    const res = await fetch('https://api.coinbase.com/v2/prices/BTC-EUR/spot');
    const j = await res.json();
    await m.reply(j?.data?.amount ? `₿ Bitcoin : ${Number(j.data.amount).toLocaleString('fr-FR')} €` : 'Prix BTC indisponible.');
  }, 'cours du Bitcoin en EUR');
}

await bot.start();
