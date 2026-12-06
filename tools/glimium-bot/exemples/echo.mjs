// Le bot le plus simple : il répète ce qu'on lui écrit, et renvoie les wizz.
//   node --env-file=.env exemples/echo.mjs
import { Bot } from '../glimium-bot.mjs';

const bot = new Bot({ name: 'Écho', about: 'Je répète tout ce que tu m’écris. Essaie /aide.' });

bot.on('text', (m) => m.reply(`🔁 ${m.text}`));
bot.on('effect', (m) => m.wizz(m.fx)); // un wizz reçu = un wizz renvoyé
bot.on('file', (m) => m.reply(`Joli fichier (${m.file?.mime}) ! Mais je ne sais que répéter du texte.`));
bot.command('wizz', (m) => m.wizz(), 'je te fais trembler l’écran');

await bot.start();
