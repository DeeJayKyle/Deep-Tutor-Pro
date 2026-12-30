import { useState } from 'react';
import { Download, RefreshCw, X } from 'lucide-react';
import { usePrefs } from '../lib/prefs';
import { getUpdate, useNewVersion, useUpdateState } from '../state/updates';
import { useAction } from './kit';

const primary = 'inline-flex min-h-8 items-center gap-1.5 rounded-md bg-accent-solid px-3 font-medium text-accent-ink';

/**
 * Tells the tutor about a new version (state/updates.ts). It is fetched and used
 * by itself; the buttons are for those who want it at once or switched that off.
 * Windows updates itself from the desktop shell, so nothing is shown there.
 */
export function UpdateBanner() {
  const { phase, version, release, percent, problem } = useUpdateState();
  const { autoUpdate } = usePrefs();
  const { run } = useAction();
  const [hidden, setHidden] = useState('');
  const key = `${phase}${version}`;
  if (phase === 'none' || hidden === key) return null;
  const close = () => setHidden(key);
  if (phase === 'ready')
    return (
      <Bar onClose={close}>
        <span className="flex-1">A new version of Deep Tutor Pro is ready.{autoUpdate && ' It is used the next time you open the app.'}</span>
        <button type="button" onClick={() => void run('update', useNewVersion)} className={primary}>
          <RefreshCw className="h-4 w-4" /> Update now
        </button>
      </Bar>
    );
  if (phase === 'fetching')
    return autoUpdate ? null : (
      <Bar onClose={close}>
        <span className="flex-1">Fetching Deep Tutor Pro {version}… {percent ? `${percent}%` : ''}</span>
      </Bar>
    );
  if (!release) return null;
  if (phase === 'offered') {
    // Fetched by itself later, unless that was switched off or would cost mobile data.
    const size = release.web?.size ? ` (${Math.ceil(release.web.size / 1e6)} MB)` : '';
    return (
      <Bar onClose={close}>
        <span className="flex-1">
          {problem || `Deep Tutor Pro ${version} is available.${autoUpdate ? ' It is fetched by itself over Wi-Fi.' : ''}`} Your work stays as it is.
        </span>
        <button type="button" onClick={() => void getUpdate()} className={primary}>
          <Download className="h-4 w-4" /> Fetch it now{size}
        </button>
      </Bar>
    );
  }
  return (
    <Bar onClose={close}>
      <span className="flex-1">
        Deep Tutor Pro {version} is available.{' '}
        {release.reinstall ? (
          <>
            It cannot install over this version: first save a backup under <a href="#/settings?tab=data" className="underline underline-offset-2">Settings › Backup & data</a>, then uninstall and install the new version.
          </>
        ) : (
          'It installs over this version and keeps your work.'
        )}
      </span>
      <a href={release.apk ?? release.page} className={`${primary} no-underline`}>
        <Download className="h-4 w-4" /> Download update
      </a>
    </Bar>
  );
}

function Bar({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div role="status" className="no-print flex flex-wrap items-center gap-2 border-b border-line bg-panel2 px-3 py-2 text-sm sm:px-5">
      {children}
      <button type="button" aria-label="Not now" onClick={onClose} className="rounded-md p-1.5 text-muted hover:text-ink">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
