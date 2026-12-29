import { useState } from 'react';
import { Download, FileUp, Trash2 } from 'lucide-react';
import type { WordForm } from '../lib/model';
import { buildDocument, saveBlob } from '../lib/exporters';
import { fileName, MIME } from '../lib/exportFormats';
import { bytesOf, FORM_NAMES, fillForm, readForm, type FormContent } from '../lib/wordForm';
import { picturesFor } from '../lib/pictures';
import { now, uid } from '../lib/workspace';
import { remove, store, upsert, useWorkspace } from '../state/store';
import { useBinned } from './binned';
import { Button, Card, FileButton, useAction, useUi } from './kit';

const KINDS = [
  { kind: 'exam', name: 'Exam or test paper' },
  { kind: 'plan', name: 'Lesson plan' },
] as const;
const MAX = 3_000_000;

/** Buttons that save a paper or lesson plan in the institution's own form. */
export function FormButtons({ kind, title, content }: { kind: WordForm['kind']; title: string; content: () => FormContent }) {
  const ws = useWorkspace();
  const { run, busy } = useAction();
  const { toast } = useUi();
  const save = (form: WordForm) =>
    run(form.id, async () => {
      const { blob, added } = await fillForm(bytesOf(form.data), content(), (markdown) => buildDocument('docx', markdown, { pictures: picturesFor(store.get().pictures, markdown) }));
      const res = await saveBlob(blob, fileName(title, 'docx'));
      if (res.saved) toast(added.length ? `Saved ${res.name}. The form has no place for: ${added.join(', ')}. Look at the end of the document.` : `Saved ${res.name}`, added.length ? 'info' : 'good');
    });
  return (
    <>
      {ws.forms
        .filter((f) => f.kind === kind)
        .map((f) => (
          <Button key={f.id} size="sm" icon={<Download className="h-3.5 w-3.5" />} busy={busy === f.id} onClick={() => void save(f)}>
            In our form: {f.name}
          </Button>
        ))}
    </>
  );
}

/** In Settings: the forms of the institution. */
export function WordForms() {
  const ws = useWorkspace();
  const { run, busy } = useAction();
  const { toast } = useUi();
  const binned = useBinned();
  const [found, setFound] = useState<Record<string, number>>({});
  const add = (kind: WordForm['kind'], file: File) =>
    run('add', async () => {
      if (file.size > MAX) throw new Error('This form is larger than 3 MB. Remove large pictures from it and try again.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const known = new Set([...FORM_NAMES[kind], ...FORM_NAMES[kind].map((n) => n.toLowerCase())]);
      const places = (await readForm(bytes)).places.filter((p) => known.has(p));
      let data = '';
      for (let i = 0; i < bytes.length; i += 0x8000) data += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const form: WordForm = { id: uid('wf-'), name: file.name.replace(/\.\w+$/, '').slice(0, 80), kind, data: btoa(data), createdAt: now() };
      upsert('forms', form);
      setFound((f) => ({ ...f, [form.id]: places.length }));
      toast('Form added');
    });
  const sample = (kind: WordForm['kind']) =>
    run('sample', async () => {
      const long = new Set(['instructions', 'questions', 'objectives', 'subtopics', 'methods', 'resources', 'steps', 'evaluation', 'homework']);
      const names: Record<string, string> = { unit: 'Course unit', academicYear: 'Academic year', subtopics: 'Content', evaluation: 'Assessment', marks: 'Total marks' };
      const label = (n: string) => names[n] ?? n[0].toUpperCase() + n.slice(1);
      const all = FORM_NAMES[kind].filter((n) => n !== 'institution' && n !== 'title');
      const markdown = [
        '# {{institution}}',
        kind === 'exam' ? '## {{title}}' : '## Lesson plan',
        ['| Item | Details |', '|---|---|', ...all.filter((n) => !long.has(n)).map((n) => `| ${label(n)} | {{${n}}} |`)].join('\n'),
        ...all.filter((n) => long.has(n)).map((n) => `## ${label(n)}\n\n{{${n}}}`),
      ].join('\n\n');
      const res = await saveBlob(new Blob([await buildDocument('docx', markdown, {})], { type: MIME.docx }), `Sample form ${kind === 'exam' ? 'exam' : 'lesson plan'}.docx`);
      if (res.saved) toast(`Saved ${res.name}. Change it in Word, then add it here.`);
    });
  return (
    <Card title="Your own Word forms">
      <p className="mb-4 max-w-3xl text-sm text-muted">Does your institution have its own form for exams or lesson plans? Add the empty Word file (.docx), and the app fills it in. Forms stay on this device and in your backups.</p>
      <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
        {KINDS.map(({ kind, name }) => (
          <section key={kind} aria-label={name} className="rounded-lg border border-line p-3">
            <h3 className="mb-2 text-sm font-semibold">{name}</h3>
            <ul className="mb-2 space-y-1 text-sm">
              {ws.forms
                .filter((f) => f.kind === kind)
                .map((f) => (
                  <li key={f.id}>
                    <span className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate">{f.name}</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${f.name}`}
                        icon={<Trash2 className="h-3.5 w-3.5" />}
                        onClick={() => {
                          remove('forms', f.id);
                          binned(f.name);
                        }}
                      />
                    </span>
                    {found[f.id] !== undefined && <span className="block text-xs text-muted">{found[f.id] ? `The app found ${found[f.id]} ${found[f.id] === 1 ? 'place' : 'places'} to fill in.` : 'The app found no place to fill in: everything will be added at the end. The sample form shows how to mark places.'}</span>}
                  </li>
                ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <FileButton accept=".docx,.dotx" icon={<FileUp className="h-4 w-4" />} disabled={!!busy} onFiles={([f]) => void add(kind, f)}>
                Add a form
              </FileButton>
              <Button size="sm" variant="ghost" onClick={() => void sample(kind)}>
                Sample form
              </Button>
            </div>
          </section>
        ))}
      </div>
      <details className="mt-4 max-w-3xl text-sm text-muted">
        <summary className="min-h-6 cursor-pointer">How the app finds the places</summary>
        <p className="mt-2">It fills the empty cell beside or below a label such as “Course unit”, and lines such as “Date: ______”. To say exactly where something goes, write its name in double braces in your form:</p>
        {KINDS.map(({ kind, name }) => (
          <p key={kind} className="mt-2">
            {name}: {FORM_NAMES[kind].map((n) => `{{${n}}}`).join(' ')}
          </p>
        ))}
      </details>
    </Card>
  );
}
