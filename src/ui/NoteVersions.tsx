import { useState } from 'react';
import { History } from 'lucide-react';
import type { Note } from '../lib/model';
import { VERSIONS } from '../lib/keep';
import { useWorkspace } from '../state/store';
import { Differences } from './Differences';
import { Button, Card, Modal } from './kit';

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Earlier texts of a note: compare one with the text now, and bring it back. */
export function NoteVersions({ note, text, onRestore }: { note: Note; text: string; onRestore: (markdown: string) => void }) {
  const ws = useWorkspace();
  const [open, setOpen] = useState('');
  const versions = ws.versions.filter((v) => v.noteId === note.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const chosen = versions.find((v) => v.id === open);
  return (
    <Card title="Earlier versions">
      {versions.length === 0 ? (
        <p className="text-xs text-muted">When the text changes, the one before it is kept here. The last {VERSIONS} stay on this device.</p>
      ) : (
        <ul className="max-h-56 space-y-1 overflow-y-auto text-xs">
          {versions.map((v) => (
            <li key={v.id}>
              <button className="flex min-h-7 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-panel2" onClick={() => setOpen(v.id)}>
                <History className="h-3.5 w-3.5 text-muted" /> Until {when(v.createdAt)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {chosen && (
        <Modal
          open
          wide
          onClose={() => setOpen('')}
          title={`Version until ${when(chosen.createdAt)}`}
          footer={
            <>
              <Button onClick={() => setOpen('')}>Close</Button>
              <Button
                variant="primary"
                disabled={note.status === 'final' || chosen.markdown === text}
                onClick={() => {
                  onRestore(chosen.markdown);
                  setOpen('');
                }}
              >
                Bring this version back
              </Button>
            </>
          }
        >
          <p className="mb-2 text-xs text-muted">
            {note.status === 'final' ? 'Unlock the notes to bring a version back. ' : ''}Lines with + would come back, lines with − are only in the text now.
          </p>
          <Differences before={text} after={chosen.markdown} />
        </Modal>
      )}
    </Card>
  );
}
