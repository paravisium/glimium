import { wrapManyEvents, unwrapEvent } from 'nostr-tools/nip59';
import type { Event as NostrEvent } from 'nostr-tools';
import { getPublicKey } from 'nostr-tools/pure';
import { getSecretKey } from '@/core/crypto/vault';
import { isDisplayableRumor, isTrustedRumor } from '@/core/crypto/dm-filter';

export interface DirectMessage {
  from: string;
  to: string;
  text: string;
  created_at: number;
  rumorId: string;
}

export function sealDirectMessageCopies(
  toPubkey: string,
  text: string,
): { wrap: NostrEvent; copies: NostrEvent[]; dm: DirectMessage } {
  const sk = getSecretKey();
  const from = getPublicKey(sk);
  const created_at = Math.floor(Date.now() / 1000);
  const rumor = {
    kind: 14,
    created_at,
    tags: [['p', toPubkey]],
    content: text,
  };
  const copies = wrapManyEvents(rumor, sk, [...new Set([toPubkey, from])]);
  const unwrapped = openGiftWrap(copies[0]);
  const dm: DirectMessage = unwrapped ?? {
    from,
    to: toPubkey,
    text,
    created_at,
    rumorId: copies[0]?.id ?? `${from}:${created_at}`,
  };
  dm.to = toPubkey;
  dm.text = text;
  return { wrap: copies[copies.length - 1] ?? copies[0], copies, dm };
}

export function sealDirectMessage(toPubkey: string, text: string): NostrEvent {
  return sealDirectMessageCopies(toPubkey, text).wrap;
}

export function openGiftWrap(wrap: NostrEvent): DirectMessage | null {
  try {
    const sk = getSecretKey();
    const rumor = unwrapEvent(wrap, sk);
    if (!isTrustedRumor(rumor, getPublicKey(sk))) return null;
    // Vus, « en train d'écrire », morceaux de fichier, wizz… : pas des bulles.
    if (!isDisplayableRumor(rumor)) return null;
    const to = rumor.tags.find((t) => t[0] === 'p')?.[1] ?? '';
    return {
      from: rumor.pubkey,
      to,
      text: rumor.content,
      created_at: rumor.created_at,
      rumorId: rumor.id,
    };
  } catch {
    return null;
  }
}

export function giftWrapWindow(createdAt: number): boolean {
  const delta = Math.abs(Date.now() / 1000 - createdAt);
  return delta <= 48 * 3600 + 3600;
}
