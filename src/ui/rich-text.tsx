/**
 * Texte avec liens cliquables (https://…, http://…, www.…).
 * Le lien s'ouvre dans le navigateur du système ; le clic ne déclenche pas l'action de la bulle
 * ou de la publication qui le contient.
 */
import { Fragment } from 'react';
import { openLink } from '@/lib/open-link';

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"']+/giu;

/** Retire la ponctuation collée à la fin d'un lien (« voir https://x.fr. ») sans casser « (…) » équilibrées. */
function trimUrl(raw: string): string {
  let u = raw;
  for (;;) {
    const last = u.slice(-1);
    if (/[.,;:!?…»"'\]}]/.test(last)) u = u.slice(0, -1);
    else if (last === ')' && (u.match(/\(/g)?.length ?? 0) < (u.match(/\)/g)?.length ?? 0)) u = u.slice(0, -1);
    else return u;
  }
}

function label(url: string): string {
  const s = url.replace(/^https?:\/\//i, '').replace(/^www\./i, 'www.').replace(/\/$/, '');
  return s.length > 48 ? `${s.slice(0, 45)}…` : s;
}

export function splitLinks(text: string): ({ text: string } | { url: string; shown: string })[] {
  const out: ({ text: string } | { url: string; shown: string })[] = [];
  let at = 0;
  for (const m of text.matchAll(URL_RE)) {
    const raw = trimUrl(m[0]);
    const start = m.index ?? 0;
    if (start > at) out.push({ text: text.slice(at, start) });
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    out.push({ url, shown: label(raw) });
    at = start + raw.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

const TAG_RE = /(^|[\s([{\u2014–-])(#[\p{L}\p{N}_-]{2,40})/gu;

function renderTags(text: string, onTag?: (tag: string) => void) {
  const parts: (string | { tag: string })[] = [];
  let at = 0;
  for (const m of text.matchAll(TAG_RE)) {
    const start = (m.index ?? 0) + m[1].length;
    const tag = m[2];
    if (start > at) parts.push(text.slice(at, start));
    parts.push({ tag });
    at = start + tag.length;
  }
  if (!parts.length) return text;
  if (at < text.length) parts.push(text.slice(at));
  return parts.map((p, idx) =>
    typeof p === 'string' ? (
      <Fragment key={idx}>{p}</Fragment>
    ) : onTag ? (
      <button
        key={idx}
        type="button"
        className="rich-tag"
        onClick={(e) => {
          e.stopPropagation();
          onTag(p.tag.slice(1));
        }}
      >
        {p.tag}
      </button>
    ) : (
      <span key={idx} className="rich-tag">
        {p.tag}
      </span>
    ),
  );
}

export function RichText({
  text,
  ephemeral = false,
  onTag,
}: {
  text: string;
  ephemeral?: boolean;
  onTag?: (tag: string) => void;
}) {
  return (
    <>
      {splitLinks(text).map((p, i) =>
        'url' in p ? (
          <a
            key={i}
            href={p.url}
            className="rich-link"
            rel="noopener noreferrer nofollow"
            target="_blank"
            title={ephemeral ? undefined : p.url}
            draggable={!ephemeral}
            onDragStart={ephemeral ? (e) => e.preventDefault() : undefined}
            onCopy={ephemeral ? (e) => e.preventDefault() : undefined}
            onCut={ephemeral ? (e) => e.preventDefault() : undefined}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (!ephemeral && window.getSelection?.()?.toString().trim()) return;
              openLink(p.url);
            }}
          >
            {p.shown}
          </a>
        ) : (
          <Fragment key={i}>{renderTags(p.text, onTag)}</Fragment>
        ),
      )}
    </>
  );
}
