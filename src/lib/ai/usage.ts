import { useSyncExternalStore } from 'react';

// How many requests went to Gemini today from this device. Only the number is
// kept, so that a tutor can see how near the daily allowance is.

const KEY = 'dtp-ai-usage';
interface Usage {
  day: string;
  requests: number;
}
const today = () => new Date().toLocaleDateString('en-CA');
let usage: Usage = { day: '', requests: 0 };
try {
  const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Usage> | null;
  if (raw && typeof raw.day === 'string' && Number.isInteger(raw.requests)) usage = { day: raw.day, requests: raw.requests! };
} catch {
  // No storage here (a worker, a private window): counted until the app is closed.
}
const listeners = new Set<() => void>();

export const requestsToday = (): number => (usage.day === today() ? usage.requests : 0);
export function countRequest(): void {
  usage = { day: today(), requests: requestsToday() + 1 };
  try {
    localStorage.setItem(KEY, JSON.stringify(usage));
  } catch {
    // As above.
  }
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useRequestsToday = (): number => useSyncExternalStore(subscribe, requestsToday, requestsToday);
