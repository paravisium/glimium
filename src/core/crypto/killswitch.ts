import { finalizeEvent, getPublicKey, type EventTemplate } from 'nostr-tools/pure';
import type { Event as NostrEvent } from 'nostr-tools';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { ensureBackupKey, getBackupSecretKey, getSecretKey } from '@/core/crypto/vault';
import { getMeta, setMeta, wipeLocalState } from '@/core/storage/dexie-db';
import { enqueueOutbox } from '@/core/network/gossip-outbox';
import { buildFollowsHandoff } from '@/core/network/private-follows';
import { swarmNoteTags } from '@/core/swarm';

/**
 * Compte de secours & code de panique.
 *
 * 1. Dès la création du compte, on publie un ENGAGEMENT : l’empreinte (sha256) de la clé du
 *    compte de secours, sans révéler la clé elle-même.
 * 2. Les messages d’urgence (migration, faux profil, transfert des abonnements) sont pré-signés
 *    et RE-signés à chaque changement (abonnements, profil) et à chaque ouverture de l’app.
 * 3. Les autres clients n’acceptent une migration que si elle pointe vers le compte engagé,
 *    et seulement si cet engagement est connu depuis au moins 72 h. Un voleur de clé qui
 *    publierait un nouvel engagement doit attendre 72 h : le vrai propriétaire a le temps
 *    de migrer avant lui (la première migration valide gagne).
 */

export const SUCCESSOR_D = 'catacomb-successor';
export const MIGRATION_KIND = 1776;
/** Délai avant qu’un nouvel engagement puisse servir à une migration. */
export const COMMIT_DELAY_S = 72 * 3600;

/** Délai avant publication des alertes (code de panique). Défaut : 6 h. */
export const DURESS_ALERT_IMMEDIATE = 0;
export const DURESS_ALERT_6H = 6 * 3600;
export const DURESS_ALERT_24H = 24 * 3600;
export const DURESS_ALERT_DEFAULT = DURESS_ALERT_IMMEDIATE;
export const DURESS_ALERT_CHOICES = [DURESS_ALERT_IMMEDIATE, DURESS_ALERT_6H, DURESS_ALERT_24H] as const;
export type DuressAlertDelayS = (typeof DURESS_ALERT_CHOICES)[number];

export interface PreparedKillSwitch {
  migration: NostrEvent;
  decoyProfile: NostrEvent;
  contactsHandoff: NostrEvent;
  backupPubkey: string;
  preparedAt: number;
  follows: number;
  /** Secondes avant d’alerter les contacts (0 = immédiat). */
  alertDelayS: DuressAlertDelayS;
}

export function commitHash(backupPubkey: string): string {
  return bytesToHex(sha256(hexToBytes(backupPubkey)));
}

function sign(sk: Uint8Array, template: EventTemplate): NostrEvent {
  return finalizeEvent(template, sk) as NostrEvent;
}

function ackCount(result: unknown): number {
  if (typeof result === 'number' && Number.isFinite(result)) return result;
  if (result === true) return 1;
  return 0;
}

/** Événement public d’engagement envers le compte de secours (NIP-78, remplaçable). */
export function buildSuccessorCommitment(sk: Uint8Array, backupPubkey: string, now = Math.floor(Date.now() / 1000)): NostrEvent {
  return sign(sk, {
    kind: 30078,
    created_at: now,
    tags: swarmNoteTags([
      ['d', SUCCESSOR_D],
      ['commit', commitHash(backupPubkey)],
      ['alt', 'engagement compte de secours'],
    ]),
    content: '',
  });
}

export function resolveDuressAlertDelay(raw: unknown): DuressAlertDelayS {
  if (raw === DURESS_ALERT_IMMEDIATE || raw === DURESS_ALERT_6H || raw === DURESS_ALERT_24H) return raw;
  return DURESS_ALERT_DEFAULT;
}

/**
 * Planifie les 3 événements d’urgence : publication immédiate, ou file avec not_before.
 * Pure / testable — `triggerDuress` applique ce plan.
 */
export function planDuressPublish(
  events: NostrEvent[],
  alertDelayS: number,
  nowS: number,
): { publishNow: NostrEvent[]; deferred: { event: NostrEvent; not_before: number }[] } {
  if (!events.length) return { publishNow: [], deferred: [] };
  const delay = resolveDuressAlertDelay(alertDelayS);
  if (delay > 0) {
    const not_before = nowS + delay;
    return { publishNow: [], deferred: events.map((event) => ({ event, not_before })) };
  }
  return { publishNow: events, deferred: [] };
}

export async function prepareKillSwitch(followed: string[]): Promise<PreparedKillSwitch> {
  const sk = getSecretKey();
  const backupSk = await getBackupSecretKey();
  const backupPubkey = getPublicKey(backupSk);
  const now = Math.floor(Date.now() / 1000);
  const prev = await loadPreparedKillSwitch().catch(() => null);
  const alertDelayS = resolveDuressAlertDelay(prev?.alertDelayS);

  const migration = sign(sk, {
    kind: MIGRATION_KIND,
    created_at: now,
    tags: [
      ['p', backupPubkey],
      ['commit', commitHash(backupPubkey)],
      ['alt', 'migration-urgence'],
    ],
    content: JSON.stringify({ successor: backupPubkey, reason: 'revocation' }),
  });

  // Horodatés « maintenant » : un profil ou des abonnements plus récents rendraient ces
  // événements caducs, d’où la re-signature à chaque changement (voir refreshKillSwitch).
  const decoyProfile = sign(sk, {
    kind: 0,
    created_at: now + 1,
    tags: [],
    content: JSON.stringify({ name: 'notes', about: 'listes, recettes, pense-bête', display_name: 'Notes' }),
  });

  // Abonnements chiffrés pour le secours seulement (plus de kind 3 public).
  const contactsHandoff = buildFollowsHandoff(sk, backupPubkey, followed, now + 2);

  const pack: PreparedKillSwitch = {
    migration,
    decoyProfile,
    contactsHandoff,
    backupPubkey,
    preparedAt: now,
    follows: followed.length,
    alertDelayS,
  };
  await setMeta('killswitch.prepared', pack);
  return pack;
}

export async function loadPreparedKillSwitch(): Promise<PreparedKillSwitch | null> {
  const pack = await getMeta<PreparedKillSwitch | null>('killswitch.prepared', null);
  if (!pack) return null;
  return { ...pack, alertDelayS: resolveDuressAlertDelay(pack.alertDelayS) };
}

/**
 * Met le dispositif à jour : crée le compte de secours s’il manque, publie l’engagement
 * s’il ne l’a pas encore été, re-signe les messages d’urgence.
 */
export async function refreshKillSwitch(
  followed: string[],
  publish: (ev: NostrEvent) => Promise<unknown>,
): Promise<PreparedKillSwitch | null> {
  try {
    const { pubkey: backupPubkey } = await ensureBackupKey();
    // D’abord signer localement (immédiat, sans réseau) : le code de panique est opérationnel tout de suite.
    const pack = await prepareKillSwitch(followed);
    const hash = commitHash(backupPubkey);
    const published = await getMeta<{ hash: string } | null>('successor.published', null);
    if (!published || published.hash !== hash) {
      const ev = buildSuccessorCommitment(getSecretKey(), backupPubkey);
      // Mis en file d’attente d’abord : il partira même si l’app est fermée avant l’accusé de réception.
      await enqueueOutbox(ev);
      await setMeta('successor.published', { hash, at: ev.created_at });
      void publish(ev).catch(() => undefined);
    }
    return pack;
  } catch (err) {
    console.warn('[glimium] compte de secours non préparé :', err);
    return null;
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | 0> {
  return Promise.race([p, new Promise<0>((r) => setTimeout(() => r(0), ms))]);
}

/**
 * Code de panique. Ne doit JAMAIS échouer devant la personne qui force l’ouverture.
 * Si un délai est configuré (> 0), rien ne part tout de suite : on renvoie les 3
 * événements à mettre en file APRÈS createIdentity (dataKey du faux compte pour
 * sceller l’outbox). Si délai = 0 : tentative immédiate, puis file pour les échecs.
 */
export async function triggerDuress(
  publish: (ev: NostrEvent) => Promise<unknown>,
): Promise<{ deferred: { event: NostrEvent; not_before: number }[] }> {
  const pack = await loadPreparedKillSwitch().catch(() => null);
  const events = pack ? [pack.migration, pack.decoyProfile, pack.contactsHandoff] : [];
  const nowS = Math.floor(Date.now() / 1000);
  const plan = planDuressPublish(events, resolveDuressAlertDelay(pack?.alertDelayS), nowS);
  const failedNow: NostrEvent[] = [];

  if (plan.publishNow.length) {
    const results = await Promise.all(
      plan.publishNow.map((ev) => withTimeout(publish(ev).catch(() => 0), 2500)),
    );
    plan.publishNow.forEach((ev, i) => {
      if (ackCount(results[i]) < 1) failedNow.push(ev);
    });
  }

  await wipeLocalState();
  try {
    const { wipeVaultHardware } = await import('@/core/crypto/vault');
    await wipeVaultHardware();
  } catch {
    /* hors Android */
  }
  try {
    const { nativeBioClear } = await import('@/lib/native-bio');
    await nativeBioClear();
  } catch {
    /* hors Android */
  }
  try {
    if (typeof localStorage !== 'undefined') {
      // Conserver glimium.ghost (M4) : le proxy natif reste actif après le code de panique.
      const keep = new Set(['glimium.theme', 'glimium.style', 'glimium.lang', 'glimium.ghost']);
      for (const k of Object.keys(localStorage)) {
        if (!keep.has(k)) localStorage.removeItem(k);
      }
    }
  } catch {
    /* stockage indisponible */
  }
  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((n) => n === 'glimium-img' || n === 'agarta-p2p-v1')
          .map((n) => caches.delete(n)),
      );
    }
  } catch {
    /* caches indisponibles */
  }
  for (const ev of failedNow) {
    try {
      await enqueueOutbox(ev);
    } catch {
      /* rien de plus à faire */
    }
  }
  return { deferred: plan.deferred };
}

/** Met à jour le délai d’alerte sans re-signer les messages (stocké dans le pack). */
export async function setDuressAlertDelay(delayS: DuressAlertDelayS): Promise<PreparedKillSwitch | null> {
  const pack = await loadPreparedKillSwitch();
  if (!pack) return null;
  const next: PreparedKillSwitch = { ...pack, alertDelayS: resolveDuressAlertDelay(delayS) };
  await setMeta('killswitch.prepared', next);
  return next;
}

/* ───────── Côté lecteurs : vérification des migrations reçues ───────── */

export interface CommitRow {
  hash: string;
  /** Première fois que CE téléphone a vu l’engagement (secondes). */
  seenAt: number;
  /** Date déclarée dans l’événement. */
  createdAt: number;
}

export async function recordCommitment(ev: NostrEvent, nowS = Math.floor(Date.now() / 1000)): Promise<void> {
  if (ev.kind !== 30078) return;
  if (ev.tags.find((t) => t[0] === 'd')?.[1] !== SUCCESSOR_D) return;
  const rawHash = ev.tags.find((t) => t[0] === 'commit')?.[1];
  if (!rawHash || !/^[0-9a-f]{64}$/i.test(rawHash)) return;
  const hash = rawHash.toLowerCase();
  const key = `successor.commits.${ev.pubkey}`;
  const rows = await getMeta<CommitRow[]>(key, []);
  if (rows.some((r) => r.hash === hash)) return;
  rows.push({ hash, seenAt: nowS, createdAt: ev.created_at });
  // Audit M7 : épingler définitivement le premier engagement observé (rows[0])
  // afin qu'un voleur de clé ne puisse jamais l'évincer en publiant 5 engagements bidon.
  const kept = rows.length <= 5 ? rows : [rows[0]!, ...rows.slice(-4)];
  await setMeta(key, kept);
}

export type MigrationVerdict = 'accepted' | 'legacy' | 'rejected';

/**
 * Règle pure (testable) : faut-il suivre cette migration ?
 * - Audit M7 : sans engagement connu, toujours rejetée (plus de passe-droit « legacy » sans tag commit) ;
 * - successeur différent de tout engagement connu → rejetée ;
 * - engagement correspondant (et premier engagement épinglé) connu depuis moins de 72 h → rejetée ;
 * - une migration déjà acceptée pour cet auteur verrouille le successeur.
 */
export function decideMigration(input: {
  successor: string | undefined;
  createdAt: number;
  commits: CommitRow[];
  alreadyMigratedTo: string | null;
  nowS: number;
  /** Présent sur les 1776 Catacombium. Conservé dans la signature pour compatibilité. */
  hasCommitTag?: boolean;
}): MigrationVerdict {
  const { successor, commits, alreadyMigratedTo, nowS } = input;
  if (!successor || !/^[0-9a-f]{64}$/i.test(successor)) return 'rejected';
  if (alreadyMigratedTo) return alreadyMigratedTo === successor ? 'accepted' : 'rejected';
  if (!commits.length) return 'rejected';
  const match = commits.find((r) => r.hash === commitHash(successor));
  if (!match) return 'rejected';
  // Horloge locale d’observation seulement : created_at d’un événement se forge.
  const firstSeenAt = commits[0]!.seenAt;
  return nowS - match.seenAt >= COMMIT_DELAY_S && nowS - firstSeenAt >= COMMIT_DELAY_S ? 'accepted' : 'rejected';
}

/** Décide si une migration (kind 1776) reçue doit être suivie, et mémorise la décision. */
export async function judgeMigration(ev: NostrEvent, nowS = Math.floor(Date.now() / 1000)): Promise<MigrationVerdict> {
  const successor = ev.tags.find((t) => t[0] === 'p')?.[1];
  const verdict = decideMigration({
    successor,
    createdAt: ev.created_at,
    commits: await getMeta<CommitRow[]>(`successor.commits.${ev.pubkey}`, []),
    alreadyMigratedTo: await getMeta<string | null>(`successor.migrated.${ev.pubkey}`, null),
    nowS,
    hasCommitTag: Boolean(ev.tags.find((t) => t[0] === 'commit')?.[1]),
  });
  if (verdict === 'accepted' && successor) await setMeta(`successor.migrated.${ev.pubkey}`, successor);
  return verdict;
}
