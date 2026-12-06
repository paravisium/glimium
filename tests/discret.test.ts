// Mode discret : un secret chiffré caché dans des phrases banales, relu seulement avec la phrase secrète.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hideMessage, hideMessageParts, chunkCover, findHidden, revealMessage, normalizeCover, estimateSentences, conversationKey, MAX_SECRET } from '../src/core/crypto/discret';
import { FR, EN, ROMAN_FR, ROMAN_EN } from '../src/core/crypto/discret-grammar';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';

const KEY = 'pomme verte sous la pluie';

/**
 * Textes de référence, produits par la version publiée du format.
 * NE JAMAIS LES MODIFIER : s'ils ne se relisent plus, c'est qu'une liste de mots, le dictionnaire ou
 * le chiffrement a changé et que les secrets déjà envoyés deviendraient illisibles.
 * Pour faire évoluer le format : garder l'ancienne version en relecture, puis ajouter de nouveaux textes.
 */
const GOLDEN = {
  "chatFr": "Trop envie de manger un poulet rôti mercredi après-midi 😂 Ma coiffeuse a fait un croque-monsieur, c'était surprenant 😂 Laura part à Carcassonne samedi prochain 😂 On mange une paëlla vendredi soir, ça te va ? 😄 Ma tante m'a offert un livre Je vais peut-être bosser mon espagnol au lac lundi haha Il paraît qu'il fait beau à Quimper 🙈 Au réveil j'étais à la cantine, il fait lourd. Pfff, il pleut des cordes encore 🙂 Tu as vu un western ? Grosse journée à la brocante, je suis un peu malade Faut que je passe au karaoké en fin de semaine mdr Sophie cherche un nouveau pull, tu en as un ? 🙂",
  "chatEn": "Any news from my mate Max? 😅 Have you seen a cartoon? 😅 Have you seen a match?! Big hug, see you on Wednesday 😂 Just finished a short film, it was well made ❤️ My brother made a cheesecake, it was awful 🤷 Rachel texted me during my break 😊 Let's have stir fry on Tuesday night, ok? haha I'm at my parents' with Aisha.",
  "romanFr": "Margot arriva à Genève la veille de Noël. Ensuite elle décida de suivre l'inconnu. Un instant, elle repensa au jardin de son enfance.\n\n— Je savais que tu viendrais, chuchota-t-elle.\n\nElle avait toujours gardé un dessin d'enfant, en souvenir d'André Garnier. Une odeur d'essence flottait dans l'air.\n\nEt elle marcha longtemps, portée par une peur sourde. Un instant, elle décida de frapper à la porte. Le lendemain, elle retourna à l'arrêt de bus. Une odeur de pain chaud flottait dans l'air. Le lendemain, elle retourna dans le couloir sombre.\n\nAlors elle décida de compter jusqu'à dix. Personne ne savait ce qu'avait caché Maurice Garnier près de la fontaine.",
  "romanEn": "On the day it all began, Rowan was in the old station in Galway. The caretaker smiled without a word. Suddenly he felt an unexpected calm.\n\nIt was then that the caretaker handed him a folded newspaper. The next day, he went back on the empty platform.\n\nSo he pushed the door open and found a chipped cup on the table. At last he pushed the door open and found a faded photograph on the table. For a moment he thought of the last letter from home. The postman was waiting for him in the hotel lobby. For a moment he felt a vague unease.\n\nIt was then that the bookseller handed him a child's drawing. Somewhere, someone laughed and he jumped.\n\nThe next day, he went back in the waiting room. The caretaker was waiting for him by the fountain."
} as const;


describe('mode discret', () => {
  it('aller-retour en français et en anglais', async () => {
    for (const lang of ['fr', 'en'] as const) {
      const secret = 'On se voit à 18h gare de Lyon, viens seul.';
      const cover = await hideMessage(secret, KEY, lang);
      assert.equal(await revealMessage(cover, KEY), secret);
      assert.ok(!cover.includes('18h'));
    }
  });

  it('la couverture ressemble à des phrases ordinaires', async () => {
    const cover = await hideMessage('rdv demain', KEY, 'fr');
    assert.ok(cover.length > 40, cover);
    assert.match(cover, /^[A-ZÀ-Ý]/u);
  });

  it('mauvaise phrase secrète, texte banal ou modifié : rien', async () => {
    const cover = await hideMessage('secret', KEY, 'fr');
    assert.equal(await revealMessage(cover, 'autre phrase'), null);
    assert.equal(await revealMessage('Coucou, ça va ? On mange quoi ce soir ?', KEY), null);
    // Retirer la première phrase décale tous les choix : l'étiquette ne correspond plus.
    // (Modifier une des dernières phrases peut ne rien changer : elles ne portent que du remplissage aléatoire.)
    const parts = await hideMessageParts('secret', KEY, 'fr');
    assert.equal(await revealMessage(parts.slice(1).join(' '), KEY), null);
  });

  it('résiste aux retouches des applis (espaces insécables, apostrophes, retours à la ligne)', async () => {
    const cover = await hideMessage('Paquet chez Léa, code 4271', KEY, 'fr');
    const mangled = cover.replace(/ \?/g, ' ?').replace(/'/g, '’').replace(/\. /g, '.\n').replace(/…/g, '...');
    assert.equal(await revealMessage(mangled, KEY), 'Paquet chez Léa, code 4271');
    assert.equal(normalizeCover('a  b\n c'), 'a b c');
  });

  it('textes variés : majuscules, accents, émojis (UTF-8), longueur maximale', async () => {
    const samples = ['A', 'Été 2027 : RDV à Montréal !', 'appelle-moi 🙏 vite', 'x'.repeat(MAX_SECRET), 'Ω'.repeat(60)];
    for (const s of samples) {
      const cover = await hideMessage(s, KEY, 'en');
      assert.equal(await revealMessage(cover, KEY), s, s);
    }
    await assert.rejects(hideMessage('é😀'.repeat(40), KEY), /too-long/);
    await assert.rejects(hideMessage('x', '  '), /no-key/);
  });

  it('chaque envoi produit une couverture différente', async () => {
    // Un octet de sel aléatoire : deux envois coïncident environ 1 fois sur 600 (même texte, sel identique
    // et aucune phrase de remplissage). Sur 4 envois, il est quasi impossible qu'ils soient tous pareils.
    const covers = new Set<string>();
    for (let i = 0; i < 4; i++) covers.add(await hideMessage('même secret', KEY, 'fr'));
    assert.ok(covers.size >= 2);
  });

  it('300 messages aléatoires se relisent tous (pas d’ambiguïté de grammaire)', async () => {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz ABCDEFGHIJ0123456789éàç,.!?-';
    for (let i = 0; i < 300; i++) {
      let s = '';
      const n = 1 + Math.floor(Math.random() * 40);
      for (let k = 0; k < n; k++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
      const lang = i % 2 ? 'fr' : 'en';
      const cover = await hideMessage(s, KEY, lang);
      assert.equal(await revealMessage(cover, KEY), s, `${lang}: ${s}\n${cover}`);
    }
  });

  it('grammaires propres : pas de doublon, pas de ponctuation de fin, apostrophes droites', () => {
    for (const g of [FR, EN]) {
      for (const tpl of g) {
        for (const part of tpl) {
          if (typeof part === 'string') continue;
          assert.equal(new Set(part).size, part.length, `doublon dans ${part.slice(0, 3).join(', ')}…`);
          for (const o of part) assert.ok(!/’/.test(o), o);
        }
      }
    }
    for (const g of [FR, EN]) for (const tpl of g) for (const part of tpl) if (typeof part !== 'string' && part.length > 20) for (const o of part) assert.ok(!/[.!?]/.test(o), o);
  });

  it('clé par défaut : la même des deux côtés de la conversation, sans phrase secrète', async () => {
    const a = generateSecretKey();
    const b = generateSecretKey();
    const ka = conversationKey(a, getPublicKey(b));
    const kb = conversationKey(b, getPublicKey(a));
    const cover = await hideMessage('vu par nous deux seulement', ka, 'fr');
    assert.equal(await revealMessage(cover, kb), 'vu par nous deux seulement');
    const c = generateSecretKey();
    assert.equal(await revealMessage(cover, conversationKey(c, getPublicKey(a))), null);
  });

  it('secret découpé en plusieurs bulles, retrouvé au milieu de messages normaux', async () => {
    const parts = chunkCover(await hideMessageParts('rdv à 8h', KEY, 'fr'));
    const msgs = [
      { id: 'x1', from: 'b', text: 'Salut !' },
      ...parts.map((text, i) => ({ id: `p${i}`, from: 'a', text })),
      { id: 'x2', from: 'b', text: 'Ok ça marche' },
    ];
    const found = await findHidden(msgs, KEY);
    assert.equal(found.length, 1);
    assert.equal(found[0]!.secret, 'rdv à 8h');
    assert.deepEqual(found[0]!.ids, parts.map((_, i) => `p${i}`));
  });

  it('style roman : un récit en paragraphes, même personnage du début à la fin', async () => {
    for (const lang of ['fr', 'en'] as const) {
      const secret = 'Le colis est sous le banc, côté gare.';
      const cover = await hideMessage(secret, KEY, lang, 'roman');
      assert.match(cover, /\n\n/);
      const she = /\b(Elle|She)\b/.test(cover);
      const he = /\b(Il|He) (s'arrêta|repensa|ressentit|décida|stopped|thought|felt|decided|pushed|walked|put|had)/.test(cover);
      assert.ok(!(she && he), cover);
      assert.equal(await revealMessage(cover, KEY), secret);
      // Guillemets typographiques et mise en page changée par une autre appli
      const mangled = cover.replace(/"([^"]*)"/g, '“$1”').replace(/\n\n/g, '\n');
      assert.equal(await revealMessage(mangled, KEY), secret);
    }
  });

  it('style roman : retrouvé comme un seul message dans une conversation', async () => {
    const story = await hideMessage('à demain 9h', KEY, 'fr', 'roman');
    const found = await findHidden([{ id: 'a', from: 'x', text: 'coucou' }, { id: 'b', from: 'y', text: story }], KEY);
    assert.deepEqual(found, [{ ids: ['b'], secret: 'à demain 9h' }]);
  });

  it('grammaires roman propres', () => {
    for (const story of [ROMAN_FR, ROMAN_EN])
      for (const v of story)
        for (const tpl of [...v.intro, ...v.body])
          for (const part of tpl)
            if (typeof part !== 'string') {
              assert.equal(new Set(part).size, part.length, part.slice(0, 3).join(', '));
              if (part.length > 2) for (const o of part) assert.ok(!/[’.!?]/.test(o), o); // sauf la liste des fins de phrase
            }
  });

  it('morceaux mélangés avec les réponses de l’autre personne et des messages ordinaires', async () => {
    const parts = chunkCover(await hideMessageParts('Code du portail : 4471B', KEY, 'fr'));
    assert.ok(parts.length >= 2);
    const msgs: { id: string; from: string; text: string }[] = [];
    parts.forEach((text, i) => {
      msgs.push({ id: `p${i}`, from: 'a', text });
      msgs.push({ id: `r${i}`, from: 'b', text: i % 2 ? 'Ah oui ?' : 'Haha 😂' });
      if (i === 0) msgs.push({ id: 'n', from: 'a', text: 'attends je reviens' });
    });
    const found = await findHidden(msgs, KEY);
    assert.equal(found.length, 1);
    assert.equal(found[0]!.secret, 'Code du portail : 4471B');
    assert.deepEqual(found[0]!.ids, parts.map((_, i) => `p${i}`));
  });

  it('compression : un texte courant tient en beaucoup moins de phrases', () => {
    const n = estimateSentences('On se voit à 18h gare de Lyon, apporte le dossier.');
    assert.ok(n <= 16, String(n));
  });

  it('compression : mots du dictionnaire, majuscules, chiffres, ponctuation, retours à la ligne', async () => {
    const samples = ['salut', 'Salut Léa, rdv demain 9h30 devant la gare !', 'The KEY is under the mat.', 'mot inconnu : zxqwv', 'Ligne 1\nLigne 2', '  espaces   multiples  ', 'Ça marche… à plus'];
    for (const s of samples) assert.equal(await revealMessage(await hideMessage(s, KEY, 'fr'), KEY), s.replace('…', '…'), s);
  });

  it('format figé : les textes de référence se relisent toujours', async () => {
    const k = 'phrase de référence v1';
    assert.equal(await revealMessage(GOLDEN.chatFr, k), 'Rdv 18h gare de Lyon, code 4471B.');
    assert.equal(await revealMessage(GOLDEN.chatEn, k), 'Meet me at the old bridge tonight.');
    assert.equal(await revealMessage(GOLDEN.romanFr, k), 'Le colis est sous le banc.');
    assert.equal(await revealMessage(GOLDEN.romanEn, k), 'Ça marche 👍');
  });

  it('un message ordinaire qui ressemble à une phrase de couverture, glissé au milieu : ignoré', async () => {
    const parts = chunkCover(await hideMessageParts('rendez-vous au phare à 7h', KEY, 'fr'));
    assert.ok(parts.length >= 2);
    const msgs = parts.map((text, i) => ({ id: `p${i}`, from: 'a', text }));
    msgs.splice(1, 0, { id: 'intrus', from: 'a', text: 'Gros bisou, on se voit ce soir!' });
    const found = await findHidden(msgs, KEY);
    assert.equal(found.length, 1);
    assert.equal(found[0]!.secret, 'rendez-vous au phare à 7h');
    assert.ok(!found[0]!.ids.includes('intrus'));
  });

  it('estimation de longueur', () => {
    const n = estimateSentences('On se voit à 18h gare de Lyon.');
    assert.ok(n > 3 && n < 16, String(n));
  });
});
