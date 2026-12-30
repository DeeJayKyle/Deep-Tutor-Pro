import { useEffect, useRef, useState } from 'react';
import { Check, Lock, Pencil, Trash2, UserPlus, UserRound } from 'lucide-react';
import { PracticeButton } from './PracticeBar';
import { addProfile, currentProfile, inPractice, renameProfile, useProfiles, type Profile } from '../lib/profiles';
import { deleteAccount, profileName, switchTo } from '../state/accounts';
import { otherWork } from '../state/jobs';
import { href } from '../state/router';
import { useWorkspace } from '../state/store';
import { PinCard } from './Lock';
import { hasPin, lockNow } from '../state/lock';
import { CloudCard, cloudLine, useCloudSession } from './Cloud';
import { useCloudStatus } from '../state/cloudSync';
import { Badge, Button, Card, cx, EditableText, Field, Input, useAction, useUi } from './kit';

function useSwitch() {
  const { confirm } = useUi();
  const { busy, run } = useAction();
  const open = async (p: Profile) => {
    if (otherWork.size && !(await confirm(`Switch to ${profileName(p)}?`, { ok: 'Switch', detail: 'Documents are still being read. Those that are not finished have to be added again. Tasks continue when you come back.' }))) return;
    await run('switch', () => switchTo(p.id));
  };
  return { open, busy: busy === 'switch' };
}

/** Who is using the app, in the top bar. */
export function AccountMenu() {
  useWorkspace(); // the first account is called after the tutor
  const list = useProfiles();
  const { open: go, busy } = useSwitch();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', away);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', away);
    };
  }, [open]);
  const me = list.find((p) => p.id === currentProfile())!;
  const session = useCloudSession();
  const cloud = useCloudStatus();
  const wrong = cloud.phase === 'error';
  return (
    <div className="relative" ref={box}>
      <button type="button" aria-expanded={open} aria-label={`Account: ${profileName(me)}${wrong ? ', cloud copy not up to date' : ''}`} title={`Account: ${profileName(me)}`} onClick={() => setOpen(!open)} className="flex items-center gap-1.5 relative rounded-md p-1.5 text-sm hover:bg-panel2">
        {wrong && <span aria-hidden className="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-bad" />}
        <UserRound className="h-5 w-5" />
        {list.length > 1 && <span className="hidden max-w-28 truncate xl:inline">{profileName(me)}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-40 mt-2 w-64 rounded-xl border border-line bg-panel p-2 shadow-2xl">
          <ul>
            {list.map((p) => (
              <li key={p.id}>
                <button type="button" disabled={busy || p === me} onClick={() => void go(p)} className={cx('flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm', p === me ? 'font-medium' : 'hover:bg-panel2')}>
                  <span className="min-w-0 flex-1 truncate">{profileName(p)}</span>
                  {p.lock && <Lock className="h-3.5 w-3.5 text-muted" aria-label="locked with a PIN or password" />}
                  {p === me && <Check className="h-4 w-4 text-good" aria-label="open now" />}
                </button>
              </li>
            ))}
          </ul>
          {hasPin() && (
            <button type="button" onClick={lockNow} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-panel2">
              <Lock className="h-4 w-4" /> Lock now
            </button>
          )}
          {(session || wrong) && <p className={cx('mt-1 border-t border-line px-2.5 pb-1 pt-2.5 text-xs', wrong ? 'text-bad' : 'text-muted')}>Cloud: {cloudLine(cloud)}</p>}
          <a href={href('/settings', { tab: 'accounts' })} onClick={() => setOpen(false)} className="mt-1 flex items-center gap-2 border-t border-line px-2.5 pb-1 pt-2.5 text-sm text-accent">
            <UserPlus className="h-4 w-4" /> Accounts &amp; cloud
          </a>
        </div>
      )}
    </div>
  );
}

/** Settings › Accounts & cloud. */
export function AccountSettings() {
  useWorkspace();
  const list = useProfiles();
  const { open: go, busy: switching } = useSwitch();
  const { confirm, toast } = useUi();
  const { busy, run } = useAction();
  const [name, setName] = useState('');
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {!inPractice() && <CloudCard />}
      <Card title="People who use this device">
        <ul className="divide-y divide-line">
          {list.map((p) => {
            const mine = p.id === currentProfile();
            return (
              <li key={p.id || 'first'} className="flex flex-wrap items-center gap-2 py-3 first:pt-0">
                <span className="min-w-0 flex-1 basis-40">
                  <EditableText value={profileName(p)} ariaLabel={`Name of the account ${profileName(p)}`} onCommit={(v) => renameProfile(p.id, v)} />
                </span>
                <Pencil className="h-3.5 w-3.5 text-muted" aria-hidden />
                {mine ? (
                  <Badge tone="good">Open now</Badge>
                ) : (
                  <>
                    <Button size="sm" busy={switching} onClick={() => void go(p)}>
                      Open
                    </Button>
                    {p.lock && <Badge>{p.lock.word ? 'Password' : 'PIN'}</Badge>}
                    {p.id && !p.lock && (
                      <Button
                        size="sm"
                        variant="danger"
                        aria-label={`Delete the account ${profileName(p)}`}
                        icon={<Trash2 className="h-3.5 w-3.5" />}
                        busy={busy === p.id}
                        onClick={async () => {
                          if (!(await confirm(`Delete the account “${profileName(p)}” and all of its work?`, { danger: true, ok: 'Delete everything of it', detail: 'Its library, notes, papers, students and marks are deleted from this device. This cannot be undone. Open it first and make a backup if any of it is needed.' }))) return;
                          await run(p.id, () => deleteAccount(p.id));
                        }}
                      />
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
        <form
          className="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run('add', async () => {
              const p = addProfile(name);
              setName('');
              toast(`${p.name} can now be opened from the top bar`);
            });
          }}
        >
          <Field label="Name of the new person" className="min-w-0 flex-1">
            <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" icon={<UserPlus className="h-4 w-4" />} disabled={!name.trim()}>
            Add account
          </Button>
        </form>
      </Card>
      {!inPractice() && <PinCard />}
      {!inPractice() && (
        <Card title="Practice mode">
          <p className="mb-3 text-sm text-muted">Try everything on a made-up class: marks, answer sheets, hand-ins, marking guides, placements. It is kept apart from your work and deleted when you leave.</p>
          <PracticeButton />
        </Card>
      )}
      <Card title="Several people on one device">
        <ul className="list-disc space-y-2 pl-4 text-sm text-muted">
          <li>Each person has a library, programmes, notes, exams, students, marks, settings and Google key of their own. Nothing is shared between accounts.</li>
          <li>Without a PIN or password, anyone who can use this device can open an account, also when it is signed in to the cloud. Each person sets their own. It also encrypts the students, marks and conversations of that account on this device; a password protects them best.</li>
          <li>Each account has a cloud sign-in of its own. Open the account first, then sign in above.</li>
        </ul>
      </Card>
    </div>
  );
}
