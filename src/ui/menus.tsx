import { BookOpen, ClipboardList, Copy, FileText, Link2, ListChecks, User, Users } from 'lucide-react';
import type { Student, Topic, Unit, Workspace } from '../lib/model';
import { fullName, unitLabel } from '../lib/workspace';
import { navigate } from '../state/router';
import type { MenuItems } from './ContextMenu';

// Right-click menus for units, topics and students, the same wherever they are listed.

const copy = (text: string) => void navigator.clipboard?.writeText(text).catch(() => undefined);

export const unitMenu = (ws: Workspace, u: Unit): MenuItems => {
  const cls = ws.classes.find((c) => c.year === u.year && (!u.programmeId || !c.programmeId || c.programmeId === u.programmeId));
  return [
    { label: 'Open outline', icon: <BookOpen />, onSelect: () => navigate(`/units/${u.id}`) },
    { label: 'Lecture notes', icon: <FileText />, onSelect: () => navigate(`/units/${u.id}`, { tab: 'notes' }) },
    { label: 'New exam or assignment', icon: <ClipboardList />, onSelect: () => navigate('/assessments/new', { unit: u.id }) },
    { label: 'Question bank', icon: <ListChecks />, onSelect: () => navigate('/bank', { unit: u.id }) },
    { label: 'Marks sheet', icon: <Users />, disabled: !cls, onSelect: () => cls && navigate(`/students/class/${cls.id}/marks`, { unit: u.id }) },
    null,
    { label: 'Copy name', icon: <Copy />, onSelect: () => copy(unitLabel(u)) },
  ];
};

export const topicMenu = (ws: Workspace, u: Unit, t: Topic): MenuItems => {
  const note = ws.notes.find((n) => n.topicId === t.id);
  return [
    note
      ? { label: 'Open notes', icon: <FileText />, onSelect: () => navigate(`/notes/${note.id}`) }
      : { label: 'Write or generate notes', icon: <FileText />, onSelect: () => navigate(`/units/${u.id}`, { tab: 'notes' }) },
    { label: 'Set a test on this topic', icon: <ClipboardList />, onSelect: () => navigate('/assessments/new', { unit: u.id, topic: t.id }) },
    { label: 'Bank questions', icon: <ListChecks />, onSelect: () => navigate('/bank', { unit: u.id, topic: t.id }) },
  ];
};

export const studentMenu = (s: Student): MenuItems => [
  { label: 'Open student record', icon: <User />, onSelect: () => navigate(`/students/${s.id}`) },
  { label: 'Class marks sheet', icon: <Users />, disabled: !s.classId, onSelect: () => navigate(`/students/class/${s.classId}/marks`) },
  null,
  { label: 'Copy registration number', icon: <Link2 />, disabled: !s.regNo, onSelect: () => copy(s.regNo) },
  { label: 'Copy name', icon: <Copy />, onSelect: () => copy(fullName(s)) },
];
