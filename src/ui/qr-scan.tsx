import { useEffect, useRef, useState } from 'react';
import { QrAssembler } from '@/lib/qr-frames';

type Detector = {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
};

function getDetector(): Detector | null {
  const Ctor = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
  if (!Ctor) return null;
  try {
    return new Ctor({ formats: ['qr_code'] });
  } catch {
    return null;
  }
}

export function QrScan({
  onComplete,
  onClose,
}: {
  onComplete: (payload: string) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const assembler = useRef(new QrAssembler());
  const doneRef = useRef(onComplete);
  doneRef.current = onComplete;
  const [hint, setHint] = useState('Autorise l’accès à la caméra');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const detector = getDetector();
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    let live = true;

    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (!live) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        video.srcObject = stream;
        await video.play();
        if (!detector) {
          setError('Ce téléphone ne sait pas lire les QR ici. Colle le paquet à la place.');
          return;
        }
        setHint('Place le QR dans le cadre');
        const tick = async () => {
          if (!live) return;
          try {
            const codes = await detector.detect(video);
            for (const c of codes) {
              if (!c.rawValue) continue;
              const done = assembler.current.push(c.rawValue);
              const { have, total } = assembler.current.progress;
              if (total) setHint(`${have}/${total}`);
              if (done) {
                doneRef.current(done);
                return;
              }
            }
          } catch {
            /* frame ignorée */
          }
          timer = window.setTimeout(() => void tick(), 80);
        };
        void tick();
      } catch {
        setError('Accès à la caméra refusé. Autorise-le dans les réglages du téléphone.');
      }
    })();

    return () => {
      live = false;
      if (timer !== undefined) window.clearTimeout(timer);
      if (stream) for (const t of stream.getTracks()) t.stop();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-void">
      <header className="flex items-center justify-between px-4 pt-[max(0.85rem,env(safe-area-inset-top))] pb-2">
        <button type="button" onClick={onClose} className="btn btn-ghost btn-sm">
          Fermer
        </button>
        <p className="text-sm text-ink">{hint}</p>
      </header>
      <video ref={videoRef} playsInline muted className="min-h-0 flex-1 w-full object-cover" />
      {error ? <p className="px-4 py-3 text-sm text-ember">{error}</p> : null}
    </div>
  );
}
