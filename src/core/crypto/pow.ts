import { finalizeEvent, type EventTemplate, type Event as NostrEvent } from 'nostr-tools/pure';

type PowOk = { nonce: number; idHex: string };

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, (v: PowOk) => void>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./pow.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev: MessageEvent<{ id: number; nonce?: number; idHex?: string }>) => {
      const job = pending.get(ev.data.id);
      if (!job || ev.data.nonce === undefined || !ev.data.idHex) return;
      pending.delete(ev.data.id);
      job({ nonce: ev.data.nonce, idHex: ev.data.idHex });
    };
  }
  return worker;
}

export async function mineEvent(
  tmpl: EventTemplate,
  pubkey: string,
  sk: Uint8Array,
  bits: number,
): Promise<NostrEvent> {
  if (bits <= 0) return finalizeEvent(tmpl, sk);
  const id = ++seq;
  const result = await new Promise<PowOk>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      pending.delete(id);
      reject(new Error('pow timeout'));
    }, 8000);
    pending.set(id, (v) => {
      globalThis.clearTimeout(timer);
      resolve(v);
    });
    try {
      getWorker().postMessage({
        id,
        pubkey,
        created_at: tmpl.created_at,
        kind: tmpl.kind,
        tags: tmpl.tags.filter((t) => t[0] !== 'nonce'),
        content: tmpl.content,
        bits,
      });
    } catch (err) {
      globalThis.clearTimeout(timer);
      pending.delete(id);
      reject(err);
    }
  }).catch(() => null);
  if (!result) throw new Error('preuve de travail trop longue');
  const tags = tmpl.tags.filter((t) => t[0] !== 'nonce');
  tags.push(['nonce', String(result.nonce), String(bits)]);
  return finalizeEvent({ ...tmpl, tags }, sk);
}
