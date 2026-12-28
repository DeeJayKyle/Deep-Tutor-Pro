import type { Question, QuestionType } from './model';
import { TYPE_LABEL, withAnswer } from './papers';
import { normQuestion, uid } from './workspace';

// Questions from a tutor's own Word or PDF paper, or from an Excel sheet, read
// by rules on the device. The tutor sees every one before it is saved.

const NUMBERED = /^\s*(?:Q(?:uestion)?\.?\s*)?(\d{1,3})\s*[.):]\s*(.*)$/i;
const OPTION = /^\s*\(?([A-Ha-h])\s*[.)]\s+(.+)$/;
const ANSWER = /^\s*(?:correct\s+)?(?:answers?|ans|key)\s*[:.-]\s*(.+)$/i;
const MARKS = /[[(]\s*(\d{1,3}(?:\.\d{1,2})?)\s*(?:marks?|mks?|pts?|points?)\s*[\])]/i;
const HEADING = /^\s*(section\s+[a-z0-9]+\b.*|part\s+[a-z0-9]+\b.*|instructions?\b.*|end of (paper|exam).*|page \d+.*|answer (all|any)\b.*)$/i;

/** Several options on one line: "A. one  B. two  C. three". */
const splitOptions = (line: string): string[] => {
  const parts = line.split(/\s{2,}(?=\(?[B-Hb-h]\s*[.)]\s+)|\t+(?=\(?[B-Hb-h]\s*[.)]\s+)/);
  return parts.length > 1 && parts.every((p) => OPTION.test(p)) ? parts : [line];
};

/** Parts (a), (b) of a question look like options: they carry marks or are tasks themselves. */
const PART = /^(define|describe|explain|state|list|outline|discuss|calculate|differentiate|identify|mention|give|name|what|why|how|briefly|compare|draw|write)\b/i;

function finish(lines: string[], choices: string[], answer: string, defaults: Partial<Question>): Question | null {
  const parts = choices.length === 1 || (choices.length > 0 && choices.every((o) => MARKS.test(o) || PART.test(o)));
  const options = parts ? [] : choices;
  let text = [...lines, ...(parts ? choices.map((o, i) => `(${String.fromCharCode(97 + i)}) ${o}`) : [])].join('\n').replace(/\n{2,}/g, '\n').trim();
  const each = parts ? choices.map((o) => MARKS.exec(o)).filter((m) => !!m) : [];
  const marks = parts && each.length === choices.length && !MARKS.test(lines.join('\n')) ? [' ', String(each.reduce((n, m) => n + Number(m![1]) * 100, 0) / 100)] : MARKS.exec(text);
  if (marks && marks[0] !== ' ') text = text.replace(marks[0], '').replace(/[ \t]{2,}/g, ' ').trim();
  if (!text) return null;
  const at = /^\(?([A-Ha-h])\)?(?:[.):\s]|$)/.exec(answer)?.[1].toUpperCase().charCodeAt(0);
  const byText = options.findIndex((o) => o.trim().toLowerCase() === answer.trim().toLowerCase());
  const index = byText >= 0 ? byText : at !== undefined && options[at - 65] ? at - 65 : null;
  const truth = !options.length && /^(true|false)\b/i.exec(answer);
  const type: QuestionType = options.length >= 2 ? 'mcq' : truth || /\btrue or false\b/i.test(text) ? 'true_false' : /_{3,}|\.{5,}/.test(text) ? 'fill' : 'short';
  const q = normQuestion({
    ...defaults,
    id: uid('q-'),
    type,
    prompt: text,
    options: type === 'mcq' ? options : type === 'true_false' ? ['True', 'False'] : [],
    answerIndex: type === 'mcq' ? index : truth ? (truth[1].toLowerCase() === 'true' ? 0 : 1) : null,
    answer: type === 'mcq' || type === 'true_false' ? '' : answer,
    marks: marks ? Number(marks[1]) : type === 'mcq' || type === 'true_false' ? 1 : (defaults.marks ?? 5),
  });
  return withAnswer(q);
}

/** Numbered questions with their options, answers and marks, from the text of a paper. */
export function questionsFromText(text: string, defaults: Partial<Question> = {}): Question[] {
  const out: Question[] = [];
  let prompt: string[] | null = null;
  let options: string[] = [];
  let answer = '';
  let last = 0;
  const close = () => {
    const q = prompt && finish(prompt, options, answer, defaults);
    if (q) out.push(q);
    prompt = null;
    options = [];
    answer = '';
  };
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    const n = NUMBERED.exec(line);
    // Numbers that do not go on from the last question belong to a list inside it.
    if (n && (Number(n[1]) === last + 1 || (Number(n[1]) === 1 && (!prompt || options.length > 0)))) {
      close();
      last = Number(n[1]);
      prompt = [n[2]];
      continue;
    }
    if (HEADING.test(line)) {
      close();
      continue;
    }
    if (!prompt) continue;
    const a = ANSWER.exec(line);
    if (a) {
      answer = a[1].trim();
      continue;
    }
    for (const part of splitOptions(line)) {
      const o = OPTION.exec(part);
      if (!answer && o && o[1].toUpperCase().charCodeAt(0) - 65 === options.length) options.push(o[2].trim());
      else if (answer) answer += `\n${part.trim()}`;
      else if (options.length) options[options.length - 1] += ` ${part.trim()}`;
      else prompt.push(part.trim());
    }
  }
  close();
  // One "option" is a part (a) of the question, not a choice.
  return out;
}

const COLUMNS: Record<string, RegExp> = {
  prompt: /^(question|prompt|stem|item)s?( text)?$/i,
  type: /^(type|kind|question type)$/i,
  answer: /^(correct )?(answers?|key|option)$/i,
  marks: /^(marks?|points?|score)$/i,
  topic: /^(topic|chapter|unit topic)$/i,
  difficulty: /^(difficulty|level)$/i,
  solution: /^(solution|explanation|worked solution|model answer)$/i,
};
const typeOf = (text: string): QuestionType | undefined => {
  const t = text.trim().toLowerCase();
  if (!t) return undefined;
  if (/mcq|multiple|objective/.test(t)) return 'mcq';
  if (/true/.test(t)) return 'true_false';
  return (Object.keys(TYPE_LABEL) as QuestionType[]).find((k) => k === t || TYPE_LABEL[k].toLowerCase().startsWith(t));
};

/** Rows of a sheet whose first row names the columns; null when there is no question column. */
export function questionsFromRows(rows: string[][], defaults: Partial<Question> = {}): Question[] | null {
  const head = rows[0]?.map((h) => h.trim()) ?? [];
  const at = (k: string) => head.findIndex((h) => COLUMNS[k].test(h));
  if (at('prompt') < 0) return null;
  const optionCols = head.flatMap((h, i) => (/^(?:(?:option|choice)\s*)?\(?([A-H])\)?$/i.test(h) || /^(option|choice)\s*\d$/i.test(h) ? [i] : []));
  return rows.slice(1).flatMap((row) => {
    const cell = (k: string) => (at(k) < 0 ? '' : (row[at(k)] ?? '').trim());
    if (!cell('prompt')) return [];
    const options = optionCols.map((i) => (row[i] ?? '').trim());
    const number = Number(cell('marks'));
    const q = finish([cell('prompt')], options.filter(Boolean).length >= 2 ? options : [], cell('answer'), defaults);
    if (!q) return [];
    const type = typeOf(cell('type'));
    return [
      {
        ...q,
        ...(type && !q.options.length && type !== 'mcq' && type !== 'true_false' ? { type } : {}),
        ...(cell('marks') && Number.isFinite(number) && number >= 0 ? { marks: number } : {}),
        ...(cell('topic') ? { topic: cell('topic') } : {}),
        ...(/^(easy|moderate|hard)$/i.test(cell('difficulty')) ? { difficulty: cell('difficulty').toLowerCase() } : {}),
        ...(cell('solution') ? { solution: cell('solution') } : {}),
      },
    ];
  });
}

export const IMPORT_COLUMNS = ['Question', 'Type', 'A', 'B', 'C', 'D', 'Answer', 'Marks', 'Topic', 'Difficulty', 'Solution'];
