// Photos taken with the camera button, waiting for the Deep Solve screen to pick them up.
let waiting: File[] = [];
export const PHOTOS_READY = 'dtp-photos';

export function sendPhotos(files: File[]): void {
  waiting.push(...files);
  window.dispatchEvent(new Event(PHOTOS_READY));
}
export function takePhotos(): File[] {
  const out = waiting;
  waiting = [];
  return out;
}
