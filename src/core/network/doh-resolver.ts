const DOH_POOL = [
  'https://dns.quad9.net/dns-query',
  'https://dns.mullvad.net/dns-query',
  'https://cloudflare-dns.com/dns-query',
];

export interface DohAnswer {
  host: string;
  ipv4: string[];
  resolver: string;
}

let cursor = 0;

export async function resolveDoh(host: string): Promise<DohAnswer> {
  const start = cursor;
  let lastErr: unknown = null;
  for (let i = 0; i < DOH_POOL.length; i++) {
    const resolver = DOH_POOL[(start + i) % DOH_POOL.length];
    try {
      const url = `${resolver}?name=${encodeURIComponent(host)}&type=A`;
      const res = await fetch(url, {
        headers: { Accept: 'application/dns-json' },
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`DoH ${res.status}`);
      const json = (await res.json()) as { Answer?: { type: number; data: string }[] };
      const ipv4 = (json.Answer ?? []).filter((a) => a.type === 1).map((a) => a.data);
      cursor = (start + i + 1) % DOH_POOL.length;
      return { host, ipv4, resolver };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('DoH indisponible');
}

export async function resolveTxt(name: string): Promise<string[]> {
  const start = cursor;
  for (let i = 0; i < DOH_POOL.length; i++) {
    const resolver = DOH_POOL[(start + i) % DOH_POOL.length];
    try {
      const url = `${resolver}?name=${encodeURIComponent(name)}&type=TXT`;
      const res = await fetch(url, {
        headers: { Accept: 'application/dns-json' },
        cache: 'no-store',
      });
      if (!res.ok) continue;
      const json = (await res.json()) as { Answer?: { type: number; data: string }[] };
      // Un enregistrement TXT peut être découpé en plusieurs chaînes de 255 caractères : on les recolle.
      return (json.Answer ?? [])
        .filter((a) => a.type === 16)
        .map((a) => {
          const parts = a.data.match(/"((?:[^"\\]|\\.)*)"/g);
          return parts ? parts.map((p) => p.slice(1, -1).replace(/\\"/g, '"')).join('') : a.data;
        });
    } catch {
      /* resolvers suivants */
    }
  }
  return [];
}

export async function probeDoh(): Promise<{ ok: boolean; resolver?: string; latencyMs: number }> {
  const t0 = performance.now();
  try {
    const ans = await resolveDoh('relay.damus.io');
    return { ok: ans.ipv4.length > 0, resolver: ans.resolver, latencyMs: Math.round(performance.now() - t0) };
  } catch {
    return { ok: false, latencyMs: Math.round(performance.now() - t0) };
  }
}

export async function filterRelaysByDoh(urls: string[]): Promise<string[]> {
  const ok: string[] = [];
  await Promise.all(
    urls.map(async (u) => {
      try {
        const host = new URL(u).hostname;
        const ans = await resolveDoh(host);
        if (ans.ipv4.length) ok.push(u);
      } catch {
        /* DNS coupé pour ce hôte */
      }
    }),
  );
  return ok.length ? ok : urls;
}

export { DOH_POOL };
