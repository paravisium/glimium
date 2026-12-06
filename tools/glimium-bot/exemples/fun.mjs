// Bot de jeux : dés, pile ou face, boule magique, météo, confettis.
//   node --env-file=.env exemples/fun.mjs
import { Bot } from '../glimium-bot.mjs';

const bot = new Bot({ name: 'Copain', about: 'Dés, pile ou face, météo, confettis. Écris /aide.' });
const pick = (a) => a[Math.floor(Math.random() * a.length)];

bot.command('de', (m) => {
  const faces = Math.min(1000, Math.max(2, Number(m.args[0]) || 6));
  return m.reply(`🎲 ${1 + Math.floor(Math.random() * faces)} (sur ${faces})`);
}, 'lance un dé (/de 20 pour un d20)');

bot.command('pile', (m) => m.reply(pick(['🪙 Pile !', '🪙 Face !'])), 'pile ou face');

bot.command('boule', (m) =>
  m.rest ? m.reply(`🔮 ${pick(['Oui.', 'Non.', 'Sans aucun doute.', 'Redemande plus tard.', 'J’en doute fort.', 'C’est écrit.'])}`) : m.reply('Pose-moi une question : /boule vais-je gagner ?'),
'la boule magique répond à ta question');

bot.command('fete', (m) => m.wizz('confetti'), 'confettis !');

bot.command('meteo', async (m) => {
  const ville = m.rest || 'Paris';
  const geo = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=fr&name=${encodeURIComponent(ville)}`).then((r) => r.json());
  const lieu = geo.results?.[0];
  if (!lieu) return m.reply(`Je ne trouve pas « ${ville} ».`);
  const w = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lieu.latitude}&longitude=${lieu.longitude}&current=temperature_2m,wind_speed_10m`).then((r) => r.json());
  return m.reply(`🌤️ ${lieu.name} : ${w.current.temperature_2m} °C, vent ${w.current.wind_speed_10m} km/h`);
}, 'la météo maintenant (/meteo Lyon)');

bot.on('text', (m) => m.reply('Je ne connais pas ça. Écris /aide pour voir ce que je sais faire.'));
bot.on('effect', (m) => (m.fx === 'wizz' ? m.reply('Hé ! Ça secoue 😵') : m.wizz(m.fx)));

await bot.start();
