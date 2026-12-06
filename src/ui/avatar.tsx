import { useState } from 'react';
import { avatarSrc, identiconDataUrl } from '@/lib/persona';

export function Avatar({
  pubkey,
  picture,
  name,
  size = 36,
}: {
  pubkey: string;
  picture?: string;
  name?: string;
  size?: number;
}) {
  const [broken, setBroken] = useState(false);
  const src = broken ? identiconDataUrl(pubkey, size * 2) : avatarSrc(picture, pubkey);
  return (
    <img
      src={src}
      alt={name || ''}
      width={size}
      height={size}
      className="shrink-0 rounded-full bg-panel object-cover"
      style={{ width: size, height: size }}
      onError={() => setBroken(true)}
    />
  );
}
