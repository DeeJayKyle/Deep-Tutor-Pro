import { useRef, useState } from 'react';
import { BrainCircuit, Camera, Library } from 'lucide-react';
import { addReference } from '../state/library';
import { sendPhotos } from '../state/photos';
import { navigate } from '../state/router';
import { Button, Modal, useAction } from './kit';

/** Floating camera button on phones: photograph a question, a script or a page of a book. */
export function CameraButton() {
  const input = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [step, setStep] = useState('');
  const { busy, run } = useAction();
  return (
    <>
      <button
        type="button"
        aria-label="Take a photo"
        onClick={() => input.current?.click()}
        className="no-print fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-accent-solid text-accent-ink shadow-xl lg:hidden"
      >
        <Camera className="h-6 w-6" />
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          setPhoto(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
      />
      <Modal open={!!photo} onClose={() => !busy && setPhoto(null)} title="Use this photo">
        <div className="grid gap-2">
          <Button
            variant="primary"
            disabled={!!busy}
            icon={<BrainCircuit className="h-4 w-4" />}
            onClick={() => {
              if (photo) sendPhotos([photo]);
              setPhoto(null);
              navigate('/solve');
            }}
          >
            Solve or mark it
          </Button>
          <Button
            icon={<Library className="h-4 w-4" />}
            busy={busy === 'read'}
            onClick={() =>
              void run('read', async () => {
                if (!photo) return;
                const name = /^(image|photo)?\.?(jpe?g|png)?$/i.test(photo.name) ? `Photo ${new Date().toLocaleString()}.jpg` : photo.name;
                const ref = await addReference(new File([photo], name, { type: photo.type }), { onProgress: setStep });
                setPhoto(null);
                navigate(`/library/${ref.id}`);
              }, 'Text read and added to the library')
            }
          >
            Read its text into the library
          </Button>
          {busy && <p className="text-xs text-muted">{step}</p>}
        </div>
      </Modal>
    </>
  );
}
