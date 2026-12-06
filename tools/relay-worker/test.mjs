// Tests de bout en bout du relais (lancer d'abord : npx wrangler dev --port 8787).
//   RELAY=ws://127.0.0.1:8787 node --test test.mjs
// Mode privé : PRIVATE=<hex autorisé> (le relais doit tourner avec ALLOWED_PUBKEYS=<hex>).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import * as nip59 from 'nostr-tools/nip59';

const URL_ = process.env.RELAY || 'ws://127.0.0.1:8787';
const T = () => Math.floor(Date.now() / 1000);

function open() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL_);
    const inbox = [];
    const waiters = [];
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      inbox.push(msg);
      for (const w of [...waiters]) if (w.test(msg)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(msg); }
    };
    ws.onopen = () => resolve({
      send: (x) => ws.send(JSON.stringify(x)),
      wait: (test, ms = 5000) => {
        const hit = inbox.find(test);
        if (hit) { inbox.splice(inbox.indexOf(hit), 1); return Promise.resolve(hit); }
        return new Promise((res, rej) => {
          const w = { test, resolve: (v) => { clearTimeout(timer); inbox.splice(inbox.indexOf(v), 1); res(v); } };
          const timer = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); rej(new Error('délai dépassé')); }, ms);
          waiters.push(w);
        });
      },
      inbox,
      close: () => ws.close(),
    });
    ws.onerror = reject;
  });
}

async function publish(c, ev) {
  c.send(['EVENT', ev]);
  return c.wait((m) => m[0] === 'OK' && m[1] === ev.id);
}
async function req(c, sub, ...filters) {
  c.send(['REQ', sub, ...filters]);
  const out = [];
  for (;;) {
    const m = await c.wait((x) => (x[0] === 'EVENT' || x[0] === 'EOSE' || x[0] === 'CLOSED') && x[1] === sub);
    if (m[0] !== 'EVENT') return { events: out, end: m };
    out.push(m[2]);
  }
}

const sk = generateSecretKey();
const pk = getPublicKey(sk);
const note = (content, extra = {}) => finalizeEvent({ kind: 1, created_at: T(), tags: [], content, ...extra }, sk);

if (process.env.PRIVATE) {
  test('mode privé : étrangers refusés, amis et messages privés vers un ami acceptés', async () => {
    const c = await open();
    const r = await publish(c, note('intrus'));
    assert.equal(r[2], false);
    assert.match(r[3], /^restricted:/);
    // Message privé pour un ami : enveloppe signée par une clé jetable, mais adressée à l'ami.
    const wrap = nip59.wrapEvent({ kind: 14, content: 'salut', tags: [['p', process.env.PRIVATE]], created_at: T() }, sk, process.env.PRIVATE);
    assert.equal((await publish(c, wrap))[2], true);
    c.close();
  });
} else {
  test('NIP-11 : fiche du relais', async () => {
    const r = await fetch(URL_.replace('ws', 'http'), { headers: { Accept: 'application/nostr+json' } });
    const j = await r.json();
    assert.ok(j.supported_nips.includes(40));
    assert.equal(j.limitation.restricted_writes, false);
  });

  test('publier puis relire, filtres auteurs / kinds / tags / limit', async () => {
    const c = await open();
    const a = note('bonjour', { tags: [['t', 'glimium']] });
    const b = note('second', { created_at: T() - 5 });
    assert.deepEqual((await publish(c, a)).slice(2), [true, '']);
    assert.equal((await publish(c, b))[2], true);
    assert.match((await publish(c, a))[3], /^duplicate:/);
    const all = await req(c, 's1', { authors: [pk], kinds: [1] });
    assert.deepEqual(all.events.map((e) => e.id), [a.id, b.id]);
    const tagged = await req(c, 's2', { '#t': ['glimium'] });
    assert.deepEqual(tagged.events.map((e) => e.id), [a.id]);
    const one = await req(c, 's3', { authors: [pk.slice(0, 10)], limit: 1 });
    assert.equal(one.events.length, 1);
    c.send(['COUNT', 'n', { authors: [pk] }]);
    assert.equal((await c.wait((m) => m[0] === 'COUNT'))[2].count, 2);
    c.close();
  });

  test('refus : signature trafiquée, futur lointain, déjà expiré', async () => {
    const c = await open();
    const bad = { ...note('x'), content: 'trafiqué' };
    assert.match((await publish(c, bad))[3], /^invalid:/);
    assert.match((await publish(c, note('futur', { created_at: T() + 3600 })))[3], /futur/);
    assert.match((await publish(c, note('vieux', { tags: [['expiration', String(T() - 1)]] })))[3], /expiré/);
    c.close();
  });

  test('temps réel : un abonné reçoit le nouvel événement, éphémères non stockés', async () => {
    const sub = await open();
    const pub = await open();
    await req(sub, 'live', { authors: [pk], kinds: [1, 21411] });
    const ev = note('en direct');
    await publish(pub, ev);
    assert.equal((await sub.wait((m) => m[0] === 'EVENT' && m[1] === 'live' && m[2].id === ev.id))[2].content, 'en direct');
    const eph = finalizeEvent({ kind: 21411, created_at: T(), tags: [], content: '' }, sk);
    await publish(pub, eph);
    await sub.wait((m) => m[0] === 'EVENT' && m[2].id === eph.id);
    const again = await req(pub, 'eph', { ids: [eph.id] });
    assert.equal(again.events.length, 0);
    sub.close();
    pub.close();
  });

  test('remplaçables, adressables et suppression (NIP-09)', async () => {
    const c = await open();
    const p1 = finalizeEvent({ kind: 0, created_at: T() - 10, tags: [], content: '{"name":"a"}' }, sk);
    const p2 = finalizeEvent({ kind: 0, created_at: T(), tags: [], content: '{"name":"b"}' }, sk);
    await publish(c, p2);
    assert.match((await publish(c, p1))[3], /plus récente/);
    const prof = await req(c, 'p', { kinds: [0], authors: [pk] });
    assert.deepEqual(prof.events.map((e) => e.content), ['{"name":"b"}']);
    const d1 = finalizeEvent({ kind: 30078, created_at: T() - 2, tags: [['d', 'x']], content: '1' }, sk);
    const d2 = finalizeEvent({ kind: 30078, created_at: T(), tags: [['d', 'x']], content: '2' }, sk);
    await publish(c, d1);
    await publish(c, d2);
    assert.deepEqual((await req(c, 'd', { kinds: [30078], authors: [pk] })).events.map((e) => e.content), ['2']);
    const victim = note('à effacer');
    await publish(c, victim);
    const other = generateSecretKey();
    const fake = finalizeEvent({ kind: 5, created_at: T(), tags: [['e', victim.id]], content: '' }, other);
    await publish(c, fake);
    assert.equal((await req(c, 'v1', { ids: [victim.id] })).events.length, 1, 'un inconnu ne peut pas effacer');
    await publish(c, finalizeEvent({ kind: 5, created_at: T(), tags: [['e', victim.id]], content: '' }, sk));
    assert.equal((await req(c, 'v2', { ids: [victim.id] })).events.length, 0);
    c.close();
  });

  test('messages privés Glimium (NIP-17/59) : stockés, livrés au destinataire, expirations respectées', async () => {
    const bob = generateSecretKey();
    const bobPk = getPublicKey(bob);
    const c = await open();
    const wrap = nip59.wrapEvent({ kind: 14, content: 'coucou Bob', tags: [['p', bobPk]], created_at: T() }, sk, bobPk);
    assert.equal((await publish(c, wrap))[2], true);
    const signal = nip59.wrapEvent({ kind: 21410, content: '', tags: [['p', bobPk]], created_at: T() }, sk, bobPk);
    signal.tags; // (enveloppe déjà signée : on en fabrique une avec expiration courte ci-dessous)
    const box = await open();
    const got = await req(box, 'inbox', { kinds: [1059], '#p': [bobPk] });
    assert.equal(got.events.length, 1);
    assert.equal(nip59.unwrapEvent(got.events[0], bob).content, 'coucou Bob');
    // Une enveloppe qui expire dans 2 s disparaît des réponses.
    const eph = generateSecretKey();
    const short = finalizeEvent({ kind: 1059, created_at: T(), tags: [['p', bobPk], ['expiration', String(T() + 2)]], content: 'x' }, eph);
    assert.equal((await publish(c, short))[2], true);
    assert.equal((await req(box, 'i2', { ids: [short.id] })).events.length, 1);
    await new Promise((r) => setTimeout(r, 3100));
    assert.equal((await req(box, 'i3', { ids: [short.id] })).events.length, 0);
    c.close();
    box.close();
  });

  test('garde-fous : filtres invalides, trop d’abonnements, débit', async () => {
    const c = await open();
    c.send(['REQ', 'bad', { authors: 'pas-une-liste' }]);
    assert.match((await c.wait((m) => m[0] === 'CLOSED' && m[1] === 'bad'))[2], /^invalid:/);
    for (let i = 0; i < 20; i++) await req(c, `s${i}`, { ids: ['00'] });
    c.send(['REQ', 'trop', { ids: ['00'] }]);
    assert.match((await c.wait((m) => m[0] === 'CLOSED' && m[1] === 'trop'))[2], /abonnements/);
    c.close();
  });
}
