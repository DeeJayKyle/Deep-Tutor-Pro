import { CheckCircle2, MessageSquareText, Send, Trash2, Upload } from 'lucide-react';
import { fileName, saveBlob } from '../lib/exporters';
import type { Paper } from '../lib/model';
import { numbered } from '../lib/papers';
import { paperStamp, reviewFile } from '../lib/review';
import { formatDate, plural } from '../state/helpers';
import { takeReview } from '../state/reviews';
import { navigate } from '../state/router';
import { patch, useWorkspace } from '../state/store';
import { Badge, Button, Card, Checkbox, FileButton, useAction, useUi } from './kit';

/** On a paper: ask a colleague to check it, and what they said. */
export function ReviewsCard({ paper }: { paper: Paper }) {
  const ws = useWorkspace();
  const { toast, confirm } = useUi();
  const { busy, run } = useAction();
  const questions = numbered(paper);
  const reviews = [...(paper.reviews ?? [])].reverse();
  const stamp = reviews.length ? paperStamp(paper) : '';
  const change = (id: string, questionId: string, at: number, done: boolean) =>
    patch('papers', paper.id, { reviews: (paper.reviews ?? []).map((r) => (r.id === id ? { ...r, comments: r.comments.map((c, i) => (i === at && c.questionId === questionId ? { ...c, done } : c)) } : r)) });
  return (
    <Card title="Checked by a colleague">
      <p className="mb-3 text-xs text-muted">Send the paper with its marking scheme to a colleague who has this app. Their comments come back as a file.</p>
      <div className="flex flex-wrap gap-2">
        <Button
          icon={<Send className="h-4 w-4" />}
          busy={busy === 'send'}
          disabled={!questions.length}
          onClick={() =>
            void run('send', async () => {
              const res = await saveBlob(await reviewFile(ws, paper, ws.units.find((u) => u.id === paper.unitId)), fileName(`${paper.title} to check`, 'json'));
              if (res.saved) toast(`Saved as ${res.name}. Send it only to the colleague who checks it: the answers are in it.`);
            })
          }
        >
          File to check
        </Button>
        <FileButton
          accept=".json,application/json"
          icon={<Upload className="h-4 w-4" />}
          onFiles={(f) =>
            void run('take', async () => {
              const got = await takeReview(f[0]);
              toast(got.message);
              navigate(got.path);
            })
          }
        >
          Add a reply
        </FileButton>
      </div>
      <ul className="mt-3 space-y-3">
        {reviews.map((r) => (
          <li key={r.id} className="rounded-lg border border-line p-3 text-xs">
            <div className="flex items-start justify-between gap-2">
              <span>
                <strong className="text-sm">{r.by || 'A colleague'}</strong>
                <span className="block text-muted">{formatDate(r.at)}</span>
              </span>
              <span className="flex items-center gap-1">
                <Badge tone={r.verdict === 'ready' ? 'good' : 'warn'}>{r.verdict === 'ready' ? 'Ready to use' : 'Needs changes'}</Badge>
                <Button size="sm" variant="ghost" aria-label={`Delete the reply from ${r.by || 'a colleague'}`} icon={<Trash2 className="h-3.5 w-3.5" />} onClick={async () => (await confirm('Delete this reply?', { danger: true, ok: 'Delete' })) && patch('papers', paper.id, { reviews: (paper.reviews ?? []).filter((x) => x.id !== r.id) })} />
              </span>
            </div>
            {r.stamp !== stamp && <p className="mt-1 text-warn">The paper has changed since this check.</p>}
            {r.summary && <p className="mt-2 whitespace-pre-wrap text-sm">{r.summary}</p>}
            {r.comments.length > 0 && (
              <ul className="mt-2 space-y-2 border-t border-line pt-2">
                {r.comments.map((c, i) => {
                  const q = questions.find((x) => x.question.id === c.questionId);
                  return (
                    <li key={i}>
                      <Checkbox
                        checked={!!c.done}
                        onChange={(v) => change(r.id, c.questionId, i, v)}
                        label={
                          <span className={c.done ? 'text-xs text-muted line-through' : 'text-xs'}>
                            <strong>{q ? `Question ${q.number}` : 'A question that was removed'}:</strong> {c.text}
                          </span>
                        }
                      />
                    </li>
                  );
                })}
              </ul>
            )}
            {!r.comments.length && !r.summary && <p className="mt-2 text-muted">No comments.</p>}
          </li>
        ))}
      </ul>
      {reviews.length > 0 && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted">
          {reviews.some((r) => r.comments.some((c) => !c.done)) ? <MessageSquareText className="h-3.5 w-3.5 shrink-0" /> : <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
          {plural(reviews.reduce((n, r) => n + r.comments.filter((c) => !c.done).length, 0), 'comment')} still open. You approve the paper, not your colleague.
        </p>
      )}
    </Card>
  );
}
