import { useEffect, useState } from 'react';
import { autoBackup, backupFolder, canAutoBackup, startAutoBackup, stopAutoBackup, type AutoBackup as State } from '../state/autoBackup';
import { formatDate } from '../state/helpers';
import { Button, Card, Field, Input, useAction } from './kit';

export function AutoBackup() {
  const { busy, run } = useAction();
  const [state, setState] = useState<State>();
  const [folder, setFolder] = useState('');
  const [password, setPassword] = useState('');
  const load = async () => {
    setState(await autoBackup());
    setFolder(await backupFolder());
  };
  useEffect(() => void load(), []);
  return (
    <Card title="Automatic backup">
      {!canAutoBackup() ? (
        <p className="text-sm text-muted">In the Windows app, a backup can be saved by itself every day into a folder you choose. Here, save one with the button beside this.</p>
      ) : state ? (
        <div className="space-y-3 text-sm">
          <p>
            Saved once a day when something changed, into <strong className="break-all">{folder}</strong>. The last 14 are kept{state.lock ? ', each with your password' : ''}.
          </p>
          <p className="text-muted">{state.at ? `Last one on ${formatDate(state.at)}.` : 'None yet.'}</p>
          {state.problem && <p className="rounded-lg bg-bad/10 p-2 text-bad">{state.problem}</p>}
          <Button onClick={() => void run('stop', async () => (await stopAutoBackup(), load()))}>Switch off</Button>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run('start', async () => {
              await startAutoBackup(password).finally(load);
              setPassword('');
            });
          }}
        >
          <p className="text-sm text-muted">Saves a copy of everything once a day. Choose a folder on another disk, or one that Google Drive or OneDrive copies; then set a password, because the file holds students and marks.</p>
          <Field label="Password for these backups" hint="Write it down: without it they cannot be opened.">
            <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" busy={busy === 'start'}>
            Choose a folder and start
          </Button>
        </form>
      )}
    </Card>
  );
}
