export function hoursAgo(createdAt: number, now = Date.now()): number {
  return Math.max(0, (now / 1000 - createdAt) / 3600);
}

export function relativeTime(createdAt: number, now = Date.now()): string {
  const sec = Math.max(0, Math.floor(now / 1000 - createdAt));
  if (sec < 45) return 'à l’instant';
  if (sec < 3600) return `${Math.floor(sec / 60)} min`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} h`;
  const days = Math.floor(sec / 86400);
  if (days < 30) return `${days} j`;
  return new Date(createdAt * 1000).toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'short',
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
