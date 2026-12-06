// Sécurité du contenu : marquage sensible, signalements NIP-56, blocage automatique.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import { buildReport, parseReport, ReportTally, sensitiveOf } from '../src/core/safety/labels';

const key = () => {
  const sk = generateSecretKey();
  return { sk, pk: getPublicKey(sk) };
};
const hex = (c: string) => c.repeat(64);

describe('contenu sensible', () => {
  it('reconnaît NIP-36, hashtags et labels', () => {
    assert.equal(sensitiveOf([['content-warning', '']]), 'nsfw');
    assert.equal(sensitiveOf([['content-warning', 'Gore, blood']]), 'gore');
    assert.equal(sensitiveOf([['t', 'NSFW']]), 'nsfw');
    assert.equal(sensitiveOf([['t', 'nsfl']]), 'gore');
    assert.equal(sensitiveOf([], 'regarde ça #porn'), 'nsfw');
    assert.equal(sensitiveOf([['L', 'content-warning'], ['l', 'violence', 'content-warning']]), 'gore');
    assert.equal(sensitiveOf([['t', 'chat']], 'un joli #chaton'), null);
    assert.equal(sensitiveOf([], 'sexy#nsfw sans espace'), null);
  });
  it('gore l’emporte sur nsfw', () => {
    assert.equal(sensitiveOf([['t', 'nsfw'], ['t', 'gore']]), 'gore');
  });
});

describe('signalements NIP-56', () => {
  it('construit un 1984 signé valide et le relit', () => {
    const me = key();
    const target = key();
    const ev = finalizeEvent(buildReport({ pubkey: target.pk, eventId: hex('a'), category: 'gore' }), me.sk);
    assert.ok(verifyEvent(ev));
    assert.deepEqual(ev.tags[0], ['p', target.pk, 'other']);
    const r = parseReport(ev)!;
    assert.equal(r.category, 'gore');
    assert.deepEqual(r.pubkeys, [target.pk]);
    assert.deepEqual(r.events, [hex('a')]);
  });
  it('csam publié comme « illegal » standard + label précis', () => {
    const me = key();
    const ev = finalizeEvent(buildReport({ pubkey: hex('b'), category: 'csam' }), me.sk);
    assert.deepEqual(ev.tags[0], ['p', hex('b'), 'illegal']);
    assert.equal(parseReport(ev)!.category, 'csam');
  });
  it('lit les signalements d’autres clients Nostr', () => {
    const r = parseReport({ id: '1', kind: 1984, pubkey: hex('c'), created_at: 1, tags: [['p', hex('d'), 'spam']] });
    assert.equal(r?.category, 'spam');
    const l = parseReport({ id: '2', kind: 1985, pubkey: hex('c'), created_at: 1, tags: [['L', 'x'], ['l', 'CSAM', 'x'], ['p', hex('d')]] });
    assert.equal(l?.category, 'csam');
    assert.equal(parseReport({ id: '3', kind: 1984, pubkey: hex('c'), created_at: 1, tags: [['p', 'pas-hex', 'spam']] }), null);
  });
});

describe('blocage automatique', () => {
  const ME = hex('0');
  const FRIEND = hex('1');
  const FOF1 = hex('2');
  const FOF2 = hex('3');
  const STRANGER = hex('4');
  const MOD = hex('5');
  const BAD = hex('6');
  const trust = (pk: string) => ({ [ME]: 0, [FRIEND]: 1, [FOF1]: 2, [FOF2]: 2 } as Record<string, number>)[pk] ?? 3;
  const isMod = (pk: string) => pk === MOD;
  let n = 0;
  const rep = (reporter: string, category: Parameters<typeof buildReport>[0]['category'], events: string[] = [], target = BAD) => ({
    id: `r${n++}`, reporter, created_at: 1, category, pubkeys: [target], events,
  });

  it('un ami qui signale du gore suffit', () => {
    const t = new ReportTally(ME);
    const v = t.add(rep(FRIEND, 'gore'), trust, isMod);
    assert.equal(v.length, 1);
    assert.equal(v[0].action, 'ban');
    assert.equal(v[0].target, BAD);
  });
  it('des inconnus ne peuvent faire bannir personne (anti-raid)', () => {
    const t = new ReportTally(ME);
    for (let i = 0; i < 50; i++) assert.deepEqual(t.add(rep(`sybil${i}`, 'csam'), trust, isMod), []);
  });
  it('il faut deux amis d’amis, une seule voix par personne', () => {
    const t = new ReportTally(ME);
    assert.deepEqual(t.add(rep(FOF1, 'illegal'), trust, isMod), []);
    assert.deepEqual(t.add(rep(FOF1, 'illegal'), trust, isMod), []);
    assert.equal(t.add(rep(FOF2, 'illegal'), trust, isMod)[0]?.action, 'ban');
  });
  it('spam : deux amis', () => {
    const t = new ReportTally(ME);
    assert.deepEqual(t.add(rep(FRIEND, 'spam'), trust, isMod), []);
    assert.equal(t.add(rep(MOD, 'spam'), trust, isMod)[0]?.action, 'ban');
  });
  it('nudité sur une publication = floutée, pas de bannissement', () => {
    const t = new ReportTally(ME);
    const v = t.add(rep(FRIEND, 'nudity', [hex('e')]), trust, isMod);
    assert.deepEqual(v.map((x) => [x.on, x.action]), [['event', 'sensitive']]);
  });
  it('mon propre signalement agit tout de suite, jamais contre moi', () => {
    const t = new ReportTally(ME);
    assert.equal(t.add(rep(ME, 'harass'), trust, isMod)[0]?.action, 'ban');
    assert.deepEqual(t.add(rep(FRIEND, 'csam', [], ME), trust, isMod), []);
  });
  it('on ne bannit pas quelqu’un que je suis sur la parole d’un ami, sauf modérateur pour du grave', () => {
    const t = new ReportTally(ME);
    assert.deepEqual(t.add(rep(FOF1, 'gore', [], FRIEND), trust, isMod), []);
    assert.deepEqual(t.add(rep(FOF2, 'gore', [], FRIEND), trust, isMod), []);
    assert.equal(t.add(rep(MOD, 'csam', [], FRIEND), trust, isMod)[0]?.action, 'ban');
  });
  it('un inconnu signalé ne compte pas', () => {
    const t = new ReportTally(ME);
    assert.deepEqual(t.add(rep(STRANGER, 'gore'), trust, isMod), []);
  });
});
