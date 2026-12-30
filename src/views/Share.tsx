import { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, Download, RefreshCw, Share2, Upload } from 'lucide-react';
import { cloudAvailable, listShared, type SharedInfo } from '../lib/cloud';
import { saveBlob } from '../lib/exporters';
import { scopeLabel, unitsIn, type Scope } from '../lib/scope';
import { courseFile, courseOf, readCode, readCourseFile, showCode, type SharedCourse } from '../lib/share';
import { formatDate, plural } from '../state/helpers';
import { acceptCode, leaveCourse, openCode, publish, receive, stopSharing, updateCourses, useSharing, type Subscription } from '../state/sharing';
import { takeReview, useReviews, useScriptsToMark } from '../state/reviews';
import { navigate, useRoute } from '../state/router';
import { useWorkspace } from '../state/store';
import { CheckPaper } from './CheckPaper';
import { MarkForColleague } from './MarkForColleague';
import { useCloudSession } from '../ui/Cloud';
import { Handout } from '../ui/Handout';
import { ScopeFilter } from '../ui/ScopeFilter';
import { A, Button, Card, Checkbox, Field, FileButton, Input, Modal, Page, useAction, useUi } from '../ui/kit';

const outcome = (r: { added: number; updated: number; kept: number }) =>
  [`${plural(r.added, 'item')} added`, r.updated ? `${r.updated} brought up to date` : '', r.kept ? `${r.kept} of yours left as they are` : ''].filter(Boolean).join(', ');

/** Give courses to colleagues, and receive theirs. */
export default function ShareView() {
  const { parts } = useRoute();
  const session = useCloudSession();
  if (parts[1] === 'check' && parts[2]) return <CheckPaper key={parts[2]} id={parts[2]} />;
  if (parts[1] === 'second' && parts[2]) return <MarkForColleague key={parts[2]} id={parts[2]} />;
  return (
    <Page title="Share" subtitle="Give course units to other tutors and use theirs, or give notes and practice questions to students.">
      <div className="grid gap-5 lg:grid-cols-2">
        <Give signedIn={!!session} />
        <Receive signedIn={!!session} />
        {session && <Mine key={session.userId} />}
        <ToCheck />
        <Handout />
      </div>
    </Page>
  );
}

/** Papers colleagues sent for a check, and their replies about this tutor's papers. */
function ToCheck() {
  const list = useReviews();
  const scripts = useScriptsToMark();
  const { run } = useAction();
  const { toast } = useUi();
  return (
    <Card title="Papers to check">
      <p className="mb-3 text-sm text-muted">Check an exam for a colleague and comment on its questions, or open the reply about one of yours. To have your own paper checked, open it and choose “File to check”.</p>
      <FileButton
        accept=".json,application/json"
        icon={<Upload className="h-4 w-4" />}
        onFiles={(f) =>
          void run('review', async () => {
            const got = await takeReview(f[0]);
            toast(got.message);
            navigate(got.path);
          })
        }
      >
        Open a file from a colleague
      </FileButton>
      {scripts.length > 0 && (
        <ul className="mt-4 space-y-2 border-t border-line pt-4">
          {scripts.map((r) => (
            <li key={r.id} className="text-sm">
              <A to={`/share/second/${r.id}`}>{r.paper.title}</A>
              <span className="block text-xs text-muted">{[r.from && `from ${r.from}`, `${plural(r.scripts.length, 'script')} to mark`].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
        </ul>
      )}
      {list.length > 0 && (
        <ul className="mt-4 space-y-2 border-t border-line pt-4">
          {list.map((r) => (
            <li key={r.id} className="text-sm">
              <A to={`/share/check/${r.id}`}>{r.paper.title}</A>
              <span className="block text-xs text-muted">{[r.from && `from ${r.from}`, plural(Object.values(r.comments).filter((c) => c.trim()).length, 'comment')].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function CloudHint() {
  return cloudAvailable() ? (
    <p className="text-xs text-muted">
      To share with a code, <A to="/settings" query={{ tab: 'accounts' }}>sign in to the cloud</A>. A file works without it.
    </p>
  ) : (
    <p className="text-xs text-muted">Sharing with a code needs the cloud, which is not connected in this copy of the app. A file works without it.</p>
  );
}

function Give({ signedIn }: { signedIn: boolean }) {
  const ws = useWorkspace();
  const { busy, run } = useAction();
  const { toast } = useUi();
  const [scope, setScope] = useState<Scope>({});
  const [papers, setPapers] = useState(false);
  const [code, setCode] = useState('');
  const title = scopeLabel(ws, scope) === 'all courses' ? 'All courses' : scopeLabel(ws, scope);
  const course = useMemo(() => courseOf(ws, scope, { title, papers }), [ws, scope, title, papers]);
  const { items, left } = course;
  const none = !unitsIn(ws, scope).length || !items.units.length;
  return (
    <Card title="Give a course">
      <div className="grid gap-2 sm:grid-cols-2">
        <ScopeFilter value={scope} onChange={(s) => (setScope(s), setCode(''))} />
      </div>
      <div className="mt-3">
        <Checkbox checked={papers} onChange={setPapers} label="Include tests and exams, with their marking schemes" />
      </div>
      <p className="mt-3 text-sm">
        {plural(items.units.length, 'unit')}, {plural(items.notes.length, 'note')}, {plural(items.bank.length, 'question')}
        {papers && `, ${plural(items.papers.length, 'paper')}`}
      </p>
      <p className="mt-1 text-xs text-muted">
        Students, marks, classes and conversations are never included. Of library documents only the titles go along.
        {left > 0 && ` ${plural(left, 'item')} left out because a student is named in ${left === 1 ? 'it' : 'them'}.`}
      </p>
      <div className="my-4 flex flex-wrap gap-2">
        {signedIn && (
          <Button variant="primary" icon={<Share2 className="h-4 w-4" />} disabled={none} busy={busy === 'code'} onClick={() => void run('code', async () => (setCode((await publish(scope, { title, papers })).code), window.dispatchEvent(new Event('dtp-shared'))))}>
            Get a code
          </Button>
        )}
        <Button
          icon={<Download className="h-4 w-4" />}
          disabled={none}
          busy={busy === 'file'}
          onClick={() =>
            void run('file', async () => {
              const res = await saveBlob(await courseFile(course), `course-${title.replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 60)}.json`);
              if (res.saved) toast(`Saved as ${res.name}. Send this file to your colleague.`);
            })
          }
        >
          Save as a file
        </Button>
      </div>
      {code ? <CodeLine code={code} /> : !signedIn && <CloudHint />}
    </Card>
  );
}

function CodeLine({ code }: { code: string }) {
  const { toast } = useUi();
  return (
    <div role="status" className="rounded-lg bg-panel2 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span data-testid="share-code" className="select-all font-mono text-lg tracking-wider">
          {showCode(code)}
        </span>
        <Button size="sm" icon={<Copy className="h-3.5 w-3.5" />} onClick={() => void navigator.clipboard.writeText(showCode(code)).then(() => toast('Code copied'), () => toast('Select the code and copy it yourself.', 'info'))}>
          Copy
        </Button>
      </div>
      <p className="mt-1 text-xs text-muted">Anyone who has this code and a cloud account of this app can open the course. Give it only to colleagues.</p>
    </div>
  );
}

function Receive({ signedIn }: { signedIn: boolean }) {
  const { courses } = useSharing();
  const { busy, run } = useAction();
  const { toast } = useUi();
  const [text, setText] = useState('');
  const [offer, setOffer] = useState<{ course: SharedCourse; sub?: Subscription } | null>(null);
  const take = () =>
    run('take', async () => {
      const r = offer!.sub ? await acceptCode(offer!.course, offer!.sub) : await receive(offer!.course, true);
      setOffer(null);
      setText('');
      toast(outcome(r));
    });
  const items = offer?.course.items;
  return (
    <Card title="Receive a course">
      {signedIn && (
        <form
          className="mb-4 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run('open', async () => {
              const code = readCode(text);
              if (!code) throw new Error('A code has 12 letters and digits, such as ABCD-EFGH-2345.');
              setOffer(await openCode(code));
            });
          }}
        >
          <Field label="Code from your colleague" className="min-w-0 flex-1">
            <Input value={text} autoComplete="off" autoCapitalize="characters" placeholder="ABCD-EFGH-2345" onChange={(e) => setText(e.target.value)} />
          </Field>
          <Button type="submit" variant="primary" busy={busy === 'open'} disabled={!text.trim()}>
            Look at it
          </Button>
        </form>
      )}
      <FileButton accept=".json,application/json" icon={<Upload className="h-4 w-4" />} onFiles={(f) => void run('file', async () => setOffer({ course: await readCourseFile(f[0]) }))}>
        Open a course file
      </FileButton>
      {!signedIn && (
        <div className="mt-3">
          <CloudHint />
        </div>
      )}
      {courses.length > 0 && (
        <div className="mt-4 border-t border-line pt-4">
          <ul className="space-y-2">
            {courses.map((c) => (
              <li key={c.code} className="flex items-center justify-between gap-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-medium">{c.title}</span>
                  {c.from && <span className="text-xs text-muted">from {c.from}</span>}
                </span>
                <Button size="sm" variant="ghost" onClick={() => void leaveCourse(c.code)}>
                  Stop updates
                </Button>
              </li>
            ))}
          </ul>
          {signedIn && (
            <Button
              className="mt-3"
              icon={<RefreshCw className="h-4 w-4" />}
              busy={busy === 'update'}
              onClick={() =>
                void run('update', async () => {
                  const r = await updateCourses();
                  toast(r.ended.length ? `No longer shared: ${r.ended.join(', ')}. What you have stays.` : r.added + r.updated + r.kept ? outcome(r) : 'Nothing new');
                })
              }
            >
              Fetch updates
            </Button>
          )}
        </div>
      )}
      <Modal
        open={!!offer}
        onClose={() => setOffer(null)}
        title="Add this course?"
        footer={
          <>
            <Button onClick={() => setOffer(null)}>Cancel</Button>
            <Button variant="primary" busy={busy === 'take'} onClick={() => void take()}>
              Add to my courses
            </Button>
          </>
        }
      >
        {items && (
          <div className="space-y-3 text-sm">
            <p>
              <span className="font-semibold">{offer.course.title}</span>
              {offer.course.from && ` from ${offer.course.from}`}
            </p>
            <p>
              {plural(items.units.length, 'unit')}, {plural(items.notes.length, 'note')}, {plural(items.bank.length, 'question')}, {plural(items.papers.length, 'paper')}
            </p>
            <p className="text-muted">Everything arrives as a draft for you to check, also what your colleague has approved. What you have changed or approved yourself is never written over.</p>
          </div>
        )}
      </Modal>
    </Card>
  );
}

/** What this tutor shares now. */
function Mine() {
  const { mine } = useSharing();
  const { busy, run } = useAction();
  const { confirm, toast } = useUi();
  const [list, setList] = useState<SharedInfo[]>([]);
  const load = useCallback(() => void run('list', async () => setList(await listShared())), [run]);
  useEffect(() => {
    load();
    window.addEventListener('dtp-shared', load);
    return () => window.removeEventListener('dtp-shared', load);
  }, [load]);
  if (!list.length) return null;
  return (
    <Card title="Courses you share" className="lg:col-span-2">
      <ul className="divide-y divide-line">
        {list.map((s) => (
          <li key={s.code} className="flex flex-wrap items-center gap-2 py-3 first:pt-0 last:pb-0">
            <span className="min-w-0 flex-1 basis-52">
              <span className="block truncate text-sm font-medium">{s.title}</span>
              <span className="text-xs text-muted">
                <span className="font-mono">{showCode(s.code)}</span> · {formatDate(s.updated_at)}
              </span>
            </span>
            {mine[s.code] && (
              <Button
                size="sm"
                busy={busy === `up-${s.code}`}
                onClick={() =>
                  void run(`up-${s.code}`, async () => {
                    await publish(mine[s.code].scope, { title: s.title, papers: mine[s.code].papers }, s.code);
                    toast('Your colleagues can fetch the new version');
                    load();
                  })
                }
              >
                Share my latest version
              </Button>
            )}
            <Button
              size="sm"
              variant="danger"
              busy={busy === `stop-${s.code}`}
              onClick={async () => {
                if (!(await confirm(`Stop sharing ${s.title}?`, { danger: true, ok: 'Stop sharing', detail: 'The code stops working. Colleagues who have the course keep their copy.' }))) return;
                void run(`stop-${s.code}`, async () => {
                  await stopSharing(s);
                  load();
                });
              }}
            >
              Stop sharing
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
