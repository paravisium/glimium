// Liens dans les publications et les messages : visibles, cliquables, sans ponctuation collée.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { splitLinks } from '../src/ui/rich-text';
import { extractMedia, stripUrls } from '../src/lib/display';

describe('liens', () => {
  it('un lien ordinaire reste dans le texte d’une publication', () => {
    const content = 'Regardez ça https://paravisium.com/#soutenir et dites-moi';
    const { urls } = extractMedia(content, []);
    assert.equal(stripUrls(content, urls), content);
  });

  it('seules les adresses de médias sont retirées (elles s’affichent en image)', () => {
    const content = 'Ma photo https://cdn.example.org/a.jpg et le site https://glimium.paravisium.com';
    const { urls } = extractMedia(content, []);
    assert.deepEqual(urls, ['https://cdn.example.org/a.jpg']);
    assert.equal(stripUrls(content, urls), 'Ma photo  et le site https://glimium.paravisium.com');
  });

  it('découpe le texte en morceaux et liens, sans la ponctuation finale', () => {
    const parts = splitLinks('Va sur https://exemple.fr/page. Ou www.wikipedia.org, (voir https://a.fr/x_(y)) !');
    const links = parts.filter((p) => 'url' in p) as { url: string; shown: string }[];
    assert.deepEqual(
      links.map((l) => l.url),
      ['https://exemple.fr/page', 'https://www.wikipedia.org', 'https://a.fr/x_(y)'],
    );
    assert.equal(parts.map((p) => ('url' in p ? p.shown : p.text)).join(''), 'Va sur exemple.fr/page. Ou www.wikipedia.org, (voir a.fr/x_(y)) !');
  });

  it('les longs liens sont raccourcis à l’affichage', () => {
    const [p] = splitLinks('https://exemple.fr/un/chemin/tres/long/qui/depasse/largement/la/limite/affichee');
    assert.ok('url' in p! && p.shown.length <= 48 && p.shown.endsWith('…'));
  });

  it('pas de faux lien dans un texte normal', () => {
    assert.equal(splitLinks('rdv à 18h. www pas un lien').filter((p) => 'url' in p).length, 0);
  });
});
