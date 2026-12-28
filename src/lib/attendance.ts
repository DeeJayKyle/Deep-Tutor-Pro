import type { Attendance, ID, Workspace } from './model';

// Who was there. A register lists only who was absent or excused; everyone
// else of the class was present. It stays on the device, like marks.

type Ws = Pick<Workspace, 'attendance' | 'students' | 'settings'>;

export interface Rate {
  /** Lessons with a register, without those the student was excused from. */
  counted: number;
  present: number;
  excused: number;
  /** Whole percent; null before the first register. */
  percent: number | null;
  low: boolean;
}

export const registerOf = (ws: Pick<Workspace, 'attendance'>, unitId: ID, classId: ID, date: string, lessonId?: ID): Attendance | undefined =>
  ws.attendance.find((a) => a.unitId === unitId && a.classId === classId && a.date === date && a.lessonId === lessonId);

export function rateOf(ws: Ws, studentId: ID, unitId: ID): Rate {
  const classId = ws.students.find((s) => s.id === studentId)?.classId;
  const lists = ws.attendance.filter((a) => a.unitId === unitId && a.classId === classId);
  const excused = lists.filter((a) => a.excused.includes(studentId)).length;
  const counted = lists.length - excused;
  const present = counted - lists.filter((a) => a.absent.includes(studentId) && !a.excused.includes(studentId)).length;
  // Rounded down, so that 74.9% never reads as the 75% that is asked for.
  const percent = counted ? Math.floor((present * 100) / counted) : null;
  return { counted, present, excused, percent, low: percent !== null && present * 100 < ws.settings.attendanceMin * counted };
}
