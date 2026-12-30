import { Download, Trash2 } from 'lucide-react';
import { fileName, saveBlob } from '../lib/exporters';
import { unmarked } from '../lib/itemAnalysis';
import { fmt, paperMarks } from '../lib/papers';
import { marksFile } from '../lib/secondMarks';
import { plural } from '../state/helpers';
import { dropScripts, setScripts, useScriptsToMark } from '../state/reviews';
import { navigate } from '../state/router';
import { ExtraPictures } from '../ui/pictureContext';
import { ScriptMarker } from './SecondMarks';
import { Button, Card, Empty, Field, Input, Page, useAction, useUi } from '../ui/kit';

/** Scripts of a colleague, marked a second time by number. */
export function MarkForColleague({ id }: { id: string }) {
  const r = useScriptsToMark().find((x) => x.id === id);
  const { toast, confirm } = useUi();
  const { busy, run } = useAction();
  if (!r)
    return (
      <Page title="Scripts to mark" back={{ to: '/share', label: 'Share' }}>
        <Empty title="These scripts are not on this device." />
      </Page>
    );
  const done = r.scripts.filter((s) => Object.keys(s.items).length && !unmarked(r.paper, s.items)).length;
  return (
    <ExtraPictures value={r.pictures}>
      <Page
        back={{ to: '/share', label: 'Share' }}
        title={r.paper.title}
        subtitle={[r.from && `From ${r.from}`, r.unit, `${fmt(paperMarks(r.paper))} marks`, `${done} of ${plural(r.scripts.length, 'script')} marked`].filter(Boolean).join(' · ')}
        actions={
          <Button
            icon={<Trash2 className="h-4 w-4" />}
            onClick={async () => {
              if (!(await confirm('Remove these scripts?', { danger: true, ok: 'Remove', detail: 'The marks you gave are removed as well.' }))) return;
              await dropScripts(r.id);
              navigate('/share');
            }}
          >
            Remove
          </Button>
        }
      >
        <p className="mb-4 rounded-lg bg-panel2 p-3 text-sm">The number is written on each script. You see neither the name nor the first marks, so that yours are your own.</p>
        <ScriptMarker paper={r.paper} scripts={r.scripts} onMark={(no, items) => void setScripts(r.id, { scripts: r.scripts.map((s) => (s.no === no ? { ...s, items } : s)) })} />
        <Card className="mt-5" title="Send the marks back">
          <Field label="Your name" className="mb-3 max-w-sm">
            <Input value={r.by} maxLength={100} onChange={(e) => void setScripts(r.id, { by: e.target.value })} />
          </Field>
          <Button
            variant="primary"
            icon={<Download className="h-4 w-4" />}
            busy={busy === 'send'}
            disabled={!done}
            onClick={() =>
              void run('send', async () => {
                const res = await saveBlob(await marksFile(r), fileName(`${r.paper.title} second marks`, 'json'));
                if (res.saved) toast(`Saved as ${res.name}. Send it to your colleague.`);
              })
            }
          >
            File with my marks
          </Button>
          {done < r.scripts.length && <p className="mt-2 text-sm text-muted">{plural(r.scripts.length - done, 'script')} not fully marked yet.</p>}
        </Card>
      </Page>
    </ExtraPictures>
  );
}
