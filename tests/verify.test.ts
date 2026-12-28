import { describe, expect, it } from 'vitest';
import { citationMap, parseAi, QuestionSetSchema, sentences, UnitOutlineSchema, verifyCitations, verifyContactHours, verifyPaper } from '../src/lib/schemas';
import { auditMarks, borderline, validateBands, validateComponents, weightedTotal } from '../src/lib/grading';
import { DEFAULT_BANDS, DEFAULT_COMPONENTS, normalizeWorkspace, normQuestion } from '../src/lib/workspace';

describe('contact hours', () => {
  const unit = (hours: number[], total: number) => normalizeWorkspace({ units: [{ id: 'u', title: 'U', hours: { total }, topics: hours.map((h, i) => ({ id: `t${i}`, title: 'T', hours: h })) }] }).units[0];
  it('compares exactly, without decimal noise', () => {
    expect(verifyContactHours(unit([0.1, 0.2], 0.3)).level).toBe('ok');
    expect(verifyContactHours(unit([10, 20], 45))).toMatchObject({ level: 'error', message: expect.stringContaining('15 h not allocated') });
    expect(verifyContactHours(unit([], 45)).level).toBe('warning');
  });
});

describe('papers', () => {
  const section = (questions: object[], choose = 0) => ({ id: 's', title: 'A', type: 'short' as const, instructions: '', choose, questions: questions.map((q, i) => normQuestion({ id: `q${i}`, prompt: 'P', type: 'short', ...q })) });
  const errors = (p: Parameters<typeof verifyPaper>[0]) => verifyPaper(p).filter((f) => f.level === 'error').map((f) => f.message);
  it('checks the total, choices and every marking scheme', () => {
    const good = section([{ marks: 5, markingPoints: [{ point: 'x', marks: 5 }] }, { marks: 5, answer: 'y' }]);
    expect(errors({ sections: [good], totalMarks: 10 })).toEqual([]);
    expect(errors({ sections: [good], totalMarks: 20 })[0]).toContain('out of 20');
    expect(errors({ sections: [section([{ marks: 5, markingPoints: [{ point: 'x', marks: 3 }] }])] })[0]).toContain('3 of 5');
    expect(errors({ sections: [section([{ marks: 5, answer: 'a' }], 3)] })[0]).toContain('only 1');
    expect(errors({ sections: [section([{ type: 'mcq', options: ['a', 'b'], marks: 1 }])] })[0]).toContain('no correct option');
  });
});

describe('source tags', () => {
  const refs = normalizeWorkspace({ references: [{ id: 'r1', name: 'Book', text: 't' }] }).references;
  it('finds tags that point nowhere and sentences without a source', () => {
    const map = citationMap(['r1', 'gone'], refs);
    expect(map.S1?.name).toBe('Book');
    const r = verifyCitations('# T\n\n## Learning objectives\n- Explain how clearance works in detail\n\n## Content\nClearance is volume cleared per time. [Source: S1] Half-life depends on clearance and volume. Bioavailability is the fraction absorbed [Source: S2]. More text about protein binding here [Source: S7].', map);
    expect(r.valid).toEqual({ S1: 1 });
    expect(r.invalid).toEqual(['S2', 'S7']);
    expect(r.ungrounded).toEqual(['Half-life depends on clearance and volume.']);
    expect(r.statements).toBe(4);
  });
  it('gives a tag after the full stop to the sentence before it', () => {
    expect(sentences('One is here. [Source: S1] Two is here.')).toEqual(['One is here. [Source: S1]', 'Two is here.']);
  });
});

describe('AI answers', () => {
  it('are refused with the field that is wrong', () => {
    expect(() => parseAi(QuestionSetSchema, { questions: [] }, 'the questions')).toThrow(/questions/);
    expect(() => parseAi(UnitOutlineSchema, 'text', 'the unit outline')).toThrow();
  });
});

describe('grading set-up and audit', () => {
  const errs = (l: { level: string }[]) => l.filter((x) => x.level === 'error').length;
  it('accepts the defaults and refuses weights that do not make 100%', () => {
    expect(validateComponents(DEFAULT_COMPONENTS)).toEqual([]);
    expect(validateBands(DEFAULT_BANDS, 50)).toEqual([]);
    expect(errs(validateComponents(DEFAULT_COMPONENTS.slice(1)))).toBe(1);
    expect(errs(validateBands([], 50))).toBe(1);
  });
  it('finds borderline marks on both sides of the pass mark, inclusive', () => {
    expect([47.9, 48, 49.99, 50, 52, 52.01, null].map((v) => borderline(v, 50))).toEqual([null, 'below', 'below', 'above', 'above', null, null]);
  });
  it('is exact where decimals are not', () => {
    const c = [0.1, 0.2, 99.7].map((weight, i) => ({ id: `c${i}`, name: `C${i}`, kind: 'exam' as const, weight, maxScore: 100 }));
    expect(weightedTotal(c, { c0: 50, c1: 50, c2: 50 })).toEqual({ total: 50, complete: true });
  });
  it('lists missing marks before export, except for students who left', () => {
    const mark = (studentId: string, componentId: string, score: number) => ({ id: `${studentId}${componentId}`, studentId, unitId: 'u', componentId, score, remark: '', updatedAt: '' });
    const all = (s: string, v: number) => DEFAULT_COMPONENTS.map((c) => mark(s, c.id, v));
    const audit = auditMarks({
      students: [{ id: 's1', status: 'Active' }, { id: 's2', status: 'Active' }, { id: 's3', status: 'Discontinued' }],
      units: [{ id: 'u' }], marks: [...all('s1', 49), mark('s2', DEFAULT_COMPONENTS[0].id, 40)], scheme: () => ({ components: DEFAULT_COMPONENTS, bands: DEFAULT_BANDS, passMark: 50 }),
    });
    expect(audit.missing).toEqual([{ studentId: 's2', unitId: 'u', components: DEFAULT_COMPONENTS.slice(1).map((c) => c.name) }]);
    expect(audit.borderline).toEqual([{ studentId: 's1', unitId: 'u', total: 49, side: 'below' }]);
    expect(audit.clean).toBe(false);
  });
});
