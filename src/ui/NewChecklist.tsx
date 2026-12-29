import { useState } from 'react';
import { checklistPaper, parseSteps } from '../lib/checklist';
import { fmt } from '../lib/papers';
import { plural } from '../state/helpers';
import { navigate } from '../state/router';
import { upsert, useWorkspace } from '../state/store';
import { Button, Field, Input, Modal, Select, Textarea } from './kit';
import { UnitOptions } from './ScopeFilter';

/** A practical from a list of steps, as a paper with one station. */
export function NewChecklist({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const [unitId, setUnitId] = useState(ws.units.length === 1 ? ws.units[0].id : '');
  const [topic, setTopic] = useState('');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const unit = ws.units.find((u) => u.id === unitId);
  const steps = parseSteps(text);
  const ok = !!unit && !!title.trim() && steps.length > 0;
  return (
    <Modal open onClose={onClose} title="New practical checklist">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ok) return;
          const paper = checklistPaper(unit!, title.trim(), steps, unit!.topics.find((t) => t.id === topic), ws.settings.academicYear);
          upsert('papers', paper);
          navigate(`/assessments/${paper.id}`);
        }}
      >
        <Field label="Course unit">
          <Select value={unitId} onChange={(e) => (setUnitId(e.target.value), setTopic(''))}>
            <option value="">Choose</option>
            <UnitOptions units={ws.units} />
          </Select>
        </Field>
        {!!unit?.topics.length && (
          <Field label="Topic">
            <Select value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option value="">Not one topic</option>
              {unit.topics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Procedure">
          <Input value={title} maxLength={200} placeholder="Giving an intramuscular injection" onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Steps, one on each line" hint={steps.length ? `${plural(steps.length, 'step')}, ${fmt(steps.reduce((n, s) => n + Math.round(s.marks * 100), 0) / 100)} marks` : 'A step carries 1 mark. Write another number at its end: “Checks the dose (2)”.'}>
          <Textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Washes hands\nGreets the patient and explains\nChecks the dose (2)'} />
        </Field>
        <p className="text-xs text-muted">More stations can be added on the next page, as questions with marking points.</p>
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!ok}>
            Create
          </Button>
        </div>
      </form>
    </Modal>
  );
}
