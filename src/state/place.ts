import { useMemo } from 'react';
import type { Note, Paper, Topic, Unit, Workspace } from '../lib/model';
import { fullName, unitLabel } from '../lib/workspace';
import { unitTerm } from '../lib/scope';
import { useRoute, type Route } from './router';
import { useWorkspace } from './store';

/** What the open screen is about: used by the breadcrumbs, the unit tree, the inspector and the status bar. */
export interface Place {
  unit?: Unit;
  topic?: Topic;
  note?: Note;
  paper?: Paper;
  crumbs: { label: string; to?: string }[];
}

const SCREEN: Record<string, string> = {
  curriculum: 'Curriculum',
  programmes: 'Curriculum',
  units: 'Classes & units',
  classes: 'Classes & units',
  library: 'Reference library',
  notes: 'Lecture notes',
  assessments: 'Exams & coursework',
  bank: 'Question bank',
  students: 'Students & marks',
  solve: 'Solve & mark',
  research: 'Assistant',
  timetable: 'Timetable',
  scheme: 'Schemes & lesson plans',
  share: 'Share',
  department: 'Department overview',
  bin: 'Recycle bin',
  settings: 'Settings',
};

export function placeOf(route: Pick<Route, 'parts' | 'query'>, ws: Workspace): Place {
  const [first, a, b, c] = route.parts;
  if (!first) return { crumbs: [] };
  const place: Place = { crumbs: [{ label: 'Home', to: '/' }] };
  const add = (label: string, to?: string) => place.crumbs.push({ label, to });
  const inUnit = (id: string | undefined | null) => {
    place.unit = ws.units.find((u) => u.id === id);
    const u = place.unit;
    if (!u) return false;
    const programme = ws.programmes.find((p) => p.id === u.programmeId);
    add(SCREEN.units, '/units');
    if (programme) add(programme.title, `/programmes/${programme.id}`);
    add(unitTerm(u), `/units?year=${u.year}${u.semester ? `&semester=${u.semester}` : ''}${programme ? `&programme=${programme.id}` : ''}`);
    add(unitLabel(u), `/units/${u.id}`);
    return true;
  };
  if (first === 'units' && a && inUnit(a)) {
    const tab = { notes: 'Lecture notes', assessments: 'Assessments', references: 'References' }[route.query.get('tab') ?? ''];
    if (tab) add(tab);
  } else if (first === 'notes' && a) {
    place.note = ws.notes.find((n) => n.id === a);
    if (inUnit(place.note?.unitId)) add('Lecture notes', `/units/${place.unit!.id}?tab=notes`);
    else add(SCREEN.notes, '/notes');
    place.topic = place.unit?.topics.find((t) => t.id === place.note?.topicId);
    if (place.note) add(place.note.title);
  } else if (first === 'assessments' && a) {
    place.paper = ws.papers.find((p) => p.id === a);
    if (inUnit(place.paper?.unitId)) add('Assessments', `/units/${place.unit!.id}?tab=assessments`);
    else add(SCREEN.assessments, '/assessments');
    add(place.paper?.title ?? (a === 'new' ? 'New assessment' : 'Paper'));
  } else if (first === 'programmes' && a) {
    add(SCREEN.curriculum, '/curriculum');
    add(ws.programmes.find((p) => p.id === a)?.title ?? 'Programme');
  } else if (first === 'students' && a) {
    add(SCREEN.students, '/students');
    const student = a === 'class' ? undefined : ws.students.find((s) => s.id === a);
    const cls = ws.classes.find((x) => x.id === (a === 'class' ? b : student?.classId));
    if (cls) add(cls.name, `/students/class/${cls.id}`);
    if (student) add(fullName(student));
    if (c === 'marks') {
      place.unit = ws.units.find((u) => u.id === route.query.get('unit'));
      add('Marks sheet');
    }
  } else {
    add(SCREEN[first] ?? 'Page', `/${first}`);
    place.unit = ws.units.find((u) => u.id === route.query.get('unit'));
    if (first === 'library' && a) add(ws.references.find((r) => r.id === a)?.name ?? 'Document');
  }
  delete place.crumbs[place.crumbs.length - 1].to; // the open screen itself
  return place;
}

export function usePlace(): Place {
  const route = useRoute();
  const ws = useWorkspace();
  return useMemo(() => placeOf(route, ws), [route, ws]);
}
