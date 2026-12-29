import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { KeyRound, Lock as LockIcon, LockOpen } from 'lucide-react';
import { canLock } from '../lib/pin';
import { addProfile, currentProfile, useProfiles } from '../lib/profiles';
import { profileName, switchTo } from '../state/accounts';
import { hasPin, lockNow, lockWord, removePin, setPin, unlock } from '../state/lock';
import { store } from '../state/store';
import { Button, Card, Field, Input, Modal, useAction, useUi } from './kit';

const secret = { maxLength: 64, autoComplete: 'off', autoCapitalize: 'none', spellCheck: false };

/** Stands in front of everything until the PIN of the account is given. */
export function LockScreen() {
  const list = useProfiles();
  const me = list.find((p) => p.id === currentProfile())!;
  const word = lockWord();
  const name = word === 'PIN' ? 'PIN' : 'Password';
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [help, setHelp] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const screen = useRef<HTMLElement>(null);
  // Questions, menus and hover cards are outside the hidden app: out of reach too.
  useEffect(() => {
    const behind = ([...document.body.children] as HTMLElement[]).filter((e) => e !== screen.current && !e.inert);
    for (const e of behind) e.inert = true;
    field.current?.focus();
    return () => {
      for (const e of behind) e.inert = false;
    };
  }, []);
  // Nothing behind the screen may hear shortcuts or take dropped files.
  useEffect(() => {
    const stop = (e: Event) => {
      if (e instanceof KeyboardEvent && !(e.ctrlKey || e.metaKey || e.altKey)) return;
      e.stopImmediatePropagation();
      if (e.type === 'drop' || e.type === 'dragover') e.preventDefault();
    };
    const kinds = ['keydown', 'dragenter', 'dragover', 'dragleave', 'drop'];
    for (const k of kinds) window.addEventListener(k, stop, true);
    return () => {
      for (const k of kinds) window.removeEventListener(k, stop, true);
    };
  }, []);
  const go = async (id: string) => {
    // A locked start has loaded nothing that would need saving.
    if (!store.isLoaded()) await import('../lib/profiles').then((p) => p.chooseProfile(id)).then(() => window.location.reload());
    else await switchTo(id);
  };
  return createPortal(
    <main ref={screen} className="fixed inset-0 z-[1000] flex flex-col items-center justify-center gap-5 overflow-y-auto bg-bg p-6 text-center" aria-labelledby="locked">
      <LockIcon className="h-8 w-8 text-accent" />
      <h1 id="locked" className="text-xl font-bold">
        {profileName(me)}
      </h1>
      <form
        className="grid w-full max-w-xs gap-3 text-left"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            await unlock(typed);
          } catch (err) {
            setError((err as Error).message);
            setTyped('');
            setBusy(false);
            field.current?.focus();
          }
        }}
      >
        <Field label={help ? `${name} or recovery code` : name}>
          <Input ref={field} type={help ? 'text' : 'password'} autoComplete="off" inputMode={help || word === 'password' ? 'text' : 'numeric'} autoCapitalize="none" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </Field>
        {error && (
          <p role="alert" className="text-sm text-bad">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" busy={busy} disabled={!typed.trim()} icon={<LockOpen className="h-4 w-4" />}>
          Open
        </Button>
      </form>
      {help ? (
        <p className="max-w-sm text-sm text-muted">
          Type the recovery code you were given when the {word} was set. It opens the account and removes the {word}. Without either, the account cannot be opened. You can start a new account and bring your work into it from a backup or your cloud copy. Students and marks come back only from a backup.
        </p>
      ) : (
        <button type="button" className="text-sm text-accent underline underline-offset-2" onClick={() => setHelp(true)}>
          Forgotten {word}
        </button>
      )}
      {(list.length > 1 || help) && (
        <div className="flex flex-wrap justify-center gap-2">
          {list
            .filter((p) => p !== me)
            .map((p) => (
              <Button key={p.id} size="sm" onClick={() => void go(p.id)}>
                Open {profileName(p)}
              </Button>
            ))}
          {help && (
            <Button
              size="sm"
              onClick={() => {
                let n = 1;
                while (list.some((p) => p.name === `New account ${n}`)) n += 1;
                void go(addProfile(`New account ${n}`).id);
              }}
            >
              Start a new account
            </Button>
          )}
        </div>
      )}
    </main>,
    document.body,
  );
}

/** Settings › Accounts & cloud: the PIN of the open account. */
export function PinCard() {
  useProfiles();
  const { busy, run } = useAction();
  const { toast } = useUi();
  const [pin, setPinText] = useState('');
  const [repeat, setRepeat] = useState('');
  const [code, setCode] = useState('');
  const on = hasPin();
  const word = lockWord();
  return (
    <Card title="PIN or password for this account">
      {!canLock() ? (
        <p className="text-sm text-muted">A PIN needs the Windows or Android app, or an address that starts with https.</p>
      ) : on ? (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run('off', async () => {
              await removePin(pin);
              setPinText('');
              toast(`The ${word} was removed`);
            });
          }}
        >
          <p className="text-sm text-muted">The {word} is asked for when the app opens, when somebody switches to this account, and after 15 minutes without use.</p>
          <Button icon={<LockIcon className="h-4 w-4" />} onClick={lockNow}>
            Lock now
          </Button>
          <Field label={`${word === 'PIN' ? 'PIN' : 'Password'}, to remove or change it`}>
            <Input type="password" {...secret} value={pin} onChange={(e) => setPinText(e.target.value)} />
          </Field>
          <Button type="submit" busy={busy === 'off'} disabled={!pin}>
            Remove {word}
          </Button>
        </form>
      ) : (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run('on', async () => {
              if (pin !== repeat) throw new Error('The two are not the same.');
              setCode(await setPin(pin));
              setPinText('');
              setRepeat('');
            });
          }}
        >
          <p className="text-sm text-muted">Keeps others who use this device away from your students and marks. Students, marks and conversations are also encrypted on this device, and only the PIN or password, or the recovery code, opens them. Use 8 digits or more: a short PIN can be guessed by somebody skilled who copies the files.</p>
          <Field label="New PIN or password" hint="A PIN of 4 to 12 digits is quick. A password of 8 characters or more is much safer if the device is stolen.">
            <Input type="password" {...secret} value={pin} onChange={(e) => setPinText(e.target.value)} />
          </Field>
          <Field label="Repeat it">
            <Input type="password" {...secret} value={repeat} onChange={(e) => setRepeat(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" icon={<KeyRound className="h-4 w-4" />} busy={busy === 'on'} disabled={!pin || !repeat}>
            Protect this account
          </Button>
        </form>
      )}
      <Modal open={!!code} onClose={() => setCode('')} title="Write down your recovery code" footer={<Button variant="primary" onClick={() => setCode('')}>I have written it down</Button>}>
        <p className="text-sm">If you forget the PIN or password, only this code opens the account. It is shown once. Keep it away from this device.</p>
        <p data-testid="recovery-code" className="my-4 select-all rounded-lg bg-panel2 p-4 text-center font-mono text-lg tracking-wider">
          {code}
        </p>
      </Modal>
    </Card>
  );
}
