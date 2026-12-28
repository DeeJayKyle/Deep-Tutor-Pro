import { aiMayRead, HELD_BACK } from '../lib/private';
import { z } from 'zod';
import type { PaperKind, Plan, PlanStep, Topic, Unit, Workspace } from '../lib/model';
import { ai } from '../lib/ai/router';
import type { Turn } from '../lib/ai/types';
import { findLinks, fromLink, readLink } from '../lib/links';
import { driveKey } from '../lib/ai/key';
import { listDrive } from '../lib/drive';
import { buildDocument, exportDocument, fileName, saveBlob } from '../lib/exporters';
import { belongings, needsOutline, removeProgramme, removeUnits, sortUnits, withTopics } from '../lib/curriculum';
import { KIND_LABEL, paperToMarkdown } from '../lib/papers';
import { scopeLabel, unitsIn, type Scope } from '../lib/scope';
import { fingerprint, now, uid, unitLabel } from '../lib/workspace';
import { autopilot, autopilotAdd, autopilotPause, autopilotResume, canPause, canResume, organise } from './autopilot';
import { lookUpBooks } from './books';
import { createAll, TASK_LABEL, TASKS, toCreate, type Task } from './create';
import { analyseUnits, generateUnitNotes, suggestOutline } from './curriculumJobs';
import { refreshNotes } from './freshness';
import { docMeta, plural, programmeTitle } from './helpers';
import { allJobs, anyHeld, anyRunning, defineJob, pauseJob, resumeJob, startJob } from './jobs';
import { CATEGORY_LABEL } from './library';
import { revisePaper, writePaper, writeQuestions } from './papers';
import { navigate } from './router';
import { patch, setSettings, store, update, upsert } from './store';
import { tidyLibrary } from './tidy';

// The assistant works the app: the AI turns the tutor's words into steps from
// the list below, each is checked against the workspace, the tutor sees them
// in plain words and says yes, and only then are they carried out, with the
// same functions the buttons use. Students and marks are left out on purpose:
// their names would have to be sent to Google.

const text = z.string().trim();
const few = z.array(z.string()).max(400);
const n = z.coerce.number();
const kinds = Object.keys(KIND_LABEL) as [PaperKind, ...PaperKind[]];
const scope = { programme: text.optional(), year: n.int().min(1).max(10).optional(), semester: n.int().min(0).max(4).optional(), unit: text.optional() };

const Action = z.discriminatedUnion('do', [
  z.object({ do: z.literal('create'), what: z.array(z.enum(TASKS)).min(1), ...scope }),
  z.object({ do: z.literal('write_notes'), unit: text, topics: few.optional(), instructions: text.optional() }),
  z.object({ do: z.literal('write_questions'), unit: text, topics: few.optional(), count: n.int().min(1).max(60).catch(10), instructions: text.optional() }),
  z.object({ do: z.literal('write_paper'), unit: text, kind: z.enum(kinds), topics: few.optional(), instructions: text.optional(), difficulty: z.enum(['easy', 'moderate', 'hard', 'mixed']).optional().catch(undefined), duration: text.optional() }),
  z.object({ do: z.literal('revise_note'), note: text, instruction: text.min(3) }),
  z.object({ do: z.literal('revise_paper'), paper: text, instruction: text.min(3) }),
  z.object({ do: z.literal('update_notes'), online: z.boolean().catch(true), note: text.optional(), ...scope }),
  z.object({ do: z.literal('find_books'), ...scope }),
  z.object({ do: z.literal('find_curriculum'), query: text.min(3) }),
  z.object({ do: z.literal('import_curriculum'), reference: text }),
  z.object({ do: z.literal('add_link'), url: text.min(5) }),
  z.object({ do: z.literal('tidy_library') }),
  z.object({ do: z.literal('tasks'), state: z.enum(['pause', 'resume']) }),
  z.object({ do: z.literal('outline'), unit: text, from: z.enum(['curriculum', 'suggestion']).catch('suggestion') }),
  z.object({ do: z.literal('add_unit'), programme: text.optional(), title: text.min(2), code: text.catch(''), year: n.int().min(1).max(10).catch(1), semester: n.int().min(0).max(4).catch(1), hours: n.min(0).max(2000).catch(0) }),
  z.object({ do: z.literal('edit_unit'), unit: text, title: text.min(2).optional(), code: text.optional(), year: n.int().min(1).max(10).optional(), semester: n.int().min(0).max(4).optional(), credits: n.min(0).max(100).optional(), hours: n.min(0).max(2000).optional(), description: text.optional(), books: few.optional(), programme: text.optional() }),
  z.object({ do: z.literal('add_topic'), unit: text, title: text.min(2), hours: n.min(0).max(500).catch(2), objectives: few.catch([]), subtopics: few.catch([]), position: n.int().min(1).optional() }),
  z.object({ do: z.literal('edit_topic'), topic: text, title: text.min(2).optional(), hours: n.min(0).max(500).optional(), objectives: few.optional(), subtopics: few.optional(), practicals: text.optional(), position: n.int().min(1).optional() }),
  z.object({ do: z.literal('add_class'), programme: text, year: n.int().min(1).max(10), name: text.optional() }),
  z.object({ do: z.literal('rename'), id: text, name: text.min(2) }),
  z.object({ do: z.literal('link_reference'), reference: text, unit: text, linked: z.boolean().catch(true) }),
  z.object({ do: z.literal('approve'), id: text, approved: z.boolean().catch(true) }),
  z.object({ do: z.literal('delete'), id: text }),
  z.object({ do: z.literal('settings'), noteDetail: z.enum(['brief', 'standard', 'comprehensive']).optional(), theme: z.enum(['light', 'dark', 'system']).optional(), institution: text.optional(), department: text.optional(), academicYear: text.optional(), instructions: text.max(4000).optional(), noteInstructions: text.max(4000).optional(), paperInstructions: text.max(4000).optional() }),
  z.object({ do: z.literal('export'), id: text, format: z.enum(['docx', 'pdf', 'pptx']).catch('docx'), scheme: z.boolean().catch(false) }),
  z.object({ do: z.literal('open'), id: text }),
]);
export type Action = z.infer<typeof Action>;

/** The same list, for the AI. */
export const ACTIONS = `{"do":"create","what":["plans","notes","questions","quiz","test","coursework","assignment","practical","exam","books"],"programme":"P1","year":1,"semester":2,"unit":"U1"}: write everything of these kinds that is still missing; leave out programme, year, semester and unit to cover all; "plans" are the lesson plans of the scheme of work, which the app lays out by itself from the outline and the timetable
{"do":"write_notes","unit":"U1","topics":["T1.2"],"instructions":""}: write or rewrite the draft notes of these topics
{"do":"write_questions","unit":"U1","topics":["T1.2"],"count":10,"instructions":""}: questions with solutions for the question bank, count per topic
{"do":"write_paper","unit":"U1","kind":"exam|coursework|assignment|test|quiz|practical","topics":["T1.2"],"difficulty":"easy|moderate|hard|mixed","duration":"2 hours","instructions":""}: leave out topics to cover the whole unit
{"do":"revise_note","note":"N1","instruction":""}: change notes as told
{"do":"revise_paper","paper":"X1","instruction":""}: change a paper as told
{"do":"update_notes","note":"N1","online":true,"programme":"P1","year":1,"semester":1,"unit":"U1"}: bring notes up to date from new library documents and, with online, from new advances on the web
{"do":"find_books","programme":"P1","year":1,"semester":1,"unit":"U1"}: look up the books the curriculum recommends online
{"do":"find_curriculum","query":"Diploma in Pharmacy curriculum Uganda"}: search the web for a curriculum or syllabus that is not in the library; query says which course, level, country or institution
{"do":"import_curriculum","reference":"R1"}: make a programme with its years, semesters, classes and course units from a curriculum in the library
{"do":"add_link","url":"https://..."}: read a document or shared folder into the library, only from a link the lecturer gave
{"do":"tidy_library"}: remove copies of the same document and sort documents by kind and course unit
{"do":"tasks","state":"pause|resume"}: pause or continue all work that is going on in the background
{"do":"outline","unit":"U1","from":"curriculum|suggestion"}: read the unit's outline from the curriculum again, or suggest one for a unit without topics
{"do":"add_unit","programme":"P1","title":"","code":"","year":1,"semester":1,"hours":45}
{"do":"edit_unit","unit":"U1","title":"","code":"","year":1,"semester":1,"credits":3,"hours":45,"description":"","books":[""],"programme":"P1"}: only the fields that change
{"do":"add_topic","unit":"U1","title":"","hours":2,"objectives":[""],"subtopics":[""],"position":3}
{"do":"edit_topic","topic":"T1.2","title":"","hours":2,"objectives":[""],"subtopics":[""],"practicals":"","position":1}: only the fields that change
{"do":"add_class","programme":"P1","year":1,"name":""}
{"do":"rename","id":"N1","name":""}: a programme, unit, class, note, paper or library document
{"do":"link_reference","reference":"R1","unit":"U1","linked":true}
{"do":"approve","id":"N1","approved":true}: notes or a paper; false unlocks it
{"do":"delete","id":"N1"}: a programme, unit, topic, class, note, paper or library document
{"do":"settings","noteDetail":"brief|standard|comprehensive","theme":"light|dark|system","institution":"","department":"","academicYear":"","instructions":"","noteInstructions":"","paperInstructions":""}: the three instructions are standing orders to the AI for all work, for notes, and for papers
{"do":"export","id":"N1","format":"docx|pdf|pptx","scheme":false}: notes or a paper as a file; scheme for the marking scheme
{"do":"open","id":"U1"}: show it, or one of the screens home, curriculum, units, library, scheme, timetable, department, notes, assessments, bank, students, settings`;

// ------------------------------------------------------- what can be meant --

type Kind = 'programme' | 'unit' | 'topic' | 'class' | 'note' | 'paper' | 'reference';
export interface Target {
  kind: Kind;
  id: string;
  /** For a topic. */
  unitId?: string;
}

/** Short names for everything, and the list the AI chooses from. */
export function describe(ws: Workspace, budget = 60_000): { listing: string; targets: Map<string, Target> } {
  const targets = new Map<string, Target>();
  const lines: string[] = [];
  const say = (line: string) => lines.push(line.replace(/\s+/g, ' ').slice(0, 220));
  ws.programmes.forEach((p, i) => {
    targets.set(`P${i + 1}`, { kind: 'programme', id: p.id });
    say(`P${i + 1} programme: ${p.title}`);
  });
  const pOf = new Map(ws.programmes.map((p, i) => [p.id, `P${i + 1}`]));
  ws.classes.forEach((c, i) => {
    targets.set(`C${i + 1}`, { kind: 'class', id: c.id });
    say(`C${i + 1} class: ${c.name} (year ${c.year}${c.programmeId ? `, ${pOf.get(c.programmeId) ?? ''}` : ''})`);
  });
  const uOf = new Map<string, string>();
  sortUnits(ws.units).forEach((u, i) => {
    const id = `U${i + 1}`;
    uOf.set(u.id, id);
    targets.set(id, { kind: 'unit', id: u.id });
    say(`${id} unit: ${unitLabel(u)} (${[u.programmeId && pOf.get(u.programmeId), `year ${u.year}`, u.semester && `semester ${u.semester}`].filter(Boolean).join(', ')})`);
    u.topics.forEach((t, k) => {
      targets.set(`T${i + 1}.${k + 1}`, { kind: 'topic', id: t.id, unitId: u.id });
      say(`  T${i + 1}.${k + 1} topic: ${t.title} (${t.hours} h)`);
    });
  });
  ws.papers.forEach((p, i) => {
    targets.set(`X${i + 1}`, { kind: 'paper', id: p.id });
    say(`X${i + 1} ${KIND_LABEL[p.kind]}: ${p.title} (${uOf.get(p.unitId) ?? 'no unit'}, ${p.status === 'final' ? 'approved' : 'draft'})`);
  });
  ws.references.forEach((r, i) => {
    targets.set(`R${i + 1}`, { kind: 'reference', id: r.id });
    say(`R${i + 1} library document: ${r.name} [${CATEGORY_LABEL[r.category]}]${r.unitIds.length ? ` (${r.unitIds.map((x) => uOf.get(x)).filter(Boolean).slice(0, 6).join(', ')})` : ''}`);
  });
  ws.notes.forEach((x, i) => {
    targets.set(`N${i + 1}`, { kind: 'note', id: x.id });
    say(`N${i + 1} notes: ${x.title} (${uOf.get(x.unitId) ?? 'no unit'}, ${x.status === 'final' ? 'approved' : 'draft'})`);
  });
  let listing = lines.join('\n');
  if (listing.length > budget) listing = `${listing.slice(0, listing.lastIndexOf('\n', budget))}\n(the rest does not fit; ask for the exact name if it is not listed)`;
  return { listing: listing || '(empty)', targets };
}

// ------------------------------------------------------------ from words to steps --

const SCREENS: Record<string, string> = { home: '/', curriculum: '/curriculum', units: '/units', library: '/library', scheme: '/scheme', timetable: '/timetable', department: '/department', notes: '/notes', assessments: '/assessments', bank: '/bank', students: '/students', settings: '/settings' };
const COMMAND = /\b(creat|mak|writ|generat|add|delet|remov|renam|mov|chang|edit|updat|set|approv|unlock|open|show|export|download|find|look|link|unlink|attach|prepar|draft|writ|draw|search|look|import|tidy|sort|organi[sz]|clean|paus|resum|continu|stop|plan|giv|produc|compos|assign|upload|read|revis|rewrit|shorten|expand|simplif|replac|put|build|suggest|regenerat|refresh|start|run|do|fix|correct|extract|complet|finish|fill|turn|switch|use)(e|es|ed|ing|s|y|ify|te|it)?\b/i;
/** Whether a message may ask for something to be done; the AI makes the decision. */
export const soundsLikeCommand = (message: string): boolean => COMMAND.test(message) || Object.values(TASK_LABEL).some((l) => message.toLowerCase().includes(l.toLowerCase()));

class Refused extends Error {}

/** The action with real ids, and in words. Throws when it does not fit the workspace. */
function check(ws: Workspace, raw: unknown, targets: Map<string, Target>, given: string[]): PlanStep {
  const action = Action.parse(raw);
  const find = (id: string, ...wanted: Kind[]): Target => {
    const t = targets.get(id.trim().toUpperCase());
    if (!t || (wanted.length && !wanted.includes(t.kind))) throw new Refused(`There is no ${wanted.join(' or ') || 'item'} “${id}”.`);
    return t;
  };
  const nameOf = (t: Target): string => {
    if (t.kind === 'topic') return ws.units.find((u) => u.id === t.unitId)?.topics.find((x) => x.id === t.id)?.title ?? '';
    if (t.kind === 'unit') return unitLabel(ws.units.find((u) => u.id === t.id)!);
    if (t.kind === 'class') return ws.classes.find((x) => x.id === t.id)!.name;
    if (t.kind === 'reference') return ws.references.find((x) => x.id === t.id)!.name;
    const list = t.kind === 'programme' ? ws.programmes : t.kind === 'note' ? ws.notes : ws.papers;
    return list.find((x) => x.id === t.id)!.title;
  };
  const out: Record<string, unknown> = { ...action };
  const real = (key: string, id: string | undefined, ...wanted: Kind[]): string => {
    if (!id) return '';
    const t = find(id, ...wanted);
    out[key] = t.id;
    return nameOf(t);
  };
  const scopeOf = (a: { programme?: string; year?: number; semester?: number; unit?: string }): string => {
    real('programme', a.programme, 'programme');
    real('unit', a.unit, 'unit');
    const s = toScope(out);
    if (!unitsIn(ws, s).length) throw new Refused(`There are no course units in ${scopeLabel(ws, s)}.`);
    return scopeLabel(ws, s);
  };
  const topicsOf = (unitId: string, ids: string[] | undefined): string => {
    const topics = (ids ?? []).map((id) => find(id, 'topic')).filter((t) => t.unitId === unitId);
    if (ids?.length && !topics.length) throw new Refused('These topics are not in that unit.');
    out.topics = topics.map((t) => t.id);
    return topics.length ? (topics.length > 3 ? plural(topics.length, 'topic') : topics.map((t) => `“${nameOf(t)}”`).join(', ')) : 'all topics';
  };
  const extra = (s?: string) => (s ? ` (${s})` : '');
  const draftOnly = (kind: 'note' | 'paper', id: string) => {
    if ((kind === 'note' ? ws.notes : ws.papers).find((x) => x.id === id)?.status === 'final') throw new Refused(`${kind === 'note' ? 'These notes are' : 'This paper is'} approved and locked. Unlock first.`);
  };
  const done = (words: string): PlanStep => ({ action: out, text: words });

  switch (action.do) {
    case 'create': {
      const where = scopeOf(action);
      const items = toCreate(ws, toScope(out), action.what);
      if (!items.length) throw new Refused(`Nothing of that is missing in ${where}.`);
      return done(`Create the missing ${action.what.map((t) => TASK_LABEL[t].toLowerCase()).join(', ')} for ${where} (${plural(items.length, 'piece')} so far)`);
    }
    case 'write_notes': {
      const unit = real('unit', action.unit, 'unit');
      const which = topicsOf(out.unit as string, action.topics);
      if (!ws.units.find((u) => u.id === out.unit)!.topics.length) throw new Refused(`${unit} has no topics yet.`);
      return done(`Write lecture notes for ${which} of ${unit}${extra(action.instructions)}; existing drafts for them are replaced, and the text before is kept under “Earlier versions”`);
    }
    case 'write_questions': {
      const unit = real('unit', action.unit, 'unit');
      const which = topicsOf(out.unit as string, action.topics);
      return done(`Write ${plural(action.count, 'bank question')} per topic on ${which} of ${unit}${extra(action.instructions)}`);
    }
    case 'write_paper': {
      const unit = real('unit', action.unit, 'unit');
      const which = topicsOf(out.unit as string, action.topics);
      return done(`Set a new ${KIND_LABEL[action.kind].toLowerCase()} for ${unit} on ${which}${extra([action.difficulty, action.duration, action.instructions].filter(Boolean).join(', '))}`);
    }
    case 'revise_note': {
      const name = real('note', action.note, 'note');
      draftOnly('note', out.note as string);
      return done(`Change the notes “${name}”: ${action.instruction}`);
    }
    case 'revise_paper': {
      const name = real('paper', action.paper, 'paper');
      draftOnly('paper', out.paper as string);
      return done(`Change the paper “${name}”: ${action.instruction}`);
    }
    case 'update_notes': {
      const name = action.note ? `“${real('note', action.note, 'note')}”` : `the notes of ${scopeOf(action)}`;
      return done(`Bring ${name} up to date from the library${action.online ? ' and look online for new advances' : ''}`);
    }
    case 'find_books':
      return done(`Look up the recommended books of ${scopeOf(action)} online`);
    case 'find_curriculum':
      return done(`Search the web for “${action.query}”`);
    case 'import_curriculum': {
      const name = real('reference', action.reference, 'reference');
      const made = ws.programmes.find((p) => p.sourceReferenceId === out.reference);
      if (made) throw new Refused(`“${made.title}” was already made from “${name}”.`);
      if (!ws.references.find((r) => r.id === out.reference)!.text.trim()) throw new Refused(`“${name}” has no text to read.`);
      if (!aiMayRead(ws.references.find((r) => r.id === out.reference)!)) throw new Refused(`“${name}”: ${HELD_BACK}`);
      return done(`Make a programme with its semesters, classes and course units from “${name}”`);
    }
    case 'add_link': {
      // Only what the tutor gave: never an address the AI came up with.
      const url = findLinks(action.url)[0];
      if (!url || !given.includes(url)) throw new Refused('Paste the link to the document in your message.');
      const link = readLink(url);
      if (link.kind === 'problem') throw new Refused(link.problem);
      out.url = url;
      return done(`Add what is at ${url} to the library`);
    }
    case 'tidy_library':
      return done('Remove copies from the library and sort its documents by kind and course unit');
    case 'tasks':
      return done(action.state === 'pause' ? 'Pause all background work' : 'Continue all paused work');
    case 'outline':
      return done(`${action.from === 'curriculum' ? 'Read the outline from the curriculum again' : 'Suggest an outline'} for ${real('unit', action.unit, 'unit')}`);
    case 'add_unit':
      return done(`Add the course unit ${[action.code, action.title].filter(Boolean).join(' ')} to ${real('programme', action.programme, 'programme') || ws.programmes[0]?.title || 'the workspace'}, year ${action.year}, semester ${action.semester}`);
    case 'edit_unit': {
      const unit = real('unit', action.unit, 'unit');
      const to = real('programme', action.programme, 'programme');
      const parts = [action.title && `title “${action.title}”`, action.code !== undefined && `code ${action.code || 'none'}`, action.year !== undefined && `year ${action.year}`, action.semester !== undefined && `semester ${action.semester}`, action.credits !== undefined && `${action.credits} credits`, action.hours !== undefined && `${action.hours} hours`, action.description !== undefined && 'a new description', action.books && plural(action.books.length, 'recommended book'), to && `programme ${to}`].filter(Boolean);
      if (!parts.length) throw new Refused('Nothing to change was given.');
      return done(`Change ${unit}: ${parts.join(', ')}`);
    }
    case 'add_topic':
      return done(`Add the topic “${action.title}” (${action.hours} h) to ${real('unit', action.unit, 'unit')}`);
    case 'edit_topic': {
      const t = find(action.topic, 'topic');
      Object.assign(out, { topic: t.id, unit: t.unitId });
      const parts = [action.title && `title “${action.title}”`, action.hours !== undefined && `${action.hours} hours`, action.objectives && plural(action.objectives.length, 'objective'), action.subtopics && plural(action.subtopics.length, 'subtopic'), action.practicals !== undefined && 'practicals', action.position && `moved to place ${action.position}`].filter(Boolean);
      if (!parts.length) throw new Refused('Nothing to change was given.');
      return done(`Change the topic “${nameOf(t)}”: ${parts.join(', ')}`);
    }
    case 'add_class':
      return done(`Add a year ${action.year} class${action.name ? ` “${action.name}”` : ''} to ${real('programme', action.programme, 'programme')}`);
    case 'rename': {
      const t = find(action.id);
      Object.assign(out, { id: t.id, kind: t.kind, unit: t.unitId });
      if (t.kind === 'note' || t.kind === 'paper') draftOnly(t.kind, t.id);
      return done(`Rename “${nameOf(t)}” to “${action.name}”`);
    }
    case 'link_reference': {
      const doc = real('reference', action.reference, 'reference');
      return done(`${action.linked ? 'Use' : 'No longer use'} “${doc}” for ${real('unit', action.unit, 'unit')}`);
    }
    case 'approve': {
      const t = find(action.id, 'note', 'paper');
      Object.assign(out, { id: t.id, kind: t.kind });
      return done(`${action.approved ? 'Approve' : 'Unlock'} “${nameOf(t)}”`);
    }
    case 'delete': {
      const t = find(action.id);
      Object.assign(out, { id: t.id, kind: t.kind, unit: t.unitId });
      const inUnits = t.kind === 'unit' ? [t.id] : t.kind === 'programme' ? ws.units.filter((u) => u.programmeId === t.id).map((u) => u.id) : [];
      const goes = belongings(ws, inUnits);
      const with_ = inUnits.length ? `${t.kind === 'programme' ? `, with ${plural(inUnits.length, 'unit')}` : ''}${goes ? `${t.kind === 'programme' ? ', ' : ', with '}${goes}` : ''}` : '';
      return done(`Delete the ${t.kind === 'reference' ? 'library document' : t.kind} “${nameOf(t)}”${with_}. It stays in the recycle bin for 30 days`);
    }
    case 'settings': {
      const { do: _do, ...changes } = action;
      const parts = Object.entries(changes).filter(([, v]) => v !== undefined);
      if (!parts.length) throw new Refused('No setting to change was given.');
      const LABEL: Record<string, string> = { noteDetail: 'detail of notes', theme: 'appearance', institution: 'institution', department: 'department', academicYear: 'academic year', instructions: 'standing instructions for all AI work', noteInstructions: 'standing instructions for notes', paperInstructions: 'standing instructions for papers' };
      return done(`Set ${parts.map(([k, v]) => `${LABEL[k]} to “${String(v)}”`).join(', ')}`);
    }
    case 'export': {
      const t = find(action.id, 'note', 'paper');
      Object.assign(out, { id: t.id, kind: t.kind });
      return done(`Save “${nameOf(t)}”${action.scheme && t.kind === 'paper' ? ' (marking scheme)' : ''} as ${{ docx: 'Word', pdf: 'PDF', pptx: 'PowerPoint' }[action.format]}`);
    }
    case 'open': {
      const screen = SCREENS[action.id.toLowerCase()];
      if (screen) return { action: { do: 'open', to: screen }, text: `Open ${action.id.toLowerCase()}`, link: screen };
      const t = find(action.id);
      const to = pathOf(t.kind, t.id, t.unitId);
      return { action: { do: 'open', to }, text: `Open “${nameOf(t)}”`, link: to };
    }
  }
}

const pathOf = (kind: Kind, id: string, unitId?: string) => ({ programme: `/programmes/${id}`, unit: `/units/${id}`, topic: `/units/${unitId}`, class: `/students/class/${id}`, note: `/notes/${id}`, paper: `/assessments/${id}`, reference: `/library/${id}` })[kind];
const toScope = (a: Record<string, unknown>): Scope => ({ programmeId: (a.programme as string) || undefined, year: a.year as number | undefined, semester: a.semester as number | undefined, unitId: (a.unit as string) || undefined });

export interface Understood {
  plan?: Plan;
  reply: string;
  model: string;
}

/** What the tutor wants done, as steps to agree to. No plan when it was not a request for the app. */
export async function understand(message: string, history: Turn[], signal?: AbortSignal): Promise<Understood> {
  const ws = store.get();
  const { listing, targets } = describe(ws);
  const res = await ai.command({ text: message, history: history.slice(-6), actions: ACTIONS, workspace: listing }, signal);
  const steps: PlanStep[] = [];
  const problems: string[] = [];
  const given = findLinks([...history.filter((t) => t.role === 'user').map((t) => t.content), message].join('\n'));
  for (const raw of res.actions) {
    try {
      steps.push(check(ws, raw, targets, given));
    } catch (err) {
      problems.push(err instanceof Refused ? err.message : 'One step was not clear enough to carry out.');
    }
  }
  const reply = [res.reply, ...new Set(problems)].filter(Boolean).join('\n\n');
  return steps.length ? { plan: { state: 'waiting', steps }, reply, model: res.model } : { reply, model: res.model };
}

// ----------------------------------------------------------------- doing it --

/** Longer AI work of one plan step, as a job, so that it survives a restart. Items are the action itself. */
defineJob<null>('assistant', 3, async (_payload, item, ctx) => {
  const a = JSON.parse(item) as { do: string; id: string; topic?: string; kind?: PaperKind; topics?: string[]; instruction?: string; instructions?: string; count?: number; difficulty?: 'easy' | 'moderate' | 'hard' | 'mixed'; duration?: string };
  const ws = store.get();
  if (a.do === 'write_questions') {
    ctx.step(`Writing questions on “${ws.units.find((u) => u.id === a.id)?.topics.find((t) => t.id === a.topic)?.title ?? 'a topic'}”…`);
    await writeQuestions({ unitId: a.id, topicId: a.topic!, count: a.count ?? 10, types: ['mcq', 'short', 'essay'], instructions: a.instructions }, ctx.signal);
  } else if (a.do === 'write_paper') {
    ctx.step('Writing the paper…');
    await writePaper({ unitId: a.id, kind: a.kind!, topicIds: a.topics?.length ? a.topics : undefined, extra: a.instructions, difficulty: a.difficulty, duration: a.duration, toBank: true }, ctx.signal);
  } else if (a.do === 'revise_paper') {
    ctx.step('Changing the paper…');
    await revisePaper(a.id, a.instruction!, ctx.signal);
  } else if (a.do === 'revise_note') {
    const note = ws.notes.find((x) => x.id === a.id);
    if (!note) return;
    ctx.step(`Changing “${note.title}”…`);
    const res = await ai.revise(a.instruction!, note.markdown, `${programmeTitle(ws, ws.units.find((u) => u.id === note.unitId))} ${note.title}`.trim(), ctx.signal);
    ctx.signal.throwIfAborted();
    update(
      (w) => ({
        ...w,
        notes: w.notes.map((x) => {
          if (x.id !== a.id) return x;
          if (x.status === 'draft' && x.markdown === note.markdown) return { ...x, markdown: res.markdown, model: res.model, updatedAt: now() };
          // Typed in or approved meanwhile: the edit waits for a yes.
          return { ...x, proposal: { markdown: res.markdown, reason: 'edit', summary: a.instruction!, base: fingerprint(note.markdown), sourceIds: x.sourceIds, model: res.model, createdAt: now() } };
        }),
      }),
      { version: 'ai' },
    );
  } else if (a.do === 'slides') {
    const note = ws.notes.find((x) => x.id === a.id);
    if (!note) return;
    ctx.step(`Making slides from “${note.title}”…`);
    const unit = ws.units.find((u) => u.id === note.unitId);
    const res = await ai.slides(note.title, note.markdown);
    ctx.signal.throwIfAborted();
    const blob = await buildDocument('pptx', res.markdown, docMeta(ws, note.title, unit ? unitLabel(unit) : '', note.status, true));
    await saveBlob(blob, fileName(`${note.title} slides`, 'pptx'));
  }
});
/** An AI edit of notes, or slides made from them, as a background task. */
export const workOnNote = (id: string, what: { do: 'revise_note'; instruction: string } | { do: 'slides' }) =>
  startJob({ id: `note-${id}`, kind: 'assistant', label: what.do === 'slides' ? 'Making a slide deck' : 'Changing notes', link: `/notes/${id}`, payload: null, items: [JSON.stringify({ ...what, id })] });

const inBackground = (label: string, link: string, items: object[]) => startJob({ id: `assistant-${uid('')}`, kind: 'assistant', label, link, payload: null, items: items.map((i) => JSON.stringify(i)) });

const setTopics = (unit: Unit, topics: Topic[]) => update((w) => withTopics(w, unit.id, topics, now()));
const at = <T,>(list: T[], item: T, position?: number): T[] => {
  const place = Math.min(list.length, Math.max(0, (position ?? list.length + 1) - 1));
  return [...list.slice(0, place), item, ...list.slice(place)];
};

/** Carry out one step. Returns what happened and where to see it; work that takes long goes on as a job. */
export async function carryOut(step: PlanStep): Promise<{ result: string; link?: string }> {
  const a = step.action as Record<string, never> & { do: Action['do'] };
  const get = <T,>(key: string) => (a as Record<string, unknown>)[key] as T | undefined;
  const ws = store.get();
  const unit = ws.units.find((u) => u.id === get<string>('unit'));
  const needUnit = (): Unit => {
    if (!unit) throw new Error('This course unit is no longer there.');
    return unit;
  };
  const going = (job: Promise<unknown>, link?: string) => {
    // Its progress and its errors are shown with the other background tasks.
    void job.catch(() => undefined);
    return { result: 'Started. Follow it in the task list at the top.', link };
  };
  const topicIds = () => (get<string[]>('topics')?.length ? get<string[]>('topics')! : needUnit().topics.map((t) => t.id));
  switch (a.do) {
    case 'create':
      if (!toCreate(ws, toScope(a), get<Task[]>('what')!).length) return { result: 'Nothing was missing any more.' };
      return going(createAll(toScope(a), get<Task[]>('what')!), '/');
    case 'write_notes':
      return going(generateUnitNotes(needUnit().id, topicIds(), { instructions: get('instructions') }), `/units/${needUnit().id}?tab=notes`);
    case 'write_questions':
      return going(inBackground(`Writing questions for ${unitLabel(needUnit())}`, `/bank?unit=${needUnit().id}`, topicIds().map((topic) => ({ do: a.do, id: needUnit().id, topic, count: get('count'), instructions: get('instructions') }))), `/bank?unit=${needUnit().id}`);
    case 'write_paper':
      return going(inBackground(`Setting a paper for ${unitLabel(needUnit())}`, `/units/${needUnit().id}?tab=assessments`, [{ do: a.do, id: needUnit().id, kind: get('kind'), topics: get('topics'), instructions: get('instructions'), difficulty: get('difficulty'), duration: get('duration') }]), `/units/${needUnit().id}?tab=assessments`);
    case 'revise_note':
    case 'revise_paper': {
      const id = get<string>(a.do === 'revise_note' ? 'note' : 'paper')!;
      const link = pathOf(a.do === 'revise_note' ? 'note' : 'paper', id);
      return going(inBackground(a.do === 'revise_note' ? 'Changing notes' : 'Changing a paper', link, [{ do: a.do, id, instruction: get('instruction') }]), link);
    }
    case 'update_notes': {
      const units = new Set(unitsIn(ws, toScope(a)).map((u) => u.id));
      const ids = get<string>('note') ? [get<string>('note')!] : ws.notes.filter((x) => units.has(x.unitId)).map((x) => x.id);
      if (!ids.length) throw new Error('There are no notes there yet.');
      return going(refreshNotes(ids, get<boolean>('online') ? ['library', 'web'] : ['library']), '/notes');
    }
    case 'find_books':
      return going(lookUpBooks(unitsIn(ws, toScope(a)).map((u) => u.id)), '/library');
    case 'find_curriculum': {
      const query = get<string>('query')!;
      const res = await ai.chat({ kind: 'tutor', history: [], web: true, library: false, text: `Find the official curriculum or syllabus for: ${query}. Search the web, prefer the issuing body (ministry, council, examination board, university), and list up to six documents, best first. For each give its title, who issued it, the year, a direct link, and in one sentence whether it lists course units by year and semester. Say plainly if none was found; never make up a document or link.` });
      const t = now();
      const id = uid('ch-');
      const add = 'To use one, copy its link into **Library › Google Drive or link**, or paste it here and write “add this to the library”. A programme with its semesters is then made from it.';
      upsert('chats', { id, kind: 'tutor', title: `Curriculum: ${query}`.slice(0, 80), messages: [
        { id: uid('msg-'), role: 'user', content: `Find the curriculum: ${query}`, attachments: [], createdAt: t },
        { id: uid('msg-'), role: 'assistant', content: `${res.answer}\n\n${add}`, attachments: [], sources: res.sources, model: res.model, createdAt: now() },
      ], createdAt: t, updatedAt: now() });
      return { result: 'Searched. Open what was found; check that it is the edition you teach.', link: `/research/chat?chat=${id}` };
    }
    case 'import_curriculum': {
      const r = ws.references.find((x) => x.id === get('reference'));
      if (!r) throw new Error('This document is no longer in the library.');
      if (r.category !== 'curriculum') patch('references', r.id, { category: 'curriculum' });
      organise(r.id);
      return { result: 'Started. Follow it in the task list at the top.', link: '/curriculum' };
    }
    case 'add_link': {
      const link = readLink(get<string>('url')!);
      if (link.kind === 'problem') throw new Error(link.problem);
      const found = link.kind === 'web' ? [fromLink(link.url)] : (await listDrive(link.drive, driveKey())).found;
      if (!found.length) throw new Error('There are no documents that can be read at this link.');
      autopilotAdd(found);
      return { result: `Reading ${plural(found.length, 'document')}. Follow it in the task list at the top.`, link: '/library' };
    }
    case 'tidy_library': {
      const { removed, sorted } = tidyLibrary();
      return { result: removed.length || sorted ? `${plural(removed.length, 'copy', 'copies')} removed, ${plural(sorted, 'document')} sorted.` : 'Everything was in order already.', link: '/library' };
    }
    case 'tasks': {
      const pause = get('state') === 'pause';
      if (pause ? !anyRunning() && !canPause(autopilot()) : !anyHeld() && !canResume(autopilot())) return { result: pause ? 'Nothing was running.' : 'Nothing was paused.' };
      if (pause) autopilotPause();
      else autopilotResume();
      for (const j of allJobs()) if (pause ? j.status === 'running' : j.held) (pause ? pauseJob : resumeJob)(j.id);
      return { result: pause ? 'Paused. Ask me to continue, or use the task list at the top.' : 'Continuing.' };
    }
    case 'outline': {
      const u = needUnit();
      if (get('from') === 'curriculum') {
        if (!u.programmeId) throw new Error('This unit does not belong to a programme with a curriculum.');
        return going(analyseUnits(u.programmeId, [u.id]), `/units/${u.id}`);
      }
      if (!needsOutline(u)) throw new Error('This unit already has topics; they are not replaced by a suggestion.');
      await suggestOutline(u.id);
      return { result: 'Suggested. Check it before you teach from it.', link: `/units/${u.id}` };
    }
    case 'add_unit': {
      const t = now();
      const hours = get<number>('hours') ?? 0;
      const u: Unit = { id: uid('u-'), programmeId: get<string>('programme') ?? ws.programmes[0]?.id, code: get<string>('code') ?? '', title: get<string>('title')!, year: get<number>('year') ?? 1, semester: get<number>('semester') ?? 1, creditUnits: 0, hours: { lecture: 0, tutorial: 0, practical: 0, clinical: 0, total: hours }, overview: '', aims: [], outcomes: [], topics: [], teachingMethods: [], assessment: '', references: [], hoursEstimated: false, referenceIds: [], analysed: true, createdAt: t, updatedAt: t };
      upsert('units', u);
      return { result: 'Added.', link: `/units/${u.id}` };
    }
    case 'edit_unit': {
      const u = needUnit();
      const pick: Partial<Unit> = {
        ...(get('title') ? { title: get<string>('title')! } : {}),
        ...(get('code') !== undefined ? { code: get<string>('code')! } : {}),
        ...(get('year') !== undefined ? { year: get<number>('year')! } : {}),
        ...(get('semester') !== undefined ? { semester: get<number>('semester')! } : {}),
        ...(get('credits') !== undefined ? { creditUnits: get<number>('credits')! } : {}),
        ...(get('hours') !== undefined ? { hours: { ...u.hours, total: get<number>('hours')! } } : {}),
        ...(get('description') !== undefined ? { overview: get<string>('description')! } : {}),
        ...(get('books') ? { references: get<string[]>('books')! } : {}),
        ...(get('programme') ? { programmeId: get<string>('programme')! } : {}),
      };
      patch('units', u.id, pick);
      return { result: 'Changed.', link: `/units/${u.id}` };
    }
    case 'add_topic': {
      const u = needUnit();
      setTopics(u, at(u.topics, { id: uid('t-'), title: get<string>('title')!, hours: get<number>('hours') ?? 2, objectives: get<string[]>('objectives') ?? [], subtopics: get<string[]>('subtopics') ?? [], practicals: '' }, get('position')));
      return { result: 'Added.', link: `/units/${u.id}` };
    }
    case 'edit_topic': {
      const u = needUnit();
      const t = u.topics.find((x) => x.id === get('topic'));
      if (!t) throw new Error('This topic is no longer there.');
      const changed: Topic = { ...t, title: get<string>('title') || t.title, hours: get<number>('hours') ?? t.hours, objectives: get<string[]>('objectives') ?? t.objectives, subtopics: get<string[]>('subtopics') ?? t.subtopics, practicals: get<string>('practicals') ?? t.practicals };
      setTopics(u, get('position') ? at(u.topics.filter((x) => x !== t), changed, get('position')) : u.topics.map((x) => (x === t ? changed : x)));
      return { result: 'Changed.', link: `/units/${u.id}` };
    }
    case 'add_class': {
      const p = ws.programmes.find((x) => x.id === get('programme'));
      if (!p) throw new Error('This programme is no longer there.');
      const year = get<number>('year')!;
      const id = uid('cl-');
      upsert('classes', { id, programmeId: p.id, name: get<string>('name') || `${p.title} — Year ${year}`, year, intake: '', academicYear: ws.settings.academicYear, notes: '', createdAt: now() });
      return { result: 'Added.', link: `/students/class/${id}` };
    }
    case 'rename': {
      const [kind, id, name] = [get<Kind>('kind')!, get<string>('id')!, get<string>('name')!];
      if (kind === 'topic') setTopics(needUnit(), needUnit().topics.map((t) => (t.id === id ? { ...t, title: name } : t)));
      else if (kind === 'class') patch('classes', id, { name });
      else if (kind === 'reference') patch('references', id, { name });
      else patch(kind === 'programme' ? 'programmes' : kind === 'unit' ? 'units' : kind === 'note' ? 'notes' : 'papers', id, { title: name });
      return { result: 'Renamed.', link: pathOf(kind, id, unit?.id) };
    }
    case 'link_reference': {
      const r = ws.references.find((x) => x.id === get('reference'));
      if (!r) throw new Error('This document is no longer in the library.');
      const u = needUnit();
      const on = get<boolean>('linked') !== false;
      patch('references', r.id, { unitIds: on ? [...new Set([...r.unitIds, u.id])] : r.unitIds.filter((x) => x !== u.id) });
      if (!on && u.referenceIds.includes(r.id)) patch('units', u.id, { referenceIds: u.referenceIds.filter((x) => x !== r.id) });
      return { result: on ? 'Linked.' : 'Unlinked.', link: `/units/${u.id}?tab=references` };
    }
    case 'approve': {
      const kind = get<'note' | 'paper'>('kind')!;
      patch(kind === 'note' ? 'notes' : 'papers', get<string>('id')!, { status: get<boolean>('approved') === false ? 'draft' : 'final' });
      return { result: get<boolean>('approved') === false ? 'Unlocked.' : 'Approved.', link: pathOf(kind, get<string>('id')!) };
    }
    case 'delete': {
      const [kind, id] = [get<Kind>('kind')!, get<string>('id')!];
      update((w) => {
        if (kind === 'programme') return removeProgramme(w, id);
        if (kind === 'topic') return withTopics(w, unit?.id ?? '', (w.units.find((u) => u.id === unit?.id)?.topics ?? []).filter((t) => t.id !== id), now());
        if (kind === 'unit') return removeUnits(w, [id]);
        const key = ({ class: 'classes', note: 'notes', paper: 'papers', reference: 'references' } as const)[kind];
        return { ...w, [key]: (w[key] as { id: string }[]).filter((x) => x.id !== id) };
      });
      return { result: 'Deleted. It is in the recycle bin for 30 days.', link: '/bin' };
    }
    case 'settings': {
      const keep = ws.settings;
      const g = { ...keep.guidance, ...(get('instructions') !== undefined ? { all: get<string>('instructions')! } : {}), ...(get('noteInstructions') !== undefined ? { notes: get<string>('noteInstructions')! } : {}), ...(get('paperInstructions') !== undefined ? { papers: get<string>('paperInstructions')! } : {}) };
      setSettings({ guidance: g, noteDetail: get<typeof keep.noteDetail>('noteDetail') ?? keep.noteDetail, theme: get<typeof keep.theme>('theme') ?? keep.theme, institution: get<string>('institution') ?? keep.institution, department: get<string>('department') ?? keep.department, academicYear: get<string>('academicYear') ?? keep.academicYear });
      return { result: 'Saved.', link: '/settings' };
    }
    case 'export': {
      const format = get<'docx' | 'pdf' | 'pptx'>('format') ?? 'docx';
      const note = ws.notes.find((x) => x.id === get('id'));
      const paper = ws.papers.find((x) => x.id === get('id'));
      if (!note && !paper) throw new Error('It is no longer there.');
      const u = ws.units.find((x) => x.id === (note ?? paper)!.unitId);
      const mode = get<boolean>('scheme') ? 'scheme' : 'paper';
      const title = note ? note.title : `${paper!.title}${mode === 'scheme' ? ' — Marking scheme' : ''}`;
      const markdown = note ? note.markdown : paperToMarkdown(paper!, { unit: u, programme: programmeTitle(ws, u), institution: ws.settings.institution }, mode);
      const res = await exportDocument(format, markdown, docMeta(ws, title, u ? unitLabel(u) : '', (note ?? paper)!.status, !!(note ?? paper)!.model));
      return { result: res.saved ? `Saved ${res.name}.` : 'Not saved.' };
    }
    case 'open': {
      const [path, query] = String(get('to')).split('?');
      navigate(path, query ? Object.fromEntries(new URLSearchParams(query)) : undefined);
      return { result: 'Opened.' };
    }
  }
}

/** Carry out a plan the tutor agreed to, one step after the other; a step that fails does not stop the rest. */
/** Steps that a yes to the whole plan is not enough for, when there are several. */
export const needsOwnYes = (plan: Plan, i: number): boolean => plan.steps.length > 1 && (plan.steps[i].action.do === 'delete' || (plan.steps[i].action.do === 'approve' && plan.steps[i].action.approved !== false));

export async function carryOutPlan(plan: Plan, onStep: (plan: Plan) => void): Promise<Plan> {
  let now_ = { ...plan, state: 'done' as const };
  for (let i = 0; i < plan.steps.length; i += 1) {
    if (plan.steps[i].skipped) continue;
    let changes: Partial<PlanStep>;
    try {
      // A stored plan may be older than this version of the app.
      if (typeof plan.steps[i].action.do !== 'string') throw new Error('This step can no longer be carried out.');
      changes = await carryOut(plan.steps[i]);
    } catch (err) {
      changes = { result: (err as Error).message, failed: true };
    }
    now_ = { ...now_, steps: now_.steps.map((s, k) => (k === i ? { ...s, ...changes } : s)) };
    onStep(now_);
  }
  return now_;
}
