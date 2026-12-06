export interface StarterPack {
  id: string;
  /** Hashtag de la liste NIP-51 correspondante, publié par le réseau. */
  tag: string;
  title: string;
  kicker: string;
  follows: string[];
}

/** Packs d’intérêts. Les suivis viennent des listes NIP-51 taguées #catacomb-*, jamais de comptes extérieurs. */
export const STARTER_PACKS: StarterPack[] = [
  { id: 'actu', tag: 'catacomb-actu', title: 'Actu', kicker: 'Enquêtes, géopolitique, faits vérifiés', follows: [] },
  { id: 'tech', tag: 'catacomb-tech', title: 'Tech & libertés', kicker: 'Outils pour rester libre en ligne', follows: [] },
  { id: 'debats', tag: 'catacomb-debats', title: 'Débats', kicker: 'Les idées qui dérangent, discutées', follows: [] },
  { id: 'humour', tag: 'catacomb-humour', title: 'Humour', kicker: 'Satire, absurde, second degré', follows: [] },
  { id: 'culture', tag: 'catacomb-culture', title: 'Culture', kicker: 'Textes longs, images, vie quotidienne', follows: [] },
];
