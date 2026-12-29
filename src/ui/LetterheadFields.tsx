import { ImagePlus } from 'lucide-react';
import { isLogo } from '../lib/workspace';
import { setSettings, store, useWorkspace } from '../state/store';
import type { Letterhead } from '../lib/model';
import { Button, EditableText, Field, FileButton, LinesEditor, useAction } from './kit';

const NONE: Letterhead = { logo: '', line: '', signatures: [] };
const change = (c: Partial<Letterhead>) => setSettings({ letterhead: { ...NONE, ...store.get().settings.letterhead, ...c } });

/** Any picture the browser can open, made small enough to go into every document. */
async function toLogo(file: File): Promise<string> {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('This picture could not be opened. Use a PNG or JPG file.');
  });
  try {
    for (let max = 480; max >= 120; max = Math.round(max * 0.7)) {
      const scale = Math.min(1, max / image.width, max / image.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/png');
      if (isLogo(data)) return data;
    }
  } finally {
    image.close();
  }
  throw new Error('This picture is too detailed for a logo. Use a simpler one.');
}

export function LetterheadFields() {
  const { logo, line, signatures } = useWorkspace().settings.letterhead ?? NONE;
  const { busy, run } = useAction();
  return (
    <div className="mt-5 grid max-w-3xl gap-3 border-t border-line pt-4 sm:grid-cols-2">
      <div>
        <p className="mb-1 text-xs font-medium text-muted">Logo</p>
        <div className="flex flex-wrap items-center gap-3">
          {logo && <img src={logo} alt="Your logo" className="max-h-16 max-w-40 rounded border border-line bg-white p-1" />}
          <FileButton accept="image/*" icon={<ImagePlus className="h-4 w-4" />} disabled={!!busy} onFiles={([file]) => file && void run('logo', async () => change({ logo: await toLogo(file) }), 'Logo saved')}>
            {logo ? 'Change' : 'Add a logo'}
          </FileButton>
          {logo && <Button onClick={() => change({ logo: '' })}>Remove</Button>}
        </div>
      </div>
      <Field label="Address, telephone or motto">
        <EditableText value={line} onCommit={(v) => change({ line: v.trim().slice(0, 300) })} placeholder="e.g. P.O. Box 7062, Kampala" />
      </Field>
      <Field label="Signature lines (one a line, up to 4)" hint="At the end of notes, lesson plans, schemes of work and marking schemes. For a question paper you choose when you save it.">
        <LinesEditor value={signatures} rows={3} placeholder={'Prepared by\nChecked by (Head of department)'} onCommit={(v) => change({ signatures: v.map((x) => x.trim().replace(/:$/, '').slice(0, 80)).filter(Boolean).slice(0, 4) })} />
      </Field>
    </div>
  );
}
