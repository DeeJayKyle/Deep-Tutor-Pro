import { useEffect, useState } from 'react';
import { CheckCircle2, FilePenLine, PencilLine } from 'lucide-react';
import type { Reference, Student } from '../lib/model';
import type { SearchHit } from '../lib/engine/protocol';
import { searchLibrary } from '../lib/db';
import { meanOf } from '../lib/grading';
import { resultOf } from '../lib/results';
import { tagIds } from '../lib/schemas';
import { fullName } from '../lib/workspace';
import { CATEGORY_LABEL } from '../state/library';
import { store } from '../state/store';
import { A, Badge } from './kit';
import { HoverCard } from './HoverCard';

/** Who stands behind a note or paper: a draft the app prepared, the tutor's own draft, or approved and locked. */
export function ApprovalBadge({ item }: { item: { status: 'draft' | 'final'; model: string } }) {
  if (item.status === 'final')
    return (
      <Badge tone="good" title="Checked and approved. Unlock it to make changes.">
        <CheckCircle2 className="h-3 w-3" /> Lecturer Approved
      </Badge>
    );
  return item.model ? (
    <Badge tone="warn" title="Prepared by the app. Not yet checked by a lecturer.">
      <FilePenLine className="h-3 w-3" /> Draft to check
    </Badge>
  ) : (
    <Badge title="Written by hand, not yet approved">
      <PencilLine className="h-3 w-3" /> Draft
    </Badge>
  );
}

/** Text of a search hit with the matched words marked. */
export function Snippet({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\u0002[^\u0003]*\u0003)/).map((part, i) =>
        part.startsWith('\u0002') ? (
          <mark key={i} className="rounded bg-accent/25 px-0.5 text-ink">
            {part.slice(1, -1)}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

export type Citations = Record<string, Reference | null>;

function SourcePreview({ reference: r, claim }: { reference: Reference; claim: string }) {
  const [hit, setHit] = useState<SearchHit | null | undefined>(undefined);
  useEffect(() => {
    let on = true;
    searchLibrary(claim, [r], { refIds: [r.id], limit: 1 }).then(
      (h) => on && setHit(h[0] ?? null),
      () => on && setHit(null),
    );
    return () => {
      on = false;
    };
  }, [r, claim]);
  return (
    <>
      <div className="font-medium">{r.name}</div>
      <div className="mb-1.5 text-xs text-muted">
        {CATEGORY_LABEL[r.category]}
        {hit?.place ? ` · ${hit.place}` : ''}
      </div>
      {hit === undefined ? (
        <p className="text-xs text-muted">Looking up the passage…</p>
      ) : hit ? (
        <p className="line-clamp-6 border-l-2 border-accent pl-2 text-xs">
          <Snippet text={hit.snippet || hit.text.slice(0, 400)} />
        </p>
      ) : (
        <p className="text-xs text-warn">No passage in this document matches the statement. Check it before approving.</p>
      )}
    </>
  );
}

/** "[Source: S1, S2]" with each S-number linked to its document. `claim` is the text it supports. */
export function SourceTag({ tag, citations, claim }: { tag: string; citations?: Citations; claim: string }) {
  const ids = tagIds(tag);
  if (!citations || !ids.length)
    return (
      <span className="src-tag" title="Taken from one of your uploaded references">
        {tag}
      </span>
    );
  return (
    <span className="src-tag">
      [Source:{' '}
      {ids.map((id, i) => {
        const r = citations[id];
        return (
          <span key={i}>
            {i > 0 && ', '}
            {r ? (
              <HoverCard content={() => <SourcePreview reference={r} claim={claim} />}>
                <a href={`#/library/${r.id}`}>{id}</a>
              </HoverCard>
            ) : (
              <span className="text-bad" title="This source is not linked to the note, or its document was deleted">
                {id}?
              </span>
            )}
          </span>
        );
      })}
      ]
    </span>
  );
}

function StudentPreview({ student: s }: { student: Student }) {
  const ws = store.get();
  const mine = ws.marks.filter((m) => m.studentId === s.id);
  const finals = [...new Set(mine.map((m) => m.unitId))].flatMap((id) => ws.units.find((u) => u.id === id) ?? []).map((u) => resultOf(ws, s.id, u)).filter((r) => r.weighted !== null);
  const failed = finals.filter((r) => r.passed === false).length;
  return (
    <>
      <div className="font-medium">{fullName(s)}</div>
      <div className="font-mono text-xs text-muted">{s.regNo || 'No registration number'}</div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        <dt className="text-muted">Class</dt>
        <dd>{ws.classes.find((c) => c.id === s.classId)?.name ?? 'None'}</dd>
        <dt className="text-muted">Status</dt>
        <dd>{s.status}</dd>
        {s.phone && (
          <>
            <dt className="text-muted">Phone</dt>
            <dd>{s.phone}</dd>
          </>
        )}
        <dt className="text-muted">Average</dt>
        <dd>{finals.length ? `${meanOf(finals.map((r) => r.weighted!))}% over ${finals.length} unit${finals.length === 1 ? '' : 's'}${failed ? `, ${failed} below the pass mark` : ''}` : 'No marks yet'}</dd>
      </dl>
    </>
  );
}

export function StudentLink({ student }: { student: Student }) {
  return (
    <HoverCard content={() => <StudentPreview student={student} />}>
      <A to={`/students/${student.id}`}>{fullName(student)}</A>
    </HoverCard>
  );
}
