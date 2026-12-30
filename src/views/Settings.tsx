import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Download, KeyRound, Upload, RefreshCw } from 'lucide-react';
import type { Workspace } from '../lib/model';
import { checkKey } from '../lib/ai/gemini';
import { AI_BY_CLOUD, keySource, onKey, setOwnKey } from '../lib/ai/key';
import { backupSaved, useLastBackup } from '../state/backups';
import { formatDate, plural } from '../state/helpers';
import { cloudSession } from '../lib/cloud';
import { saveBlob } from '../lib/exporters';
import { storageEstimate } from '../lib/db';
import { mergeWorkspaces } from '../lib/merge';
import { createBackup, NEEDS_PASSWORD, readBackup } from '../lib/backup';
import { schemeOfSettings } from '../lib/results';
import { dropSafetyCopy, keepSafetyCopy, readSafetyCopy, safetyCopyDate } from '../state/safety';
import { GradingEditor, useGradingChange } from '../ui/GradingEditor';
import { runTask } from '../lib/engine/client';
import { normalizeWorkspace } from '../lib/workspace';
import { navigate, useRoute } from '../state/router';
import { remove, replaceWorkspace, setSettings, store, useWorkspace } from '../state/store';
import { formatBytes } from '../state/library';
import { APP_VERSION } from '../lib/version';
import { TEXT_SIZES, type TextSize } from '../lib/prefs';
import { isNativeApp } from '../lib/exportFormats';
import { desktopUpdates, getUpdate, lookForUpdate, useNewVersion, useUpdateState } from '../state/updates';
import { DENSITY_LABEL, THEME_LABEL } from '../ui/theme';
import { SHARED_DAILY } from '../state/steward';
import { useRequestsToday } from '../lib/ai/usage';
import { PastTasks } from '../ui/PastTasks';
import { TermsPicker } from '../ui/StewardCard';
import { AccountSettings } from '../ui/Accounts';
import { LetterheadFields } from '../ui/LetterheadFields';
import { unusedPictures } from '../lib/pictures';
import { WordForms } from '../ui/WordForms';
import { WritingSamples } from '../ui/WritingSamples';
import { AutoBackup } from '../ui/AutoBackup';
import { AutoAiSelect, FreshNotesSelect, MatchLibrarySelect } from '../ui/StewardCard';
import { setPrefs, usePrefs } from '../lib/prefs';
import { Badge, Button, Checkbox, Card, EditableText, Field, FileButton, Input, LinkButton, Modal, Page, Select, Tabs, useAction, useUi } from '../ui/kit';

const TABS = [
  { id: 'ai', label: 'Assistant & notes' },
  { id: 'accounts', label: 'Accounts & cloud' },
  { id: 'institution', label: 'Institution' },
  { id: 'grading', label: 'Grading' },
  { id: 'data', label: 'Backup & data' },
  { id: 'look', label: 'Appearance' },
] as const;
type Tab = (typeof TABS)[number]['id'];

export default function SettingsView() {
  const route = useRoute();
  const tab = TABS.find((t) => t.id === route.query.get('tab'))?.id ?? 'ai';
  return (
    <Page title="Settings" subtitle={`Deep Tutor Pro ${APP_VERSION}`}>
      <Tabs<Tab>
        value={tab}
        onChange={(t) => navigate('/settings', { tab: t }, true)}
        tabs={[...TABS]}
      />
      {tab === 'ai' && <Ai />}
      {tab === 'institution' && (
        <div className="space-y-4">
          <Institution />
          <WordForms />
        </div>
      )}
      {tab === 'grading' && <Grading />}
      {tab === 'accounts' && <AccountSettings />}
      {tab === 'data' && <Data />}
      {tab === 'look' && (
        <div className="space-y-5">
          <Appearance />
          <Updates />
        </div>
      )}
    </Page>
  );
}

function Ai() {
  const ws = useWorkspace();
  const { busy, run } = useAction();
  const source = useSyncExternalStore(onKey, keySource, keySource);
  const [key, setKey] = useState('');
  const route = useRoute();
  const requests = useRequestsToday();
  const [past, setPast] = useState(false);
  const { ownDaily } = usePrefs();
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card title="Assistant">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={source === 'none' ? 'bad' : 'good'}>{source === 'own' ? 'Your own key' : source === 'built-in' ? 'Built in' : 'No key'}</Badge>
          {source === 'none' ? (AI_BY_CLOUD ? 'Sign in under “Accounts & cloud” to use the assistant, or add a free key of your own below.' : 'This copy of the app has no built-in key. Add a free one below.') : 'The assistant is ready to use.'}
        </div>
        <p className="mt-3 text-xs text-muted">If today’s allowance runs out or you are offline, long tasks wait and continue by themselves.</p>
        <p className="mt-2 text-xs text-muted"><strong>Where your text goes:</strong> the assistant is Google’s Gemini, an AI service. What you ask, and the documents or photos a task needs, are sent to it, and its answers can be wrong. On free keys Google may use them to improve its products, so leave out students’ names and other personal details.</p>
        <p className="mt-2 text-xs text-muted">Requests sent today from this device: {requests}. Google sets how many are free.</p>
        {source === 'own' && (
          <Field label="Notes, question sets and papers the app may prepare by itself in a day" className="mt-3">
            <Select value={ownDaily} onChange={(e) => setPrefs({ ownDaily: Number(e.target.value) })}>
              {[...new Set([25, 50, 100, 200, ownDaily])].filter(Boolean).sort((a, b) => a - b).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
              <option value={0}>No limit</option>
            </Select>
          </Field>
        )}
        <details className="mt-4 border-t border-line pt-3" open={source !== 'built-in' || route.query.has('key')}>
          <summary className="cursor-pointer text-sm font-medium">Advanced: use your own Google key</summary>
        <form
          className="mt-3 grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              'key',
              async () => {
                await checkKey(key);
                await setOwnKey(key);
                setKey('');
              },
              'Your Google key is in use',
            );
          }}
        >
          {source !== 'own' && (
            <ol className="list-decimal space-y-1 pl-5 text-sm">
              <li>
                Open{' '}
                <a className="text-accent underline underline-offset-2" href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">
                  Google AI Studio
                </a>{' '}
                and sign in with your Google account.
              </li>
              <li>Choose “Create API key” and copy the key. It is free and needs no bank card.</li>
              <li>Paste it here.</li>
            </ol>
          )}
          <Field label={source === 'none' ? 'Google key' : 'Use your own Google key (optional)'} hint="Gives you a daily allowance of your own. Kept on this device only, never in backups.">
            <Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" icon={<KeyRound className="h-4 w-4" />} busy={busy === 'key'} disabled={!key.trim()}>
              Check and use
            </Button>
            {source === 'own' && <Button onClick={() => void run('remove-key', () => setOwnKey(''), 'Your key was removed from this device')}>Remove my key</Button>}
          </div>
        </form>
        </details>
      </Card>
      <Card title="What the app prepares by itself">
        <AutoAiSelect />
        <TermsPicker />
        <Button size="sm" className="mt-3" onClick={() => setPast(true)}>
          Tasks of the last 30 days
        </Button>
        {past && <PastTasks onClose={() => setPast(false)} />}
        <div className="mt-3">
          <Field label="Keep notes up to date" hint="Notes you approved or edited are never changed: you get a proposal.">
            <FreshNotesSelect />
          </Field>
        </div>
        <div className="mt-3">
          <Field label="Documents from the library that suit a task" hint="Every note names the documents it used.">
            <MatchLibrarySelect />
          </Field>
        </div>
        <p className="mt-3 text-xs text-muted">
          It only fills gaps and never changes your own work. Everything stays a draft until you approve it.
          {source === 'built-in' && ` With the built-in key it writes up to ${SHARED_DAILY} notes or question sets a day.`}
        </p>
      </Card>
      <Card title="How you want things written">
        <div className="space-y-3">
          {(
            [
              ['all', 'For everything', 'e.g. We teach in Uganda: use the national clinical guidelines, local drug names and simple English'],
              ['notes', 'For lecture notes', 'e.g. Start with a case, put doses in a table, end with five revision questions'],
              ['papers', 'For exams and coursework', 'e.g. Half of the marks for application; no “all of the above”'],
              ['questions', 'For question bank questions', 'e.g. Four options per multiple-choice question'],
            ] as const
          ).map(([k, label, example]) => (
            <Field key={k} label={label}>
              <EditableText multiline value={ws.settings.guidance[k]} placeholder={example} ariaLabel={`Instructions: ${label}`} onCommit={(v) => setSettings({ guidance: { ...ws.settings.guidance, [k]: v.trim().slice(0, 4000) } })} />
            </Field>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted">The app also follows notes and papers you approved or wrote yourself.</p>
      </Card>
      <WritingSamples />
      <Card title="Lecture notes">
        <Field label="Default detail level">
          <Select value={ws.settings.noteDetail} onChange={(e) => setSettings({ noteDetail: e.target.value as Workspace['settings']['noteDetail'] })}>
            <option value="brief">Brief (≈1,000 words per topic)</option>
            <option value="standard">Standard (≈2,500 words per topic)</option>
            <option value="comprehensive">Comprehensive (≈4,500 words per topic)</option>
          </Select>
        </Field>
        <p className="mt-3 text-xs text-muted">Statements taken from your references carry a tag such as [Source: S1].</p>
      </Card>
    </div>
  );
}

function Appearance() {
  const prefs = usePrefs();
  const s = useWorkspace().settings;
  return (
    <Card title="How the app looks">
      <div className="grid max-w-3xl gap-3 sm:grid-cols-2">
        <Field label="Colours">
          <Select value={s.theme} onChange={(e) => setSettings({ theme: e.target.value as Workspace['settings']['theme'] })}>
            {(['light', 'dark', 'system'] as const).map((t) => (
              <option key={t} value={t}>
                {THEME_LABEL[t]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Spacing" hint="This device only">
          <Select value={prefs.density} onChange={(e) => setPrefs({ density: e.target.value === 'compact' ? 'compact' : 'comfortable' })}>
            {(['comfortable', 'compact'] as const).map((d) => (
              <option key={d} value={d}>
                {DENSITY_LABEL[d]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Text size" hint="This device only. Try it: the page changes at once.">
          <Select value={prefs.textSize} onChange={(e) => setPrefs({ textSize: Number(e.target.value) as TextSize })}>
            {Object.entries(TEXT_SIZES).map(([size, name]) => (
              <option key={size} value={size}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Card>
  );
}

function Updates() {
  const prefs = usePrefs();
  const state = useUpdateState();
  const { busy, run } = useAction();
  const [said, setSaid] = useState('');
  const desktop = !!desktopUpdates();
  return (
    <Card title="New versions">
      <p className="mb-3 text-sm">You have version {APP_VERSION}.</p>
      <Checkbox
        checked={prefs.autoUpdate}
        onChange={(autoUpdate) => {
          setPrefs({ autoUpdate });
          void desktopUpdates()?.(autoUpdate ? 'on' : 'off').catch(() => undefined);
        }}
        label="Update the app by itself"
      />
      <p className="mt-2 text-xs text-muted">
        {desktop
          ? 'A new version is fetched in the background and installed when you close the app.'
          : isNativeApp()
            ? 'A new version is fetched over Wi-Fi and used the next time the app opens. Now and then a version has to be installed by hand; the app says so.'
            : 'A new version is fetched in the background and used the next time you open the app.'}{' '}
        Your work stays as it is.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button icon={<RefreshCw className="h-4 w-4" />} busy={busy === 'look'} onClick={() => void run('look', async () => setSaid(await lookForUpdate(true)))}>
          Look for a new version
        </Button>
        {state.phase === 'offered' && (
          <Button variant="primary" onClick={() => void getUpdate()}>
            Fetch it now
          </Button>
        )}
        {state.phase === 'ready' && (
          <Button variant="primary" busy={busy === 'use'} onClick={() => void run('use', useNewVersion)}>
            Update now
          </Button>
        )}
        <span role="status" className="text-sm text-muted">
          {state.problem || (state.phase === 'fetching' ? `Fetching… ${state.percent}%` : said)}
        </span>
      </div>
    </Card>
  );
}

function Institution() {
  const ws = useWorkspace();
  const s = ws.settings;
  return (
    <Card title="Shown on exported documents">
      <div className="grid max-w-3xl gap-3 sm:grid-cols-2">
        <Field label="Institution name">
          <EditableText value={s.institution} onCommit={(v) => setSettings({ institution: v })} placeholder="e.g. Kampala School of Pharmacy" />
        </Field>
        <Field label="Department">
          <EditableText value={s.department} onCommit={(v) => setSettings({ department: v })} />
        </Field>
        <Field label="Your name">
          <EditableText value={s.tutorName} onCommit={(v) => setSettings({ tutorName: v })} />
        </Field>
        <Field label="Current academic year">
          <EditableText value={s.academicYear} onCommit={(v) => setSettings({ academicYear: v })} />
        </Field>
      </div>
      <LetterheadFields />
    </Card>
  );
}

function Grading() {
  const ws = useWorkspace();
  const change = useGradingChange();
  const own = ws.units.filter((u) => u.grading);
  return (
    <>
      <p className="mb-4 text-sm text-muted">
        Used for every course unit that has no grading of its own{own.length ? ` (${plural(own.length, 'unit has', 'units have')} one)` : ''}. Give a unit its own under “Details” on its page. Approved results keep the grading they were approved with.
      </p>
      <GradingEditor scheme={schemeOfSettings(ws.settings)} onChange={(c) => change((w) => ({ ...w, settings: { ...w.settings, ...c } }))} />
    </>
  );
}

function Data() {
  const ws = useWorkspace();
  const { toast, confirm } = useUi();
  const { busy, run } = useAction();
  const [usage, setUsage] = useState<{ usage: number; quota: number } | null>(null);
  useEffect(() => {
    void storageEstimate().then(setUsage);
  }, [ws]);

  const last = useLastBackup();
  const [incoming, setIncoming] = useState<Workspace | null>(null);
  const [lockedFile, setLockedFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [secret, setSecret] = useState('');
  const [safety, setSafety] = useState('');
  useEffect(() => void safetyCopyDate().then(setSafety), []);
  const { backupDays } = usePrefs();
  const unused = useMemo(() => unusedPictures(ws), [ws]);
  const backup = () =>
    run('backup', async () => {
      const workspace = store.get();
      if (secret && secret.length < 8) throw new Error('Use a password of at least 8 characters.');
      const blob = secret ? await createBackup(workspace, APP_VERSION, secret) : await runTask('backup', { workspace, version: APP_VERSION }, () => createBackup(workspace, APP_VERSION));
      const res = await saveBlob(blob, `deep-tutor-pro-backup-${new Date().toISOString().slice(0, 10)}.json`);
      if (res.saved) await backupSaved();
      if (res.saved) toast(`Backup saved as ${res.name}`);
    });

  const open = (file: File, pass = '') =>
    run('restore', async () => {
      try {
        const raw = pass ? await readBackup(file, pass) : await runTask('readBackup', { file }, () => readBackup(file));
        setIncoming(normalizeWorkspace(raw));
        setLockedFile(null);
      } catch (err) {
        if (!pass && (err as Error).message === NEEDS_PASSWORD) return setLockedFile(file);
        throw err;
      }
    });
  const restore = (how: 'combine' | 'replace') =>
    run('restore', async () => {
      const from = incoming!;
      await keepSafetyCopy(store.get());
      await replaceWorkspace(how === 'replace' ? from : mergeWorkspaces(store.get(), from));
      setIncoming(null);
      setSafety(await safetyCopyDate());
      if (store.saveError()) throw new Error(store.saveError());
      toast(how === 'replace' ? 'Backup restored' : 'Backup combined with this device');
    });
  const takeBack = () =>
    run('restore', async () => {
      if (!(await confirm('Go back to before the restore?', { danger: true, ok: 'Go back', detail: 'This device returns to exactly what it held then. Work done since is lost.' }))) return;
      const kept = await readSafetyCopy();
      if (!kept) return;
      await replaceWorkspace(kept.workspace);
      if (store.saveError()) throw new Error(store.saveError());
      await dropSafetyCopy();
      setSafety('');
      toast('Everything is as it was before the restore');
    });

  const counts = [
    ['Programmes', ws.programmes.length],
    ['Course units', ws.units.length],
    ['Lecture notes', ws.notes.length],
    ['Library documents', ws.references.length],
    ['Assessments', ws.papers.length],
    ['Bank questions', ws.bank.length],
    ['Students', ws.students.length],
    ['Marks', ws.marks.filter((m) => m.score !== null).length],
  ] as const;

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card title="Backup file">
        <p className="mb-3 text-sm text-muted">A complete copy of your workspace in one file (with a checksum). Students and marks are never in the cloud, so save one regularly, keep it somewhere else, and use it to move to another PC or phone: restore it there, and either replace or combine.</p>
        <div className="flex flex-wrap gap-2">
          <Button icon={<Download className="h-4 w-4" />} busy={busy === 'backup'} onClick={() => void backup()}>
            Save backup
          </Button>
          <FileButton accept=".json,application/json" icon={<Upload className="h-4 w-4" />} onFiles={(f) => void open(f[0])} disabled={busy === 'restore'}>
            Restore from file
          </FileButton>
        </div>
        <div className="mt-3">
          <Field label="Password (optional)" hint="The file holds students and marks that anyone who gets it can read, unless it has a password. Without the password it cannot be opened, not even by us.">
            <Input type="password" autoComplete="new-password" value={secret} onChange={(e) => setSecret(e.target.value)} />
          </Field>
        </div>
        {safety && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-panel2 p-3 text-sm">
            <span className="min-w-0 flex-1">A copy from before the restore on {formatDate(safety)} is kept.</span>
            <Button size="sm" disabled={busy === 'restore'} onClick={() => void takeBack()}>
              Undo the restore
            </Button>
          </div>
        )}
        {lockedFile && (
          <Modal
            open
            onClose={() => setLockedFile(null)}
            title="This backup has a password"
            footer={
              <>
                <Button onClick={() => setLockedFile(null)}>Cancel</Button>
                <Button variant="primary" disabled={!password} busy={busy === 'restore'} onClick={() => void open(lockedFile, password)}>
                  Open
                </Button>
              </>
            }
          >
            <Field label="Password">
              <Input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          </Modal>
        )}
        {incoming && (
          <Modal
            open
            onClose={() => setIncoming(null)}
            title="How should the backup be restored?"
            footer={
              <>
                <Button onClick={() => setIncoming(null)}>Cancel</Button>
                <Button variant="danger" disabled={busy === 'restore'} onClick={() => void restore('replace')}>
                  Replace everything
                </Button>
                <Button variant="primary" busy={busy === 'restore'} onClick={() => void restore('combine')}>
                  Combine
                </Button>
              </>
            }
          >
            <div className="space-y-3 text-sm">
              <p>
                The backup holds {plural(incoming.units.length, 'unit')}, {plural(incoming.notes.length, 'note')}, {plural(incoming.papers.length, 'paper')}, {plural(incoming.students.length, 'student')} and {plural(incoming.marks.length, 'mark')}. This device has {plural(ws.units.length, 'unit')}, {plural(ws.notes.length, 'note')}, {plural(ws.papers.length, 'paper')}, {plural(ws.students.length, 'student')} and {plural(ws.marks.length, 'mark')}.
              </p>
              <p>
                <strong>Combine</strong> adds what is missing here and keeps the newest version of everything else.
              </p>
              <p>
                <strong>Replace everything</strong> makes this device match the backup.{cloudSession() ? ' Your cloud copy is combined with the result either way, so work that is only there comes back.' : ''}
              </p>
              <p className="text-muted">Either way, a copy of what is here now is kept, so you can undo it.</p>
            </div>
          </Modal>
        )}
        <p className="mt-3 text-sm text-muted">{last?.at ? `Last backup on ${formatDate(last.at)}.` : 'No backup has been saved from this device yet.'}</p>
        <div className="mt-3">
          <Field label="Remind me to save a backup">
            <Select value={backupDays} onChange={(e) => setPrefs({ backupDays: Number(e.target.value) as 0 | 7 | 30 })}>
              <option value={7}>Every week, when something changed</option>
              <option value={30}>Every month, when something changed</option>
              <option value={0}>Never</option>
            </Select>
          </Field>
        </div>
      </Card>
      <AutoBackup />
      <Card title="Recycle bin" actions={<LinkButton size="sm" to="/bin">Open</LinkButton>}>
        <p className="text-sm text-muted">{ws.trash.length ? `${plural(ws.trash.length, 'deletion')} can be put back.` : 'Nothing was deleted lately.'} What you delete stays there for 30 days.</p>
      </Card>
      <Card title="On this device" className="lg:col-span-2">
        <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
          {counts.map(([label, n]) => (
            <div key={label} className="rounded-lg bg-panel2 p-2">
              <div className="text-lg font-bold">{n}</div>
              <div className="text-xs text-muted">{label}</div>
            </div>
          ))}
        </div>
        {!!unused.length && (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
            <span>{plural(unused.length, 'picture is', 'pictures are')} not shown in any note or question ({formatBytes(unused.reduce((n, p) => n + p.data.length * 0.75, 0))}).</span>
            <Button
              size="sm"
              onClick={async () => {
                if (!(await confirm('Remove unused pictures?', { ok: 'Remove', detail: 'They cannot be put back. Pictures in the recycle bin or in earlier versions of a note are kept.' }))) return;
                const now = unusedPictures(store.get());
                remove('pictures', now.map((p) => p.id));
                toast(`${plural(now.length, 'picture')} removed`);
              }}
            >
              Remove them
            </Button>
          </div>
        )}
        {usage && (
          <p className="mt-3 text-xs text-muted">
            Storage used: {formatBytes(usage.usage)} of {formatBytes(usage.quota)} available to the app.
          </p>
        )}
      </Card>
    </div>
  );
}
