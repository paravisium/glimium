/** Miroir synchrone de la liste d’abonnements (évite une course async à la réception de groupe). */
let follows: string[] = [];

export function setFollowsCache(next: string[]): void {
  follows = next.map((p) => p.toLowerCase());
}

export function getFollowsCache(): string[] {
  return follows;
}

export function isFollowed(pubkey: string): boolean {
  const pk = pubkey.toLowerCase();
  return follows.includes(pk);
}
