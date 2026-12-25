/**
 * Sources gratuites (RSS/Atom & APIs ouvertes) pour les 5 animateurs Glimium.
 * Zéro dépendance externe — Node >= 22 uniquement.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __sourcesDir = path.dirname(fileURLToPath(import.meta.url));

const UA = 'GlimiumAnimateurs/1.0 (+https://glimium.paravisium.com)';
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const NITTER_BASE = 'https://nitter.click';
const NITTER_COOKIE_JAR =
  process.env.NITTER_COOKIE_JAR ||
  path.join(process.env.ANIMATEURS_STATE_DIR || path.join(__sourcesDir, 'state'), 'nitter-click.cookies');

async function curlNitterGet(pathOrUrl, referer) {
  await fs.mkdir(path.dirname(NITTER_COOKIE_JAR), { recursive: true });
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${NITTER_BASE}${pathOrUrl}`;
  const args = [
    '-sS',
    '-m',
    '40',
    '-L',
    '-c',
    NITTER_COOKIE_JAR,
    '-b',
    NITTER_COOKIE_JAR,
    '-A',
    BROWSER_UA,
    '-H',
    'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    '-H',
    'Accept-Language: fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
  ];
  if (referer) {
    args.push('-H', `Referer: ${referer}`);
  }
  args.push(url);
  const { stdout } = await execFileAsync('curl', args, { maxBuffer: 12 * 1024 * 1024 });
  return stdout;
}

async function fetchNitterTimelineHtml(usernameOrPath) {
  const profilePath = usernameOrPath.startsWith('/')
    ? usernameOrPath
    : `/${encodeURIComponent(usernameOrPath)}`;
  let html = await curlNitterGet(profilePath, `${NITTER_BASE}/`);
  for (let attempt = 0; attempt < 4; attempt++) {
    const m = html.match(/href="(\/[^"?]+\?__aragorn=[^"]+)"/);
    if (m) {
      html = await curlNitterGet(m[1], `${NITTER_BASE}${profilePath}`);
      if (html.length > 1000) break;
    } else if (html.length > 1000 && !/seem like a bot/i.test(html)) {
      break;
    }
    await new Promise((r) => setTimeout(r, 900 + attempt * 400));
    html = await curlNitterGet(profilePath, `${NITTER_BASE}/`);
  }
  return html;
}

export function parseNitterProfilePicture(html) {
  const m =
    html.match(/class="profile-card-avatar"[\s\S]*?src="\/pic\/(https%3A%2F%2F[^"]+_400x400\.[^"]+)"/i) ??
    html.match(/class="profile-card-avatar"[^>]*href="\/pic\/(https%3A%2F%2F[^"]+)"/i);
  if (!m) return null;
  let url = decodeURIComponent(m[1]);
  if (!/_400x400\./i.test(url)) url = url.replace(/(\.[a-z]+)$/i, '_400x400$1');
  return url;
}

function nitterPicToHttps(src) {
  if (!src) return null;
  if (src.startsWith('https://')) return src;
  const m = src.match(/^\/pic\/(https%3A%2F%2F.+)$/i);
  if (m) return decodeURIComponent(m[1].split('?')[0]);
  if (src.startsWith('/pic/profile_images%2F')) {
    return `https://pbs.twimg.com/${decodeURIComponent(src.replace(/^\/pic\//, ''))}`;
  }
  return null;
}

function nitterMediaToHttps(srcOrHref) {
  if (!srcOrHref) return null;
  if (srcOrHref.startsWith('https://')) {
    const clean = srcOrHref.split('?')[0];
    if (clean.endsWith('.m3u8')) return null;
    if (srcOrHref.includes('nitter.click/video/')) return null;
    return srcOrHref;
  }
  if (srcOrHref.startsWith('/video/')) {
    const tail = srcOrHref.replace(/^\/video\/[^/]+\//, '');
    try {
      const url = decodeURIComponent(tail);
      return /\.m3u8/i.test(url) ? null : url;
    } catch {
      return null;
    }
  }
  const embedded = srcOrHref.match(/(https%3A%2F%2F[^"]+\.mp4)/i);
  if (embedded) return decodeURIComponent(embedded[1]);

  if (srcOrHref.startsWith('/pic/')) {
    const raw = srcOrHref.replace(/^\/pic\//, '').split('?')[0];
    const decoded = decodeURIComponent(raw);
    if (decoded.startsWith('orig/media/') || decoded.startsWith('media/')) {
      const id = decoded.replace(/^(?:orig\/)?media\//, '');
      return `https://pbs.twimg.com/media/${id}`;
    }
    if (decoded.startsWith('amplify_video_thumb/') || decoded.startsWith('ext_tw_video_thumb/')) {
      return `https://pbs.twimg.com/${decoded.split('?')[0]}`;
    }
    if (/^video\.twimg\.com\//i.test(decoded) || decoded.includes('video.twimg.com')) {
      const path = decoded.replace(/^video\.twimg\.com\/?/i, '').replace(/%2F/g, '/');
      return `https://video.twimg.com/${path}`;
    }
    return nitterPicToHttps(srcOrHref);
  }
  return null;
}

function htmlTweetToText(rawHtml, { keepXLinks = false } = {}) {
  let s = rawHtml.replace(/<br\s*\/?>/gi, ' __NL__ ');
  s = s.replace(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, inner) => {
    const label = stripHtml(inner);
    if (href.startsWith('/search') || href.startsWith('#')) return label;
    if (href.startsWith('/video/') || href.startsWith('/pic/video')) return label;
    if (/nitter\.click\/video\//i.test(href)) return label;
    if (/^https?:\/\//i.test(href)) {
      if (/nitter\.click\/video\//i.test(href)) return label;
      if (keepXLinks && /^https?:\/\/nitter\.click\/([^/]+\/status\/\d+)/i.test(href)) {
        return href.replace(/^https?:\/\/nitter\.click\//i, 'https://x.com/').replace(/#m$/, '');
      }
      return href;
    }
    if (href.startsWith('/pic/')) return label;
    if (keepXLinks && /^\/[A-Za-z0-9_]+\/status\/\d+/i.test(href)) {
      return `https://x.com${href.replace(/#m$/, '')}`;
    }
    if (href.startsWith('/')) return label || '';
    return label || href;
  });
  return stripHtml(s)
    .replace(/\s*__NL__\s*/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseTweetContentHtml(block, opts = {}) {
  const m =
    block.match(
      /class="tweet-content media-body"[^>]*>([\s\S]*?)<\/div>\s*<div class="(?:attachments|quote|retweeted|card|replying-to|tweet-published|tweet-stats)/i,
    ) ?? block.match(/class="tweet-content media-body"[^>]*>([\s\S]*?)<\/div>/i);
  return m ? htmlTweetToText(m[1], opts) : '';
}

const UNAVAILABLE_QUOTE_RE =
  /(?:this (?:tweet|post) is unavailable|tweet not found|post not found|this account'?s (?:tweets|posts) are protected|ce (?:post|tweet) n'est pas disponible|unavailable-box)/i;

const EXTERNAL_STATUS_URL_RE =
  /(?:https?:\/\/)?(?:(?:www\.|mobile\.)?(?:x|twitter)\.com|nitter\.click)\/([A-Za-z0-9_]+)\/status(?:\/(\d+))?\S*/gi;

const RELATIVE_STATUS_HREF_RE = /href="\/([A-Za-z0-9_]+)\/status\/(\d+)[^"]*"/gi;
const TRUNCATED_X_LINK_RE = /\b(?:x|twitter)\.com\/[A-Za-z0-9_]+(?:\/statu\S*|…|\.{3})/gi;

function extractTweetContentRawHtml(block) {
  if (!block) return '';
  const m =
    block.match(
      /class="tweet-content media-body"[^>]*>([\s\S]*?)<\/div>\s*<div class="(?:attachments|quote|retweeted|card|replying-to|tweet-published|tweet-stats)/i,
    ) ?? block.match(/class="tweet-content media-body"[^>]*>([\s\S]*?)<\/div>/i);
  return m ? m[1] : '';
}

function extractExternalStatusRefs(rawText, ownStatusId, rawBlockHtml = '') {
  const refs = [];
  if (rawText) {
    for (const m of rawText.matchAll(EXTERNAL_STATUS_URL_RE)) {
      if (ownStatusId && m[2] && m[2] === String(ownStatusId)) continue;
      refs.push({ user: m[1], statusId: m[2] ?? null, raw: m[0] });
    }
    if (!refs.length) {
      for (const m of rawText.matchAll(TRUNCATED_X_LINK_RE)) {
        refs.push({ user: null, statusId: null, raw: m[0] });
      }
    }
  }
  const contentHtml = extractTweetContentRawHtml(rawBlockHtml);
  if (contentHtml) {
    for (const m of contentHtml.matchAll(RELATIVE_STATUS_HREF_RE)) {
      if (ownStatusId && m[2] === String(ownStatusId)) continue;
      refs.push({ user: m[1], statusId: m[2], raw: m[0] });
    }
  }
  return refs;
}

function parseNitterQuote(block) {
  const idx = block.search(/<div class="quote(?:\s|")/i);
  if (idx === -1) return null;
  let quoteHtml = block.slice(idx);
  const endIdx = quoteHtml.search(/<div class="(?:tweet-stats|tweet-published|replies|show-more)"/i);
  if (endIdx > 0) quoteHtml = quoteHtml.slice(0, endIdx);

  const openTag = quoteHtml.match(/^<div class="([^"]+)"/i)?.[1] ?? '';
  if (/\bunavailable\b/i.test(openTag) || /class="unavailable-box"/i.test(quoteHtml)) {
    return { status: 'unavailable' };
  }

  const authorRaw =
    quoteHtml.match(/class="username"[^>]*>([^<]+)<\/a>/i)?.[1]?.trim() ??
    quoteHtml.match(/class="quote-link"[^>]+href="\/([^"/]+)\/status\/\d+/i)?.[1]?.trim() ??
    '';
  const author = authorRaw.replace(/^@+/, '');
  const statusId = quoteHtml.match(/class="quote-link"[^>]+href="\/[^"/]+\/status\/(\d+)/i)?.[1] ?? null;
  const textHtml =
    quoteHtml.match(/class="quote-text"[^>]*>([\s\S]*?)<\/div>/i)?.[1] ??
    quoteHtml.match(/class="tweet-content media-body"[^>]*>([\s\S]*?)<\/div>/i)?.[1] ??
    '';
  const text = textHtml ? htmlTweetToText(textHtml) : '';
  const hasMedia = /class="quote-media-container"|class="still-image"|<video\b|<source\b/i.test(quoteHtml);

  if (UNAVAILABLE_QUOTE_RE.test(quoteHtml) && !text && !hasMedia) {
    return { status: 'unavailable' };
  }
  if (!text && !hasMedia) {
    return { status: 'unavailable' };
  }
  return { status: 'ok', author, statusId, text, hasMedia };
}

function mergeNitterQuotes(a, b) {
  if (a?.status === 'ok' && b?.status === 'ok') {
    return (a.text?.length ?? 0) >= (b.text?.length ?? 0) ? a : b;
  }
  if (a?.status === 'ok') return a;
  if (b?.status === 'ok') return b;
  if (a?.status === 'unavailable' || b?.status === 'unavailable') return { status: 'unavailable' };
  return null;
}

function shouldSkipNitterPost(item) {
  if (item.quote?.status === 'unavailable') return true;
  if (item.quote?.status === 'ok') return false;
  // Post sans bloc quote valide ni média, qui renvoie vers un autre tweet X/Nitter :
  // si le commentaire seul est court, il dépend du post externe (souvent supprimé/inaccessible).
  const refs = extractExternalStatusRefs(item.body, item.statusId, item._html);
  if (refs.length > 0 && !(item.media?.length > 0)) {
    const cleaned = item.body
      .replace(EXTERNAL_STATUS_URL_RE, '')
      .replace(TRUNCATED_X_LINK_RE, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length < 220) return true;
  }
  return false;
}

function extractNitterImages(block) {
  const urls = [];
  for (const m of block.matchAll(/class="still-image"[^>]+href="([^"]+)"/gi)) {
    const u = nitterMediaToHttps(m[1]);
    if (u) urls.push(u);
  }
  if (!urls.length) {
    for (const m of block.matchAll(/class="still-image"[^>]+src="([^"]+)"/gi)) {
      const u = nitterMediaToHttps(m[1]);
      if (u) urls.push(u);
    }
  }
  return [...new Set(urls)];
}

function extractNitterPosters(block) {
  const urls = [];
  for (const m of block.matchAll(/\bposter="([^"]+)"/gi)) {
    const u = nitterMediaToHttps(m[1]);
    if (u && /\.(jpg|jpeg|png|webp)/i.test(u.split('?')[0])) urls.push(u.split('?')[0]);
  }
  return [...new Set(urls)];
}

function extractNitterVideos(block) {
  const urls = [];
  for (const m of block.matchAll(/<source[^>]+src="([^"]+)"/gi)) {
    const u = nitterMediaToHttps(m[1]);
    if (u && /\.mp4/i.test(u)) urls.push(u);
  }
  for (const m of block.matchAll(/href="(\/video\/[^"]+)"/gi)) {
    const u = nitterMediaToHttps(m[1]);
    if (u && /\.mp4/i.test(u)) urls.push(u);
  }
  return [...new Set(urls)];
}

function normalizeNoteMedia(urls) {
  const images = [];
  const videos = [];
  for (const raw of urls) {
    if (!raw || /nitter\.click/i.test(raw)) continue;
    if (/\.mp4(\?|$)/i.test(raw)) videos.push(raw);
    else if (/\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(raw)) images.push(raw.split('?')[0]);
  }
  const ordered = [...images, ...videos];
  const seen = new Set();
  return ordered.filter((u) => {
    const k = u.split('?')[0];
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function sanitizeTweetBody(body, mediaUrls) {
  let out = body;
  for (const u of mediaUrls) out = out.split(u).join('');
  out = out
    .replace(/https?:\/\/nitter\.click\/\S+/gi, '')
    .replace(/https?:\/\/video\.twimg\.com\/\S+/gi, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return out;
}

function extractNitterMedia(block) {
  return normalizeNoteMedia([...extractNitterPosters(block), ...extractNitterImages(block), ...extractNitterVideos(block)]);
}

export async function refetchGrokReply(accountUser, statusPath, statusId) {
  if (!statusId) return null;
  try {
    const html = await fetchNitterStatusHtml(statusPath, accountUser);
    const grok = parseGrokReplyInStatusPage(html);
    if (!grok) return null;
    return {
      grokReply: formatGrokReplyText(grok),
      grokReplyKey: grok.statusId
        ? `nitter:${accountUser}:grok:${statusId}:${grok.statusId}`
        : `nitter:${accountUser}:grok:${statusId}`,
    };
  } catch {
    return null;
  }
}

function parseNitterMainTweetBlock(html) {
  return (
    html.match(/<div class="main-tweet"[\s\S]*?(?=<div class="replies)/i)?.[0] ??
    html.match(/<div class="tweet-body"[\s\S]*?class="tweet-content media-body"/i)?.[0] ??
    ''
  );
}

async function fetchNitterStatusHtml(statusPath, refererAccount) {
  const referer = `${NITTER_BASE}/${encodeURIComponent(refererAccount)}`;
  let html = await curlNitterGet(`${statusPath}#m`, referer);
  for (let i = 0; i < 2; i++) {
    const m = html.match(/href="(\/[^"?]+\?__aragorn=[^"]+)"/);
    if (!m) break;
    html = await curlNitterGet(m[1], `${NITTER_BASE}${statusPath}`);
  }
  return html;
}

function parseGrokReplyInStatusPage(html) {
  const hay = html.includes('<div class="replies"') ? html.split('<div class="replies"')[1] : html;
  for (const part of hay.split('<div class="timeline-item ').slice(1)) {
    if ((part.match(/data-username="([^"]+)"/)?.[1] ?? '').toLowerCase() !== 'grok') continue;
    const body = parseTweetContentHtml(part);
    const statusId = part.match(/\/grok\/status\/(\d+)/)?.[1] ?? null;
    const media = extractNitterMedia(part);
    if (body.length >= 12) return { statusId, body, media };
  }
  const quoted = html.match(
    /class="quote-tweet"[\s\S]*?data-username="grok"[\s\S]*?class="tweet-content media-body"[^>]*>([\s\S]*?)<\/div>\s*<div class="tweet-stats/i,
  );
  if (quoted) {
    const body = parseTweetContentHtml(quoted[1]);
    const statusId = html.match(/class="quote-link"[^>]+href="\/grok\/status\/(\d+)/)?.[1] ?? null;
    if (body.length >= 12) return { statusId, body, media: [] };
  }
  return null;
}

function formatGrokReplyText(grok) {
  let text = grok.body;
  for (const url of grok.media ?? []) text += `\n\n${url}`;
  text = `💬 @Grok\n${text}`.replace(/\n{3,}/g, '\n\n').trim();
  if (text.length > 18_500) text = `${text.slice(0, 18_497)}…`;
  return text;
}

function parseParentStatusId(html, ownStatusId) {
  const before = html.match(/<div class="before-tweet[\s\S]*?(?=<div class="main-tweet)/i)?.[0] ?? '';
  if (!before) return null;
  const matches = [...before.matchAll(/class="tweet-link" href="\/[^/]+\/status\/(\d+)#m"/gi)];
  for (let i = matches.length - 1; i >= 0; i--) {
    const id = matches[i][1];
    if (id && id !== String(ownStatusId)) return id;
  }
  return null;
}

function parseSelfRepliesInStatusPage(html, accountUser, rootStatusId) {
  const lower = accountUser.toLowerCase();
  const afterMain = html.includes('<div class="main-tweet"')
    ? html.split(/<div class="main-tweet"/i)[1] ?? ''
    : '';
  if (!afterMain) return [];
  const tailStart = afterMain.search(/<div class="(?:after-tweet|replies)/i);
  if (tailStart === -1) return [];
  const tail = afterMain.slice(tailStart);

  const seen = new Set();
  const out = [];
  for (const part of tail.split('<div class="timeline-item ').slice(1)) {
    const user = (part.match(/data-username="([^"]+)"/)?.[1] ?? '').toLowerCase();
    if (user !== lower) continue;
    const statusId =
      part.match(/class="tweet-link" href="\/[^/]+\/status\/(\d+)#m"/i)?.[1] ??
      part.match(/\/status\/(\d+)/)?.[1] ??
      null;
    if (!statusId || statusId === String(rootStatusId) || seen.has(statusId)) continue;
    const rawBody = parseTweetContentHtml(part, { keepXLinks: true });
    const media = extractNitterMedia(part);
    const body = sanitizeTweetBody(rawBody, media);
    if (body.length < 4 && media.length === 0) continue;
    seen.add(statusId);
    const lines = [body];
    for (const url of media) lines.push('', url);
    let text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (text.length > 18_500) text = `${text.slice(0, 18_497)}…`;
    out.push({
      statusId,
      key: `nitter:${accountUser}:selfreply:${rootStatusId}:${statusId}`,
      altKeys: [`nitter:${accountUser}:${statusId}`, `nitter:${accountUser}:reply:${statusId}`],
      text,
    });
  }
  return out.sort((a, b) => Number(a.statusId) - Number(b.statusId));
}

async function enrichNitterPost(accountUser, item, { attachSelfReplies = false } = {}) {
  try {
    const html = await fetchNitterStatusHtml(item.statusPath, accountUser);
    const block = parseNitterMainTweetBlock(html);
    if (!block || block.length < 80) return item;
    const inReplyToStatusId = parseParentStatusId(html, item.statusId);
    const keepXLinks = Boolean(inReplyToStatusId);
    const body = parseTweetContentHtml(block, { keepXLinks });
    const quote = mergeNitterQuotes(parseNitterQuote(block), item.quote);
    const media = normalizeNoteMedia([
      ...extractNitterMedia(block),
      ...extractNitterMedia(item._html ?? ''),
      ...(item.media ?? []),
    ]);
    const selfReplies =
      attachSelfReplies && !inReplyToStatusId
        ? parseSelfRepliesInStatusPage(html, accountUser, item.statusId)
        : [];
    const merged = {
      ...item,
      body: body.length >= (item.body?.length ?? 0) || keepXLinks ? body : item.body,
      quote,
      media,
      inReplyToStatusId,
      selfReplies,
      _html: block || item._html,
    };
    if (!/@grok\b/i.test(merged.body)) return merged;
    const grok = parseGrokReplyInStatusPage(html);
    const grokReplyKey = grok?.statusId
      ? `nitter:${accountUser}:grok:${item.statusId}:${grok.statusId}`
      : `nitter:${accountUser}:grok:${item.statusId}`;
    if (!grok) return { ...merged, grokReplyKey };
    return {
      ...merged,
      grokReply: formatGrokReplyText(grok),
      grokReplyKey,
    };
  } catch {
    return item;
  }
}

function parseReplyTarget(part) {
  const m = part.match(/class="replying-to"[\s\S]*?href="\/([^"#]+)"/i);
  return m?.[1] ?? null;
}

function parseNitterPosts(html, accountUser) {
  const posts = [];
  const esc = accountUser.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ownStatusRe = new RegExp(`class="tweet-link" href="(/${esc}/status/\\d+)#m"`);

  for (const part of html.split(/<div class="timeline-item /).slice(1)) {
    if (/<div class="pinned"|<span class="icon-pin"/i.test(part.slice(0, 2000))) continue;

    const dataUser = part.match(/data-username="([^"]+)"/)?.[1] ?? '';
    const isRetweet = /class="retweet-header"/i.test(part.slice(0, 1200));
    const isReply = /class="replying-to"/i.test(part.slice(0, 2500));
    const body = parseTweetContentHtml(part);
    if (body.length < 4) continue;

    const anyStatus = part.match(/class="tweet-link" href="(\/([^/]+)\/status\/(\d+))#m"/);
    if (!anyStatus) continue;

    let kind = 'tweet';
    let statusPath = anyStatus[1];
    let statusId = anyStatus[3];
    let retweetOf = null;
    let replyTo = null;
    let key;

    if (isRetweet) {
      kind = 'retweet';
      retweetOf = anyStatus[2];
      key = `nitter:${accountUser}:rt:${statusId}`;
    } else if (isReply && dataUser === accountUser) {
      const own = part.match(ownStatusRe);
      if (!own) continue;
      kind = 'reply';
      statusPath = own[1];
      statusId = statusPath.split('/').pop();
      replyTo = parseReplyTarget(part);
      key = `nitter:${accountUser}:reply:${statusId}`;
    } else if (dataUser === accountUser) {
      const own = part.match(ownStatusRe);
      if (!own) continue;
      statusPath = own[1];
      statusId = statusPath.split('/').pop();
      key = `nitter:${accountUser}:${statusId}`;
    } else {
      continue;
    }

    posts.push({
      key,
      kind,
      statusId,
      statusPath,
      retweetOf,
      replyTo,
      body,
      quote: parseNitterQuote(part),
      media: extractNitterMedia(part),
      _html: part,
    });
  }
  return posts;
}

async function fetchNitterAllPosts(accountUser, { includeReplies = true } = {}) {
  const main = parseNitterPosts(await fetchNitterTimelineHtml(accountUser), accountUser);
  const withReplies = includeReplies
    ? parseNitterPosts(await fetchNitterTimelineHtml(`${accountUser}/with_replies`), accountUser)
    : [];
  const byKey = new Map();
  for (const p of [...main, ...withReplies]) {
    const prev = byKey.get(p.key);
    if (!prev || p.body.length > prev.body.length) byKey.set(p.key, p);
  }
  return [...byKey.values()].sort((a, b) => Number(b.statusId) - Number(a.statusId));
}

async function fetchText(url, timeoutMs = 12000) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} sur ${url}`);
  return res.text();
}

async function fetchJson(url, timeoutMs = 12000) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} sur ${url}`);
  return res.json();
}

function decodeEntities(s = '') {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#039;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&rsquo;|&lsquo;/g, '’')
    .replace(/&laquo;/g, '«')
    .replace(/&raquo;/g, '»')
    .replace(/&hellip;/g, '…')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–');
}

function stripHtml(s = '') {
  return decodeEntities(s)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(s, max = 220) {
  const clean = s.trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

function firstTag(block, names) {
  for (const name of names) {
    const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i'));
    if (m?.[1]) return m[1].trim();
  }
  return '';
}

function extractImageUrl(block) {
  const patterns = [
    /<enclosure[^>]+url=["']([^"']+\.(?:jpg|jpeg|png|webp)(?:\?[^"']*)?)["']/i,
    /<media:(?:content|thumbnail)[^>]+url=["']([^"']+\.(?:jpg|jpeg|png|webp)(?:\?[^"']*)?)["']/i,
    /<img[^>]+src=["'](https?:\/\/[^"']+\.(?:jpg|jpeg|png|webp)(?:\?[^"']*)?)["']/i,
  ];
  for (const re of patterns) {
    const m = block.match(re);
    if (m?.[1]) return decodeEntities(m[1]);
  }
  return null;
}

/** Valide une URL HTTPS publique (refuse javascript:, data:, http://, IP privées/loopback). */
function safeHttpsUrl(raw) {
  if (!raw || typeof raw !== 'string' || raw.length > 512) return null;
  let u;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  const h = u.hostname.toLowerCase();
  if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^(?:10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.)/.test(h)) {
    return null;
  }
  return u.toString();
}

/** Parseur RSS 2.0 / Atom minimaliste. */
export function parseFeed(xml) {
  const items = [];
  const blocks = xml.match(/<(?:item|entry)(?:\s[^>]*)?>[\s\S]*?<\/(?:item|entry)>/gi) ?? [];
  for (const block of blocks) {
    const title = truncate(stripHtml(firstTag(block, ['title'])), 180);
    let rawLink = stripHtml(firstTag(block, ['link']));
    if (!rawLink) {
      const atomLink = block.match(/<link[^>]+href=["']([^"']+)["'][^>]*>/i);
      if (atomLink?.[1]) rawLink = decodeEntities(atomLink[1]);
    }
    const link = safeHttpsUrl(rawLink);
    const id = stripHtml(firstTag(block, ['guid', 'id'])) || link || title;
    const rawDesc = firstTag(block, ['description', 'summary', 'content:encoded', 'content']);
    const summary = truncate(stripHtml(rawDesc), 220);
    const image = safeHttpsUrl(extractImageUrl(block));
    const pubDateRaw = stripHtml(firstTag(block, ['pubDate', 'published', 'updated', 'atom:updated']));
    const publishedAt = pubDateRaw && !Number.isNaN(Date.parse(pubDateRaw)) ? new Date(pubDateRaw).toISOString() : null;
    if (title && link) items.push({ id, title, link, summary, image, publishedAt });
  }
  return items;
}

async function pickFromFeeds(feeds, seenIds, formatItem) {
  const shuffled = [...feeds].sort(() => Math.random() - 0.5);
  for (const feed of shuffled) {
    try {
      const xml = await fetchText(feed.url);
      const items = parseFeed(xml);
      for (const item of items.slice(0, 10)) {
        const key = `${feed.name}:${item.id}`;
        if (seenIds.has(key)) continue;
        return { key, ...formatItem(item, feed) };
      }
    } catch {
      /* flux indisponible, on essaie le suivant */
    }
  }
  return null;
}

/* ───────────── 1. Camille Laurent — Tech, Libre & Vie privée ───────────── */

const TECH_FEEDS = [
  { name: 'LinuxFr', url: 'https://linuxfr.org/news.atom', tag: 'libre' },
  { name: 'Framablog', url: 'https://framablog.org/feed/', tag: 'libre' },
  { name: 'Korben', url: 'https://korben.info/feed', tag: 'tech' },
  { name: 'Next', url: 'https://next.ink/feed/', tag: 'numérique' },
];

export async function fetchTech(seenIds) {
  return pickFromFeeds(TECH_FEEDS, seenIds, (item, feed) => {
    const lines = [
      `💻 ${item.title}`,
      item.summary ? `\n${item.summary}` : '',
      `\n${item.link}`,
      item.image ? `\n${item.image}` : '',
      `\n#${feed.tag} #tech #veille`,
    ];
    return {
      text: lines.filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n'),
      tags: [['t', 'tech'], ['t', feed.tag]],
    };
  });
}

/* ───────────── 2. Lucas Moreau — Espace, Science & Ciel ───────────── */

const SPACE_FEEDS = [
  { name: 'Futura Espace', url: 'https://www.futura-sciences.com/rss/espace/actualites.xml' },
  { name: 'Futura Sciences', url: 'https://www.futura-sciences.com/rss/sciences/actualites.xml' },
  { name: 'Techno-Science', url: 'https://www.techno-science.net/include/news.xml' },
  { name: 'SciencePost', url: 'https://sciencepost.fr/feed/' },
];

export async function fetchEspace(seenIds) {
  // 1) Alerte aurores boréales si indice Kp >= 5 (NOAA)
  try {
    const kpData = await fetchJson('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json');
    const last = Array.isArray(kpData) && kpData.length > 1 ? kpData[kpData.length - 1] : null;
    const kp = last ? Number(last[1]) : 0;
    const dayKey = `noaa-kp:${new Date().toISOString().slice(0, 10)}`;
    if (kp >= 5 && !seenIds.has(dayKey)) {
      return {
        key: dayKey,
        text: `🌌 Activité géomagnétique élevée en ce moment (indice Kp = ${kp.toFixed(1)}) !\nSi le ciel est dégagé ce soir, gardez un œil vers l'horizon nord : des aurores boréales pourraient être visibles aux latitudes moyennes.\n\n#espace #aurores #astronomie`,
        tags: [['t', 'espace'], ['t', 'astronomie']],
      };
    }
  } catch {
    /* non bloquant */
  }

  // 2) Flux RSS francophones (Futura Espace/Sciences, Techno-Science, SciencePost)
  return pickFromFeeds(SPACE_FEEDS, seenIds, (item) => {
    const lines = [
      `🚀 ${item.title}`,
      item.summary ? `\n${item.summary}` : '',
      `\n${item.link}`,
      item.image ? `\n${item.image}` : '',
      '\n#espace #science',
    ];
    return {
      text: lines.filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n'),
      tags: [['t', 'espace'], ['t', 'science']],
    };
  });
}

/* ───────────── 3. Inès Benali — Analyses (La Confrérie) & Histoire ───────────── */

export async function fetchCulture(seenIds) {
  // 1) Papiers de laconfrerie.org (tirage parmi les articles non encore publiés)
  try {
    const xml = await fetchText('https://laconfrerie.org/rss.xml');
    const items = parseFeed(xml).filter(
      (it) => it.title && !/^redirection$/i.test(it.title.trim()) && it.title.trim().length > 6,
    );
    const unseen = items.filter((it) => !seenIds.has(`confrerie:${it.id}`));
    if (unseen.length) {
      const item = unseen[Math.floor(Math.random() * unseen.length)];
      const lines = [
        `📰 ${item.title}`,
        item.summary ? `\n${item.summary}` : '',
        `\n${item.link}`,
        item.image ? `\n${item.image}` : '',
        '\n#analyse #société #laconfrerie',
      ];
      return {
        key: `confrerie:${item.id}`,
        text: lines.filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n'),
        tags: [['t', 'analyse'], ['t', 'laconfrerie']],
      };
    }
  } catch {
    /* fallback Wikipédia Histoire */
  }

  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');

  // 2) Fallback Wikipédia FR : « Ce jour dans l'histoire »
  try {
    const data = await fetchJson(`https://fr.wikipedia.org/api/rest_v1/feed/onthisday/selected/${mm}/${dd}`);
    const events = Array.isArray(data?.selected) ? data.selected : [];
    const shuffled = [...events].sort(() => Math.random() - 0.5);
    for (const ev of shuffled) {
      const key = `wiki-otd:${mm}-${dd}:${ev.year}:${ev.text?.slice(0, 30)}`;
      if (!ev?.text || seenIds.has(key)) continue;
      const page = ev.pages?.[0];
      const url = page?.content_urls?.desktop?.page;
      const thumb = page?.thumbnail?.source;
      const lines = [
        `📜 Ce jour dans l'histoire (${ev.year}) :`,
        ev.text,
        url ? `\nPour en savoir plus : ${url}` : '',
        thumb && /\.(?:jpg|jpeg|png|webp)(?:\?|$)/i.test(thumb) ? `\n${thumb}` : '',
        '\n#histoire #culture #wikipedia',
      ];
      return {
        key,
        text: lines.filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n'),
        tags: [['t', 'histoire'], ['t', 'culture']],
      };
    }
  } catch {
    /* rien pour l'instant */
  }

  return null;
}

/* ───────────── 4. Thomas Girard — Bons plans & Jeux gratuits ───────────── */

export async function fetchBonsPlans(seenIds) {
  try {
    const giveaways = await fetchJson('https://www.gamerpower.com/api/giveaways?type=game&sort-by=date');
    if (Array.isArray(giveaways)) {
      for (const g of giveaways.slice(0, 15)) {
        const key = `gamerpower:${g.id}`;
        if (!g?.title || seenIds.has(key)) continue;
        const cleanTitle = String(g.title).replace(/\s*\bGiveaway\b/gi, '').trim();
        const worth = g.worth && g.worth !== 'N/A' ? ` (au lieu de ${g.worth})` : '';
        const platforms = g.platforms ? g.platforms : 'PC';
        const lines = [
          `🎮 Jeu gratuit en ce moment : ${cleanTitle}${worth}`,
          `Plateforme : ${platforms}`,
          'Disponible gratuitement pour une durée limitée 👇',
          `\n${g.open_giveaway_url || g.gamerpower_url}`,
          g.image ? `\n${g.image}` : '',
          '\n#jeux #bonsplans #gratuit',
        ];
        return {
          key,
          text: lines.filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n'),
          tags: [['t', 'bonsplans'], ['t', 'jeux']],
        };
      }
    }
  } catch {
    /* fallback */
  }

  return null;
}

/* ───────────── 5. Sophie Mercier — Quotidien, RappelConso, Cuisine & Discussions ───────────── */

const COOKING_FEEDS = [
  { name: 'Papilles et Pupilles', url: 'https://www.papillesetpupilles.fr/feed/' },
];

function capFirst(s = '') {
  const t = String(s).trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

export function formatRappelConsoRecord(r) {
  const id = String(r.numero_fiche ?? '').trim() || String(r.id ?? '').trim();
  const nom = capFirst(r.libelle || r.modeles_ou_references || 'Produit alimentaire');
  const marque = r.marque_produit ? ` (${capFirst(r.marque_produit)})` : '';
  const motif = capFirst(r.motif_rappel || r.risques_encourus || '');
  const distrib = r.distributeurs ? truncate(capFirst(r.distributeurs), 120) : '';
  const zone = r.zone_geographique_de_vente ? capFirst(r.zone_geographique_de_vente) : '';
  const conduite = r.conduites_a_tenir_par_le_consommateur
    ? capFirst(String(r.conduites_a_tenir_par_le_consommateur).replace(/\|/g, ', '))
    : '';
  const img = r.liens_vers_les_images
    ? String(r.liens_vers_les_images)
        .split(/[\s|]+/)
        .find((u) => /^https?:\/\/.+\.(?:jpg|jpeg|png|webp)(?:\?.*)?$/i.test(u))
    : null;
  const fiche = r.lien_vers_la_fiche_rappel || 'https://rappel.conso.gouv.fr';

  const lines = [
    `⚠️ Rappel produit alimentaire : ${nom}${marque}`,
    motif ? `Motif : ${truncate(motif, 180)}` : '',
    distrib ? `Vendu chez : ${distrib}` : '',
    zone ? `Zone : ${zone}` : '',
    conduite ? `À faire : ${truncate(conduite, 140)}` : '',
    `\nFiche officielle : ${fiche}`,
    img ? `\n${img}` : '',
    '\n#rappelconso #alimentation #sécurité',
  ];
  return {
    key: `rappelconso:${id}`,
    publishedAt: r.date_publication || null,
    text: lines.filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n'),
    tags: [['t', 'rappelconso'], ['t', 'alimentation']],
  };
}

export async function fetchRappelConso(seenIds) {
  try {
    const url =
      'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/rappelconso-v2-gtin-trie/records' +
      '?where=categorie_produit%3D%22alimentation%22&order_by=date_publication%20desc&limit=20';
    const data = await fetchJson(url);
    const records = Array.isArray(data?.results) ? data.results : [];
    for (const r of records) {
      const post = formatRappelConsoRecord(r);
      if (!post.key || post.key === 'rappelconso:' || seenIds.has(post.key)) continue;
      return post;
    }
  } catch {
    /* fallback */
  }
  return null;
}

/** Retourne tous les nouveaux rappels alimentaires publiés depuis `sinceIso` (mode direct sans attente). */
export async function fetchNewRappelConso(seenIds, sinceIso) {
  try {
    const url =
      'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/rappelconso-v2-gtin-trie/records' +
      '?where=categorie_produit%3D%22alimentation%22&order_by=date_publication%20desc&limit=20';
    const data = await fetchJson(url);
    const records = Array.isArray(data?.results) ? data.results : [];
    const sinceMs = sinceIso ? Date.parse(sinceIso) : 0;
    // Le jeu de données contient une ligne par code-barres (GTIN), parfois plusieurs par fiche.
    // Garder les réservations du lot séparées des fiches réellement envoyées.
    const batch = new Set();
    const fresh = [];
    for (const r of records) {
      const post = formatRappelConsoRecord(r);
      if (post.key === 'rappelconso:' || seenIds.has(post.key) || batch.has(post.key)) continue;
      const pubMs = post.publishedAt ? Date.parse(post.publishedAt) : 0;
      if (sinceMs && pubMs && pubMs < sinceMs) continue;
      batch.add(post.key);
      fresh.push(post);
    }
    // Du plus ancien au plus récent
    return fresh.reverse();
  } catch {
    return [];
  }
}

const DISCUSSION_PROMPTS = [
  '☕ Petite question du jour : quel logiciel ou outil libre vous a vraiment simplifié la vie cette année ?',
  '🎬 Si vous ne pouviez recommander qu’un seul film à voir absolument ce week-end, ce serait lequel ?',
  '📚 Quel est le dernier livre (roman, BD ou essai) que vous avez lu et adoré ?',
  '🎧 Vous écoutez quoi en ce moment pour travailler ou vous détendre ?',
  '🍳 Team petit-déjeuner sucré, salé, ou juste un grand café noir ?',
  '🌿 Quel petit rituel simple vous aide le plus à déconnecter après une grosse journée ?',
  '🕹️ Quel vieux jeu vidéo mériterait un vrai retour selon vous ?',
  '🗺️ Un endroit en France ou ailleurs qui vous a surpris et que vous conseillez les yeux fermés ?',
  '🍲 Votre plat réconfortant ultime quand il fait gris dehors ?',
  '💡 Une astuce du quotidien toute bête que vous auriez aimé connaître plus tôt ?',
  '🎵 Un album que vous pouvez réécouter du début à la fin sans jamais passer un titre ?',
  '🛠️ Vous bricolez / bidouillez quelque chose d’intéressant en ce moment (code, homelab, cuisine, bois…) ?',
  '🌅 Plutôt lève-tôt productif ou oiseau de nuit inspiré ?',
  '📱 Quelle petite fonctionnalité de Glimium vous préférez jusqu’ici ?',
];

export async function fetchQuotidien(seenIds) {
  // Les rappels alimentaires RappelConso sont publiés en direct sans attente ;
  // sur le rythme calme (1-3 jours), Sophie alterne questions conviviales et idées cuisine.
  const preferQuestion = Math.random() < 0.5;

  const pickQuestion = () => {
    const candidates = DISCUSSION_PROMPTS.map((q, i) => ({ key: `prompt:${i}`, q })).filter((x) => !seenIds.has(x.key));
    if (!candidates.length) return null;
    const choice = candidates[Math.floor(Math.random() * candidates.length)];
    return {
      key: choice.key,
      text: `${choice.q}\n\n#discussion #quotidien`,
      tags: [['t', 'discussion'], ['t', 'quotidien']],
    };
  };

  const pickRecipe = () =>
    pickFromFeeds(COOKING_FEEDS, seenIds, (item) => {
      const lines = [
        `🍽️ Idée cuisine du jour : ${item.title}`,
        item.summary ? `\n${item.summary}` : '',
        `\n${item.link}`,
        item.image ? `\n${item.image}` : '',
        '\n#cuisine #recette #quotidien',
      ];
      return {
        text: lines.filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n'),
        tags: [['t', 'cuisine'], ['t', 'quotidien']],
      };
    });

  if (preferQuestion) {
    return pickQuestion() ?? (await pickRecipe());
  }
  return (await pickRecipe()) ?? pickQuestion();
}

/* ───────────── 6. French Breaches — Fuites de données (en direct) ───────────── */

function formatBreachItem(item) {
  const lines = [
    `🚨 Fuite de données : ${item.title}`,
    item.summary ? `\n${item.summary}` : '',
    `\n${item.link}`,
    '\n#frenchbreaches #cybersécurité #fuite',
  ];
  return {
    key: `frenchbreaches:${item.id}`,
    publishedAt: item.publishedAt,
    text: lines.filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n'),
    tags: [['t', 'frenchbreaches'], ['t', 'cybersécurité']],
  };
}

export async function fetchFrenchBreaches(seenIds) {
  try {
    const xml = await fetchText('https://frenchbreaches.com/feed.xml');
    const items = parseFeed(xml);
    for (const item of items.slice(0, 15)) {
      const post = formatBreachItem(item);
      if (seenIds.has(post.key)) continue;
      return post;
    }
  } catch {
    /* indisponible */
  }
  return null;
}

/** Retourne toutes les nouvelles alertes FrenchBreaches publiées depuis `sinceIso` (mode direct). */
export async function fetchNewFrenchBreaches(seenIds, sinceIso) {
  try {
    const xml = await fetchText('https://frenchbreaches.com/feed.xml');
    const items = parseFeed(xml);
    const sinceMs = sinceIso ? Date.parse(sinceIso) : 0;
    const fresh = [];
    for (const item of items.slice(0, 15)) {
      const post = formatBreachItem(item);
      if (seenIds.has(post.key)) continue;
      const pubMs = post.publishedAt ? Date.parse(post.publishedAt) : 0;
      if (sinceMs && pubMs && pubMs <= sinceMs) continue;
      fresh.push(post);
    }
    return fresh.reverse();
  } catch {
    return [];
  }
}

/* ───────────── 8. GrapheneOS — Sorties & actus officielles (grapheneos.org / @GrapheneOS) ───────────── */

export async function fetchGrapheneOS(seenIds) {
  // 1) Nouvelle version officielle (grapheneos.org/releases.atom)
  try {
    const xml = await fetchText('https://grapheneos.org/releases.atom');
    const items = parseFeed(xml);
    for (const item of items.slice(0, 5)) {
      const key = `grapheneos:release:${item.id}`;
      if (seenIds.has(key)) continue;
      const lines = [
        `📱 Nouvelle version GrapheneOS : ${item.title}`,
        item.summary ? `\n${truncate(item.summary, 280)}` : '',
        `\n${item.link}`,
        '\n#grapheneos #android #vieprivée',
      ];
      return {
        key,
        text: lines.filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n'),
        tags: [['t', 'grapheneos'], ['t', 'vieprivée']],
      };
    }
  } catch {
    /* fallback Mastodon officiel */
  }

  // 2) Posts officiels @GrapheneOS@grapheneos.social (miroir exact de @GrapheneOS sur X)
  try {
    const xml = await fetchText('https://grapheneos.social/@GrapheneOS.rss');
    const blocks = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) ?? [];
    for (const block of blocks.slice(0, 15)) {
      const link = stripHtml(firstTag(block, ['link']));
      const id = stripHtml(firstTag(block, ['guid'])) || link;
      const body = stripHtml(firstTag(block, ['description']));
      const image = extractImageUrl(block);
      const key = `grapheneos:post:${id}`;
      if (!body || body.length < 40 || seenIds.has(key)) continue;
      const lines = [
        `📱 GrapheneOS :`,
        truncate(body, 320),
        link ? `\n${link}` : '',
        image ? `\n${image}` : '',
        '\n#grapheneos #android #sécurité',
      ];
      return {
        key,
        text: lines.filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n'),
        tags: [['t', 'grapheneos'], ['t', 'sécurité']],
      };
    }
  } catch {
    /* indisponible */
  }

  return null;
}

/* ───────────── 9. Clandestine — Newsletter Substack (@akaclandestine) ───────────── */

export async function fetchClandestine(seenIds) {
  try {
    const xml = await fetchText('https://bioclandestine.substack.com/feed');
    const items = parseFeed(xml);
    for (const item of items.slice(0, 15)) {
      const key = `clandestine:${item.id}`;
      if (seenIds.has(key)) continue;
      const lines = [
        `📰 ${item.title}`,
        item.summary ? `\n${item.summary}` : '',
        `\n${item.link}`,
        item.image ? `\n${item.image}` : '',
        '\n#clandestine #géopolitique #analyse',
      ];
      return {
        key,
        text: lines.filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n'),
        tags: [['t', 'clandestine'], ['t', 'géopolitique']],
      };
    }
  } catch {
    /* indisponible */
  }
  return null;
}

/* ───────────── 10. Tribune Populaire — Canal Telegram public (@TribunePop23) ───────────── */

export async function fetchTelegramChannel(channel, seenIds, extraTags = []) {
  try {
    const html = await fetchText(`https://t.me/s/${encodeURIComponent(channel)}`);
    const blocks = html.match(/<div class="tgme_widget_message_wrap[\s\S]*?(?=<div class="tgme_widget_message_wrap|<\/section>|$)/gi) ?? [];
    const posts = [];
    for (const block of blocks) {
      const idMatch = block.match(/data-post="([^"]+)"/i);
      const textMatch = block.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
      if (!idMatch || !textMatch) continue;
      const postRef = idMatch[1]; // ex: TribunePop23/12
      if (!/^[A-Za-z0-9_]{3,64}\/\d{1,12}$/.test(postRef)) continue;
      const key = `tg:${postRef}`;
      if (seenIds.has(key)) continue;
      const text = stripHtml(textMatch[1].replace(/<br\s*\/?>/gi, '\n'));
      if (text.length < 30) continue;
      const imgMatch = block.match(/tgme_widget_message_photo_wrap[^>]+background-image:url\('(https:\/\/[^']+)'\)/i);
      const image = imgMatch?.[1] && /\.(?:jpg|jpeg|png|webp)(?:\?|$)/i.test(imgMatch[1]) ? safeHttpsUrl(imgMatch[1]) : null;
      posts.push({ key, postRef, text, image });
    }
    const latest = posts.at(-1);
    if (!latest) return null;
    const hashLine = extraTags.map((t) => `#${t}`).join(' ');
    const lines = [
      truncate(latest.text, 420),
      `\nhttps://t.me/${latest.postRef}`,
      latest.image ? `\n${latest.image}` : '',
      hashLine ? `\n${hashLine}` : '',
    ];
    return {
      key: latest.key,
      text: lines.filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n'),
      tags: extraTags.map((t) => ['t', t]),
    };
  } catch {
    return null;
  }
}

export async function fetchTribunePop(seenIds) {
  return fetchTelegramChannel('TribunePop23', seenIds, ['tribunepopulaire', 'actu']);
}

/* ───────────── 11–12. Comptes X via nitter.click (challenge Aragorn) ───────────── */

function imetaTagsFromMedia(media) {
  const videos = media.filter((u) => /\.mp4(\?|$)/i.test(u));
  const images = media.filter((u) => /\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(u));
  if (!videos[0]) return [];
  const parts = [`url ${videos[0]}`, 'm video/mp4'];
  if (images[0]) parts.push(`image ${images[0]}`, `thumb ${images[0]}`);
  return [['imeta', ...parts]];
}

function formatNitterPost(item, username, extraTags, { asReply = false } = {}) {
  const hashLine = asReply ? '' : extraTags.map((t) => `#${t}`).join(' ');
  let body = item.body;
  if (item.quote?.status === 'ok' && item.quote.statusId) {
    // Retire l'URL redondante du tweet cité si elle est déjà dans le corps
    body = body.replace(
      new RegExp(
        `(?:https?:\\/\\/)?(?:(?:www\\.|mobile\\.)?(?:x|twitter)\\.com|nitter\\.click)\\/[^\\s/]+\\/status\\/${item.quote.statusId}\\S*`,
        'gi',
      ),
      '',
    );
  }
  if (!asReply && item.kind === 'retweet' && item.retweetOf) {
    body = `🔁 RT @${item.retweetOf}\n${body}`;
  } else if (!asReply && item.kind === 'reply') {
    const target = item.replyTo ? `@${item.replyTo}` : 'un fil';
    body = `↩️ En réponse à ${target}\n${body}`;
  }
  const media = normalizeNoteMedia(item.media ?? []);
  body = sanitizeTweetBody(body, media);
  const lines = [body];
  if (item.quote?.status === 'ok') {
    const qAuthor = item.quote.author ? `@${item.quote.author}` : 'un post';
    const qText = sanitizeTweetBody(item.quote.text ?? '', media);
    if (qText) {
      const clipped = qText.length > 1200 ? `${qText.slice(0, 1197)}…` : qText;
      lines.push('', `💬 En citant ${qAuthor} :\n« ${clipped} »`);
    } else if (item.quote.hasMedia) {
      lines.push('', `💬 En citant ${qAuthor} (média ci-dessous)`);
    }
  }
  for (const url of media) lines.push('', url);
  if (hashLine) lines.push('', hashLine);
  let text = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (text.length > 18_500) text = `${text.slice(0, 18_497)}…`;
  const out = {
    key: item.key ?? `nitter:${username}:${item.statusId}`,
    statusId: item.statusId,
    text,
    tags: asReply ? [...imetaTagsFromMedia(media)] : [...extraTags.map((t) => ['t', t]), ...imetaTagsFromMedia(media)],
  };
  if (asReply && item.inReplyToStatusId) {
    out.parentStatusId = item.inReplyToStatusId;
  }
  if (item.selfReplies?.length) {
    out.selfReplies = item.selfReplies;
  }
  if (item.grokReplyKey) {
    out.grokReplyKey = item.grokReplyKey;
    if (item.grokReply) out.grokReply = item.grokReply;
  }
  return out;
}

async function fetchNitterUser(username, seenIds, extraTags, opts = {}) {
  const batch = await fetchNewNitterUser(username, seenIds, extraTags, 1, opts);
  return batch[0] ?? null;
}

/** Nouveaux tweets d’un compte X (du plus ancien au plus récent non encore relayés). */
export async function fetchNewNitterUser(username, seenIds, extraTags, maxNew = 8, opts = {}) {
  try {
    const allowedKinds = Array.isArray(opts.allowedKinds) ? opts.allowedKinds : null;
    const attachSelfReplies = Boolean(opts.attachSelfReplies);
    const knownParentIds = opts.knownParentIds instanceof Set ? opts.knownParentIds : null;
    const includeReplies = !allowedKinds || allowedKinds.includes('reply') || attachSelfReplies;
    const posts = await fetchNitterAllPosts(username, { includeReplies });
    const fresh = [];
    for (const item of posts.slice(0, 25)) {
      const isSelfReplyCandidate =
        attachSelfReplies &&
        item.kind === 'reply' &&
        (item.replyTo ?? '').toLowerCase() === username.toLowerCase();
      if (allowedKinds && !allowedKinds.includes(item.kind) && !isSelfReplyCandidate) continue;
      if (seenIds.has(item.key)) continue;
      if (shouldSkipNitterPost(item)) continue;
      const full = await enrichNitterPost(username, item, { attachSelfReplies });
      if (shouldSkipNitterPost(full)) continue;
      if (full.inReplyToStatusId) {
        // C'est une réponse / suite de fil (ex. sources en commentaire) :
        // ne jamais la publier en post principal ; la rattacher en commentaire si le parent est connu.
        if (attachSelfReplies && knownParentIds?.has(full.inReplyToStatusId)) {
          fresh.push(formatNitterPost(full, username, extraTags, { asReply: true }));
          if (fresh.length >= maxNew) break;
        }
        continue;
      }
      if (isSelfReplyCandidate) continue;
      fresh.push(formatNitterPost(full, username, extraTags));
      if (fresh.length >= maxNew) break;
    }
    return fresh.reverse();
  } catch {
    return [];
  }
}

export async function fetchKuptoKosmos(seenIds, opts = {}) {
  return fetchNitterUser('KuptoKosmos', seenIds, ['kuptokosmos', 'kosmos', 'veille'], {
    allowedKinds: ['tweet'],
    attachSelfReplies: true,
    ...opts,
  });
}

export async function fetchNewKuptoKosmos(seenIds, opts = {}) {
  return fetchNewNitterUser('KuptoKosmos', seenIds, ['kuptokosmos', 'kosmos', 'veille'], 8, {
    allowedKinds: ['tweet'],
    attachSelfReplies: true,
    ...opts,
  });
}

export async function fetchIIFBS(seenIds) {
  return fetchNitterUser('IIFBS_', seenIds, ['iifbs', 'veille'], { allowedKinds: ['tweet'] });
}

export async function fetchNewIIFBS(seenIds) {
  return fetchNewNitterUser('IIFBS_', seenIds, ['iifbs', 'veille'], 8, { allowedKinds: ['tweet'] });
}
