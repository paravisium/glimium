import type { TrustDistance } from '@/core/storage/dexie-db';
import { hoursAgo } from '@/lib/time';

export interface RankInputs {
  trust: TrustDistance;
  replies: number;
  relays: number;
  zaps: number;
  hasMedia: boolean;
  createdAt: number;
  powBits?: number;
}

export interface RankWeights {
  recentBoost: number;
  debateDamp: number;
  mediaBoost: number;
  hidePolitics: boolean;
}

export const defaultWeights: RankWeights = {
  recentBoost: 1,
  debateDamp: 1,
  mediaBoost: 1,
  hidePolitics: false,
};

let currentWeights: RankWeights = { ...defaultWeights };

export function setRankWeights(w: Partial<RankWeights>): RankWeights {
  currentWeights = { ...currentWeights, ...w };
  return currentWeights;
}

export function getRankWeights(): RankWeights {
  return currentWeights;
}

function wotWeight(trust: TrustDistance): number {
  if (trust === 1) return 3;
  if (trust === 2) return 1.5;
  if (trust === 0) return 4;
  return 0.5;
}

export function edgeScore(input: RankInputs, weights: RankWeights = currentWeights): number {
  const media = input.hasMedia ? 15 * weights.mediaBoost : 0;
  const ageHours = hoursAgo(input.createdAt);
  const fresh = ageHours < 1 ? 24 : ageHours < 6 ? 8 : 0;
  const numer =
    wotWeight(input.trust) * 10 +
    input.replies * 3 * weights.debateDamp +
    input.relays * 4 +
    input.zaps * 6 +
    media +
    fresh;
  const age = ageHours / Math.max(0.25, weights.recentBoost);
  return numer / (age + 1.5) ** 1.4;
}

export function hasGhostOrPoc(tags: string[][], content: string): boolean {
  if (tags.some((t) => t[0] === 'ghost' || t[0] === 'poc')) return true;
  return /https?:\/\/\S+\.(jpg|jpeg|png|webp|gif|mp4|webm)/i.test(content);
}
