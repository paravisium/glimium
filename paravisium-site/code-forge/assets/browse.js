/**
 * Navigateur de dépôt statique (style forge / GitHub).
 * Lit tree.json généré par scripts/publier-code-forge.sh
 * Affiche le README.md rendu en bas de la page racine.
 */
(async function () {
  const base = '/repos/glimium/';
  const params = new URLSearchParams(location.search);
  const path = (params.get('path') || '').replace(/^\/+|\/+$/g, '');
  const lang = (window.ParavisiumI18n && window.ParavisiumI18n.detect()) || 'fr';
  const S =
    (window.__forgeStrings && window.__forgeStrings[lang]) ||
    (window.__forgeStrings && window.__forgeStrings.fr) || {
      empty: 'Dossier vide.',
      entries: ' entrées',
      root: 'Racine',
      truncated: ' (fichier tronqué à l’affichage)',
      loadFail: 'Impossible de charger le fichier.',
    };

  const crumbs = document.getElementById('crumbs');
  const rows = document.getElementById('rows');
  const count = document.getElementById('count');
  const pathLabel = document.getElementById('path-label');
  const browser = document.getElementById('browser');
  const viewer = document.getElementById('viewer');
  const readme = document.getElementById('readme');
  const readmeBody = document.getElementById('readme-body');

  function fmtSize(n) {
    if (n == null) return '—';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function linkTo(p) {
    return p ? base + '?path=' + encodeURIComponent(p) : base;
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** Petit rendu Markdown (sous-ensemble GitHub : titres, listes, code, tableaux, liens). */
  function renderMarkdown(md) {
    const lines = md.replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let i = 0;
    let inCode = false;
    let codeLang = '';
    let codeBuf = [];
    let listType = null; // 'ul' | 'ol'
    let tableBuf = [];

    function flushList() {
      if (!listType) return;
      out.push('</' + listType + '>');
      listType = null;
    }
    function flushTable() {
      if (!tableBuf.length) return;
      const rows = tableBuf.filter((r) => !/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(r));
      tableBuf = [];
      if (!rows.length) return;
      out.push('<table>');
      rows.forEach((row, idx) => {
        const cells = row
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
        const tag = idx === 0 ? 'th' : 'td';
        out.push('<tr>' + cells.map((c) => '<' + tag + '>' + inline(c) + '</' + tag + '>').join('') + '</tr>');
      });
      out.push('</table>');
    }
    function inline(s) {
      let t = escapeHtml(s);
      t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
      t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      t = t.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" rel="noopener noreferrer">$1</a>');
      return t;
    }

    while (i < lines.length) {
      const line = lines[i];

      if (line.startsWith('```')) {
        flushList();
        flushTable();
        if (!inCode) {
          inCode = true;
          codeLang = line.slice(3).trim();
          codeBuf = [];
        } else {
          out.push('<pre><code' + (codeLang ? ' data-lang="' + escapeHtml(codeLang) + '"' : '') + '>' + escapeHtml(codeBuf.join('\n')) + '</code></pre>');
          inCode = false;
          codeLang = '';
        }
        i++;
        continue;
      }
      if (inCode) {
        codeBuf.push(line);
        i++;
        continue;
      }

      if (/^\|/.test(line) && line.includes('|', 1)) {
        flushList();
        tableBuf.push(line);
        i++;
        continue;
      } else {
        flushTable();
      }

      if (/^---+$/.test(line.trim()) || /^\*\*\*+$/.test(line.trim())) {
        flushList();
        out.push('<hr>');
        i++;
        continue;
      }

      const hm = /^(#{1,3})\s+(.+)$/.exec(line);
      if (hm) {
        flushList();
        const lvl = hm[1].length;
        out.push('<h' + lvl + '>' + inline(hm[2]) + '</h' + lvl + '>');
        i++;
        continue;
      }

      const ul = /^[-*]\s+(.+)$/.exec(line);
      const ol = /^\d+\.\s+(.+)$/.exec(line);
      if (ul || ol) {
        const kind = ul ? 'ul' : 'ol';
        const text = (ul || ol)[1];
        if (listType !== kind) {
          flushList();
          listType = kind;
          out.push('<' + kind + '>');
        }
        out.push('<li>' + inline(text) + '</li>');
        i++;
        continue;
      }
      flushList();

      if (!line.trim()) {
        i++;
        continue;
      }
      out.push('<p>' + inline(line) + '</p>');
      i++;
    }
    flushList();
    flushTable();
    if (inCode) {
      out.push('<pre><code>' + escapeHtml(codeBuf.join('\n')) + '</code></pre>');
    }
    return out.join('\n');
  }

  // Fil d'Ariane
  const parts = path ? path.split('/') : [];
  let acc = '';
  crumbs.innerHTML = '<a href="' + base + '">glimium</a>';
  for (const part of parts) {
    acc = acc ? acc + '/' + part : part;
    crumbs.innerHTML += ' <span>/</span> <a href="' + linkTo(acc) + '">' + escapeHtml(part) + '</a>';
  }

  let tree;
  try {
    const res = await fetch(base + 'tree.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status);
    tree = await res.json();
  } catch (e) {
    pathLabel.textContent = 'Manifeste indisponible';
    rows.innerHTML = '<tr><td colspan="3">Lance <code>bash scripts/publier-code-forge.sh</code> pour publier les sources filtrées.</td></tr>';
    return;
  }

  const files = tree.files || [];
  const prefix = path ? path + '/' : '';

  const dirs = new Map();
  const here = [];
  for (const f of files) {
    const name = f.path;
    if (prefix && !name.startsWith(prefix)) continue;
    if (!prefix && name.includes('/') === false) {
      here.push(f);
      continue;
    }
    const rest = prefix ? name.slice(prefix.length) : name;
    if (!rest) continue;
    if (rest.includes('/')) {
      const dir = rest.split('/')[0];
      if (!dirs.has(dir)) dirs.set(dir, true);
    } else {
      here.push(f);
    }
  }

  let html = '';
  if (path) {
    const parent = parts.slice(0, -1).join('/');
    html += '<tr><td colspan="3"><a href="' + linkTo(parent) + '"><span class="ico">📁</span>..</a></td></tr>';
  }
  const dirNames = [...dirs.keys()].sort();
  for (const d of dirNames) {
    const child = prefix + d;
    html +=
      '<tr><td><a href="' +
      linkTo(child) +
      '"><span class="ico">📁</span>' +
      escapeHtml(d) +
      '</a></td><td></td><td>—</td></tr>';
  }
  here.sort((a, b) => {
    // README.md en tête comme GitHub
    const an = a.path.split('/').pop();
    const bn = b.path.split('/').pop();
    if (an === 'README.md') return -1;
    if (bn === 'README.md') return 1;
    return a.path.localeCompare(b.path);
  });
  for (const f of here) {
    const name = f.path.split('/').pop();
    html +=
      '<tr><td><a href="' +
      linkTo(f.path) +
      '&view=1"><span class="ico">📄</span>' +
      escapeHtml(name) +
      '</a></td><td>' +
      escapeHtml(f.note || '') +
      '</td><td>' +
      fmtSize(f.size) +
      '</td></tr>';
  }

  if (!html) {
    html = '<tr><td colspan="3">' + S.empty + '</td></tr>';
  }
  rows.innerHTML = html;
  count.textContent = dirNames.length + here.length + S.entries;
  pathLabel.textContent = path || S.root;

  // Vue fichier
  if (params.get('view') === '1' && path) {
    const meta = files.find((f) => f.path === path);
    browser.hidden = true;
    if (readme) readme.hidden = true;
    viewer.hidden = false;
    document.getElementById('file-name').textContent = path;
    document.getElementById('file-meta').textContent = meta ? fmtSize(meta.size) : '';
    const body = document.getElementById('file-body');
    if (!meta || meta.path.includes('..') || meta.path.startsWith('/')) {
      body.textContent = S.loadFail;
      return;
    }
    try {
      const raw = await fetch(base + 'src/' + meta.path);
      if (!raw.ok) throw new Error(raw.status);
      const text = await raw.text();
      const lines = text.replace(/\r\n/g, '\n').split('\n');
      const max = 4000;
      const slice = lines.length > max ? lines.slice(0, max) : lines;
      body.innerHTML = slice
        .map((l, i) => '<span class="ln">' + (i + 1) + '</span>' + escapeHtml(l))
        .join('\n');
      if (lines.length > max) {
        body.innerHTML += '\n<span class="ln">…</span>' + S.truncated;
      }
    } catch (e) {
      body.textContent = S.loadFail;
    }
    return;
  }

  // README en avant à la racine (comme GitHub) — EN si dispo
  if (!path && readme && readmeBody) {
    const readmeTitle = document.getElementById('readme-title');
    const readmeLink = document.getElementById('readme-file-link');
    const preferEn = lang === 'en';
    const candidates = preferEn
      ? ['README.en.md', 'README.md']
      : ['README.md', 'README.en.md'];
    for (const name of candidates) {
      try {
        const r = await fetch(base + 'src/' + name, { cache: 'no-cache' });
        if (!r.ok) continue;
        const md = await r.text();
        readmeBody.innerHTML = renderMarkdown(md);
        readme.hidden = false;
        if (readmeTitle) readmeTitle.textContent = name;
        if (readmeLink) readmeLink.href = '?path=' + encodeURIComponent(name) + '&view=1';
        break;
      } catch (_) {
        /* essai suivant */
      }
    }
  }
})();
