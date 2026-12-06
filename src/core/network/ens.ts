import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { ETH_RPC_URLS } from '@/core/network/drop-config';

/** Registre ENS officiel (Ethereum mainnet). */
const ENS_REGISTRY = '0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e';

function selector(sig: string): string {
  return bytesToHex(keccak_256(utf8ToBytes(sig)).slice(0, 4));
}

/** EIP-137 : identifiant d’un nom ENS. */
export function namehash(name: string): Uint8Array {
  let node: Uint8Array = new Uint8Array(32);
  const labels = name.toLowerCase().split('.').filter(Boolean).reverse();
  for (const label of labels) node = keccak_256(concatBytes(node, keccak_256(utf8ToBytes(label))));
  return node;
}

function word(n: number): string {
  return n.toString(16).padStart(64, '0');
}

function encodeString(s: string): string {
  const hex = bytesToHex(utf8ToBytes(s));
  const padded = hex.padEnd(Math.ceil(hex.length / 64) * 64 || 64, '0');
  return word(hex.length / 2) + padded;
}

/** Décode une chaîne ABI renvoyée par `text(bytes32,string)`. */
export function decodeAbiString(hex: string): string {
  const h = hex.replace(/^0x/, '');
  if (h.length < 128) return '';
  const offset = parseInt(h.slice(0, 64), 16) * 2;
  const len = parseInt(h.slice(offset, offset + 64), 16);
  if (!len) return '';
  return new TextDecoder().decode(hexToBytes(h.slice(offset + 64, offset + 64 + len * 2)));
}

async function ethCall(to: string, data: string): Promise<string | null> {
  for (const rpc of ETH_RPC_URLS) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    try {
      const res = await fetch(rpc, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }),
        signal: ctrl.signal,
      });
      if (!res.ok) continue;
      const json = (await res.json()) as { result?: string };
      if (typeof json.result === 'string') return json.result;
    } catch {
      /* nœud suivant */
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/** Lit l’enregistrement texte `key` d’un nom ENS, en passant par des nœuds publics. */
export async function ensText(name: string, key: string): Promise<string> {
  const node = bytesToHex(namehash(name));
  const resolverRaw = await ethCall(ENS_REGISTRY, `0x${selector('resolver(bytes32)')}${node}`);
  if (!resolverRaw || resolverRaw.length < 66) return '';
  const resolver = `0x${resolverRaw.slice(-40)}`;
  if (/^0x0{40}$/.test(resolver)) return '';
  const data = `0x${selector('text(bytes32,string)')}${node}${word(64)}${encodeString(key)}`;
  const out = await ethCall(resolver, data);
  return out ? decodeAbiString(out) : '';
}
