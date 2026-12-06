import { test } from 'node:test';
import assert from 'node:assert/strict';

// Petit localStorage en mémoire (Node n'en a pas).
const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};

const { getLockDelayS, setLockDelayS, shouldLockOnResume, LOCK_DELAY_DEFAULT } = await import('../src/lib/lock-delay');

test('délai de verrouillage : 5 min par défaut, valeurs inconnues ignorées', () => {
  mem.clear();
  assert.equal(getLockDelayS(), LOCK_DELAY_DEFAULT);
  mem.set('glimium.lockDelay', '42');
  assert.equal(getLockDelayS(), LOCK_DELAY_DEFAULT);
  setLockDelayS(0);
  assert.equal(getLockDelayS(), 0);
});

test('verrouille seulement après le délai', () => {
  const t0 = 1_000_000;
  assert.equal(shouldLockOnResume(t0, t0 + 299_000, 300), false);
  assert.equal(shouldLockOnResume(t0, t0 + 300_000, 300), true);
  assert.equal(shouldLockOnResume(t0, t0 + 1, 0), true);
  assert.equal(shouldLockOnResume(0, t0, 0), false);
});
