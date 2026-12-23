import { isNativeApp } from '../exportFormats';

// Bridges to the OCR built into the device. Both only exist inside the
// packaged apps; the web build has neither.

export interface NativeOcr {
  name: string;
  /** Quicker than the built-in reader, so it goes first. */
  first: boolean;
  read: (image: Blob) => Promise<string>;
}

/** Installed by the Android build (packaging/android): @jcesarmobile/capacitor-ocr, Google ML Kit on the device. */
interface AndroidOcr {
  process(options: { image: string }): Promise<{ results: { text: string; confidence: number }[] }>;
}
/** Exposed by packaging/windows/preload.cjs: Windows.Media.Ocr. */
interface DesktopBridge {
  ocr?: (image: ArrayBuffer) => Promise<string>;
}

const dataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

let plugin: Promise<{ ocr: AndroidOcr }> | null = null;

export function nativeOcr(): NativeOcr | null {
  const cap = (globalThis as { Capacitor?: { isPluginAvailable?: (name: string) => boolean } }).Capacitor;
  if (isNativeApp() && cap?.isPluginAvailable?.('Ocr')) {
    return {
      name: 'Android ML Kit',
      first: true,
      read: async (image) => {
        // Wrapped in an object: a Capacitor plugin answers to any name, "then" included.
        plugin ??= import('@capacitor/core').then((m) => ({ ocr: m.registerPlugin<AndroidOcr>('Ocr') }));
        return (await (await plugin).ocr.process({ image: await dataUrl(image) })).results.map((r) => r.text).join('\n');
      },
    };
  }
  const desktop = (globalThis as { dtpDesktop?: DesktopBridge }).dtpDesktop;
  const ocr = desktop?.ocr;
  if (ocr) return { name: 'Windows OCR', first: false, read: async (image) => ocr(await image.arrayBuffer()) };
  return null;
}
