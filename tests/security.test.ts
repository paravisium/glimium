// (lancé depuis la racine du projet par npm test)
// Garde-fous de sécurité ajoutés lors de l'audit du 2 novembre 2026 (docs/AUDIT-SECURITE.md).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { safeMime } from '../src/lib/safe-mime';
import { isAllowedRelayUrl } from '../src/lib/local-net';

describe('sécurité', () => {
  it('un fichier reçu ne peut jamais s’ouvrir comme une page dans l’appli', () => {
    for (const evil of ['text/html', 'TEXT/HTML; charset=utf-8', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', 'application/javascript', 'application/pdf', '', 'image/png<script>'])
      assert.equal(safeMime(evil), 'application/octet-stream', evil);
  });

  it('les vrais médias gardent leur type', () => {
    for (const ok of ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'audio/ogg', 'audio/webm', 'audio/mpeg'])
      assert.equal(safeMime(ok), ok);
    assert.equal(safeMime('Image/JPEG; q=1'), 'image/jpeg');
  });

  it('la version compilée embarque une politique de sécurité du contenu stricte', () => {
    const cfg = readFileSync('vite.config.ts', 'utf8');
    assert.match(cfg, /default-src 'self'/);
    assert.match(cfg, /script-src 'self' 'wasm-unsafe-eval'/);
    assert.doesNotMatch(cfg, /script-src[^"]*'unsafe-inline'/);
    assert.match(cfg, /object-src 'none'/);
  });

  it('un contact bloqué ou un inconnu ne fait pas sonner', () => {
    const app = readFileSync('src/store/app.ts', 'utf8');
    assert.match(app, /useChat\.getState\(\)\.blocked\[ev\.peer\]\) return;/);
    assert.match(app, /call\.line\.stranger/);
  });

  it('ignore les anciens relais QNZ même dans les listes mises en cache', () => {
    for (const url of ['wss://relay.qnz.fr', 'wss://QNZ.FR.:8443/', 'wss://a.b.qnz.fr/path'])
      assert.equal(isAllowedRelayUrl(url), false);
    assert.ok(isAllowedRelayUrl('wss://autreqnz.fr'));
  });

  it('relais en clair (ws://) : seulement sur le réseau local', () => {
    for (const ok of ['wss://relay.damus.io', 'wss://glimium.paravisium.com/relay', 'ws://192.168.1.20:7777', 'ws://10.0.0.5', 'ws://172.20.3.4:8080', 'ws://localhost:4869', 'ws://127.0.0.1', 'ws://maison.local', 'ws://[fd12:3456::1]:7000', 'ws://[fe80::1]'])
      assert.ok(isAllowedRelayUrl(ok), ok);
    for (const bad of ['ws://relay.exemple.com', 'ws://8.8.8.8', 'ws://172.32.0.1', 'ws://[2001:db8::1]', 'http://relay.fr', 'https://relay.fr', 'javascript:alert(1)', 'pas une adresse', 'ws://192.168.1.20.evil.com'])
      assert.ok(!isAllowedRelayUrl(bad), bad);
  });

  it('nouveau code PIN : 6 chiffres minimum, les anciens codes ouvrent toujours', () => {
    const vault = readFileSync('src/core/crypto/vault.ts', 'utf8');
    assert.match(vault, /export const PIN_MIN = 6;/);
    assert.match(vault, /normal\.length < PIN_MIN \|\| duress\.length < PIN_MIN/);
    const lock = readFileSync('src/ui/lock-screen.tsx', 'utf8');
    assert.match(lock, /pin\.length < 4/);
  });

  it('Android : identité scellée au Keystore matériel avec double couche PIN (v2) et jamais persistée dans Inbox (H1)', () => {
    const vault = readFileSync('src/core/crypto/vault.ts', 'utf8');
    assert.match(vault, /nativeVaultHwSeal/);
    assert.match(vault, /vault\.hw/);
    assert.match(vault, /putHwPinWrapped/);
    assert.match(vault, /readHwPinWrapped/);
    assert.match(vault, /scryptAsync/);
    assert.match(vault, /duress-vault/);
    assert.match(vault, /db\.keys\.delete\('master'\)/);
    assert.match(vault, /secretKeyRam\.fill\(0\)/);
    const dv = readFileSync('android/app/src/main/java/app/glimium/DeviceVault.java', 'utf8');
    assert.match(dv, /AndroidKeyStore/);
    assert.match(dv, /saveInboxLists/);
    assert.doesNotMatch(dv, /saveInboxSk/);
    assert.doesNotMatch(dv, /loadInboxSk/);
    const inbox = readFileSync('android/app/src/main/java/app/glimium/InboxService.java', 'utf8');
    assert.doesNotMatch(inbox, /DeviceVault\.loadInboxSk/);
    assert.match(inbox, /callerOfCallEnd/);
    const app = readFileSync('src/store/app.ts', 'utf8');
    assert.match(app, /lockBackgroundInboxSession\(\)/);
  });

  it('Android : mode fantôme protégé (CapacitorHttp OFF, port Orbot fixe, FLAG_SECURE)', () => {
    const cap = readFileSync('capacitor.config.ts', 'utf8');
    assert.match(cap, /CapacitorHttp:\s*\{\s*enabled:\s*false/);
    const ghost = readFileSync('android/app/src/main/java/app/glimium/GhostPlugin.java', 'utf8');
    assert.doesNotMatch(ghost, /putInt\("port"/);
    assert.match(ghost, /https\.proxyHost/);
    const mainAct = readFileSync('android/app/src/main/java/app/glimium/MainActivity.java', 'utf8');
    assert.match(mainAct, /FLAG_SECURE/);
  });

  it('Android : GiftWrapPeek vérifie la signature Schnorr BIP-340 du sceau et seal.pubkey == rumor.pubkey', () => {
    const peek = readFileSync('android/app/src/main/java/app/glimium/GiftWrapPeek.java', 'utf8');
    assert.match(peek, /verifySealSignature/);
    assert.match(peek, /verifyBip340/);
    assert.match(peek, /sealPub\.equals\(rumorPub\)/);
    assert.match(peek, /MessageDigest\.isEqual/);
    assert.doesNotMatch(peek, /Arrays\.equals\(calc,\s*mac\)/);
  });

  it('médias privés et clés Blossom chiffrés au repos + URLs http:// refusées dans kind 15', async () => {
    const { setDataKey, sealMessageRow, openMessageRow, sealInviteRow, openInviteRow, inviteStorageKey } = await import('../src/core/crypto/data-seal');
    const { parseFileRumor, fileTags } = await import('../src/core/chat/blossom');
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    setDataKey(key);
    try {
      const secretBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
      const sealed = await sealMessageRow({
        id: 'm1',
        peer: 'aa'.repeat(32),
        from: 'bb'.repeat(32),
        text: 'confidentiel',
        to: 'aa'.repeat(32),
        created_at: 1000,
        mine: 1,
        media: {
          mime: 'image/jpeg',
          name: 'secret.jpg',
          blob: new Blob([secretBytes], { type: 'image/jpeg' }),
          remote: { url: 'https://blossom.band/' + 'aa'.repeat(32), key: 'cc'.repeat(32), nonce: 'dd'.repeat(12) },
        },
      });
      assert.equal(sealed.media, undefined, 'media ne doit plus rester en clair dans la ligne Dexie');
      assert.ok(sealed.mediaBlob && sealed.mediaIv, 'le binaire média doit être chiffré');
      const opened = await openMessageRow(sealed);
      assert.equal(opened.text, 'confidentiel');
      assert.equal(opened.media?.name, 'secret.jpg');
      assert.deepEqual(new Uint8Array(await opened.media!.blob!.arrayBuffer()), secretBytes);

      const inv = await sealInviteRow({ secret: 'super-secret-invite-code', gid: 'g1', name: 'Test', createdBy: 'aa'.repeat(32), createdAt: 1, revoked: 0 });
      assert.equal(inv.secret, await inviteStorageKey('super-secret-invite-code'));
      assert.ok(inv.secret.startsWith('h:'));
      assert.ok(!inv.secret.includes('super-secret'));
      const openedInv = await openInviteRow(inv);
      assert.equal(openedInv.secret, 'super-secret-invite-code');
    } finally {
      setDataKey(null);
    }

    const baseFile = { url: 'http://blossom.band/' + 'ab'.repeat(32), mime: 'image/jpeg', algo: 'aes-gcm', key: 'cd'.repeat(32), nonce: 'ef'.repeat(12), x: 'ab'.repeat(32), ox: '12'.repeat(32), size: 100, name: 'a.jpg' };
    assert.equal(parseFileRumor({ content: baseFile.url, tags: fileTags(baseFile) }), null, 'http:// externe refusé');
    assert.equal(parseFileRumor({ content: 'https://192.168.1.10/x', tags: fileTags(baseFile) }), null, 'hôte privé refusé');
    assert.equal(parseFileRumor({ content: 'https://127.0.0.1/x', tags: fileTags(baseFile) }), null, 'loopback refusé');
  });

  it('mode fantôme / vie privée : pas de fuite IP WebRTC (H2/M4), TURN isolé (M5/M6), filtre local strict (L1), relay 1059 privé (L4)', async () => {
    const swarm = readFileSync('src/core/media-swarm/webrtc-swarm.ts', 'utf8');
    assert.match(swarm, /generateSecretKey\(\)/);
    assert.doesNotMatch(swarm, /new RTCPeerConnection/);
    assert.doesNotMatch(swarm, /stun\.cloudflare\.com/);
    const updater = readFileSync('src/lib/updater.ts', 'utf8');
    assert.match(updater, /checkForUpdate[\s\S]*?if \(ghostOn\(\)\)/);
    const ks = readFileSync('src/core/crypto/killswitch.ts', 'utf8');
    assert.match(ks, /nativeBioClear/);
    assert.match(ks, /localStorage\.removeItem/);
    assert.match(ks, /'glimium\.ghost'/);
    assert.match(ks, /\[rows\[0\]!,\s*\.\.\.rows\.slice\(-4\)\]/);
    const app = readFileSync('src/store/app.ts', 'utf8');
    assert.match(app, /stopLiveConnections/);
    const mainRs = readFileSync('src-tauri/src/main.rs', 'utf8');
    assert.match(mainRs, /set_enable_webrtc\(!ghost_enabled\)/);
    assert.match(mainRs, /__GLIMIUM_GHOST__/);
    assert.match(mainRs, /relay_credentials_for/);
    const tauriConf = readFileSync('src-tauri/tauri.conf.json', 'utf8');
    assert.doesNotMatch(tauriConf, /"csp":\s*null/);
    const browse = readFileSync('paravisium-site/code-forge/assets/browse.js', 'utf8');
    assert.match(browse, /escapeHtml\(part\)/);
    assert.match(browse, /fetch\(base \+ 'src\/' \+ meta\.path\)/);
    const relayWorker = readFileSync('tools/relay-worker/src/index.js', 'utf8');
    assert.match(relayWorker, /canRead\(ev,\s*meta/);
    const mainAct = readFileSync('android/app/src/main/java/app/glimium/MainActivity.java', 'utf8');
    assert.match(mainAct, /isKeyguardLocked/);
    assert.match(mainAct, /glimium:lockscreen-call/);

    // L1 : filtre d'hôtes locaux complet (IPv4-mappé, 0.0.0.0, *.localhost, localhost.evil.com)
    const { isLocalHost } = await import('../src/lib/local-net');
    const { validServer } = await import('../src/core/chat/blossom');
    for (const h of ['0.0.0.0', 'localhost.', 'sub.localhost', '::ffff:7f00:1', '::ffff:c0a8:101', '::ffff:127.0.0.1', '::']) {
      assert.equal(isLocalHost(h), true, `doit être local : ${h}`);
    }
    assert.equal(isLocalHost('8.8.8.8'), false);
    assert.equal(isLocalHost('::ffff:0808:0808'), false);
    assert.equal(validServer('http://localhost.evil.com'), false, 'localhost.evil.com refusé');
    assert.equal(validServer('http://127.0.0.1:3000'), true);
  });

  it('notes de mise à jour condensées : découpe et classe sécurité / nouveauté / correctif', async () => {
    const { parseReleaseNotes, inferReleaseKind, compareVersions } = await import('../src/lib/updater');
    const items = parseReleaseNotes(
      '[sécurité] Clé privée jamais stockée hors PIN\n[nouveauté] Fenêtre de mise à jour intégrée\n[correctif] Sélecteur de langue réparé',
    );
    assert.equal(items.length, 3);
    assert.equal(items[0]?.type, 'security');
    assert.equal(items[1]?.type, 'feature');
    assert.equal(items[2]?.type, 'fix');
    assert.equal(inferReleaseKind(items), 'security');
    assert.ok(compareVersions('0.1.32', '0.1.31') > 0);
    assert.equal(compareVersions('0.1.31', '0.1.31'), 0);
  });

  it('copie/zoom/téléchargement + garde anti-copie et anti-téléchargement sur éphémères', async () => {
    const { firstUrl } = await import('../src/lib/clipboard');
    assert.equal(firstUrl('Salut voir https://glimium.paravisium.com/doc.html.'), 'https://glimium.paravisium.com/doc.html');
    assert.equal(firstUrl('Visite www.example.org/test?a=1 !'), 'https://www.example.org/test?a=1');
    assert.equal(firstUrl('Aucun lien ici'), null);

    const msgs = readFileSync('src/features/messages/Messages.tsx', 'utf8');
    assert.match(msgs, /const ephemeral = Boolean\(m\.ttl \|\| m\.expiresAt\)/);
    assert.match(msgs, /discret-bubble is-ephemeral/);
    assert.match(msgs, /canCopyText = !ephemeral/);
    assert.match(msgs, /const blockDownload = ephemeral && !allowEphemeralDownload/);
    assert.match(msgs, /canDownloadMedia = !blockDownload && m\.type === 'media'/);
    assert.match(msgs, /onCopy=\{blockEphemeralCopy\}/);
    assert.match(msgs, /noDownload=\{viewer\.noDownload\}/);
    assert.match(msgs, /controlsList="nodownload"/);

    const note = readFileSync('src/features/feed/NoteCard.tsx', 'utf8');
    assert.match(note, /label: 'Copier le texte'/);
    assert.match(note, /label: 'Copier le lien'/);
    assert.match(note, /label: 'Télécharger'/);
    assert.match(note, /if \(hasActiveSelection\(\)\) return;/);
    assert.match(note, /mediaSrc \? openViewer\(\) : goThread\('read'\)/);

    const lb = readFileSync('src/ui/lightbox.tsx', 'utf8');
    assert.match(lb, /noDownload = false/);
    assert.match(lb, /\{!noDownload \? \(/);
    assert.match(lb, /aria-label="Zoomer"/);
    assert.match(lb, /aria-label="Télécharger"/);
    assert.match(lb, /controlsList=\{noDownload \? 'nodownload/);

    const mainTsx = readFileSync('src/main.tsx', 'utf8');
    assert.match(mainTsx, /closest\?\.\('\.lightbox'\)/);
  });

  it('photo de groupe (anti-SVG / anti-tracking IP), bornes media_save Rust et sonde Orbot loopback', () => {
    const groups = readFileSync('src/store/groups.ts', 'utf8');
    assert.match(groups, /GROUP_PIC_RE = \/\^data:image\\\/\(jpeg\|jpg\|png\|webp\|gif\|avif\);base64,/);
    assert.doesNotMatch(groups, /startsWith\('https:\/\/'\)/);

    const rust = readFileSync('src-tauri/src/main.rs', 'utf8');
    assert.match(rust, /MAX_MEDIA_SESSIONS/);
    assert.match(rust, /MAX_MEDIA_BYTES/);
    assert.match(rust, /sanitize_filename/);

    const ghost = readFileSync('android/app/src/main/java/app/glimium/GhostPlugin.java', 'utf8');
    assert.match(ghost, /isOrbotProxyListening/);
    assert.match(ghost, /InetSocketAddress\("127\.0\.0\.1", DEFAULT_HTTP_PORT\)/);
    assert.match(ghost, /setScreenCapture/);

    const mainAct = readFileSync('android/app/src/main/java/app/glimium/MainActivity.java', 'utf8');
    assert.match(mainAct, /onPause[\s\S]*FLAG_SECURE/);
  });

  it('accord mutuel captures/téléchargement éphémère : désactivé par défaut et exige les 2 côtés', async () => {
    const { effectivePrivacy } = await import('../src/core/chat/protocol');
    const peer = 'a'.repeat(64);
    assert.deepEqual(
      { s: effectivePrivacy(undefined, [peer]).screenshots, d: effectivePrivacy(undefined, [peer]).ephemeralDownload },
      { s: false, d: false },
    );
    const onlyMine = { mine: { screenshots: true, ephemeralDownload: true }, mineAt: 1, peers: {} };
    assert.equal(effectivePrivacy(onlyMine, [peer]).screenshots, false);
    assert.equal(effectivePrivacy(onlyMine, [peer]).ephemeralDownload, false);
    const onlyTheirs = {
      mine: { screenshots: false, ephemeralDownload: false },
      mineAt: 1,
      peers: { [peer]: { screenshots: true, ephemeralDownload: true, at: 1 } },
    };
    assert.equal(effectivePrivacy(onlyTheirs, [peer]).screenshots, false);
    assert.equal(effectivePrivacy(onlyTheirs, [peer]).ephemeralDownload, false);
    const both = {
      mine: { screenshots: true, ephemeralDownload: true },
      mineAt: 1,
      peers: { [peer]: { screenshots: true, ephemeralDownload: false, at: 1 } },
    };
    assert.equal(both.mine.screenshots && true, true);
    assert.equal(effectivePrivacy(both, [peer]).screenshots, true);
    assert.equal(effectivePrivacy(both, [peer]).ephemeralDownload, false);
  });

  it('audit #6569/#6570/#6571/#6572 : verifyEvent WS, ACL voice-mesh, swarm sans XOR/nsec, anti-amplification seeder', () => {
    // #6569 (complet) : subscribe(), get(), query() ET ingestEvent() vérifient strictement la signature Schnorr
    const pool = readFileSync('src/core/network/relay-pool.ts', 'utf8');
    assert.match(pool, /onevent\s*=\s*\(event:\s*NostrEvent\)\s*=>[\s\S]*?strictVerifyEvent\(event\)/);
    assert.match(pool, /async get\([\s\S]*?strictVerifyEvent\(ev\)/);
    assert.match(pool, /async query\([\s\S]*?\.filter\(strictVerifyEvent\)/);
    const ingest = readFileSync('src/engine/ingest.ts', 'utf8');
    assert.match(ingest, /export async function ingestEvent[\s\S]*?if \(!strictVerifyTopLevel\(event\)\) return null;/);

    // #6570 : voice-mesh vérifie la signature, filtre par #room opaque (hashé) et impose une ACL (isFollowed / allowedRoomPeers)
    const voice = readFileSync('src/core/network/voice-mesh.ts', 'utf8');
    assert.match(voice, /if \(!verifyEvent\(ev\)\) return;/);
    assert.match(voice, /if \(!isAllowedVoicePeer\(ev\.pubkey\)\) return;/);
    assert.match(voice, /'#room':\s*\[currentRoomTag\]/);

    // #6571 : media-swarm ne fait plus de faux chiffrement XOR(SHA256(hash)), signe les chunks par clé jetable, sans tags p
    const cm = readFileSync('src/core/media-swarm/chunk-manager.ts', 'utf8');
    assert.doesNotMatch(cm, /xorWithKey/);
    const wsChunk = readFileSync('src/core/media-swarm/ws-chunk-relay.ts', 'utf8');
    assert.doesNotMatch(wsChunk, /getSecretKey/);
    assert.match(wsChunk, /generateSecretKey\(\)/);
    assert.match(wsChunk, /if \(!verifyEvent\(event\)\) return;/);
    assert.doesNotMatch(wsChunk, /\['p',/);

    // #6572 : answerOffer borne la taille, applique cooldown par hash/pair + quota global et n'empoisonne pas recordSeeder
    const swarm = readFileSync('src/core/media-swarm/webrtc-swarm.ts', 'utf8');
    assert.match(swarm, /MAX_OFFER_REPLY_BYTES/);
    assert.match(swarm, /HASH_COOLDOWN_MS/);
    assert.match(swarm, /MAX_WINDOW_SEED_BYTES/);
    const answerOfferBody = swarm.slice(swarm.indexOf('async function answerOffer'), swarm.indexOf('export function startSeeder'));
    assert.doesNotMatch(answerOfferBody, /recordSeeder\(/);

    // Bot : vérif Schnorr + sub-id + anti-SSRF wss:// + kind 10050 depuis relais configurés uniquement + éviction bornée
    const bot = readFileSync('tools/glimium-bot/src/bot.ts', 'utf8');
    assert.match(bot, /if \(!this\.subs\.has\(sid\)\) return;/);
    assert.match(bot, /if \(!strictVerifyEvent\(ev\)\) return;/);
    assert.match(bot, /if \(!this\.opts\.relays\.includes\(url\)\) return;/);
    assert.match(bot, /MAX_DYNAMIC_CONNS/);
    assert.match(bot, /isSafeRemoteRelayUrl/);
    assert.match(bot, /resolveAndVerifyRemoteRelayUrl/);
  });

  it('bot anti-SSRF (lexical + résolution DNS) : bloque trailing-dot, IPv4-mapped IPv6 et wildcard DNS (nip.io / localtest.me)', async () => {
    const { isSafeRemoteRelayUrl, isPrivateIp, resolveAndVerifyRemoteRelayUrl } = await import('../tools/glimium-bot/src/bot');
    // Cas lexicaux (dont trailing dot)
    for (const bad of [
      'ws://relay.example.com/',
      'wss://127.0.0.1/',
      'wss://127.0.0.1./',
      'wss://192.168.1.51/',
      'wss://192.168.1.51./',
      'wss://localhost./',
      'wss://relay.internal./',
      'wss://relay.lan/',
      'wss://relay.local./',
      'wss://[::1]/',
      'wss://[::ffff:192.168.1.51]/',
    ]) {
      assert.equal(isSafeRemoteRelayUrl(bad), false, `devrait refuser ${bad}`);
    }
    assert.equal(isPrivateIp('::ffff:7f00:1'), true);
    assert.equal(isPrivateIp('::ffff:c0a8:133'), true);
    assert.equal(isPrivateIp('1.1.1.1'), false);

    // Cas DNS wildcard (résolution réelle vers espace privé)
    assert.equal(await resolveAndVerifyRemoteRelayUrl('wss://127.0.0.1.nip.io/'), false);
    assert.equal(await resolveAndVerifyRemoteRelayUrl('wss://192.168.1.51.nip.io/'), false);
    assert.equal(await resolveAndVerifyRemoteRelayUrl('wss://localtest.me/'), false);
  });
});
