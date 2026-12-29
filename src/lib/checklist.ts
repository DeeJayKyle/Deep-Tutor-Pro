import type { MarkingPoint, Paper, Topic, Unit } from './model';
import { blankQuestion } from './papers';
import { fromScaled, toScaled } from './grading';
import { now, uid } from './workspace';

/** Steps from a pasted list: numbers and bullets go, "(2)" or "[2 marks]" at the end are the marks. */
export function parseSteps(text: string): MarkingPoint[] {
  return text
    .split('\n')
    .map((l) => l.trim().replace(/^(?:[-*•–☐]|\(?\d{1,2}[.)]|\(?[a-z][.)])\s*/i, ''))
    .filter(Boolean)
    .map((l) => {
      const m = /^(.*\S)\s*[([]\s*(\d{1,3}(?:\.\d{1,2})?)\s*(?:marks?|mks?|points?)?\s*[)\]]$/i.exec(l);
      return m ? { point: m[1], marks: Number(m[2]) } : { point: l, marks: 1 };
    });
}

/** A practical with one station; the tutor wrote it, but it is a draft like any new paper. */
export function checklistPaper(unit: Unit, title: string, steps: MarkingPoint[], topic: Topic | undefined, academicYear: string): Paper {
  const t = now();
  const marks = fromScaled(steps.reduce((n, s) => n + toScaled(s.marks), 0));
  return {
    id: uid('pp-'),
    unitId: unit.id,
    kind: 'practical',
    title: `${unit.code ? `${unit.code} ` : ''}${title}`,
    instructions: '',
    duration: '',
    academicYear,
    sections: [{ id: uid('s-'), title: 'Stations', type: 'practical', instructions: '', choose: 0, questions: [{ ...blankQuestion('practical'), prompt: title, marks, markingPoints: steps, topic: topic?.title ?? '' }] }],
    topicIds: topic ? [topic.id] : [],
    status: 'draft',
    model: '',
    createdAt: t,
    updatedAt: t,
  };
}
