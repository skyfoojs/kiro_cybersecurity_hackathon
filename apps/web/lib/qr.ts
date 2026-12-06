import jsQR from 'jsqr';
import { HttpUrl, MAX_URL_LENGTH } from '@safe-qr/shared';

// ---------------------------------------------------------------------------
// Decode
// ---------------------------------------------------------------------------

type DetectedBarcode = { rawValue: string };
type BarcodeDetectorLike = { detect(source: ImageBitmapSource): Promise<DetectedBarcode[]> };
type BarcodeDetectorCtor = new (opts: { formats: string[] }) => BarcodeDetectorLike;

let detector: BarcodeDetectorLike | null | undefined;

function getDetector(): BarcodeDetectorLike | null {
  if (detector !== undefined) return detector;
  const Ctor = (globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  try {
    detector = Ctor ? new Ctor({ formats: ['qr_code'] }) : null;
  } catch {
    detector = null;
  }
  return detector;
}

/** Native BarcodeDetector first, jsQR fallback. Returns the raw string, or null. Never navigates. */
export async function decodeImageData(img: ImageData): Promise<string | null> {
  const native = getDetector();
  if (native) {
    try {
      const found = await native.detect(img);
      const value = found[0]?.rawValue;
      if (value) return value;
    } catch {
      // fall through to jsQR
    }
  }
  const result = jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
  return result?.data || null;
}

// ---------------------------------------------------------------------------
// Classify
// ---------------------------------------------------------------------------

export type NonUrlReason = 'wifi' | 'sms' | 'tel' | 'email' | 'app' | 'script' | 'geo' | 'other-scheme' | 'too-long' | 'text';

export type QrClass = { kind: 'url'; url: string } | { kind: 'non-url'; reason: NonUrlReason; raw: string };

const PREFIXES: ReadonlyArray<[string[], NonUrlReason]> = [
  [['wifi:'], 'wifi'],
  [['sms:', 'smsto:', 'mms:', 'mmsto:'], 'sms'],
  [['tel:'], 'tel'],
  [['mailto:', 'matmsg:'], 'email'],
  [['intent:', 'market:', 'itms:', 'itms-apps:', 'itms-services:'], 'app'],
  [['javascript:', 'data:', 'vbscript:', 'file:', 'blob:'], 'script'],
  [['geo:'], 'geo'],
];

/** QR output is a plain string. Only http(s) URLs may go to the API. */
export function classifyQr(input: string): QrClass {
  const raw = input.trim();
  const lower = raw.toLowerCase();
  for (const [prefixes, reason] of PREFIXES) {
    if (prefixes.some((p) => lower.startsWith(p))) return { kind: 'non-url', reason, raw };
  }
  if (raw.length > MAX_URL_LENGTH) return { kind: 'non-url', reason: 'too-long', raw };
  if (HttpUrl.safeParse(raw).success) return { kind: 'url', url: new URL(raw).href };
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return { kind: 'non-url', reason: 'other-scheme', raw };
  return { kind: 'non-url', reason: 'text', raw };
}
