import { useEffect, useRef, useState } from 'react';
import { Camera, ChevronLeft, ChevronRight, ImagePlus } from 'lucide-react';
import { originalIds, originalOf } from '../lib/originals';
import type { Reference } from '../lib/model';
import { upsert, useWorkspace } from '../state/store';
import { openPictures, PICTURE_FILES, pictureFrom, type PictureSource, type Rect } from './pictureFiles';
import { Button, Field, FileButton, Input, Modal, Select, Spinner, useAction } from './kit';

export interface Chosen {
  id: string;
  caption: string;
  width: number;
}

/** Choose a picture from a file, the camera or a library document, and the part of it that is wanted. */
export function PictureDialog({ onClose, onPick }: { onClose: () => void; onPick: (p: Chosen) => void }) {
  const ws = useWorkspace();
  const { run, busy } = useAction();
  const [source, setSource] = useState<PictureSource | null>(null);
  const [at, setAt] = useState(0);
  const [image, setImage] = useState<HTMLCanvasElement | null>(null);
  const [part, setPart] = useState<Rect | null>(null);
  const [caption, setCaption] = useState('');
  const [kept, setKept] = useState<Reference[]>([]);
  const stage = useRef<HTMLDivElement>(null);
  const from = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    let off = false;
    originalIds().then((ids) => !off && setKept(ws.references.filter((r) => ids.includes(r.id))), () => undefined);
    return () => {
      off = true;
    };
  }, [ws.references]);
  useEffect(() => () => source?.close(), [source]);
  useEffect(() => {
    if (!source) return;
    let off = false;
    setImage(null);
    setPart(null);
    source.open(at).then((c) => !off && setImage(c), () => !off && setImage(null));
    return () => {
      off = true;
    };
  }, [source, at]);
  useEffect(() => {
    if (!image || !stage.current) return;
    image.className = 'block max-h-[45vh] w-auto max-w-full';
    stage.current.prepend(image);
    return () => image.remove();
  }, [image]);

  const take = (file: File) =>
    run('open', async () => {
      const opened = await openPictures(file);
      setAt(0);
      setSource(opened);
    });
  /** Where the pointer is on the picture, in the picture's own points. */
  const point = (e: React.PointerEvent) => {
    const box = image!.getBoundingClientRect();
    const scale = image!.width / box.width;
    return { x: Math.min(image!.width, Math.max(0, (e.clientX - box.left) * scale)), y: Math.min(image!.height, Math.max(0, (e.clientY - box.top) * scale)) };
  };
  const insert = () =>
    run('insert', async () => {
      const picture = pictureFrom(image!, part && part.width > 12 && part.height > 12 ? part : null, source!.name);
      upsert('pictures', picture);
      onPick({ id: picture.id, caption: caption.trim(), width: 60 });
    });
  const percent = (n: number, of: number) => `${(n / of) * 100}%`;
  const recent = [...ws.pictures].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 12);

  return (
    <Modal
      open
      wide={!!source}
      onClose={onClose}
      title="Add a picture"
      footer={
        <>
          {source && (
            <Button className="mr-auto" onClick={() => setSource(null)}>
              Another file
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          {source && (
            <Button variant="primary" disabled={!image} busy={busy === 'insert'} onClick={() => void insert()}>
              Insert
            </Button>
          )}
        </>
      }
    >
      {!source ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <FileButton variant="primary" accept={PICTURE_FILES} icon={<ImagePlus className="h-4 w-4" />} disabled={!!busy} onFiles={([f]) => void take(f)}>
              From a file
            </FileButton>
            <FileButton accept="image/*" capture="environment" icon={<Camera className="h-4 w-4" />} disabled={!!busy} onFiles={([f]) => void take(f)}>
              Take a photo
            </FileButton>
          </div>
          <p className="text-sm text-muted">A picture, a PDF page, or the pictures inside a Word, PowerPoint or Excel file.</p>
          <Field label="From the library" hint={kept.length ? undefined : 'Documents appear here when the library keeps their files: Library › Storage.'}>
            <Select
              disabled={!kept.length || !!busy}
              value=""
              onChange={(e) => {
                const ref = kept.find((r) => r.id === e.target.value);
                if (ref)
                  void run('open', async () => {
                    const file = await originalOf(ref.id);
                    if (!file) throw new Error('The file of this document is no longer kept.');
                    setAt(0);
                    setSource(await openPictures(new File([file], ref.name)));
                  });
              }}
            >
              <option value="">{kept.length ? 'Choose a document…' : 'No files kept'}</option>
              {kept.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </Field>
          {busy === 'open' && <Spinner label="Opening…" />}
          {recent.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-medium text-muted">Used before</p>
              <ul className="grid grid-cols-4 gap-2">
                {recent.map((p) => (
                  <li key={p.id}>
                    <button type="button" aria-label={`Use ${p.name || 'picture'}`} title={p.name} onClick={() => onPick({ id: p.id, caption: '', width: 60 })} className="flex h-20 w-full items-center justify-center rounded-lg border border-line bg-white p-1 hover:border-accent">
                      <img src={p.data} alt="" className="max-h-full max-w-full" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted">Do not use pictures of students: a picture goes wherever the text goes.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {source.count > 1 && (
            <div className="flex items-center gap-2 text-sm">
              <Button size="sm" aria-label={`${source.unit} before`} icon={<ChevronLeft className="h-4 w-4" />} disabled={at === 0} onClick={() => setAt(at - 1)} />
              <span>{source.unit}</span>
              <Input className="w-20" type="number" min={1} max={source.count} aria-label={source.unit} value={at + 1} onChange={(e) => setAt(Math.min(source.count, Math.max(1, Math.round(Number(e.target.value)) || 1)) - 1)} />
              <span>of {source.count}</span>
              <Button size="sm" aria-label={`Next ${source.unit.toLowerCase()}`} icon={<ChevronRight className="h-4 w-4" />} disabled={at >= source.count - 1} onClick={() => setAt(at + 1)} />
            </div>
          )}
          {!image && <Spinner label="Opening…" />}
          <div
            ref={stage}
            className="relative mx-auto w-fit cursor-crosshair touch-none select-none border border-line"
            data-stage
            onPointerDown={(e) => {
              if (!image) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              from.current = point(e);
              setPart(null);
            }}
            onPointerMove={(e) => {
              if (!from.current || !image) return;
              const [a, b] = [from.current, point(e)];
              setPart({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });
            }}
            onPointerUp={() => (from.current = null)}
            onPointerCancel={() => (from.current = null)}
          >
            {image && part && <span aria-hidden className="pointer-events-none absolute border-2 border-accent bg-accent/15" style={{ left: percent(part.x, image.width), top: percent(part.y, image.height), width: percent(part.width, image.width), height: percent(part.height, image.height) }} />}
          </div>
          <p className="flex min-h-6 flex-wrap items-center gap-2 text-sm text-muted">
            {part ? 'Only the marked part is inserted.' : 'Drag over the picture to insert only a part of it.'}
            {part && (
              <Button size="sm" onClick={() => setPart(null)}>
                Use all of it
              </Button>
            )}
          </p>
          <Field label="Caption">
            <Input value={caption} maxLength={300} onChange={(e) => setCaption(e.target.value)} placeholder="e.g. Chambers of the heart" />
          </Field>
        </div>
      )}
    </Modal>
  );
}
