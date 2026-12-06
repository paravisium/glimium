import { useEffect, useState } from 'react';
import { qrDataUrl, qrFrames } from '@/lib/qr';

export function QrStill({ value, label }: { value: string; label?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void qrDataUrl(value).then((url) => {
      if (live) setSrc(url);
    });
    return () => {
      live = false;
    };
  }, [value]);
  if (!src) return <div className="mx-auto h-36 w-36 animate-pulse rounded-2xl bg-void" />;
  return (
    <figure className="mx-auto w-fit text-center">
      <img src={src} alt={label || 'QR'} className="h-36 w-36 rounded-2xl bg-ink p-1.5" />
      {label ? <figcaption className="mt-1.5 text-[13px] font-bold text-mute">{label}</figcaption> : null}
    </figure>
  );
}

export function QrAnimated({ payload, label }: { payload: string; label?: string }) {
  const [frames, setFrames] = useState<string[]>([]);
  const [i, setI] = useState(0);
  useEffect(() => {
    let live = true;
    void qrFrames(payload).then((f) => {
      if (live) setFrames(f);
    });
    return () => {
      live = false;
    };
  }, [payload]);
  useEffect(() => {
    if (frames.length < 2) return;
    const id = window.setInterval(() => setI((n) => (n + 1) % frames.length), 66);
    return () => window.clearInterval(id);
  }, [frames]);
  if (!frames.length) return <div className="mx-auto h-36 w-36 animate-pulse rounded-2xl bg-void" />;
  return (
    <figure className="mx-auto w-fit text-center">
      <img src={frames[i] ?? frames[0]} alt={label || 'QR'} className="h-36 w-36 rounded-2xl bg-ink p-1.5" />
      {label ? <figcaption className="mt-1.5 text-[13px] font-bold text-mute">{label}</figcaption> : null}
    </figure>
  );
}
