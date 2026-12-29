import { useState, useSyncExternalStore } from 'react';
import { Cloud, CloudOff, LogOut, RefreshCw, Trash2 } from 'lucide-react';
import { askNewPassword, cloudAvailable, cloudSession, onCloudSession, setNewPassword, signIn, signOut, signUp } from '../lib/cloud';
import { linkedEmail, removeCloudCopy, syncNow, useCloudStatus, type CloudStatus } from '../state/cloudSync';
import { plural } from '../state/helpers';
import { A, Button, Card, Field, Input, useAction, useUi } from './kit';
import { Problem } from './Problem';

export const useCloudSession = () => useSyncExternalStore(onCloudSession, cloudSession, cloudSession);

const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
export function cloudLine(s: CloudStatus): string {
  if (s.phase === 'syncing') return s.message;
  if (s.phase === 'offline') return 'No connection. It continues by itself.';
  if (s.phase === 'error') return 'Not up to date';
  return s.at ? `Up to date at ${time(s.at)}` : 'Signed in';
}

const NEEDS = 8;

/** Settings › Accounts & cloud: sign in, and how the cloud copy is doing. */
export function CloudCard() {
  const session = useCloudSession();
  const status = useCloudStatus();
  return (
    <Card title="Your work on every device" className="lg:col-span-2">
      {!cloudAvailable() ? (
        <p className="flex items-start gap-2 text-sm text-muted">
          <CloudOff className="mt-0.5 h-4 w-4 shrink-0" /> The cloud is not connected in this copy of the app yet, so everything stays on this device. The owner of the app connects it once, as described under “Cloud copy” in the read-me. Until then, a backup file takes your work to another device.
        </p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div>
            {status.phase === 'error' && (
              <div className="mb-3">
                <Problem message={status.message} />
              </div>
            )}
            {session ? <SignedIn email={session.email} status={status} /> : <SignIn />}
          </div>
          <div className="text-sm text-muted">
            <p className="mb-1 font-medium text-ink">Goes to the cloud</p>
            <p>Programmes, classes, course units, the library, notes, exams, questions, the timetable and settings.</p>
            <p className="mb-1 mt-3 font-medium text-ink">Stays on this device</p>
            <p>Students, marks, your remarks about a class, conversations and your Google key. So does any document, note or paper that names a student you have entered here, or that looks like a class list. Use a backup file to take these to another device.</p>
            <p className="mt-3">A photo or document about a student who is not in your student list cannot be recognised. Leave those out of the library.</p>
          </div>
        </div>
      )}
    </Card>
  );
}

function SignedIn({ email, status }: { email: string; status: CloudStatus }) {
  const { confirm, toast } = useUi();
  const { busy, run } = useAction();
  return (
    <div>
      <p className="flex items-center gap-2 text-sm">
        <Cloud className="h-4 w-4 shrink-0 text-accent" /> <span className="min-w-0 truncate font-medium">{email}</span>
      </p>
      <p role="status" className="mt-1 text-sm text-muted">
        {cloudLine(status)}
      </p>
      {status.behind.length > 0 && (
        <p className="mt-2 text-sm text-warn">The timetable stays on this device for now: the database of the cloud project is not up to date. Its owner has to run the newest database file (“Cloud copy” in the read-me). Everything else is saved.</p>
      )}
      {status.clashes.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-muted">{plural(status.clashes.length, 'item')} changed on two devices at once</summary>
          <p className="mt-1 text-xs text-muted">The newer change counts. The other version is kept on this device: of a note under “Earlier versions”, of anything else in the <A to="/bin">recycle bin</A>.</p>
          <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-5 text-xs text-muted">
            {status.clashes.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </details>
      )}
      {status.held.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-muted">{plural(status.held.length, 'item')} kept on this device because of students</summary>
          <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-5 text-xs text-muted">
            {status.held.map((name, i) => (
              <li key={i}>{name}</li>
            ))}
          </ul>
        </details>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button icon={<RefreshCw className="h-4 w-4" />} busy={status.phase === 'syncing'} onClick={() => void syncNow()}>
          Sync now
        </Button>
        <Button icon={<LogOut className="h-4 w-4" />} busy={busy === 'out'} onClick={() => void run('out', signOut)}>
          Sign out
        </Button>
        <Button
          variant="danger"
          icon={<Trash2 className="h-4 w-4" />}
          busy={busy === 'delete'}
          onClick={async () => {
            if (!(await confirm('Delete your cloud copy?', { danger: true, ok: 'Delete the cloud copy', detail: 'Your work and the courses you share with a code are removed from the cloud. It stays on this device and on others that already have it. They are signed out. Your sign-in itself remains.' }))) return;
            await run('delete', async () => {
              await removeCloudCopy();
              toast('The cloud copy was deleted');
            });
          }}
        >
          Delete cloud copy
        </Button>
      </div>
    </div>
  );
}

type Mode = 'in' | 'up' | 'forgot' | 'code';
function SignIn() {
  const { busy, run } = useAction();
  const { toast } = useUi();
  const [mode, setMode] = useState<Mode>('in');
  const [email, setEmail] = useState(linkedEmail());
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const go = (m: Mode) => {
    setMode(m);
    setPassword('');
    setNote('');
  };
  const submit = () =>
    run('sign', async () => {
      setNote('');
      if (mode === 'in') await signIn(email, password);
      else if (mode === 'up') {
        if (!(await signUp(email, password))) {
          go('in');
          setNote('Almost done: open the link in the e-mail that was sent to you, then sign in here.');
        }
      } else if (mode === 'forgot') {
        await askNewPassword(email);
        go('code');
        setNote('If there is an account with this address, a code was sent to it.');
      } else {
        await setNewPassword(email, code, password);
        toast('The new password is set');
      }
    });
  const fresh = mode === 'up' || mode === 'code';
  const label = { in: 'Sign in', up: 'Create cloud account', forgot: 'Send me a code', code: 'Set the new password' }[mode];
  const link = 'text-sm text-accent underline underline-offset-2';
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p className="text-sm text-muted">Sign in to find your work on any computer or phone. What is on this device is combined with it, and you can keep working without a connection.</p>
      <Field label="E-mail">
        <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      </Field>
      {mode === 'code' && (
        <Field label="Code from the e-mail">
          <Input required value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" />
        </Field>
      )}
      {mode !== 'forgot' && (
        <Field label={mode === 'code' ? 'New password' : 'Password'} hint={fresh ? `At least ${NEEDS} characters.` : undefined}>
          <Input type="password" required minLength={fresh ? NEEDS : undefined} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={fresh ? 'new-password' : 'current-password'} />
        </Field>
      )}
      {note && (
        <p role="status" className="text-sm text-good">
          {note}
        </p>
      )}
      <Button type="submit" variant="primary" busy={busy === 'sign'}>
        {label}
      </Button>
      <div className="flex flex-wrap gap-4">
        {mode !== 'in' && (
          <button type="button" className={link} onClick={() => go('in')}>
            I have an account
          </button>
        )}
        {mode === 'in' && (
          <>
            <button type="button" className={link} onClick={() => go('up')}>
              New here? Create an account
            </button>
            <button type="button" className={link} onClick={() => go('forgot')}>
              Forgotten password
            </button>
          </>
        )}
      </div>
    </form>
  );
}
