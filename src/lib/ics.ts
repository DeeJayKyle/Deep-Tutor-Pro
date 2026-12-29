import type { Session } from './timetable';
import { unitLabel } from './workspace';

// The lessons as an iCalendar file, for Google Calendar, Outlook or a phone.
// Times are written without a zone, so that 8 o'clock stays 8 o'clock.

const text = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const encoder = new TextEncoder();
/** Lines are at most 75 bytes long; the rest goes on in the next one after a space. */
function fold(line: string): string {
  const out: string[] = [];
  let part = '';
  let size = 0;
  for (const ch of line) {
    const n = encoder.encode(ch).length;
    if (size + n > 74) {
      out.push(part);
      part = '';
      size = 0;
    }
    part += ch;
    size += n;
  }
  return [...out, part].join('\r\n ');
}
const stamp = (date: string, time: string) => `${date.replace(/-/g, '')}T${time.replace(':', '').padStart(4, '0')}00`;

export function toIcs(sessions: Session[], at = new Date(), before = 0): string {
  const made = `${at.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Deep Tutor Pro//Timetable//EN', 'CALSCALE:GREGORIAN'];
  for (const s of sessions)
    lines.push(
      'BEGIN:VEVENT',
      `UID:${s.lesson.id}-${s.date}@deep-tutor-pro`,
      `DTSTAMP:${made}`,
      `DTSTART:${stamp(s.date, s.lesson.start)}`,
      `DTEND:${stamp(s.date, s.lesson.end)}`,
      `SUMMARY:${text(unitLabel(s.unit))}`,
      ...(s.lesson.room ? [`LOCATION:${text(s.lesson.room)}`] : []),
      ...(s.topics.length ? [`DESCRIPTION:${text(s.topics.map((t) => t.title).join('\n'))}`] : []),
      // Minutes before, as the calendar's own reminder.
      ...(before && !s.record ? ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${text(unitLabel(s.unit))}`, `TRIGGER:-PT${before}M`, 'END:VALARM'] : []),
      'END:VEVENT',
    );
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n');
}
