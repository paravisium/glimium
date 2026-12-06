import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import type { Event as NostrEvent } from 'nostr-tools';
import {
  COMMIT_DELAY_S,
  commitHash,
  decideMigration,
  DURESS_ALERT_24H,
  DURESS_ALERT_6H,
  DURESS_ALERT_DEFAULT,
  DURESS_ALERT_IMMEDIATE,
  planDuressPublish,
  resolveDuressAlertDelay,
} from '../src/core/crypto/killswitch';
import { isOutboxDue } from '../src/core/network/gossip-outbox';

const backup = 'b'.repeat(64);
const thief = 'c'.repeat(64);
const now = 2_000_000_000;
const old = { hash: commitHash(backup), seenAt: now - 30 * 86400, createdAt: now - 30 * 86400 };

function fakeEv(id: string): NostrEvent {
  return {
    id,
    pubkey: 'a'.repeat(64),
    created_at: now,
    kind: 1776,
    tags: [],
    content: '',
    sig: '0'.repeat(128),
  };
}

describe('compte de secours', () => {
  it('suit la migration vers le compte annoncé depuis longtemps', () => {
    assert.equal(decideMigration({ successor: backup, createdAt: now, commits: [old], alreadyMigratedTo: null, nowS: now }), 'accepted');
  });

  it('refuse une migration vers un compte jamais annoncé', () => {
    assert.equal(decideMigration({ successor: thief, createdAt: now, commits: [old], alreadyMigratedTo: null, nowS: now }), 'rejected');
  });

  it('refuse un engagement trop récent (voleur de clé)', () => {
    const fresh = { hash: commitHash(thief), seenAt: now - 3600, createdAt: now - 3600 };
    assert.equal(
      decideMigration({ successor: thief, createdAt: now, commits: [old, fresh], alreadyMigratedTo: null, nowS: now }),
      'rejected',
    );
    const later = now + COMMIT_DELAY_S;
    assert.equal(
      decideMigration({ successor: thief, createdAt: later, commits: [old, fresh], alreadyMigratedTo: backup, nowS: later }),
      'rejected',
      'la première migration valide verrouille le successeur',
    );
  });

  it('refuse une migration sans engagement connu (audit M7 : plus de passe-droit legacy)', () => {
    assert.equal(decideMigration({ successor: backup, createdAt: now, commits: [], alreadyMigratedTo: null, nowS: now }), 'rejected');
    assert.equal(
      decideMigration({ successor: backup, createdAt: now, commits: [], alreadyMigratedTo: null, nowS: now, hasCommitTag: true }),
      'rejected',
    );
  });

  it('refuse si le premier engagement observé a moins de 72 h', () => {
    const freshFirst = { hash: commitHash(backup), seenAt: now - 3600, createdAt: now - 3600 };
    assert.equal(
      decideMigration({ successor: backup, createdAt: now, commits: [freshFirst], alreadyMigratedTo: null, nowS: now }),
      'rejected',
    );
  });

  it('ignore une date d’engagement antidatée', () => {
    const spoofed = { hash: commitHash(thief), seenAt: now - 60, createdAt: now - 80 * 86400 };
    assert.equal(
      decideMigration({ successor: thief, createdAt: now, commits: [spoofed], alreadyMigratedTo: null, nowS: now }),
      'rejected',
    );
  });
});

describe('délai d’alerte code de panique', () => {
  it('défaut = Immédiat ; n’accepte que 0 / 6 h / 24 h', () => {
    assert.equal(DURESS_ALERT_DEFAULT, DURESS_ALERT_IMMEDIATE);
    assert.equal(resolveDuressAlertDelay(undefined), DURESS_ALERT_IMMEDIATE);
    assert.equal(resolveDuressAlertDelay(DURESS_ALERT_6H), DURESS_ALERT_6H);
    assert.equal(resolveDuressAlertDelay(DURESS_ALERT_IMMEDIATE), 0);
    assert.equal(resolveDuressAlertDelay(DURESS_ALERT_24H), DURESS_ALERT_24H);
    assert.equal(resolveDuressAlertDelay(123), DURESS_ALERT_DEFAULT);
  });

  it('avec un délai de 6 h, rien n’est publié avant ; après, les 3 événements partent', () => {
    const events = [fakeEv('m'), fakeEv('d'), fakeEv('h')];
    const plan = planDuressPublish(events, DURESS_ALERT_6H, now);
    assert.deepEqual(plan.publishNow, []);
    assert.equal(plan.deferred.length, 3);
    for (const row of plan.deferred) {
      assert.equal(row.not_before, now + DURESS_ALERT_6H);
      assert.equal(isOutboxDue(row.not_before, now), false, 'trop tôt');
      assert.equal(isOutboxDue(row.not_before, now + DURESS_ALERT_6H - 1), false);
      assert.equal(isOutboxDue(row.not_before, now + DURESS_ALERT_6H), true, 'délai écoulé');
    }
    // flushOutbox saute les not_before futurs
    const due = plan.deferred.filter((r) => isOutboxDue(r.not_before, now));
    assert.equal(due.length, 0);
    const later = plan.deferred.filter((r) => isOutboxDue(r.not_before, now + DURESS_ALERT_6H));
    assert.equal(later.length, 3);
  });

  it('avec Immédiat, le comportement reste celui d’aujourd’hui (publishNow)', () => {
    const events = [fakeEv('m'), fakeEv('d'), fakeEv('h')];
    const plan = planDuressPublish(events, DURESS_ALERT_IMMEDIATE, now);
    assert.equal(plan.publishNow.length, 3);
    assert.deepEqual(plan.deferred, []);
    assert.equal(isOutboxDue(undefined, now), true);
  });

  it('triggerDuress met en file après wipe ; flushOutbox respecte not_before', () => {
    const ks = readFileSync('src/core/crypto/killswitch.ts', 'utf8');
    assert.match(ks, /planDuressPublish/);
    assert.match(ks, /await wipeLocalState\(\)/);
    assert.match(ks, /return \{ deferred: plan\.deferred \}/);
    const outbox = readFileSync('src/core/network/gossip-outbox.ts', 'utf8');
    assert.match(outbox, /isOutboxDue\(row\.not_before/);
    assert.match(outbox, /sealJson\(event\)/);
    assert.match(outbox, /openJson<NostrEvent>/);
    const dexie = readFileSync('src/core/storage/dexie-db.ts', 'utf8');
    assert.match(dexie, /version\(7\)/);
    assert.match(dexie, /not_before/);
    const hub = readFileSync('src/features/resilience-hub/ResilienceHub.tsx', 'utf8');
    assert.match(hub, /Si ton téléphone\s+reste éteint/);
  });
});
