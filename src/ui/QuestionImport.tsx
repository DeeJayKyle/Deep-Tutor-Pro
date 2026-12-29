import { useState } from 'react';
import { plainText } from '../lib/markdown';
import { ACCEPT, extOf, extractFile } from '../lib/extract';
import { buildXlsx, readXlsxRows, saveBlob } from '../lib/exporters';
import { parseClipboard } from '../lib/marksheet';
import type { Question, Unit } from '../lib/model';
import { TYPE_LABEL, toBank } from '../lib/papers';
import { IMPORT_COLUMNS, questionsFromRows, questionsFromText } from '../lib/questionImport';
import { plural } from '../state/helpers';
import { undoable, useWorkspace } from '../state/store';
import { Button, Checkbox, Field, FileButton, Modal, Select, useAction, useUi } from './kit';

const letter = (i: number) => String.fromCharCode(65 + i);
const same = (a: string) => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Questions from the tutor's own files, seen before they are added. Nothing is sent anywhere. */
export function QuestionImport({ unit, topicId, onClose }: { unit: Unit; topicId?: string; onClose: () => void }) {
  const ws = useWorkspace();
  const { toast } = useUi();
  const { busy, run } = useAction();
  const [found, setFound] = useState<{ q: Question; take: boolean }[] | null>(null);
  const [topic, setTopic] = useState(topicId ?? '');
  const [progress, setProgress] = useState('');
  const have = new Set(ws.bank.filter((b) => b.unitId === unit.id).map((b) => same(b.prompt)));
  const show = (questions: Question[]) => {
    if (!questions.length) throw new Error('No numbered questions were found in it. Questions need numbers (1. 2. 3.), or an Excel sheet needs a “Question” column.');
    setFound(questions.map((q) => ({ q, take: !have.has(same(q.prompt)) })));
  };
  const read = (file: File) =>
    run('read', async () => {
      const ext = extOf(file.name);
      if (ext === 'xlsx' || ext === 'csv') {
        const questions = questionsFromRows(ext === 'csv' ? parseClipboard(await file.text()) : await readXlsxRows(file));
        if (!questions) throw new Error(`The first row has to name the columns: ${IMPORT_COLUMNS.join(', ')}. Only “Question” is needed.`);
        return show(questions);
      }
      const { text } = await extractFile(file, (m) => setProgress(m)).finally(() => setProgress(''));
      show(questionsFromText(text));
    });
  const papers = ws.references.filter((r) => r.category === 'past_paper' && r.text.trim()).sort((a, b) => Number(b.unitIds.includes(unit.id)) - Number(a.unitIds.includes(unit.id)));
  const chosen = found?.filter((f) => f.take) ?? [];
  const add = () => {
    const byName = (name: string) => unit.topics.find((t) => t.title.toLowerCase() === name.toLowerCase());
    const undo = undoable((w) => ({
      ...w,
      bank: [
        ...w.bank,
        ...chosen.map(({ q }) => {
          const t = byName(q.topic) ?? unit.topics.find((x) => x.id === topic);
          return toBank({ ...q, topic: t?.title ?? q.topic }, unit.id, 'manual', t?.id, false);
        }),
      ],
    }));
    toast(`${plural(chosen.length, 'question')} added. Approve them when you have checked them.`, 'good', { label: 'Undo', run: undo });
    onClose();
  };
  const template = () =>
    run('template', async () => {
      const row = ['Which drug is an analgesic?', 'Multiple choice', 'Paracetamol', 'Insulin', 'Digoxin', 'Heparin', 'A', 1, unit.topics[0]?.title ?? '', 'easy', ''];
      const blob = await buildXlsx([{ name: 'Questions', columns: IMPORT_COLUMNS.map((header, i) => ({ header, key: `c${i}`, width: i ? 16 : 50 })), rows: [Object.fromEntries(row.map((v, i) => [`c${i}`, v]))] }]);
      const res = await saveBlob(blob, 'questions-template.xlsx');
      if (res.saved) toast(`Saved ${res.name}`);
    });
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="Import questions"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {found && <Button onClick={() => setFound(null)}>Choose another file</Button>}
          <Button variant="primary" disabled={!chosen.length} onClick={add}>
            Add {plural(chosen.length, 'question')}
          </Button>
        </>
      }
    >
      {!found ? (
        <div className="space-y-4 text-sm">
          <p className="text-muted">From a Word or PDF paper with numbered questions, or an Excel sheet with one question in each row. It is read on this device, and you check the questions before they are added.</p>
          <div className="flex flex-wrap gap-2">
            <FileButton accept={ACCEPT} disabled={!!busy} onFiles={(files) => void read(files[0])}>
              {busy === 'read' ? 'Reading…' : 'Choose a file'}
            </FileButton>
            <Button busy={busy === 'template'} onClick={() => void template()}>
              Excel template
            </Button>
          </div>
          {papers.length > 0 && (
            <Field label="Or a past paper from the library">
              <Select value="" onChange={(e) => void run('paper', async () => show(questionsFromText(papers.find((p) => p.id === e.target.value)?.text ?? '')))}>
                <option value="">Choose…</option>
                {papers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {progress && <p role="status">{progress}</p>}
        </div>
      ) : (
        <div className="space-y-3">
          <Field label="Topic for questions that name none">
            <Select value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option value="">No topic</option>
              {unit.topics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </Select>
          </Field>
          <ul className="space-y-2">
            {found.map(({ q, take }, i) => (
              <li key={q.id} className="rounded-lg border border-line p-2">
                <Checkbox checked={take} onChange={(v) => setFound(found.map((f, k) => (k === i ? { ...f, take: v } : f)))} label={<span className="whitespace-pre-line text-sm">{plainText(q.prompt)}</span>} />
                <div className="ml-6 text-xs text-muted">
                  {q.options.map((o, k) => (
                    <div key={k} className={k === q.answerIndex ? 'font-semibold text-good' : ''}>
                      {letter(k)}. {plainText(o)}
                    </div>
                  ))}
                  {!q.options.length && q.answer && <div className="whitespace-pre-line">Answer: {q.answer}</div>}
                  {TYPE_LABEL[q.type]} · {q.marks} mk
                  {q.options.length > 0 && q.answerIndex === null && <span className="text-warn"> · no answer found: choose it later</span>}
                  {have.has(same(q.prompt)) && <span className="text-warn"> · in the bank already</span>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}
