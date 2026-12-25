import { useEffect, useState, useSyncExternalStore } from 'react';
import { CloudDownload, Download, KeyRound, Plus, Trash2, Upload } from 'lucide-react';
import type { GradeBand, GradeComponent, Workspace } from '../lib/model';
import { checkKey } from '../lib/ai/gemini';
import { keySource, onKey, setOwnKey } from '../lib/ai/key';
import { fetchOldCopy, forgetOldAccount, OLD_SERVER, oldAccount, onOldAccount } from '../lib/oldCloud';
import { saveBlob } from '../lib/exporters';
import { storageEstimate } from '../lib/db';
import { mergeWorkspaces } from '../lib/merge';
import { createBackup, readBackup } from '../lib/backup';
import { runTask } from '../lib/engine/client';
import { DEFAULT_BANDS, DEFAULT_COMPONENTS, isEmptyWorkspace, normalizeWorkspace, uid } from '../lib/workspace';
import { navigate, useRoute } from '../state/router';
import { replaceWorkspace, setSettings, store, useWorkspace } from '../state/store';
import { formatBytes } from '../state/library';
import { APP_VERSION } from '../lib/version';
import { DENSITY_LABEL, THEME_LABEL } from '../ui/theme';
import { SHARED_DAILY } from '../state/steward';
import { AccountSettings } from '../ui/Accounts';
import { AutoAiSelect, FreshNotesSelect, MatchLibrarySelect } from '../ui/StewardCard';
import { setPrefs, usePrefs } from '../lib/prefs';
import { fromScaled, toScaled, validateBands, validateComponents, type GradingIssue } from '../lib/grading';
import { Badge, Button, Card, EditableText, Field, FileButton, Input, Page, Select, Tabs, useAction, useUi } from '../ui/kit';

const TABS = [
  { id: 'ai', label: 'AI & notes' },
  { id: 'institution', label: 'Institution' },
  { id: 'grading', label: 'Grading' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'data', label: 'Backup & data' },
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
      {tab === 'institution' && <Institution />}
      {tab === 'grading' && <Grading />}
      {tab === 'accounts' && <AccountSettings />}
      {tab === 'data' && <Data />}
    </Page>
  );
}

function Ai() {
  const ws = useWorkspace();
  const { busy, run } = useAction();
  const source = useSyncExternalStore(onKey, keySource, keySource);
  const [key, setKey] = useState('');
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card title="Google Gemini">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={source === 'none' ? 'bad' : 'good'}>{source === 'own' ? 'Your own key' : source === 'built-in' ? 'Built in' : 'No key'}</Badge>
          {source === 'none' ? 'This copy of the app has no built-in key. Add a free one below.' : 'All AI features are ready to use.'}
        </div>
        <p className="mt-3 text-xs text-muted">
          The best available Gemini model is chosen for each task, and the next one takes over when its free requests are used up. Offline, long AI tasks wait and continue by themselves, and Deep Solve shows matching passages from your library.
        </p>
        <p className="mt-2 text-xs text-muted">What you ask, and the documents or photos an AI task needs, are sent to Google. On free keys Google may use them to improve its products, so leave out students’ names and other personal details.</p>
        <form
          className="mt-4 grid gap-2 border-t border-line pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              'key',
              async () => {
                await checkKey(key);
                await setOwnKey(key);
                setKey('');
              },
              'Your Gemini key is in use',
            );
          }}
        >
          <Field label={source === 'none' ? 'Gemini key' : 'Use your own Gemini key (optional)'} hint="Gives you a daily allowance of your own. Kept on this device only, never in backups.">
            <Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" icon={<KeyRound className="h-4 w-4" />} busy={busy === 'key'} disabled={!key.trim()}>
              Check and use
            </Button>
            {source === 'own' && <Button onClick={() => void run('remove-key', () => setOwnKey(''), 'Your key was removed from this device')}>Remove my key</Button>}
            <a className="text-sm text-accent underline underline-offset-2" href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">
              Get a free key
            </a>
          </div>
        </form>
      </Card>
      <Card title="AI by itself">
        <AutoAiSelect />
        <div className="mt-3">
          <Field label="Keep notes up to date" hint="Drafts are updated directly. For notes you approved or edited, an update is proposed and you decide.">
            <FreshNotesSelect />
          </Field>
        </div>
        <div className="mt-3">
          <Field label="Documents from the library that suit a task" hint="For each topic the library is searched, also for documents that are not linked to the unit. Every note names the documents it used.">
            <MatchLibrarySelect />
          </Field>
        </div>
        <p className="mt-3 text-xs text-muted">
          AI completes the outlines of programmes made from a curriculum, and then drafts notes and questions for every topic of theirs and of every unit that has reference documents. It only fills gaps, and never changes your own work. Tests and exams are written by themselves only if you choose “Everything” above. All of it is a draft: approving stays with you.
          {source === 'built-in' && ` With the built-in key it writes up to ${SHARED_DAILY} notes or question sets a day.`}
        </p>
      </Card>
      <Card title="Your instructions to the AI">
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
        <p className="mt-3 text-xs text-muted">The AI follows these in every task. It also learns from the notes and papers you approved or wrote yourself, and from past papers in the library.</p>
      </Card>
      <Card title="Lecture notes">
        <Field label="Default detail level">
          <Select value={ws.settings.noteDetail} onChange={(e) => setSettings({ noteDetail: e.target.value as Workspace['settings']['noteDetail'] })}>
            <option value="brief">Brief (≈1,000 words per topic)</option>
            <option value="standard">Standard (≈2,500 words per topic)</option>
            <option value="comprehensive">Comprehensive (≈4,500 words per topic)</option>
          </Select>
        </Field>
        <p className="mt-3 text-xs text-muted">AI drafts are always marked as drafts until you approve them. Statements taken from your references are tagged [Source: S#].</p>
      </Card>
    </div>
  );
}

function Institution() {
  const prefs = usePrefs();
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
        <Field label="Appearance">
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
      </div>
    </Card>
  );
}

function Issues({ list }: { list: GradingIssue[] }) {
  if (!list.length) return null;
  return (
    <ul className="mb-3 space-y-1 text-xs">
      {list.map((i) => (
        <li key={i.message} className={i.level === 'error' ? 'text-bad' : 'text-warn'}>
          {i.message}
        </li>
      ))}
    </ul>
  );
}

function Grading() {
  const ws = useWorkspace();
  const { components, bands, passMark } = ws.settings;
  const total = fromScaled(components.reduce((s, c) => s + toScaled(c.weight), 0));
  const setC = (i: number, c: Partial<GradeComponent>) => setSettings({ components: components.map((x, j) => (j === i ? { ...x, ...c } : x)) });
  const setB = (i: number, b: Partial<GradeBand>) => setSettings({ bands: bands.map((x, j) => (j === i ? { ...x, ...b } : x)).sort((a, b2) => b2.min - a.min) });
  const n = (v: string) => Math.max(0, Number(v) || 0);
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card
        title={
          <>
            Assessment components — weights total <span className={total === 100 ? 'text-good' : 'text-warn'}>{total}%</span>
          </>
        }
        actions={
          <>
            <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setSettings({ components: [...components, { id: uid('c-'), name: 'New component', kind: 'coursework', weight: 0, maxScore: 100 }] })}>
              Add
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSettings({ components: DEFAULT_COMPONENTS.map((c) => ({ ...c })) })}>
              Reset
            </Button>
          </>
        }
      >
        <Issues list={validateComponents(components)} />
        <p className="mb-3 text-xs text-muted">Each component is entered out of its own maximum and counts for its weight in the final mark (e.g. two CATs 30%, assignment 10%, exam 60%). Removing a component hides its marks but keeps them.</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <thead className="text-left text-xs text-muted">
              <tr>
                <th className="p-1">Name</th>
                <th className="p-1">Kind</th>
                <th className="p-1">Out of</th>
                <th className="p-1">Weight %</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {components.map((c, i) => (
                <tr key={c.id} className="border-t border-line">
                  <td className="p-1">
                    <EditableText value={c.name} ariaLabel="Component name" onCommit={(v) => v.trim() && setC(i, { name: v.trim() })} />
                  </td>
                  <td className="p-1">
                    <Select aria-label="Kind" value={c.kind} onChange={(e) => setC(i, { kind: e.target.value as GradeComponent['kind'] })}>
                      <option value="coursework">Coursework / CAT</option>
                      <option value="assignment">Assignment</option>
                      <option value="practical">Practical</option>
                      <option value="exam">Exam</option>
                      <option value="other">Other</option>
                    </Select>
                  </td>
                  <td className="w-24 p-1">
                    <EditableText type="number" ariaLabel="Maximum score" value={String(c.maxScore)} onCommit={(v) => setC(i, { maxScore: Math.max(1, n(v)) })} />
                  </td>
                  <td className="w-24 p-1">
                    <EditableText type="number" ariaLabel="Weight" value={String(c.weight)} onCommit={(v) => setC(i, { weight: n(v) })} />
                  </td>
                  <td className="p-1">
                    <Button size="sm" variant="ghost" aria-label="Remove component" icon={<Trash2 className="h-3.5 w-3.5" />} disabled={components.length < 2} onClick={() => setSettings({ components: components.filter((_, j) => j !== i) })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card
        title="Grade bands"
        actions={
          <>
            <Button size="sm" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setSettings({ bands: [...bands, { min: 0, grade: '?', points: 0, remark: '' }].sort((a, b) => b.min - a.min) })}>
              Add
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSettings({ bands: DEFAULT_BANDS.map((b) => ({ ...b })) })}>
              Reset
            </Button>
          </>
        }
      >
        <Issues list={validateBands(bands, passMark)} />
        <div className="mb-3 max-w-[200px]">
          <Field label="Pass mark (%)">
            <EditableText type="number" value={String(passMark)} onCommit={(v) => setSettings({ passMark: Math.min(100, n(v)) })} />
          </Field>
        </div>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr>
              <th className="p-1">From %</th>
              <th className="p-1">Grade</th>
              <th className="p-1">Points</th>
              <th className="p-1">Remark</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {bands.map((b, i) => (
              <tr key={`${b.grade}-${i}`} className="border-t border-line">
                <td className="w-20 p-1">
                  <EditableText type="number" ariaLabel="Lower bound" value={String(b.min)} onCommit={(v) => setB(i, { min: Math.min(100, n(v)) })} />
                </td>
                <td className="w-20 p-1">
                  <EditableText ariaLabel="Grade" value={b.grade} onCommit={(v) => setB(i, { grade: v })} />
                </td>
                <td className="w-20 p-1">
                  <EditableText type="number" ariaLabel="Grade points" value={String(b.points)} onCommit={(v) => setB(i, { points: Number(v) || 0 })} />
                </td>
                <td className="p-1">
                  <EditableText ariaLabel="Remark" value={b.remark} onCommit={(v) => setB(i, { remark: v })} />
                </td>
                <td className="p-1">
                  <Button size="sm" variant="ghost" aria-label="Remove band" icon={<Trash2 className="h-3.5 w-3.5" />} disabled={bands.length < 2} onClick={() => setSettings({ bands: bands.filter((_, j) => j !== i) })} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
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

  const backup = () =>
    run('backup', async () => {
      const workspace = store.get();
      const blob = await runTask('backup', { workspace, version: APP_VERSION }, () => createBackup(workspace, APP_VERSION));
      const res = await saveBlob(blob, `deep-tutor-pro-backup-${new Date().toISOString().slice(0, 10)}.json`);
      if (res.saved) toast(`Backup saved as ${res.name}`);
    });

  const restore = (file: File) =>
    run('restore', async () => {
      const incoming = normalizeWorkspace(await runTask('readBackup', { file }, () => readBackup(file)));
      const replace = await confirm('How should the backup be restored?', {
        ok: 'Replace everything',
        detail: `The backup holds ${incoming.units.length} units, ${incoming.notes.length} notes, ${incoming.papers.length} papers and ${incoming.students.length} students. “Replace everything” makes this device match the backup. Cancel to combine it with what is here instead (nothing is lost).`,
      });
      await replaceWorkspace(replace ? incoming : mergeWorkspaces(store.get(), incoming));
      toast(replace ? 'Backup restored' : 'Backup combined with this device');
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
        <p className="mb-3 text-sm text-muted">A complete copy of your workspace in one file (with a checksum). Your work is only on this device, so save one regularly, keep it somewhere else, and use it to move to another PC or phone: restore it there, and either replace or combine.</p>
        <div className="flex flex-wrap gap-2">
          <Button icon={<Download className="h-4 w-4" />} busy={busy === 'backup'} onClick={() => void backup()}>
            Save backup
          </Button>
          <FileButton accept=".json,application/json" icon={<Upload className="h-4 w-4" />} onFiles={(f) => void restore(f[0])} disabled={busy === 'restore'}>
            Restore from file
          </FileButton>
        </div>
      </Card>
      <OldCopy />
      <Card title="On this device" className="lg:col-span-2">
        <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
          {counts.map(([label, n]) => (
            <div key={label} className="rounded-lg bg-panel2 p-2">
              <div className="text-lg font-bold">{n}</div>
              <div className="text-xs text-muted">{label}</div>
            </div>
          ))}
        </div>
        {usage && (
          <p className="mt-3 text-xs text-muted">
            Storage used: {formatBytes(usage.usage)} of {formatBytes(usage.quota)} available to the app.
          </p>
        )}
      </Card>
    </div>
  );
}

/** Accounts existed up to version 2.3; their cloud copy can still be fetched. */
function OldCopy() {
  const account = useSyncExternalStore(onOldAccount, oldAccount, oldAccount);
  const { busy, run } = useAction();
  const [server, setServer] = useState(account?.server ?? OLD_SERVER);
  const [username, setUsername] = useState(account?.username ?? '');
  const [password, setPassword] = useState('');
  const [result, setResult] = useState('');
  return (
    <Card title="Copy from your old account">
      <p className="mb-3 text-sm text-muted">Accounts and cloud sync were removed in version 3. If you used one, bring its cloud copy to this device: it is combined with what is here, and nothing is deleted in either place.</p>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setResult('');
          void run('old', async () => {
            const copy = await fetchOldCopy(server, username, password);
            if (copy) {
              const here = store.get();
              await replaceWorkspace(isEmptyWorkspace(here) ? copy : mergeWorkspaces(here, copy));
            }
            setPassword('');
            await forgetOldAccount();
            setResult(copy ? `Done: ${copy.units.length} units, ${copy.notes.length} notes, ${copy.papers.length} papers and ${copy.students.length} students were combined with this device.` : 'The old account holds no saved copy.');
          });
        }}
      >
        <Field label="Username">
          <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
        </Field>
        <Field label="Password" hint={account ? 'Leave empty to use the sign-in this device still has.' : undefined}>
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </Field>
        <Field label="Server address">
          <Input value={server} onChange={(e) => setServer(e.target.value)} inputMode="url" />
        </Field>
        <Button type="submit" icon={<CloudDownload className="h-4 w-4" />} busy={busy === 'old'} disabled={!account && (!username.trim() || !password)}>
          Bring over the copy
        </Button>
        {result && (
          <p role="status" className="text-sm text-good">
            {result}
          </p>
        )}
      </form>
    </Card>
  );
}
