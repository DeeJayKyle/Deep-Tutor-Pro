import { isNativeApp } from '../lib/exportFormats';
import { getPrefs, onPrefs } from '../lib/prefs';
import { currentProfile } from '../lib/profiles';
import { remindersOf, type Reminder } from '../lib/reminders';
import { navigate } from './router';
import { store } from './store';

// Reminders of lessons. Android is given the next ones in advance and shows
// them also when the app is closed. On a computer the app shows them itself,
// so it has to be open (it may be minimised).

const load = async () => ({ api: (await import('@capacitor/local-notifications')).LocalNotifications });

/** Asks for permission; what stands in the way in words, or ''. */
export async function allowReminders(): Promise<string> {
  const refused = 'Notifications are switched off for this app. Allow them in the settings of your device, then choose the time again.';
  if (isNativeApp()) return (await (await load()).api.requestPermissions()).display === 'granted' ? '' : refused;
  if (!('Notification' in globalThis)) return 'This browser cannot show notifications.';
  return (await Notification.requestPermission()) === 'granted' ? '' : refused;
}

async function giveToAndroid(list: Reminder[], all: boolean): Promise<void> {
  const { api } = await load();
  const account = currentProfile();
  // Other accounts on this device keep theirs.
  const own = (await api.getPending()).notifications.filter((n) => all || (n.extra as { account?: string } | undefined)?.account === account).map(({ id }) => ({ id }));
  if (own.length) await api.cancel({ notifications: own });
  const next = list.filter((r) => r.at > new Date());
  if (next.length) await api.schedule({ notifications: next.map((r) => ({ id: r.id, title: r.title, body: r.body.split('\n')[0], largeBody: r.body, extra: { account }, isExactNotification: false, schedule: { at: r.at, allowWhileIdle: true } })) });
}

const shown = new Set<string>();
async function show(r: Reminder): Promise<void> {
  shown.add(r.key);
  const options = { body: r.body, tag: r.key, icon: 'icon.svg' };
  try {
    const n = new Notification(r.title, options);
    n.onclick = () => {
      window.focus();
      navigate('/timetable');
      n.close();
    };
  } catch {
    // Chrome on phones lets only the service worker show one.
    await (await navigator.serviceWorker?.getRegistration())?.showNotification(r.title, options);
  }
}

let started = false;
export function startReminders(): void {
  if (started) return;
  started = true;
  const before = () => getPrefs().remindBefore;
  const list = () => remindersOf(store.get(), currentProfile(), before());
  if (isNativeApp()) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = '';
    const plan = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const next = list();
        const now = JSON.stringify(next);
        if (now === last) return;
        last = now;
        void giveToAndroid(next, !before()).catch(() => (last = ''));
      }, 3000);
    };
    store.subscribe(plan);
    onPrefs(plan);
    void load().then(({ api }) => api.addListener('localNotificationActionPerformed', () => navigate('/timetable'))).catch(() => undefined);
    return plan();
  }
  const look = () => {
    if (!before() || !('Notification' in globalThis) || Notification.permission !== 'granted') return;
    const now = new Date();
    for (const r of list()) if (r.at <= now && !shown.has(r.key)) void show(r).catch(() => undefined);
  };
  look();
  setInterval(look, 30_000);
}
