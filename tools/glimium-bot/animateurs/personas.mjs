/**
 * Les 5 personas animateurs du fil social Glimium.
 * Chacun a son domaine, son rythme, sa photo de profil et ses humeurs (NIP-38).
 *
 * Les photos par défaut peuvent être remplacées dans `.env` via :
 *   BOT_TECH_PICTURE=https://...
 *   BOT_ESPACE_PICTURE=https://...
 *   BOT_CULTURE_PICTURE=https://...
 *   BOT_BONSPLANS_PICTURE=https://...
 *   BOT_QUOTIDIEN_PICTURE=https://...
 */
import {
  fetchTech,
  fetchEspace,
  fetchCulture,
  fetchBonsPlans,
  fetchQuotidien,
  fetchFrenchBreaches,
  fetchGrapheneOS,
  fetchClandestine,
  fetchTribunePop,
  fetchKuptoKosmos,
  fetchIIFBS,
  fetchNewKuptoKosmos,
  fetchNewIIFBS,
} from './sources.mjs';

export const PERSONAS = [
  {
    id: 'tech',
    envKey: 'BOT_TECH_KEY',
    name: 'Camille Laurent',
    about: 'Veille logiciels libres, vie privée et actus tech francophones. · Veille auto',
    picture: process.env.BOT_TECH_PICTURE || 'https://randomuser.me/api/portraits/women/44.jpg',
    hours: [9, 17],
    moods: ['En veille tech & libre', 'Lit LinuxFr avec un café', 'Bidouille sur Linux'],
    music: ['Daft Punk - Veridis Quo', 'Kraftwerk - Computer Love', 'Lofi Coding Radio'],
    dmReply: 'Salut ! Je suis un compte de veille automatisée (tech & logiciel libre). Je partage des articles sur le fil chaque jour — n’hésite pas à réagir là-bas !',
    fetch: fetchTech,
  },
  {
    id: 'espace',
    envKey: 'BOT_ESPACE_KEY',
    name: 'Lucas Moreau',
    about: 'Astronomie, espace, sciences et alertes aurores boréales. · Veille auto',
    picture: process.env.BOT_ESPACE_PICTURE || 'https://randomuser.me/api/portraits/men/32.jpg',
    hours: [11, 20],
    moods: ['La tête dans les étoiles', 'Observe le ciel du soir', 'Vérifie l’indice Kp'],
    music: ['Hans Zimmer - Cornfield Chase', 'M83 - Outro', 'Jean-Michel Jarre - Oxygène'],
    dmReply: 'Coucou ! Je suis un bot de veille espace & sciences. Je poste la photo NASA du jour et les actus astro sur le fil public.',
    fetch: fetchEspace,
  },
  {
    id: 'culture',
    envKey: 'BOT_CULTURE_KEY',
    name: 'Inès Benali',
    about: 'Analyses sourcées (laconfrerie.org), décryptages et culture. · Veille auto',
    picture: process.env.BOT_CULTURE_PICTURE || 'https://randomuser.me/api/portraits/women/68.jpg',
    moods: ['Lit un papier sur laconfrerie.org', 'Plongée dans les sources', 'Décryptage du jour'],
    music: ['Yann Tiersen - Comptine d’un autre été', 'Ludovico Einaudi - Nuvole Bianche'],
    dmReply: 'Bonjour ! Je suis un compte automatisé qui partage régulièrement des analyses de laconfrerie.org et des sujets culturels sur le fil.',
    fetch: fetchCulture,
  },
  {
    id: 'bonsplans',
    envKey: 'BOT_BONSPLANS_KEY',
    name: 'Thomas Girard',
    about: 'Jeux gratuits PC/indés et bons plans du moment. · Veille auto',
    picture: process.env.BOT_BONSPLANS_PICTURE || 'https://randomuser.me/api/portraits/men/75.jpg',
    hours: [13, 19],
    moods: ['À l’affût des jeux gratuits', 'Teste un jeu indé', 'Chasse aux bons plans'],
    music: ['C418 - Sweden', 'Lena Raine - First Steps', 'Kavinsky - Nightcall'],
    dmReply: 'Salut ! Je relaie automatiquement les jeux gratuits du moment (Steam, Epic, GOG, itch.io) sur le fil social.',
    fetch: fetchBonsPlans,
  },
  {
    id: 'quotidien',
    envKey: 'BOT_QUOTIDIEN_KEY',
    name: 'Sophie Mercier',
    about: 'Alertes rappels alimentaires (RappelConso), idées cuisine et petites questions du jour. · Veille auto',
    picture: process.env.BOT_QUOTIDIEN_PICTURE || 'https://randomuser.me/api/portraits/women/26.jpg',
    moods: ['Surveille RappelConso', 'Café & papotage', 'Cherche une idée pour le dîner'],
    music: ['Clara Luciani - La Grenade', 'Pomme - Ceux qui rêvent', 'Vianney - Beau-papa'],
    dmReply: 'Hello ! Je suis un compte automatisé qui relaie les rappels alimentaires officiels (RappelConso), des idées recettes et des questions sur le fil.',
    fetch: fetchQuotidien,
  },
  {
    id: 'breaches',
    envKey: 'BOT_BREACHES_KEY',
    name: 'French Breaches',
    about: 'Alertes fuites de données en France (frenchbreaches.com). · Veille auto',
    picture: process.env.BOT_BREACHES_PICTURE || 'https://frenchbreaches.com/assets/logo_frenchbreaches-325w.webp',
    liveOnly: true,
    moods: ['Surveille les fuites de données', 'Veille cybersécurité France'],
    music: ['Mr. Robot OST - Main Theme'],
    dmReply: 'Bonjour ! Je suis un bot de veille automatisée qui relaie en direct les alertes de fuites de données depuis frenchbreaches.com.',
    fetch: fetchFrenchBreaches,
  },
  {
    id: 'grapheneos',
    envKey: 'BOT_GRAPHENEOS_KEY',
    name: 'GrapheneOS',
    about: 'Relais officiel des sorties et annonces GrapheneOS (grapheneos.org / @GrapheneOS). · Veille auto',
    picture:
      process.env.BOT_GRAPHENEOS_PICTURE ||
      'https://grapheneos.social/system/accounts/avatars/109/415/078/265/909/169/original/c74b93c7870e37a0.png',
    moods: ['Sécurité & vie privée mobile', 'Surveille les sorties GrapheneOS'],
    music: ['Boards of Canada - Roygbiv'],
    dmReply: 'Bonjour ! Je suis un bot de veille automatisée qui relaie les sorties et annonces officielles de GrapheneOS (grapheneos.org).',
    fetch: fetchGrapheneOS,
  },
  {
    id: 'clandestine',
    envKey: 'BOT_CLANDESTINE_KEY',
    name: 'Clandestine',
    about: 'Relais de la newsletter Clandestine (bioclandestine.substack.com / @akaclandestine). · Veille auto',
    picture:
      process.env.BOT_CLANDESTINE_PICTURE ||
      'https://substack-post-media.s3.amazonaws.com/public/images/7573e33b-2f75-41a6-b4ed-28abf60dc6fc_400x400.png',
    moods: ['Nouvelle publication Substack', 'Analyses & géopolitique'],
    music: ['Hans Zimmer - Time'],
    dmReply: 'Bonjour ! Je suis un bot de veille automatisée qui relaie les articles de bioclandestine.substack.com.',
    fetch: fetchClandestine,
  },
  {
    id: 'tribunepop',
    envKey: 'BOT_TRIBUNEPOP_KEY',
    name: 'Tribune Populaire',
    about: 'Relais du canal officiel Tribune Populaire (t.me/TribunePop23). · Veille auto',
    picture: process.env.BOT_TRIBUNEPOP_PICTURE || 'https://t.me/i/userpic/320/TribunePop23.jpg',
    moods: ['Veille actu Tribune Populaire'],
    music: [],
    dmReply: 'Bonjour ! Je suis un bot de veille automatisée qui relaie les publications du canal Telegram t.me/TribunePop23.',
    fetch: fetchTribunePop,
  },
  {
    id: 'kuptokosmos',
    envKey: 'BOT_KUPTOKOSMOS_KEY',
    name: 'Kupto Kosmos',
    about: 'Relais de @KuptoKosmos (veille via nitter.click). · Veille auto',
    picture:
      process.env.BOT_KUPTOKOSMOS_PICTURE ||
      'https://pbs.twimg.com/profile_images/1997486778844884992/c_Gs1jjv_normal.jpg',
    moods: ['Veille Kosmos', 'Relais @KuptoKosmos'],
    music: [],
    dmReply: 'Bonjour ! Je suis un bot de veille automatisée qui relaie les posts publics de @KuptoKosmos sur le fil Glimium.',
    fetch: fetchKuptoKosmos,
    fetchNew: fetchNewKuptoKosmos,
    pollMin: Number(process.env.NITTER_POLL_MIN ?? 30),
  },
  {
    id: 'iifbs',
    envKey: 'BOT_IIFBS_KEY',
    name: 'IIFBS',
    about: 'Relais de @IIFBS_ (veille via nitter.click). · Veille auto',
    picture:
      process.env.BOT_IIFBS_PICTURE ||
      'https://pbs.twimg.com/profile_images/1472288858393952257/5PlNrTuQ_normal.jpg',
    moods: ['Veille IIFBS', 'Relais @IIFBS_'],
    music: [],
    dmReply: 'Bonjour ! Je suis un bot de veille automatisée qui relaie les posts publics de @IIFBS_ sur le fil Glimium.',
    fetch: fetchIIFBS,
    fetchNew: fetchNewIIFBS,
    pollMin: Number(process.env.NITTER_POLL_MIN ?? 30),
  },
];
