import type { LessonStage, Paper, Unit, Workspace } from './model';
import { fmt, KIND_LABEL, paperMarks, paperToMarkdown, type PrintOptions } from './papers';
import { objectivesOf, lessonTitle, planMinutes, type SchemeLesson } from './scheme';
import { inlineRuns } from './markdown';

// An institution's own Word form, filled in. It may say where things go with
// names in double braces, such as {{unit}}; otherwise its own labels are
// understood: an empty cell beside or below "Course unit", or "Date: ______".
// Nothing the form already says is changed, and what has no place in it is
// added at its end, so that nothing is lost.

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
const XML_SPACE = 'http://www.w3.org/XML/1998/namespace';

export interface FormContent {
  /** Short values, by name. */
  fields: Record<string, string>;
  /** Longer texts in Markdown, in the order they are added when the form has no place for them. */
  body: { key: string; title: string; markdown: string }[];
  stages: LessonStage[];
  draft: boolean;
}
export interface Filled {
  blob: Blob;
  /** Names of the values that found a place. */
  placed: string[];
  /** Titles of what was added at the end. */
  added: string[];
}

/** How forms call each value. */
const LABELS: Record<string, string[]> = {
  institution: ['institution', 'school', 'college', 'name of institution', 'name of school', 'university'],
  department: ['department', 'faculty', 'school department'],
  tutor: ['tutor', 'teacher', 'lecturer', 'name of tutor', 'name of teacher', 'name of lecturer', 'tutors name', 'teachers name', 'lecturers name', 'examiner', 'name of examiner', 'facilitator', 'instructor', 'prepared by', 'set by'],
  programme: ['programme', 'program', 'course', 'programme of study', 'name of programme', 'award'],
  unit: ['course unit', 'unit', 'subject', 'module', 'paper', 'course unit title', 'unit title', 'course title', 'course name', 'unit name', 'subject name', 'module title', 'learning area', 'name of course unit', 'paper name', 'paper title'],
  code: ['code', 'course code', 'unit code', 'paper code', 'module code', 'course unit code', 'subject code'],
  class: ['class', 'class group', 'group', 'cohort', 'form', 'year of study and semester', 'year semester', 'year and semester', 'level'],
  year: ['year', 'year of study'],
  semester: ['semester', 'term'],
  academicYear: ['academic year', 'session', 'academic session', 'intake'],
  assessment: ['assessment', 'type of assessment', 'examination', 'type of examination', 'type of exam', 'exam type'],
  title: ['title', 'title of paper', 'examination title'],
  duration: ['duration', 'time allowed', 'length', 'length of lesson', 'lesson duration', 'time allocated', 'duration of lesson', 'allowed time', 'period'],
  marks: ['total marks', 'marks', 'maximum marks', 'max marks', 'total score'],
  date: ['date', 'date of lesson', 'lesson date'],
  time: ['time', 'time of lesson', 'lesson time', 'start time'],
  week: ['week', 'week no', 'week number'],
  lesson: ['lesson', 'lesson no', 'lesson number', 'session no', 'session number'],
  topic: ['topic', 'lesson topic', 'theme', 'topic of the lesson', 'lesson title', 'title of lesson', 'topic title', 'unit topic'],
  room: ['room', 'venue', 'place'],
  instructions: ['instructions', 'instructions to candidates', 'instruction to candidates', 'instructions to students', 'general instructions'],
  questions: ['questions'],
  subtopics: ['subtopic', 'subtopics', 'sub topic', 'sub topics', 'content', 'lesson content', 'subject matter', 'content outline'],
  objectives: ['objectives', 'objective', 'lesson objectives', 'learning objectives', 'specific objectives', 'learning outcomes', 'lesson outcomes', 'learning outcome', 'objectives of the lesson', 'expected learning outcomes', 'competences', 'competencies', 'behavioural objectives'],
  methods: ['methods', 'method', 'teaching methods', 'teaching method', 'methodology', 'teaching learning methods', 'teaching and learning methods', 'methods of teaching', 'teaching strategies', 'teaching and learning strategies'],
  resources: ['resources', 'materials', 'teaching aids', 'teaching materials', 'learning materials', 'teaching resources', 'references', 'teaching and learning materials', 'teaching learning materials', 'teaching and learning resources', 'teaching learning resources', 'books and materials', 'instructional materials', 'learning resources', 'reference books', 'teaching learning aids', 'teaching and learning aids'],
  steps: ['steps', 'procedure', 'lesson development', 'lesson procedure', 'presentation', 'lesson presentation', 'activities', 'lesson steps', 'learning activities'],
  // On an exam "Assessment" is the kind of paper; a lesson plan has no such field, so there it is this.
  evaluation: ['evaluation', 'assessment methods', 'assessment method', 'assessment strategy', 'check of understanding', 'lesson evaluation', 'evaluation methods', 'assessment'],
  homework: ['homework', 'assignment', 'follow up', 'follow up activity', 'take home assignment', 'home work'],
};
const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/\(s\)/g, 's')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/^\s*(?:\d{1,2}|[a-z])\s(?=\S)/, '')
    .trim();
const BLANK = /^[\s_.…·:\-–—]*$/;

type Doc = XMLDocument;
const kids = (el: Element, name: string) => Array.from(el.childNodes).filter((n): n is Element => n.nodeType === 1 && (n as Element).namespaceURI === W && (n as Element).localName === name);
const all = (el: Element | Doc, name: string) => Array.from(el.getElementsByTagNameNS(W, name));
const make = (doc: Doc, name: string, attrs: Record<string, string> = {}) => {
  const el = doc.createElementNS(W, `w:${name}`);
  for (const [k, v] of Object.entries(attrs)) el.setAttributeNS(W, `w:${k}`, v);
  return el;
};

/** The text of a paragraph, and where each letter of it stands. */
function lettersOf(p: Element): { text: string; at: { node: Element; index: number }[] } {
  let text = '';
  const at: { node: Element; index: number }[] = [];
  for (const el of Array.from(p.getElementsByTagNameNS(W, '*'))) {
    // Text boxes inside a paragraph hold paragraphs of their own.
    if (paragraphOf(el) !== p) continue;
    if (el.localName === 't') for (const [index, c] of (el.textContent ?? '').split('').entries()) (text += c), at.push({ node: el, index });
    else if ((el.localName === 'tab' && el.parentElement?.localName === 'r') || el.localName === 'br') (text += '\t'), at.push({ node: el, index: 0 });
  }
  return { text, at };
}
function paragraphOf(el: Element): Element | null {
  for (let n = el.parentElement; n; n = n.parentElement) if (n.localName === 'p' && n.namespaceURI === W) return n;
  return null;
}
const textOf = (el: Element): string => (el.localName === 'p' ? lettersOf(el).text : all(el, 'p').map((p) => lettersOf(p).text).join('\n'));

/** Puts a value in the place of some letters of a paragraph, in the look of the letters before them. */
function replaceLetters(p: Element, from: number, to: number, value: string): void {
  const doc = p.ownerDocument as Doc;
  const { at } = lettersOf(p);
  const drop = at.slice(from, to).filter((x) => x.node.localName === 't');
  const target = drop[0] ?? (from > 0 ? at.slice(0, from).reverse().find((x) => x.node.localName === 't') : undefined) ?? at.find((x) => x.node.localName === 't');
  if (!target) {
    const run = make(doc, 'r');
    const model = all(p, 'r')[0]?.getElementsByTagNameNS(W, 'rPr')[0] ?? p.getElementsByTagNameNS(W, 'rPr')[0];
    if (model) run.append(model.cloneNode(true));
    p.append(run);
    return putText(run, value);
  }
  const insertAt = drop.length ? target.index : target.index + 1;
  const gone = new Map<Element, Set<number>>();
  for (const x of drop) gone.set(x.node, (gone.get(x.node) ?? new Set()).add(x.index));
  for (const [node, set] of new Map([[target.node, new Set<number>()], ...gone])) {
    const letters = (node.textContent ?? '').split('');
    const kept = letters.map((c, i) => (set.has(i) ? '' : c));
    if (node === target.node) kept.splice(insertAt, 0, value);
    node.textContent = kept.join('');
    node.setAttributeNS(XML_SPACE, 'xml:space', 'preserve');
  }
}
/** Several lines become line breaks. */
function putText(run: Element, value: string): void {
  const doc = run.ownerDocument as Doc;
  value.split('\n').forEach((line, i) => {
    if (i) run.append(make(doc, 'br'));
    const t = make(doc, 't');
    t.setAttributeNS(XML_SPACE, 'xml:space', 'preserve');
    t.textContent = line;
    run.append(t);
  });
}

export const bytesOf = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

async function readZip(data: ArrayBuffer | Uint8Array) {
  const { default: JSZip } = await import('jszip');
  const problem = 'This is not a Word file that can be filled in. Open it in Word, choose Save As, Word Document (.docx), and add that file.';
  try {
    const zip = await JSZip.loadAsync(data);
    if (!zip.file('word/document.xml')) throw new Error(problem);
    return zip;
  } catch {
    throw new Error(problem);
  }
}
type Zip = Awaited<ReturnType<typeof readZip>>;
async function part(zip: Zip, name: string): Promise<Doc | null> {
  const text = await zip.file(name)?.async('string');
  if (!text) return null;
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('This Word file is damaged. Open it in Word, save it again, and add that copy.');
  return doc;
}
const write = (zip: Zip, name: string, doc: Doc) => {
  const xml = new XMLSerializer().serializeToString(doc);
  zip.file(name, xml.startsWith('<?xml') ? xml : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`);
};

/** What a form will be filled with, for the tutor to check when it is added. */
export async function readForm(data: ArrayBuffer | Uint8Array): Promise<{ places: string[] }> {
  const zip = await readZip(data);
  const doc = (await part(zip, 'word/document.xml'))!;
  const found = new Set<string>();
  for (const p of all(doc, 'p')) {
    const text = lettersOf(p).text;
    for (const m of text.matchAll(/\{\{\s*([\w -]+?)\s*\}\}/g)) found.add(m[1].toLowerCase());
    for (const x of labelsIn(text, new Set(Object.keys(LABELS)))) found.add(x.key);
  }
  for (const tc of all(doc, 'tc')) {
    const key = keyOf(textOf(tc), new Set(Object.keys(LABELS)));
    if (key) found.add(key);
  }
  return { places: [...found] };
}

function keyOf(text: string, keys: Set<string>): string | null {
  const t = plain(text);
  if (!t || t.length > 60) return null;
  return Object.keys(LABELS).find((k) => keys.has(k) && LABELS[k].includes(t)) ?? null;
}
const ALL_LABELS = Object.entries(LABELS)
  .flatMap(([key, list]) => list.map((label) => ({ key, label })))
  .sort((a, b) => b.label.length - a.label.length);
const LABEL_RE = new RegExp(`(?<![\\p{L}\\p{N}])(${[...new Set(ALL_LABELS.map((x) => x.label.split(' ').join("[\\s/&'’-]+(?:and\\s+)?")))].join('|')})(\\(s\\))?(\\s*[:：]|(?=\\s*[_.…]{4,}))`, 'giu');
/** Labels in a line that have an empty place after them: "Date: ______ Time:". */
function labelsIn(text: string, keys: Set<string>): { key: string; from: number; to: number }[] {
  const found = [...text.matchAll(LABEL_RE)];
  return found.flatMap((m, i) => {
    const key = keyOf(m[1] + (m[2] ?? ''), keys);
    const from = m.index + m[0].length;
    const rest = text.slice(from, found[i + 1]?.index ?? text.length);
    const blank = /^[\s_.…]*/.exec(rest)![0];
    // Something is written there already.
    if (!key || (blank.length < rest.length && !/[_.…]{3,}|\t/.test(blank))) return [];
    return [{ key, from, to: from + blank.trimEnd().length }];
  });
}

export async function fillForm(data: ArrayBuffer | Uint8Array, content: FormContent, build: (markdown: string) => Promise<Blob>): Promise<Filled> {
  const zip = await readZip(data);
  const doc = (await part(zip, 'word/document.xml'))!;
  const body = all(doc, 'body')[0];
  if (!body) throw new Error('This Word file has no text in it.');
  const placed = new Set<string>();
  const fields: Record<string, string> = { ...content.fields };
  const texts = new Map(content.body.map((b) => [b.key, b]));
  /** A long text on one line, where a form leaves only that. */
  const short = (key: string) =>
    fields[key] ??
    (texts.get(key)?.markdown ?? '')
      .split('\n')
      .filter((l) => l.trim() && !/^\s*(\||!\[|\$\$)/.test(l))
      .map((l) => inlineRuns(l.replace(/^\s*(?:[-*]|\d+\.|#+)\s+/, '')).map((r) => r.text).join('').replace(/[.;]$/, ''))
      .join('; ');
  const keys = new Set([...Object.keys(fields).filter((k) => fields[k]), ...[...texts.values()].filter((t) => t.markdown.trim()).map((t) => t.key), ...(content.stages.length ? ['steps'] : [])]);
  const made = new Map<string, Element[]>();
  const importer = await contentImporter(zip, doc);
  for (const t of texts.values()) if (t.markdown.trim()) made.set(t.key, await importer(await build(t.markdown)));
  /** Where the questions begin, so that instructions without a place can go before them. */
  let start: Element | undefined;
  const blocks = (key: string) => {
    const own = made.get(key)?.map((n) => n.cloneNode(true) as Element);
    if (key === 'questions') start ??= own?.[0];
    return own;
  };
  /** Cells whose label has got its value beside or below it. */
  const labelled = new Set<Element>();

  // 1. Names in double braces, in the text and in the header and footer.
  let braces = false;
  const others = Object.keys(zip.files).filter((f) => /^word\/(header|footer)\d*\.xml$/.test(f));
  const parts: [string, Doc][] = [['word/document.xml', doc]];
  for (const f of others) {
    const d = await part(zip, f);
    if (d) parts.push([f, d]);
  }
  const NAMES: Record<string, string> = { lecturer: 'tutor', teacher: 'tutor', course: 'unit', content: 'subtopics', materials: 'resources', total: 'marks' };
  for (const [name, d] of parts)
    for (const p of all(d, 'p')) {
      for (let guard = 0; guard < 50; guard += 1) {
        const { text } = lettersOf(p);
        const m = /\{\{\s*([\w -]+?)\s*\}\}/.exec(text);
        if (!m) break;
        braces = true;
        const asked = m[1].toLowerCase().replace(/[ _-]+(\w)/g, (_, c: string) => c.toUpperCase());
        const key = asked in fields || texts.has(asked) ? asked : (NAMES[asked] ?? asked);
        const own = name === 'word/document.xml' && text.trim() === m[0] ? blocks(key) : undefined;
        placed.add(key);
        if (own?.length) {
          p.replaceWith(...own);
          break;
        }
        replaceLetters(p, m.index, m.index + m[0].length, short(key));
      }
    }

  if (!braces) {
    // 2. Tables: the empty cell beside a label, or below it.
    if (content.stages.length) for (const tbl of all(doc, 'tbl')) if (!placed.has('steps') && fillSteps(tbl, content.stages)) placed.add('steps');
    for (const tbl of all(doc, 'tbl')) {
      const rows = kids(tbl, 'tr').map((tr) => kids(tr, 'tc'));
      const done = new Set<Element>();
      rows.forEach((row, r) =>
        row.forEach((cell, c) => {
          const own = textOf(cell);
          const key = keyOf(own, keys);
          if (!key || done.has(cell)) return;
          const beside = row[c + 1];
          const below = rows[r + 1]?.length === row.length ? rows[r + 1][c] : undefined;
          const place = [beside, below].find((x) => x && !done.has(x) && isEmpty(x));
          if (place) {
            fillCell(place, blocks(key), short(key));
            done.add(place);
            labelled.add(cell);
            placed.add(key);
          } else if (/[:：]\s*$/.test(own) && !(beside && !keyOf(textOf(beside), new Set(Object.keys(LABELS))) && row.length === 2)) {
            const p = all(cell, 'p').filter((x) => lettersOf(x).text.trim()).pop()!;
            const long = blocks(key);
            if (long?.length) cell.append(...long, make(doc, 'p'));
            else replaceLetters(p, lettersOf(p).text.length, lettersOf(p).text.length, ` ${short(key)}`);
            labelled.add(cell);
            placed.add(key);
          }
        }),
      );
    }
    // 3. "Date: ______" in a line, and headings with room under them.
    for (const p of all(doc, 'p')) {
      if (!p.isConnected || [...labelled].some((cell) => cell.contains(p))) continue;
      const { text } = lettersOf(p);
      if (!text.trim()) continue;
      const heading = p.parentElement === body ? keyOf(text, keys) : null;
      if (heading && made.has(heading)) {
        const empty: Element[] = [];
        for (let n = p.nextElementSibling; n && n.localName === 'p' && BLANK.test(textOf(n)) && !n.getElementsByTagNameNS(W, 'sectPr').length && !n.getElementsByTagNameNS(W, 'drawing').length; n = n.nextElementSibling) empty.push(n);
        const next = (empty[empty.length - 1] ?? p).nextElementSibling;
        if (empty.length || !next || next.localName === 'sectPr' || keyOf(textOf(next), new Set(Object.keys(LABELS)))) {
          p.after(...blocks(heading)!);
          empty.forEach((n) => n.remove());
          placed.add(heading);
          continue;
        }
      }
      // From the end, so that the places before keep their numbers.
      for (const x of labelsIn(text, keys).reverse()) {
        const value = short(x.key);
        if (!value) continue;
        const after = lettersOf(p).text.slice(x.to);
        replaceLetters(p, x.from, x.to, ` ${value}${after && !/^\s/.test(after) ? ' ' : ''}`);
        placed.add(x.key);
      }
    }
  }

  // 4. What has no place yet, at the end.
  const added: string[] = [];
  const last = kids(body, 'sectPr').pop() ?? null;
  for (const t of texts.values()) {
    const own = placed.has(t.key) ? undefined : blocks(t.key);
    if (!own?.length) continue;
    if (t.title) {
      const p = make(doc, 'p');
      const run = make(doc, 'r');
      const look = make(doc, 'rPr');
      look.append(make(doc, 'b'));
      run.append(look);
      putText(run, t.title);
      p.append(run);
      own.unshift(p);
    }
    const before = t.key === 'instructions' && start?.parentNode === body ? start : last;
    for (const n of own) body.insertBefore(n, before);
    if (before === last) added.push(t.title || t.key);
  }
  if (content.draft) {
    const p = make(doc, 'p');
    const run = make(doc, 'r');
    const look = make(doc, 'rPr');
    look.append(make(doc, 'b'), make(doc, 'color', { val: 'B45309' }));
    run.append(look);
    putText(run, 'DRAFT, not yet reviewed');
    p.append(run);
    body.insertBefore(p, body.firstChild);
  }
  for (const [name, d] of parts) write(zip, name, d);
  await plainDocument(zip);
  return { blob: await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), placed: [...placed], added };
}

const isEmpty = (tc: Element) => BLANK.test(textOf(tc)) && !tc.getElementsByTagNameNS(W, 'drawing').length && !kids(tc, 'tbl').length;
function fillCell(tc: Element, long: Element[] | undefined, value: string): void {
  const ps = kids(tc, 'p');
  if (long?.length) {
    ps.forEach((p) => p.remove());
    tc.append(...long);
    // A cell has to end with a paragraph.
    if (long[long.length - 1].localName !== 'p') tc.append(make(tc.ownerDocument as Doc, 'p'));
    return;
  }
  const p = ps[0] ?? tc.appendChild(make(tc.ownerDocument as Doc, 'p'));
  replaceLetters(p, 0, lettersOf(p).text.length, value);
  ps.slice(1).forEach((x) => x.remove());
}

const COLUMN: [keyof LessonStage, RegExp][] = [
  ['tutor', /\b(teacher|tutor|lecturer|facilitator|instructor|trainer)/],
  ['learners', /\b(learner|student|trainee|pupil)/],
  ['minutes', /\b(time|minutes|min|duration)\b/],
  ['title', /\b(step|stage|phase|section|content|activity|part)\b/],
];
/** The table of the steps, known by its headings; its empty rows are used and more are added as needed. */
function fillSteps(tbl: Element, stages: LessonStage[]): boolean {
  const rows = kids(tbl, 'tr');
  for (const [r, tr] of rows.entries()) {
    const head = kids(tr, 'tc').map((c) => {
      const t = plain(textOf(c));
      return t.length < 60 ? (COLUMN.find(([, re]) => re.test(t))?.[0] ?? null) : null;
    });
    const known = new Set(head.filter(Boolean));
    if (!known.has('tutor') && !known.has('learners')) continue;
    if (known.size < 2) continue;
    const free = rows.slice(r + 1).filter((x) => kids(x, 'tc').length === head.length && kids(x, 'tc').every(isEmpty));
    const model = (free[0] ?? tr).cloneNode(true) as Element;
    if (!free.length) for (const c of kids(model, 'tc')) kids(c, 'p').forEach((p, i) => (i ? p.remove() : kids(p, 'r').forEach((x) => x.remove())));
    let after: Element = free[0]?.previousElementSibling ?? tr;
    for (const s of stages) {
      const row = model.cloneNode(true) as Element;
      const cells = kids(row, 'tc');
      const used = new Set<string>();
      head.forEach((key, i) => {
        if (!key || used.has(key)) return;
        used.add(key);
        // A form without a column for the name of the step keeps it with what the tutor does.
        const value = key === 'minutes' ? `${s.minutes} min` : key === 'tutor' && !known.has('title') ? `${s.title}: ${s.tutor}` : String(s[key]);
        fillCell(cells[i], undefined, value.replace(/\n+/g, '; '));
      });
      after.after(row);
      after = row;
    }
    free.forEach((x) => x.remove());
    return true;
  }
  return false;
}

/** Brings paragraphs of a document made by the app into the form, with their pictures, links, numbers and styles. */
async function contentImporter(zip: Zip, doc: Doc) {
  const relsName = 'word/_rels/document.xml.rels';
  const rels = (await part(zip, relsName)) ?? (new DOMParser().parseFromString(`<Relationships xmlns="${REL}"/>`, 'application/xml') as Doc);
  const types = (await part(zip, '[Content_Types].xml'))!;
  const styles = await part(zip, 'word/styles.xml');
  let numbering = await part(zip, 'word/numbering.xml');
  let count = 0;
  const addRel = (type: string, target: string, external = false) => {
    const id = `rDtp${(count += 1)}`;
    const el = rels.createElementNS(REL, 'Relationship');
    el.setAttribute('Id', id);
    el.setAttribute('Type', type);
    el.setAttribute('Target', target);
    if (external) el.setAttribute('TargetMode', 'External');
    rels.documentElement.append(el);
    return id;
  };
  const addType = (kind: 'Default' | 'Override', key: string, type: string) => {
    const attr = kind === 'Default' ? 'Extension' : 'PartName';
    if (Array.from(types.getElementsByTagNameNS(TYPES, kind)).some((x) => x.getAttribute(attr)?.toLowerCase() === key.toLowerCase())) return;
    const el = types.createElementNS(TYPES, kind);
    el.setAttribute(attr, key);
    el.setAttribute('ContentType', type);
    // Defaults stand before overrides.
    if (kind === 'Default') types.documentElement.prepend(el);
    else types.documentElement.append(el);
  };
  return async (blob: Blob): Promise<Element[]> => {
    const from = await readZip(await blob.arrayBuffer());
    const source = (await part(from, 'word/document.xml'))!;
    const nodes = Array.from(all(source, 'body')[0].childNodes)
      .filter((n): n is Element => n.nodeType === 1 && (n as Element).localName !== 'sectPr')
      .map((n) => doc.importNode(n, true));
    while (nodes.length > 1 && nodes[nodes.length - 1].localName === 'p' && !nodes[nodes.length - 1].childNodes.length) nodes.pop();
    const every = nodes.flatMap((n) => [n, ...Array.from(n.getElementsByTagName('*'))]);
    // Links and pictures
    const own = new Map(Array.from((await part(from, relsName))?.getElementsByTagNameNS(REL, 'Relationship') ?? []).map((x) => [x.getAttribute('Id')!, x]));
    const moved = new Map<string, string>();
    for (const el of every)
      for (const a of Array.from(el.attributes)) {
        const rel = a.namespaceURI === R ? own.get(a.value) : undefined;
        if (!rel) continue;
        if (!moved.has(a.value)) {
          const target = rel.getAttribute('Target')!;
          const type = rel.getAttribute('Type')!;
          if (rel.getAttribute('TargetMode') === 'External') moved.set(a.value, addRel(type, target, true));
          else {
            const ext = target.split('.').pop()!.toLowerCase();
            const name = `media/dtp${(count += 1)}.${ext}`;
            zip.file(`word/${name}`, await from.file(`word/${target}`)!.async('uint8array'));
            addType('Default', ext, ext === 'png' ? 'image/png' : 'image/jpeg');
            moved.set(a.value, addRel(type, name));
          }
        }
        el.setAttributeNS(R, a.name, moved.get(a.value)!);
      }
    // Every drawing needs a number of its own.
    for (const el of every) if (el.localName === 'docPr') el.setAttribute('id', String(9000 + (count += 1)));
    // Numbered lists
    const used = every.filter((el) => el.localName === 'numId' && el.namespaceURI === W);
    const lists = used.length ? await part(from, 'word/numbering.xml') : null;
    if (lists) {
      if (!numbering) {
        numbering = new DOMParser().parseFromString(`<w:numbering xmlns:w="${W}"/>`, 'application/xml') as Doc;
        addType('Override', '/word/numbering.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml');
        addRel('http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering', 'numbering.xml');
      }
      const root = numbering.documentElement;
      const id = (el: Element, name: string) => Number(el.getAttributeNS(W, name) ?? 0);
      const free = Math.max(0, ...kids(root, 'abstractNum').map((x) => id(x, 'abstractNumId')), ...kids(root, 'num').map((x) => id(x, 'numId'))) + 1;
      const wanted = new Set(used.map((x) => id(x, 'val')));
      const nums = kids(lists.documentElement, 'num').filter((x) => wanted.has(id(x, 'numId')));
      const abstract = new Set(nums.map((x) => id(kids(x, 'abstractNumId')[0], 'val')));
      const firstNum = kids(root, 'num')[0] ?? null;
      for (const a of kids(lists.documentElement, 'abstractNum').filter((x) => abstract.has(id(x, 'abstractNumId')))) {
        const copy = numbering.importNode(a, true);
        copy.setAttributeNS(W, 'w:abstractNumId', String(free + id(a, 'abstractNumId')));
        kids(copy, 'nsid').forEach((x) => x.remove());
        root.insertBefore(copy, firstNum);
      }
      const end = kids(root, 'numIdMacAtCleanup')[0] ?? null;
      for (const n of nums) {
        const copy = numbering.importNode(n, true);
        copy.setAttributeNS(W, 'w:numId', String(free + id(n, 'numId')));
        kids(copy, 'abstractNumId')[0].setAttributeNS(W, 'w:val', String(free + id(kids(n, 'abstractNumId')[0], 'val')));
        root.insertBefore(copy, end);
      }
      for (const el of used) el.setAttributeNS(W, 'w:val', String(free + id(el, 'val')));
      write(zip, 'word/numbering.xml', numbering);
    }
    // Styles the form does not have
    const given = await part(from, 'word/styles.xml');
    if (styles && given) {
      const has = new Set(all(styles, 'style').map((x) => x.getAttributeNS(W, 'styleId')));
      const need = every.filter((el) => el.namespaceURI === W && /^(pStyle|rStyle|tblStyle)$/.test(el.localName)).map((el) => el.getAttributeNS(W, 'val'));
      for (const name of new Set(need)) {
        const style = has.has(name) ? undefined : all(given, 'style').find((x) => x.getAttributeNS(W, 'styleId') === name);
        if (!style) continue;
        const copy = styles.importNode(style, true);
        kids(copy, 'basedOn').forEach((x) => !has.has(x.getAttributeNS(W, 'val')) && x.remove());
        styles.documentElement.append(copy);
      }
      write(zip, 'word/styles.xml', styles);
    }
    write(zip, relsName, rels);
    write(zip, '[Content_Types].xml', types);
    return nodes;
  };
}

/** A template (.dotx) becomes a document. */
async function plainDocument(zip: Zip): Promise<void> {
  const xml = await zip.file('[Content_Types].xml')!.async('string');
  zip.file('[Content_Types].xml', xml.replace('wordprocessingml.template.main+xml', 'wordprocessingml.document.main+xml'));
}

// ------------------------------------------------------- what goes into one --

const common = (ws: Workspace, unit: Unit | undefined, className: string): Record<string, string> => ({
  institution: ws.settings.institution,
  department: ws.settings.department,
  tutor: ws.settings.tutorName,
  programme: ws.programmes.find((p) => p.id === unit?.programmeId)?.title ?? '',
  unit: unit?.title ?? '',
  code: unit?.code ?? '',
  class: className,
  year: unit?.year ? String(unit.year) : '',
  semester: unit?.semester ? String(unit.semester) : '',
  academicYear: ws.settings.academicYear,
});

export function examContent(ws: Workspace, paper: Paper, unit: Unit | undefined, className: string, print: PrintOptions): FormContent {
  return {
    fields: { ...common(ws, unit, className), academicYear: paper.academicYear || ws.settings.academicYear, title: paper.title, assessment: KIND_LABEL[paper.kind], duration: paper.duration, marks: fmt(paperMarks(paper)) },
    body: [
      { key: 'instructions', title: 'Instructions to candidates', markdown: paper.instructions.split(/\n+/).map((l) => l.trim()).filter(Boolean).map((l) => `- ${l}`).join('\n') },
      { key: 'questions', title: '', markdown: paperToMarkdown(paper, { institution: '' }, 'paper', { ...print, questionsOnly: true }) },
    ],
    stages: [],
    draft: paper.status !== 'final',
  };
}

export function planContent(ws: Workspace, l: SchemeLesson, unit: Unit, className: string): FormContent {
  const list = (items: string[]) => items.map((x) => `- ${x.replace(/\n+/g, ' ')}`).join('\n');
  const { plan } = l;
  const stages = plan?.stages ?? [];
  const cell = (s: string) => s.replace(/\|/g, '/').replace(/\s*\n+\s*/g, '; ').trim() || ' ';
  return {
    fields: { ...common(ws, unit, className), topic: lessonTitle(l), lesson: String(l.number), week: String(l.week), date: l.session?.date ?? '', time: l.session ? `${l.session.lesson.start}–${l.session.lesson.end}` : '', room: l.session?.lesson.room ?? '', duration: `${planMinutes(l)} minutes` },
    body: [
      { key: 'objectives', title: 'Objectives', markdown: list(objectivesOf(l)) },
      { key: 'subtopics', title: 'Content', markdown: list(l.subtopics) },
      { key: 'methods', title: 'Methods', markdown: list(plan?.methods.length ? plan.methods : unit.teachingMethods) },
      { key: 'resources', title: 'Books and materials', markdown: list(plan?.resources ?? []) },
      { key: 'steps', title: 'Steps', markdown: stages.length ? ['| Step | Minutes | What the tutor does | What the learners do |', '|---|---|---|---|', ...stages.map((s) => `| ${cell(s.title)} | ${s.minutes} | ${cell(s.tutor)} | ${cell(s.learners)} |`)].join('\n') : '' },
      { key: 'evaluation', title: 'Assessment', markdown: plan?.assessment ?? '' },
      { key: 'homework', title: 'Homework', markdown: plan?.homework ?? '' },
    ],
    stages,
    draft: plan?.status !== 'final',
  };
}

/** The names that can stand in double braces, for each kind of form. */
export const FORM_NAMES: Record<'exam' | 'plan', string[]> = {
  exam: ['institution', 'department', 'tutor', 'programme', 'unit', 'code', 'class', 'year', 'semester', 'academicYear', 'title', 'assessment', 'duration', 'marks', 'instructions', 'questions'],
  plan: ['institution', 'department', 'tutor', 'programme', 'unit', 'code', 'class', 'year', 'semester', 'academicYear', 'topic', 'lesson', 'week', 'date', 'time', 'room', 'duration', 'objectives', 'subtopics', 'methods', 'resources', 'steps', 'evaluation', 'homework'],
};
