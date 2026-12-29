import { useMemo } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { fileName, saveBlob } from '../lib/exporters';
import { fmt, KIND_LABEL, numbered, paperMarks } from '../lib/papers';
import { replyFile } from '../lib/review';
import { formatDate } from '../state/helpers';
import { dropReview, setReview, useReviews } from '../state/reviews';
import { navigate } from '../state/router';
import { Markdown } from '../ui/Markdown';
import { ExtraPictures } from '../ui/pictureContext';
import { Button, Card, Empty, Field, Input, Page, Select, Textarea, useAction, useUi } from '../ui/kit';

/** A colleague's paper: read it, comment on its questions, send the comments back. */
export function CheckPaper({ id }: { id: string }) {
  const r = useReviews().find((x) => x.id === id);
  const { toast, confirm } = useUi();
  const { busy, run } = useAction();
  const questions = useMemo(() => (r ? numbered(r.paper) : []), [r]);
  if (!r)
    return (
      <Page title="Paper to check" back={{ to: '/share', label: 'Share' }}>
        <Empty title="This paper is not on this device." />
      </Page>
    );
  const p = r.paper;
  return (
    <ExtraPictures value={r.pictures}>
      <Page
        back={{ to: '/share', label: 'Share' }}
        title={p.title}
        subtitle={[r.from && `From ${r.from}`, r.unit, KIND_LABEL[p.kind], p.duration, `${fmt(paperMarks(p))} marks`].filter(Boolean).join(' · ')}
        actions={
          <Button
            icon={<Trash2 className="h-4 w-4" />}
            onClick={async () => {
              if (!(await confirm('Remove this paper?', { danger: true, ok: 'Remove', detail: 'Your comments on it are removed as well.' }))) return;
              await dropReview(r.id);
              navigate('/share');
            }}
          >
            Remove
          </Button>
        }
      >
        <p className="mb-4 rounded-lg bg-panel2 p-3 text-sm">This is your colleague’s paper, with its answers. Keep it to yourself. You can comment on it, but not change it.</p>
        {p.instructions && <Card className="mb-4" title="Instructions to candidates"><Markdown source={p.instructions} /></Card>}
        <div className="space-y-4">
          {questions.map(({ question: q, number, section }, i) => (
            <Card key={q.id} title={section !== questions[i - 1]?.section ? section.title : undefined}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 text-sm">
                  <strong>{number}. </strong>
                  <Markdown source={q.prompt} />
                </div>
                <span className="whitespace-nowrap text-xs text-muted">{fmt(q.marks)} mk</span>
              </div>
              {q.options.length > 0 && (
                <ol className="mt-2 space-y-1 text-sm">
                  {q.options.map((o, k) => (
                    <li key={k} className={k === q.answerIndex ? 'font-semibold text-good' : ''}>
                      {String.fromCharCode(65 + k)}. {o}
                      {k === q.answerIndex && ' (correct)'}
                    </li>
                  ))}
                </ol>
              )}
              {(q.answer || q.solution || q.markingPoints.length > 0) && (
                <details className="mt-3 rounded-lg bg-panel2 p-3 text-sm">
                  <summary className="cursor-pointer font-medium">Marking scheme</summary>
                  {!q.options.length && q.answer && <Markdown source={q.answer} />}
                  {q.markingPoints.length > 0 && (
                    <ul className="mt-2 list-disc space-y-0.5 pl-5">
                      {q.markingPoints.map((m, k) => (
                        <li key={k}>
                          {m.point} ({fmt(m.marks)})
                        </li>
                      ))}
                    </ul>
                  )}
                  {q.solution && <Markdown source={q.solution} />}
                </details>
              )}
              <Textarea className="mt-3" rows={2} maxLength={5000} aria-label={`Comment on question ${number}`} placeholder="Your comment, if there is something to change" defaultValue={r.comments[q.id] ?? ''} onBlur={(e) => e.target.value !== (r.comments[q.id] ?? '') && void setReview(r.id, { comments: { ...r.comments, [q.id]: e.target.value } })} />
            </Card>
          ))}
          <Card title="Your reply">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Your name">
                <Input value={r.by} maxLength={100} onChange={(e) => void setReview(r.id, { by: e.target.value })} />
              </Field>
              <Field label="The paper">
                <Select value={r.verdict} onChange={(e) => void setReview(r.id, { verdict: e.target.value as typeof r.verdict })}>
                  <option value="ready">is ready to use</option>
                  <option value="changes">needs changes</option>
                </Select>
              </Field>
              <Field label="About the whole paper" className="sm:col-span-2">
                <Textarea defaultValue={r.summary} maxLength={5000} onBlur={(e) => void setReview(r.id, { summary: e.target.value })} />
              </Field>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button
                variant="primary"
                icon={<Download className="h-4 w-4" />}
                busy={busy === 'reply'}
                disabled={!r.by.trim()}
                onClick={() =>
                  void run('reply', async () => {
                    const res = await saveBlob(await replyFile(r), fileName(`${p.title} checked`, 'json'));
                    if (res.saved) toast(`Saved as ${res.name}. Send it back to ${r.from || 'your colleague'}.`);
                  })
                }
              >
                Save the reply
              </Button>
              <span className="text-xs text-muted">{r.by.trim() ? `Saved here ${formatDate(r.savedAt)}` : 'Give your name first: the reply records who checked the paper.'}</span>
            </div>
          </Card>
        </div>
      </Page>
    </ExtraPictures>
  );
}
