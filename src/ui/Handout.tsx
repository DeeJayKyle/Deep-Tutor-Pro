import { useMemo, useState } from 'react';
import { Smartphone } from 'lucide-react';
import { sortUnits } from '../lib/curriculum';
import { fileName, saveBlob } from '../lib/exporters';
import { handoutHtml, handoutOf } from '../lib/handout';
import { unitLabel } from '../lib/workspace';
import { plural } from '../state/helpers';
import { useWorkspace } from '../state/store';
import { A, Button, Card, Checkbox, Field, Select, useAction, useUi } from './kit';
import { UnitOptions } from './ScopeFilter';

/** Approved notes and practice questions as one page that students open on their phones. */
export function Handout() {
  const ws = useWorkspace();
  const { busy, run } = useAction();
  const { toast } = useUi();
  const units = sortUnits(ws.units);
  const [chosen, setChosen] = useState('');
  // At first one that has something to give.
  const ready = useMemo(() => units.find((u) => ((h) => h.notes.length || h.questions.length)(handoutOf(ws, u))), [ws]);
  const unit = units.find((u) => u.id === chosen) ?? ready ?? units[0];
  const [left, setLeft] = useState<string[]>([]);
  const [quiz, setQuiz] = useState(true);
  const [answers, setAnswers] = useState(true);
  const all = useMemo(() => (unit ? handoutOf(ws, unit) : { notes: [], questions: [], inPapers: 0 }), [ws, unit]);
  const notes = all.notes.filter((n) => !left.includes(n.id));
  const questions = quiz ? all.questions : [];
  if (!unit) return null;
  const save = () =>
    run('handout', async () => {
      const html = handoutHtml(unit, { institution: ws.settings.institution, tutor: ws.settings.tutorName }, notes, questions, answers, { math: (await import('../lib/math')).mathMl, pictures: ws.pictures });
      const res = await saveBlob(new Blob([html], { type: 'text/html' }), fileName(`${unitLabel(unit)} for students`, 'html'));
      if (res.saved) toast(`Saved ${res.name}. Send it to your class, for example by WhatsApp or e-mail.`);
    });
  return (
    <Card title="Give to students">
      <p className="mb-3 text-sm text-muted">One file with your approved notes and practice questions. It opens on any phone, without this app, an account or a connection.</p>
      <Field label="Course unit">
        <Select value={unit.id} onChange={(e) => (setChosen(e.target.value), setLeft([]))}>
          <UnitOptions units={units} />
        </Select>
      </Field>
      {all.notes.length > 0 ? (
        <div className="mt-3 max-h-48 space-y-1.5 overflow-y-auto">
          {all.notes.map((n) => (
            <Checkbox key={n.id} checked={!left.includes(n.id)} onChange={(v) => setLeft(v ? left.filter((x) => x !== n.id) : [...left, n.id])} label={n.title} />
          ))}
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted">
          No approved notes in this unit yet. <A to={`/units/${unit.id}`} query={{ tab: 'notes' }}>Look at its notes</A>
        </p>
      )}
      {all.questions.length > 0 && (
        <div className="mt-3 space-y-2 border-t border-line pt-3">
          <Checkbox checked={quiz} onChange={setQuiz} label={`Add ${plural(all.questions.length, 'practice question')}`} />
          {quiz && <Checkbox checked={answers} onChange={setAnswers} label="Students can open the answers" />}
        </div>
      )}
      {all.inPapers > 0 && <p className="mt-2 text-xs text-muted">{plural(all.inPapers, 'approved question')} left out because a test or exam uses {all.inPapers === 1 ? 'it' : 'them'}.</p>}
      <Button className="mt-4" variant="primary" icon={<Smartphone className="h-4 w-4" />} disabled={!notes.length && !questions.length} busy={busy === 'handout'} onClick={() => void save()}>
        Save for students
      </Button>
    </Card>
  );
}
