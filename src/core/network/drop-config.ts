/**
 * Boîtes aux lettres (« dead drops ») de Catacombium.
 *
 * Quand tous les relais connus sont bloqués, l’app va chercher une nouvelle liste de relais
 * à ces endroits. Chaque liste est SIGNÉE par la clé de publication ci-dessous : un censeur
 * qui modifierait une boîte ne peut pas injecter de faux relais, l’app les rejette.
 *
 * Pour publier une liste : `npm run drop -- keygen` puis `npm run drop -- make <clé> wss://…`.
 * Le script affiche exactement quoi coller dans chaque canal.
 */

/** Clé(s) publique(s) hex autorisée(s) à signer les listes. Plusieurs = rotation possible. */
export const DROP_PUBLISHER_PUBKEYS: string[] = [
  '058d7420fb401eb6d982364d1b3f33b5bcade9041dfbb842d6af8508c1a8cfa8',
];

/** Fichiers bruts sur des forges / pastebins (Gist GitHub, Codeberg, GitLab…). */
export const DROP_HTTPS_URLS: string[] = [
  'https://paravisium.com/catacombium-relays.txt',
];

/** Enregistrements DNS TXT, lus via DNS-over-HTTPS (le FAI ne voit pas la requête). */
export const DROP_TXT_HOSTS: string[] = ['_catacomb.paravisium.com', 'relays.paravisium.com'];

/** Noms ENS (.eth) : la liste est stockée dans l’enregistrement texte `catacombium`. */
export const DROP_ENS_NAMES: string[] = [
  // 'catacombium.eth',
];
export const DROP_ENS_TEXT_KEY = 'catacombium';

/** Nœuds Ethereum publics utilisés pour lire l’ENS, essayés dans l’ordre. */
export const ETH_RPC_URLS = [
  'https://ethereum-rpc.publicnode.com',
  'https://eth.llamarpc.com',
  'https://rpc.ankr.com/eth',
  'https://cloudflare-eth.com',
];

/** Événement Nostr remplaçable (kind 30078) signé par la clé de publication. */
export const DROP_NOSTR_D = 'catacomb-relays';

/**
 * Anciennes sources en clair (non signées). Utilisées seulement si aucune liste signée
 * n’a été trouvée, et jamais pour remplacer les relais déjà connus.
 */
export const LEGACY_PLAIN_URLS = ['https://codeberg.org/api/v1/repos/nostr/relays/raw/relays.json'];

/**
 * Clé d’obfuscation AES-GCM embarquée. Elle n’apporte PAS de secret (elle est dans le code) :
 * elle sert à ce que la boîte ne contienne aucun « wss:// » lisible, que des filtres
 * automatiques par mot-clé pourraient repérer. L’authenticité vient de la signature.
 */
export const DROP_OBFUSCATION_KEY_HEX = 'd0ff5031e7ef2dcdf1aecfbbf1376774c4204f4fa4bdcb9fcbe096812ba1989a';
