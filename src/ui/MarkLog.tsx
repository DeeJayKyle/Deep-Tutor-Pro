import type { ClassGroup, Unit } from '../lib/model';
import { cellText } from '../lib/grading';
import { schemeOf } from '../lib/results';
import { fullName, unitLabel } from '../lib/workspace';
import { useWorkspace } from '../state/store';
import { Button, Empty, Modal } from './kit';

/** Every change to a mark of this class and unit, newest first. */
export function MarkLog({ cls, unit, onClose }: { cls: ClassGroup; unit: Unit; onClose: () => void }) {
  const ws = useWorkspace();
  const students = new Map(ws.students.filter((s) => s.classId === cls.id).map((s) => [s.id, s]));
  const names = new Map(schemeOf(ws.settings, unit).components.map((c) => [c.id, c.name]));
  const changes = ws.marks
    .filter((m) => m.unitId === unit.id && students.has(m.studentId))
    .flatMap((m) => (m.history ?? []).map((h) => ({ ...h, m })))
    .sort((a, b) => b.at.localeCompare(a.at));
  return (
    <Modal open wide onClose={onClose} title={`Changes to marks: ${unitLabel(unit)}`} footer={<Button onClick={onClose}>Close</Button>}>
      {!changes.length ? (
        <Empty title="No mark was changed">When a mark that was already saved is changed or removed, the old value is listed here.</Empty>
      ) : (
        <div tabIndex={0} className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <thead className="bg-panel2 text-left text-xs text-muted">
              <tr>
                <th className="p-2">When</th>
                <th className="p-2">Student</th>
                <th className="p-2">Mark</th>
                <th className="p-2">Before</th>
                <th className="p-2">After</th>
              </tr>
            </thead>
            <tbody>
              {changes.slice(0, 500).map((c, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="whitespace-nowrap p-2 text-muted">{new Date(c.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</td>
                  <td className="p-2">{fullName(students.get(c.m.studentId)!)}</td>
                  <td className="p-2">
                    {names.get(c.m.componentId) ?? 'Earlier component'}
                    {(c.m.attempt ?? 1) > 1 ? ', resit' : ''}
                  </td>
                  <td className="p-2">{cellText(c.from) || '—'}</td>
                  <td className="p-2 font-semibold">{cellText(c.to) || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
