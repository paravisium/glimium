export function eTags(tags: string[][]): string[][] {
  return tags.filter((t) => t[0] === 'e' && t[1]);
}

export function parentId(tags: string[][]): string | null {
  const e = eTags(tags);
  if (!e.length) return null;
  const reply = e.find((t) => t[3] === 'reply');
  if (reply) return reply[1];
  const root = e.find((t) => t[3] === 'root');
  if (root) return root[1];
  return e[e.length - 1][1];
}

export function rootId(tags: string[][]): string | null {
  const e = eTags(tags);
  if (!e.length) return null;
  const root = e.find((t) => t[3] === 'root');
  if (root) return root[1];
  return e[0][1];
}

export function isReplyNote(kind: number, tags: string[][]): boolean {
  return kind === 1 && parentId(tags) !== null;
}

export function replyTags(
  root: { id: string; pubkey: string },
  parent?: { id: string; pubkey: string },
): string[][] {
  const p = parent ?? root;
  const tags: string[][] = [
    ['e', root.id, '', 'root'],
    ['e', p.id, '', 'reply'],
    ['p', root.pubkey],
  ];
  if (p.pubkey !== root.pubkey) tags.push(['p', p.pubkey]);
  return tags;
}
