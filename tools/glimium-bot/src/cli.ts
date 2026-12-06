/**
 * Point d'entrée du fichier unique `glimium-bot.mjs` :
 *  - importé : fournit la classe Bot ;
 *  - lancé directement : petites commandes (init, qui).
 */
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { nsecEncode, npubEncode, decode } from 'nostr-tools/nip19';
export * from './bot';

export function generateKeyPair(): { nsec: string; npub: string; pubkey: string } {
  const sk = generateSecretKey();
  const pubkey = getPublicKey(sk);
  return { nsec: nsecEncode(sk), npub: npubEncode(pubkey), pubkey };
}

async function main(argv: string[]): Promise<void> {
  const fs = await import('node:fs/promises');
  const cmd = argv[0] ?? 'aide';
  if (cmd === 'init') {
    const path = argv[1] ?? '.env';
    try {
      await fs.access(path);
      console.log(`${path} existe déjà : je n'y touche pas (la clé de ton bot est dedans).`);
      return;
    } catch {
      /* on le crée */
    }
    const sk = generateSecretKey();
    await fs.writeFile(path, `# Clé secrète du bot : ne la partage jamais, ne la mets jamais sur GitHub.\nGLIMIUM_BOT_KEY=${nsecEncode(sk)}\n# Relais (facultatif, séparés par des virgules)\n# GLIMIUM_BOT_RELAYS=wss://relay.damus.io,wss://nos.lol\n`, { mode: 0o600 });
    console.log(`Clé créée dans ${path} (lisible par toi seul).`);
    console.log(`Identifiant public du bot : ${npubEncode(getPublicKey(sk))}`);
    console.log('Ajoute ce npub dans Glimium pour lui écrire.');
    return;
  }
  if (cmd === 'qui') {
    const raw = (process.env.GLIMIUM_BOT_KEY ?? '').trim();
    if (!raw) return console.log('GLIMIUM_BOT_KEY absente (lance : node --env-file=.env glimium-bot.mjs qui)');
    const d = raw.startsWith('nsec') ? decode(raw) : null;
    const sk = d && d.type === 'nsec' ? d.data : Uint8Array.from(raw.match(/../g)!.map((h) => parseInt(h, 16)));
    console.log(npubEncode(getPublicKey(sk)));
    return;
  }
  if (cmd === 'hex') {
    const d = decode(String(argv[1] ?? ''));
    if (d.type !== 'npub') return console.log('Donne un npub1…');
    console.log(d.data);
    return;
  }
  if (cmd === 'send') {
    const to = argv[1];
    const text = argv.slice(2).join(' ').trim();
    if (!to || !text) {
      console.log('Usage : node --env-file=.env glimium-bot.mjs send <npub1…> "ton message"');
      process.exit(1);
    }
    const { Bot } = await import('./bot');
    const bot = new Bot({ mode: 'send', log: () => {} });
    await bot.start();
    await bot.send(to, text);
    bot.stop();
    console.log('✓ Message chiffré envoyé.');
    return;
  }
  console.log(`glimium-bot
  node glimium-bot.mjs init                           crée .env avec une nouvelle clé de bot
  node --env-file=.env glimium-bot.mjs qui            affiche le npub du bot
  node --env-file=.env glimium-bot.mjs send <npub> "…" envoie un DM chiffré (multi-instances sans conflit)
  node glimium-bot.mjs hex npub1…                     convertit un npub en clé hex
Voir docs/DEV-BOTS.md`);
}

const self = import.meta.url;
const run = process.argv[1] ? new URL(`file://${(await import('node:path')).resolve(process.argv[1])}`).href : '';
if (self === run) await main(process.argv.slice(2));
