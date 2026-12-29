import { useState } from 'react';
import { FileText, Trash2, Upload } from 'lucide-react';
import { namesStudents } from '../lib/private';
import { SAMPLE_LENGTH, SAMPLES_MAX, uid } from '../lib/workspace';
import { setSettings, store, useWorkspace } from '../state/store';
import { Button, Card, Field, FileButton, Textarea, useAction } from './kit';

/** Two or three of the tutor's own notes, so that drafts sound like them. */
export function WritingSamples() {
  const samples = useWorkspace().settings.samples ?? [];
  const { busy, run } = useAction();
  const [text, setText] = useState('');
  const full = samples.length >= SAMPLES_MAX;
  const add = (title: string, body: string) => {
    const now = store.get().settings.samples ?? [];
    if (now.length >= SAMPLES_MAX) throw new Error('Remove a sample first.');
    if (body.trim().length < 200) throw new Error('This is too short to show how you write. Use at least a paragraph or two.');
    if (namesStudents(body, title)) throw new Error('This seems to name students, so it was not added. Use notes without students’ details.');
    setSettings({ samples: [...now, { id: uid('ws-'), title: title.slice(0, 200), text: body.trim().slice(0, SAMPLE_LENGTH) }] });
  };
  return (
    <Card title="Your own voice">
      <p className="text-xs text-muted">Add two or three notes you wrote yourself. New lecture notes then follow your wording, depth and layout.</p>
      {samples.length > 0 && (
        <ul className="mt-3 space-y-1">
          {samples.map((s) => (
            <li key={s.id} className="flex items-center gap-2 text-sm">
              <FileText className="h-4 w-4 shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate">{s.title}</span>
              {namesStudents(s.text, s.title) && <span className="text-xs text-warn">Not used: names a student</span>}
              <Button size="sm" aria-label={`Remove ${s.title}`} icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setSettings({ samples: samples.filter((x) => x.id !== s.id) })} />
            </li>
          ))}
        </ul>
      )}
      {full ? (
        <p className="mt-3 text-xs text-muted">Three samples are enough. Remove one to add another.</p>
      ) : (
        <div className="mt-3 space-y-2">
          <FileButton
            icon={<Upload className="h-4 w-4" />}
            disabled={!!busy}
            onFiles={([file]) =>
              file &&
              void run(
                'file',
                async () => {
                  // Read on this device only, like class lists.
                  const { extractFile } = await import('../lib/extract');
                  add(file.name.replace(/\.[a-z0-9]{2,5}$/i, ''), (await extractFile(file, undefined, undefined, { expert: undefined })).text);
                },
                'Sample added',
              )
            }
          >
            {busy === 'file' ? 'Reading…' : 'Add a file'}
          </FileButton>
          <Field label="Or paste some text">
            <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <Button
            disabled={!text.trim()}
            onClick={() =>
              void run(
                'text',
                async () => {
                  add(text.trim().split('\n')[0].replace(/^#+\s*/, '').slice(0, 60), text);
                  setText('');
                },
                'Sample added',
              )
            }
          >
            Add this text
          </Button>
        </div>
      )}
    </Card>
  );
}
