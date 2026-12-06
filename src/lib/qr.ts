import QRCode from 'qrcode';
import { encodeQrFrame, encodeXorFrame, fountainOrder, splitFrames } from '@/lib/qr-frames';

export { QrAssembler, encodeQrFrame, parseQrFrame, splitFrames } from '@/lib/qr-frames';

export async function qrDataUrl(text: string, dark = '#1a1c22', light = '#ece6d9'): Promise<string> {
  return QRCode.toDataURL(text, {
    margin: 1,
    width: 360,
    errorCorrectionLevel: 'M',
    color: { dark, light },
  });
}

export async function qrFrames(payload: string): Promise<string[]> {
  const parts = splitFrames(payload);
  const total = parts.length;
  const order = fountainOrder(total);
  const frames = order.map((idx) => encodeQrFrame(idx, total, parts[idx - 1]));
  for (let i = 0; i + 1 < total; i += 2) {
    frames.push(encodeXorFrame(i + 1, i + 2, total, parts[i], parts[i + 1]));
  }
  return Promise.all(frames.map((f) => qrDataUrl(f)));
}
