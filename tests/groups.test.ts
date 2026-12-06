// Groupes (§5.1 du protocole) : le groupe est l'ensemble des clés (expéditeur + tags `p`),
// son nom vient du tag `subject`. Une rumeur de groupe doit arriver identique (et au bon
// fil) chez chaque membre, et chez personne d'autre — sans casser le format à deux
// (voir tests/chat.test.ts).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { classify, groupKeyOf } from '../src/core/chat/protocol';
import { buildGroupControlRumor, buildGroupRumor, openChat, wrapForGroupAndSelf, type ChatPayload } from '../src/core/chat/engine';

const alice = generateSecretKey();
const bob = generateSecretKey();
const carol = generateSecretKey();
const mallory = generateSecretKey(); // n'est pas dans le groupe
const A = getPublicKey(alice);
const B = getPublicKey(bob);
const C = getPublicKey(carol);
const M = getPublicKey(mallory);
const ME = 'aa'.repeat(32);
const ADMIN = 'bb'.repeat(32);
const M1 = 'cc'.repeat(32);
const M2 = 'dd'.repeat(32);

describe('groupes : rumeur partagée, enveloppes séparées', () => {
  it('construit une rumeur avec un tag p par membre (hors moi), rien de plus', () => {
    const payload: ChatPayload = { type: 'text', text: 'Salut tout le monde' };
    const rumor = buildGroupRumor(alice, [B, C], payload, true);
    const pTags = rumor.tags.filter((t) => t[0] === 'p').map((t) => t[1]);
    assert.deepEqual(new Set(pTags), new Set([B, C]));
    assert.equal(rumor.pubkey, A);
  });

  it('porte le nom du groupe en tag `subject` quand on le fournit', () => {
    const rumor = buildGroupRumor(alice, [B, C], { type: 'text', text: 'Salut' }, true, { subject: 'Les amis' });
    assert.deepEqual(rumor.tags.find((t) => t[0] === 'subject'), ['subject', 'Les amis']);
  });

  it('emballe une enveloppe distincte par destinataire (membres + moi), aucune pour un tiers', () => {
    const payload: ChatPayload = { type: 'text', text: 'Salut tout le monde' };
    const rumor = buildGroupRumor(alice, [B, C], payload, true);
    const wraps = wrapForGroupAndSelf(rumor, alice, [B, C]);
    assert.equal(wraps.length, 3); // Bob, Carol, et la copie pour Alice elle-même
    for (const w of wraps) assert.equal(w.kind, 1059);

    const atBob = wraps.map((w) => openChat(w, bob)).find(Boolean);
    const atCarol = wraps.map((w) => openChat(w, carol)).find(Boolean);
    const atAlice = wraps.map((w) => openChat(w, alice)).find(Boolean);
    const atMallory = wraps.map((w) => openChat(w, mallory)).find(Boolean);

    assert.ok(atBob && atCarol && atAlice, 'chaque membre (et moi-même) doit pouvoir ouvrir sa propre enveloppe');
    assert.equal(atMallory, undefined, 'un tiers ne doit rien pouvoir ouvrir');

    const expectedKey = groupKeyOf([A, B, C]);
    for (const ev of [atBob, atCarol, atAlice]) {
      assert.equal(ev!.rumor.id, rumor.id, 'même rumeur partout : un seul message, pas trois');
      assert.equal(ev!.peer, expectedKey, 'la clé de fil doit être le même ensemble de membres, quel que soit qui ouvre');
      assert.equal(ev!.cls.type, 'text');
    }
    assert.equal(atBob!.mine, false);
    assert.equal(atCarol!.mine, false);
    assert.equal(atAlice!.mine, true);
  });

  it('la clé de fil ne dépend pas de l’ordre des membres', () => {
    assert.equal(groupKeyOf([A, B, C]), groupKeyOf([C, A, B]));
  });

  it('un tag `subject` est lu quel que soit le type de la rumeur', () => {
    const rumor = buildGroupRumor(alice, [B, C], { type: 'text', text: 'Salut' }, true, { subject: 'Les amis' });
    assert.equal(classify(rumor).subject, 'Les amis');
    assert.equal(classify(buildGroupRumor(alice, [B, C], { type: 'text', text: 'Salut' }, true)).subject, undefined);
  });

  it('« écrit… » dans un groupe n’est pas renvoyé à moi-même (comme à deux)', () => {
    const rumor = buildGroupRumor(alice, [B, C], { type: 'typing' }, true);
    const wraps = wrapForGroupAndSelf(rumor, alice, [B, C]);
    assert.equal(wraps.length, 2); // Bob et Carol seulement, pas de copie pour Alice
  });
});

describe('§5.2 : identité de groupe stable (gid) et messages de contrôle', () => {
  it('un `gid` donne la même clé de fil, même si l’ensemble de membres change', () => {
    const gid = 'abc123';
    const chapitre1 = buildGroupRumor(alice, [B, C], { type: 'text', text: 'un' }, true, { gid });
    const chapitre2 = buildGroupRumor(alice, [B], { type: 'text', text: 'deux' }, true, { gid }); // Carol retirée
    const wraps1 = wrapForGroupAndSelf(chapitre1, alice, [B, C]);
    const wraps2 = wrapForGroupAndSelf(chapitre2, alice, [B]);
    const atBob1 = wraps1.map((w) => openChat(w, bob)).find(Boolean)!;
    const atBob2 = wraps2.map((w) => openChat(w, bob)).find(Boolean)!;
    assert.equal(atBob1.peer, atBob2.peer, 'même fil affiché malgré le changement de membres');
    assert.equal(atBob1.peer, 'g:' + gid);
  });

  it('sans `gid`, on retombe sur l’ancienne clé par ensemble de membres (compat)', () => {
    const rumor = buildGroupRumor(alice, [B, C], { type: 'text', text: 'salut' }, true);
    const wraps = wrapForGroupAndSelf(rumor, alice, [B, C]);
    const atBob = wraps.map((w) => openChat(w, bob)).find(Boolean)!;
    assert.equal(atBob.peer, groupKeyOf([A, B, C]));
  });

  it('un message de contrôle add-member est classé `group-control` et décodé', () => {
    const rumor = buildGroupControlRumor(alice, [B, C], { action: 'add-member', gid: 'g1', members: [A, B, C], name: 'Les amis' });
    const cls = classify(rumor);
    assert.equal(cls.type, 'group-control');
    assert.equal(cls.control?.action, 'add-member');
    assert.deepEqual(cls.control?.members, [A, B, C]);
    assert.equal(cls.gid, 'g1');
  });

  it('un contenu de contrôle invalide (JSON cassé ou action inconnue) est ignoré', () => {
    const bad = buildGroupControlRumor(alice, [B], { action: 'add-member', gid: 'g1', members: [A, B] });
    const corrupted = { ...bad, content: '{not json' };
    assert.equal(classify(corrupted).type, 'unknown');
  });
});

describe('§5.2 : store/groups — admins et contrôle local (logique pure, sans coffre ni Dexie)', () => {
  it('premier add-member de confiance crée le groupe', async () => {
    const { computeControlUpdate } = await import('../src/store/groups');
    const gid = 'first-contact-gid';
    const r = computeControlUpdate(undefined, ME, ADMIN, { action: 'add-member', gid, members: [ADMIN, M1, M2, ME], name: 'Nouveau' }, 1000, true);
    assert.ok(r && r.kind === 'group');
    assert.equal(r.info.admins.includes(ADMIN), true);
    assert.equal(r.info.key, 'g:' + gid);
    assert.deepEqual(new Set(r.info.members), new Set([ADMIN, M1, M2]));
  });

  it('premier add-member non suivi → invitation pending (pas de groupe)', async () => {
    const { computeControlUpdate } = await import('../src/store/groups');
    const gid = 'pending-gid';
    const r = computeControlUpdate(undefined, ME, M, { action: 'add-member', gid, members: [M, ME, M1], name: 'Piège' }, 1000, false);
    assert.ok(r && r.kind === 'pending');
    assert.equal(r.invite.sender, M);
    assert.equal(r.invite.name, 'Piège');
  });

  it('ignore un changement de membres venant d’un non-admin connu', async () => {
    const { computeControlUpdate } = await import('../src/store/groups');
    const gid = 'guarded-gid';
    const first = computeControlUpdate(undefined, ME, ADMIN, { action: 'add-member', gid, members: [ADMIN, M1, ME] }, 1000, true);
    assert.ok(first && first.kind === 'group');
    const second = computeControlUpdate(first.info, ME, M, { action: 'add-member', gid, members: [ADMIN, M1, M, ME] }, 2000, true);
    assert.equal(second, null, 'un non-admin ne doit pas pouvoir changer les membres');
  });

  it('ignore un contrôle plus ancien que control_at (anti-rewind)', async () => {
    const { computeControlUpdate } = await import('../src/store/groups');
    const gid = 'rewind-gid';
    const first = computeControlUpdate(undefined, ME, ADMIN, { action: 'add-member', gid, members: [ADMIN, M1, ME] }, 2000, true);
    assert.ok(first && first.kind === 'group');
    const rewind = computeControlUpdate(first.info, ME, ADMIN, { action: 'add-member', gid, members: [ADMIN, M1, M2, ME] }, 1000, true);
    assert.equal(rewind, null);
  });

  it('un admin retiré perd ses droits', async () => {
    const { computeControlUpdate } = await import('../src/store/groups');
    const gid = 'demote-gid';
    const g1 = computeControlUpdate(undefined, ME, ADMIN, { action: 'add-member', gid, members: [ADMIN, M1, ME] }, 1000, true);
    assert.ok(g1 && g1.kind === 'group');
    const g2 = computeControlUpdate(g1.info, ME, ADMIN, { action: 'set-admin', gid, pubkey: M1 }, 2000, true);
    assert.ok(g2 && g2.kind === 'group');
    const g3 = computeControlUpdate(g2.info, ME, ADMIN, { action: 'remove-member', gid, members: [ADMIN, ME] }, 3000, true);
    assert.ok(g3 && g3.kind === 'group');
    assert.equal(g3.info.members.includes(M1), false);
    assert.equal(g3.info.admins.includes(M1), false, 'admin retiré ne reste pas admin');
  });

  it('un groupe garde toujours au moins un admin (unset-admin refusé s’il ne reste que lui)', async () => {
    const { computeControlUpdate } = await import('../src/store/groups');
    const gid = 'lone-admin-gid';
    const first = computeControlUpdate(undefined, ME, ADMIN, { action: 'add-member', gid, members: [ADMIN, M1, ME] }, 1000, true);
    assert.ok(first && first.kind === 'group');
    const second = computeControlUpdate(first.info, ME, ADMIN, { action: 'unset-admin', gid, pubkey: ADMIN }, 2000, true);
    assert.equal(second, null);
  });

  it('un admin peut en nommer un autre, qui peut ensuite agir à son tour', async () => {
    const { computeControlUpdate } = await import('../src/store/groups');
    const gid = 'promote-gid';
    const g1 = computeControlUpdate(undefined, ME, ADMIN, { action: 'add-member', gid, members: [ADMIN, M1, M2, ME] }, 1000, true);
    assert.ok(g1 && g1.kind === 'group');
    const g2 = computeControlUpdate(g1.info, ME, ADMIN, { action: 'set-admin', gid, pubkey: M1 }, 2000, true);
    assert.ok(g2 && g2.kind === 'group');
    assert.deepEqual(new Set(g2.info.admins), new Set([ADMIN, M1]));
    const g3 = computeControlUpdate(g2.info, ME, M1, { action: 'remove-member', gid, members: [ADMIN, M1, ME] }, 3000, true);
    assert.ok(g3 && g3.kind === 'group', 'm1, promu admin, peut maintenant retirer un membre');
    assert.deepEqual(new Set(g3.info.members), new Set([ADMIN, M1]));
  });

  it('add-member incomplet ne fait pas disparaître le créateur déjà connu', async () => {
    const { computeControlUpdate, rosterOf } = await import('../src/store/groups');
    const gid = 'incomplete-roster-gid';
    const first = computeControlUpdate(undefined, ME, ADMIN, { action: 'add-member', gid, members: [ADMIN, M1, ME] }, 1000, true);
    assert.ok(first && first.kind === 'group');
    // Un admin republie un roster amputé (sans ADMIN) — bug historique sur téléphone.
    const second = computeControlUpdate(first.info, ME, ADMIN, { action: 'add-member', gid, members: [M1, ME] }, 2000, true);
    assert.ok(second && second.kind === 'group');
    assert.equal(second.info.members.includes(ADMIN), true, 'le créateur reste dans members');
    assert.equal(second.info.admins.includes(ADMIN), true, 'le créateur reste admin');
    assert.ok(rosterOf(second.info, ME).includes(ADMIN), 'visible dans le roster affiché');
  });

  it('refuse un contrôle antidaté dans le futur (audit L3) et n’impose pas le créateur retiré', async () => {
    const { computeControlUpdate } = await import('../src/store/groups');
    const gid = 'future-gid';
    const g1 = computeControlUpdate(undefined, ME, ADMIN, { action: 'add-member', gid, members: [ADMIN, M1, ME] }, 1000, true, 1000);
    assert.ok(g1 && g1.kind === 'group');
    const future = computeControlUpdate(g1.info, ME, ADMIN, { action: 'add-member', gid, members: [ADMIN, M1, M2, ME] }, 9_999_999_999, true, 1000);
    assert.equal(future, null, 'un contrôle futur doit être refusé');
    const g2 = computeControlUpdate(g1.info, ME, ADMIN, { action: 'set-admin', gid, pubkey: M1 }, 1010, true, 1010);
    assert.ok(g2 && g2.kind === 'group');
    const g3 = computeControlUpdate(g2.info, ME, M1, { action: 'remove-member', gid, members: [M1, ME] }, 1020, true, 1020);
    assert.ok(g3 && g3.kind === 'group');
    assert.equal(g3.info.members.includes(ADMIN), false, 'le créateur explicitement retiré ne revient pas');
  });
});

describe('§5.2 : codes d’invitation (core/chat/invite.ts)', () => {
  it('encode puis décode redonne exactement la même charge utile', async () => {
    const { encodeInvite, decodeInvite, randomInviteSecret } = await import('../src/core/chat/invite');
    const secret = randomInviteSecret();
    const code = encodeInvite({ c: A, gid: 'mon-gid', n: 'Les amis', s: secret });
    assert.ok(code.startsWith('GLM1-'));
    const decoded = decodeInvite(code);
    assert.deepEqual(decoded, { v: 1, c: A, gid: 'mon-gid', n: 'Les amis', s: secret });
  });

  it('un code mal formé ou tronqué est rejeté sans jeter d’exception', async () => {
    const { decodeInvite } = await import('../src/core/chat/invite');
    assert.equal(decodeInvite('pas-un-code'), null);
    assert.equal(decodeInvite('GLM1-###'), null);
    assert.equal(decodeInvite(''), null);
  });
});
