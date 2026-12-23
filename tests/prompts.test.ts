import { describe, expect, it } from 'vitest';
import golden from './fixtures-prompts.json';
import * as p from '../src/lib/ai/prompts';
import { normaliseFormat, normaliseOutline, normalisePaper, normaliseQuestion, normaliseUnit } from '../src/lib/ai/normalise';
import type { AssessmentBody, NotesBody, QuestionsBody } from '../src/lib/ai/types';

// The fixture was written by the DeepTutor server's own prompt builders and
// normalisers, which these replace.
const long = <T extends { sources: { text: string }[] }>(b: T): T => ({ ...b, sources: b.sources.map((s) => ({ ...s, text: s.text === '<50000 x>' ? 'x'.repeat(50_000) : s.text })) });
const short = (s: string) => s.replaceAll('x'.repeat(15_000), '<15000 x>');
const { bodies: b, prompts, normalised: n } = golden;

describe('prompts are the ones the server used', () => {
  it.each([
    ['outline', () => p.outlinePrompt(b.outline)],
    ['unit', () => p.unitPrompt(b.unit)],
    ['notes', () => short(p.notesPrompt(long(b.notes as NotesBody)))],
    ['notesPlain', () => p.notesPrompt(b.notesPlain as NotesBody)],
    ['assessment', () => short(p.assessmentPrompt(long(b.assessment as AssessmentBody)))],
    ['questions', () => short(p.questionsPrompt(long(b.questions as QuestionsBody)))],
    ['slides', () => p.slidesPrompt(b.slides.title, b.slides.markdown, b.slides.max_slides)],
    ['examFormat', () => p.examFormatPrompt(b.examFormat.text)],
  ] as const)('%s', (name, build) => expect(build()).toBe(prompts[name]));
});

describe('replies are tidied as the server did', () => {
  it('outline', () => expect(normaliseOutline(n.outline[0])).toEqual(n.outline[1]));
  it('unit', () => expect(normaliseUnit(n.unit[0], 30)).toEqual(n.unit[1]));
  it('paper', () => expect(normalisePaper(n.paper[0])).toEqual(n.paper[1]));
  it('format', () => expect(normaliseFormat(n.format[0])).toEqual(n.format[1]));

  it('never guesses the correct option', () => {
    const q = (extra: object) => normaliseQuestion({ type: 'mcq', prompt: 'Q', options: ['Atenolol', 'Digoxin', 'Heparin'], ...extra })!.answer_index;
    expect(q({ answer_index: 2 })).toBe(2);
    expect(q({ answer_index: 7 })).toBeNull();
    expect(q({ answer: 'B' })).toBe(1);
    expect(q({ answer: 'c) Heparin' })).toBe(2);
    expect(q({ answer: 'Digoxin' })).toBe(1);
    expect(q({ answer: 'Aspirin' })).toBeNull();
  });
});
