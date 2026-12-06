import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import {
  buildFollowsHandoff,
  buildPrivateFollows,
  FOLLOWS_HANDOFF_D,
  PRIVATE_FOLLOWS_D,
  readFollowsHandoff,
  readPrivateFollows,
} from '../src/core/network/private-follows.ts';

describe('abonnements privés (kind 30000)', () => {
  it('aller-retour build / read conserve la liste', () => {
    const sk = generateSecretKey();
    const follows = [
      'aa'.repeat(32),
      'bb'.repeat(32),
      'cc'.repeat(32),
    ];
    const tmpl = buildPrivateFollows(sk, follows);
    assert.equal(tmpl.kind, 30000);
    assert.ok(tmpl.tags.some((t) => t[0] === 'd' && t[1] === PRIVATE_FOLLOWS_D));
    assert.ok(!tmpl.tags.some((t) => t[0] === 'p'), 'aucun tag p en clair');
    const ev = finalizeEvent(tmpl, sk);
    const got = readPrivateFollows(sk, ev);
    assert.deepEqual(new Set(got), new Set(follows));
  });

  it('les événements privés n’ont plus le tag t ni client', () => {
    const sk = generateSecretKey();
    const tmpl = buildPrivateFollows(sk, ['dd'.repeat(32)]);
    assert.deepEqual(tmpl.tags, [['d', PRIVATE_FOLLOWS_D]]);
    assert.ok(!tmpl.tags.some((t) => t[0] === 't' || t[0] === 'client' || t[0] === 'net'));
    const handoff = buildFollowsHandoff(sk, getPublicKey(generateSecretKey()), ['ee'.repeat(32)]);
    assert.deepEqual(
      handoff.tags.filter((t) => t[0] === 'd'),
      [['d', FOLLOWS_HANDOFF_D]],
    );
    assert.ok(!handoff.tags.some((t) => t[0] === 't' || t[0] === 'client' || t[0] === 'net'));
  });

  it('un autre pubkey, un mauvais d ou un contenu corrompu donne null', () => {
    const sk = generateSecretKey();
    const other = generateSecretKey();
    const tmpl = buildPrivateFollows(sk, ['dd'.repeat(32)]);
    const ev = finalizeEvent(tmpl, sk);

    assert.equal(readPrivateFollows(other, ev), null, 'clé d’un autre compte');

    const wrongD = finalizeEvent(
      { ...tmpl, tags: tmpl.tags.map((t) => (t[0] === 'd' ? ['d', 'autre-liste'] : t)) },
      sk,
    );
    assert.equal(readPrivateFollows(sk, wrongD), null, 'mauvais tag d');

    const corrupt = { ...ev, content: 'pas-du-nip44' };
    assert.equal(readPrivateFollows(sk, corrupt), null, 'contenu illisible');

    const wrongKind = { ...ev, kind: 3 };
    assert.equal(readPrivateFollows(sk, wrongKind), null);
  });

  it('un kind 3 vide venant de soi ne doit pas vider la liste locale', () => {
    const ingest = readFileSync('src/engine/ingest.ts', 'utf8');
    assert.match(ingest, /follows\.private_at/);
    assert.match(ingest, /!hasP \|\| privateAt > 0/);
    const app = readFileSync('src/store/app.ts', 'utf8');
    assert.match(app, /publishPrivateFollows/);
    assert.match(app, /tags: \[\]/);
    assert.match(app, /PRIVATE_FOLLOWS_D/);
  });

  it('une migration legacy reçue ne modifie plus les abonnements automatiquement', () => {
    const ingest = readFileSync('src/engine/ingest.ts', 'utf8');
    assert.doesNotMatch(ingest, /absorbFollowsHandoff/);
    assert.doesNotMatch(ingest, /void absorbFollowsHandoff/);
    assert.match(ingest, /action manuelle dans ResilienceHub/);
    const hub = readFileSync('src/features/resilience-hub/ResilienceHub.tsx', 'utf8');
    assert.match(hub, /Récupérer les abonnements de cet ancien compte/);
    assert.match(hub, /previewHandoffFollows/);
    assert.match(hub, /applyHandoffFollows/);
  });

  it('fetchCatacombFollowLists ignore les listes privées', () => {
    const nip51 = readFileSync('src/core/network/nip51.ts', 'utf8');
    assert.match(nip51, /PRIVATE_FOLLOWS_D/);
    assert.match(nip51, /FOLLOWS_HANDOFF_D/);
    assert.match(nip51, /d === PRIVATE_FOLLOWS_D \|\| d === FOLLOWS_HANDOFF_D/);
  });

  it('deux publications dans la même seconde ont des created_at différents', () => {
    const sk = generateSecretKey();
    const follows = ['11'.repeat(32)];
    const a = buildPrivateFollows(sk, follows, 1_700_000_000);
    const b = buildPrivateFollows(sk, follows, Math.max(1_700_000_000, a.created_at + 1));
    assert.ok(b.created_at > a.created_at);
    const app = readFileSync('src/store/app.ts', 'utf8');
    assert.match(app, /Math\.max\(now, prev \+ 1\)/);
  });

  it('le handoff n’est lisible qu’avec la clé du compte de secours', () => {
    const sk = generateSecretKey();
    const backupSk = generateSecretKey();
    const stranger = generateSecretKey();
    const backupPub = getPublicKey(backupSk);
    const follows = ['ee'.repeat(32), 'ff'.repeat(32)];
    const handoff = buildFollowsHandoff(sk, backupPub, follows);
    assert.equal(handoff.kind, 30000);
    assert.ok(handoff.tags.some((t) => t[0] === 'd' && t[1] === FOLLOWS_HANDOFF_D));
    assert.ok(!handoff.tags.some((t) => t[0] === 'p'), 'pas de tag p (sauf via chiffrement)');

    const from = getPublicKey(sk);
    const ok = readFollowsHandoff(backupSk, from, handoff);
    assert.deepEqual(new Set(ok), new Set(follows));

    assert.equal(readFollowsHandoff(stranger, from, handoff), null, 'étranger');
    assert.equal(readFollowsHandoff(sk, from, handoff), null, 'clé principale ≠ secours');
    assert.equal(readFollowsHandoff(backupSk, getPublicKey(stranger), handoff), null, 'mauvais from');
  });
});
