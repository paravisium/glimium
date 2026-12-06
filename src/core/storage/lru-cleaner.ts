import { db } from '@/core/storage/dexie-db';
import { cacheUsage } from '@/core/media-swarm/chunk-manager';

export const CACHE_CAP = 250 * 1024 * 1024;

export async function enforceCacheCap(cap = CACHE_CAP): Promise<number> {
  let used = await cacheUsage();
  if (used <= cap) return 0;
  const rows = await db.media_chunks.orderBy('last_accessed').toArray();
  let purged = 0;
  for (const row of rows) {
    if (row.owned) continue;
    await db.media_chunks.delete(row.id);
    used -= row.byte_size;
    purged += row.byte_size;
    if (used <= cap * 0.85) break;
  }
  return purged;
}
