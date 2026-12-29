import { ImageOff } from 'lucide-react';
import { useWorkspace } from '../state/store';

/** A picture of a note or question with its caption. */
export function Figure({ id, caption, width }: { id: string; caption: string; width: number }) {
  const picture = useWorkspace().pictures.find((p) => p.id === id);
  return (
    <figure className="my-4 text-center">
      {picture ? (
        <img src={picture.data} alt={caption || picture.name || 'Picture'} width={picture.width} height={picture.height} className="mx-auto h-auto rounded" style={{ width: `${width}%` }} />
      ) : (
        <span className="mx-auto flex max-w-sm items-center justify-center gap-2 rounded-lg border border-dashed border-line p-4 text-sm text-muted">
          <ImageOff className="h-4 w-4 shrink-0" /> This picture is not on this device.
        </span>
      )}
      {caption && <figcaption className="mt-1.5 text-sm text-muted">{caption}</figcaption>}
    </figure>
  );
}
