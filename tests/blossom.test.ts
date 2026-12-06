// Mode rapide : chiffrement des médias, kind 15, dépôt Blossom (faux serveur local).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { createDecipheriv, createHash } from 'node:crypto';
import { generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import { downloadBlob, fetchRemoteFile, fileTags, openMedia, parseFileRumor, sealMedia, uploadAnywhere, type RemoteFile } from '../src/core/chat/blossom';
import { buildRumor, openChat, wrapForPeerAndSelf } from '../src/core/chat/engine';

const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) & 255);

describe('chiffrement des médias', () => {
  it('aller-retour et format compatible glimium-bot (tag GCM en fin)', async () => {
    const plain = bytes(50_000);
    const s = await sealMedia(plain);
    assert.equal(s.cipher.length, plain.length + 16);
    assert.equal(s.x, createHash('sha256').update(s.cipher).digest('hex'));
    assert.deepEqual(await openMedia(s.cipher, s.key, s.nonce), plain);
    // Déchiffrement façon Node (comme l'outil glimium-bot)
    const d = createDecipheriv('aes-256-gcm', Buffer.from(s.key, 'hex'), Buffer.from(s.nonce, 'hex'));
    d.setAuthTag(Buffer.from(s.cipher.subarray(s.cipher.length - 16)));
    const out = Buffer.concat([d.update(s.cipher.subarray(0, s.cipher.length - 16)), d.final()]);
    assert.deepEqual(new Uint8Array(out), plain);
  });
  it('refuse un fichier modifié', async () => {
    const s = await sealMedia(bytes(1000));
    s.cipher[10] ^= 1;
    await assert.rejects(openMedia(s.cipher, s.key, s.nonce));
  });
  it('clé et nonce jamais réutilisés', async () => {
    const a = await sealMedia(bytes(10));
    const b = await sealMedia(bytes(10));
    assert.notEqual(a.key, b.key);
    assert.notEqual(a.nonce, b.nonce);
    assert.notEqual(a.x, b.x);
  });
});

describe('message kind 15', () => {
  const file: RemoteFile = { url: 'https://blossom.band/' + 'ab'.repeat(32), mime: 'image/jpeg', algo: 'aes-gcm', key: 'cd'.repeat(32), nonce: 'ef'.repeat(12), x: 'ab'.repeat(32), ox: '12'.repeat(32), size: 1234, name: 'photo.jpg', dim: '1600x1200' };
  it('tags NIP-17 et relecture', () => {
    const back = parseFileRumor({ content: file.url, tags: fileTags(file) });
    assert.deepEqual(back, file);
  });
  it('refuse non chiffré, algo inconnu ou clé invalide', () => {
    assert.equal(parseFileRumor({ content: file.url, tags: fileTags(file).filter((t) => t[0] !== 'decryption-key') }), null);
    assert.equal(parseFileRumor({ content: file.url, tags: fileTags(file).map((t) => (t[0] === 'encryption-algorithm' ? [t[0], 'rot13'] : t)) }), null);
    assert.equal(parseFileRumor({ content: 'javascript:alert(1)', tags: fileTags(file) }), null);
  });
  it('passe dans l’enveloppe et se classe en « file »', () => {
    const a = generateSecretKey(), b = generateSecretKey();
    const rumor = buildRumor(a, getPublicKey(b), { type: 'file', file, ttl: 60 }, true);
    assert.equal(rumor.kind, 15);
    assert.equal(rumor.content, file.url);
    const [wrap] = wrapForPeerAndSelf(rumor, a, getPublicKey(b));
    const got = openChat(wrap, b)!;
    assert.equal(got.cls.type, 'file');
    assert.equal(got.cls.ttl, 60);
    assert.deepEqual(parseFileRumor(got.rumor), file);
  });
});

describe('dépôt Blossom (faux serveur local)', () => {
  const store = new Map<string, Buffer>();
  const seen: { auth?: unknown; status: number }[] = [];
  let ok: Server, refuse: Server, base = '', bad = '';
  before(async () => {
    ok = createServer((req, res) => {
      if (req.method === 'PUT' && req.url === '/upload') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const body = Buffer.concat(chunks);
          const sha = createHash('sha256').update(body).digest('hex');
          const ev = JSON.parse(Buffer.from(String(req.headers.authorization).replace(/^Nostr /, ''), 'base64').toString());
          const okAuth = ev.kind === 24242 && verifyEvent(ev) && ev.tags.some((t: string[]) => t[0] === 'x' && t[1] === sha) && ev.tags.some((t: string[]) => t[0] === 't' && t[1] === 'upload');
          seen.push({ auth: okAuth, status: okAuth ? 200 : 401 });
          if (!okAuth) return res.writeHead(401).end('bad auth');
          store.set(sha, body);
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ url: `${base}/${sha}`, sha256: sha, size: body.length }));
        });
        return;
      }
      const sha = (req.url || '').slice(1);
      const b = store.get(sha);
      if (!b) return res.writeHead(404).end();
      res.writeHead(200, { 'content-length': String(b.length) }).end(b);
    });
    refuse = createServer((_req, res) => res.writeHead(415, { 'x-reason': 'type' }).end('no'));
    await new Promise<void>((r) => ok.listen(0, '127.0.0.1', r));
    await new Promise<void>((r) => refuse.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(ok.address() as { port: number }).port}`;
    bad = `http://127.0.0.1:${(refuse.address() as { port: number }).port}`;
  });
  after(() => {
    ok.close();
    refuse.close();
  });

  it('bascule sur le serveur suivant puis le destinataire récupère le fichier', async () => {
    const plain = bytes(300_000);
    const s = await sealMedia(plain);
    const url = await uploadAnywhere([bad, base], s);
    assert.equal(url, `${base}/${s.x}`);
    assert.equal(seen.at(-1)?.auth, true);
    const f: RemoteFile = { url, mime: 'image/jpeg', algo: 'aes-gcm', key: s.key, nonce: s.nonce, x: s.x, ox: s.ox, size: plain.length, name: 'p.jpg' };
    const steps: number[] = [];
    const back = await fetchRemoteFile(f, (p) => steps.push(p));
    assert.deepEqual(back, plain);
    assert.equal(steps.at(-1), 1);
  });
  it('détecte un fichier remplacé sur le serveur', async () => {
    const s = await sealMedia(bytes(1000));
    await uploadAnywhere([base], s);
    store.set(s.x, Buffer.from('autre chose'));
    await assert.rejects(downloadBlob(`${base}/${s.x}`, s.x), /hash/);
  });
});
