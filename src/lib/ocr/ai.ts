import { ai } from '../ai/router';
import { aiKey } from '../ai/key';
import { imageToDataUrl } from '../extract';
import { isOnline } from '../net';

// Pages the device cannot read with certainty (handwriting, faint copies) are
// read by Gemini. Only those pages are sent.

const AT_ONCE = 3;
let busy = 0;
const waiting: (() => void)[] = [];

export const canReadPages = (): boolean => !!aiKey() && isOnline();

export async function readPage(image: Blob, signal?: AbortSignal): Promise<string> {
  if (busy >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  else busy += 1;
  try {
    signal?.throwIfAborted();
    return await ai.readPage(await imageToDataUrl(image, 2200, 0.9), signal);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else busy -= 1;
  }
}
