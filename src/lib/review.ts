import { sha256 } from './backup';
import { contentStamp, staysHere } from './cloudRules';
import type { Paper, PaperReview, Picture, Unit, Workspace } from './model';
import { picturesOf } from './pictures';
import { emptyWorkspace, normalizeWorkspace, now, uid, unitLabel } from './workspace';

// A paper for a colleague to check, and what they say about it, as two files.
// The colleague cannot change the paper, only comment on its questions; it is
// the tutor who approves it.

const APP = 'deep-tutor-pro-review';
export interface ReviewRequest {
  id: string;
  from: string;
  unit: string;
  paper: Paper;
  pictures: Picture[];
}
export interface ReviewDraft extends ReviewRequest {
  by: string;
  verdict: PaperReview['verdict'];
  summary: string;
  comments: Record<string, string>;
  savedAt: string;
}
/** Changes with the questions, their answers and their order. */
export const paperStamp = (p: Pick<Paper, 'sections' | 'instructions' | 'duration'>): string => contentStamp({ sections: p.sections, instructions: p.instructions, duration: p.duration });

async function pack(body: object): Promise<Blob> {
  const payload = JSON.stringify({ app: APP, ...body });
  return new Blob([JSON.stringify({ checksum: await sha256(payload), payload })], { type: 'application/json' });
}
export async function reviewFile(ws: Workspace, paper: Paper, unit: Unit | undefined): Promise<Blob> {
  if (staysHere(ws.students)(paper)) throw new Error('This paper names a student or holds a class list, so it cannot be sent. Take the name out first.');
  const shown = picturesOf(paper);
  const bare = { ...paper, edits: undefined, reviews: undefined, formatId: undefined };
  return pack({ kind: 'request', from: ws.settings.tutorName.trim(), unit: unit ? unitLabel(unit) : '', paper: bare, pictures: ws.pictures.filter((p) => shown.has(p.id)) });
}
export async function replyFile(d: ReviewDraft): Promise<Blob> {
  const known = new Set(d.paper.sections.flatMap((s) => s.questions.map((q) => q.id)));
  const comments = Object.entries(d.comments).filter(([id, text]) => known.has(id) && text.trim()).map(([questionId, text]) => ({ questionId, text: text.trim() }));
  return pack({ kind: 'reply', paperId: d.paper.id, stamp: paperStamp(d.paper), by: d.by.trim(), verdict: d.verdict, summary: d.summary.trim(), comments, at: now() });
}

const WRONG = 'This is not a paper to check, or a reply about one.';
/** Checked again on arrival, whoever made it. */
export async function readReview(file: Blob): Promise<{ request: ReviewRequest } | { reply: PaperReview; paperId: string }> {
  let outer: { checksum?: string; payload?: string };
  let raw: Record<string, unknown>;
  try {
    outer = JSON.parse(await file.text());
    raw = JSON.parse(outer.payload ?? '');
  } catch {
    throw new Error(WRONG);
  }
  if (raw?.app !== APP) throw new Error(WRONG);
  if ((await sha256(outer.payload!)) !== outer.checksum) throw new Error('The file is damaged (checksum does not match). Ask your colleague to send it again.');
  if (raw.kind === 'request') {
    const clean = normalizeWorkspace({ ...emptyWorkspace(), papers: [raw.paper], pictures: raw.pictures });
    if (!clean.papers.length || !clean.papers[0].sections.length) throw new Error('The paper in this file has no questions.');
    return { request: { id: uid('rq-'), from: String(raw.from ?? '').slice(0, 100), unit: String(raw.unit ?? '').slice(0, 200), paper: { ...clean.papers[0], reviews: undefined }, pictures: clean.pictures } };
  }
  // Through the same tolerant reader as a saved paper.
  const [paper] = normalizeWorkspace({ ...emptyWorkspace(), papers: [{ id: 'x', unitId: 'x', sections: [], reviews: [{ ...raw, id: uid('rv-') }] }] }).papers;
  if (raw.kind !== 'reply' || !paper?.reviews?.length || typeof raw.paperId !== 'string') throw new Error(WRONG);
  return { reply: paper.reviews[0], paperId: raw.paperId };
}
