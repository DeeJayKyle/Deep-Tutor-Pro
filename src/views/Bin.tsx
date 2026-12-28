import { RotateCcw, Trash2 } from 'lucide-react';
import { KIND_NAME, restoreTrash } from '../lib/keep';
import type { Collection } from '../lib/model';
import { TRASH_DAYS } from '../lib/workspace';
import { formatDate, plural } from '../state/helpers';
import { update, useWorkspace } from '../state/store';
import { Button, Card, Empty, Page, useUi } from '../ui/kit';

/** Everything that was deleted, for 30 days. */
export default function BinView() {
  const ws = useWorkspace();
  const { confirm, toast } = useUi();
  const entries = [...ws.trash].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const left = (iso: string) => Math.max(0, TRASH_DAYS - Math.floor((Date.now() - Date.parse(iso)) / 864e5));
  const forget = (id?: string) => update((w) => ({ ...w, trash: id ? w.trash.filter((x) => x.id !== id) : [] }));
  return (
    <Page
      title="Recycle bin"
      subtitle={`What is deleted stays here for ${TRASH_DAYS} days, on this device only.`}
      actions={
        entries.length > 0 && (
          <Button
            variant="danger"
            icon={<Trash2 className="h-4 w-4" />}
            onClick={async () => {
              if (await confirm('Empty the recycle bin?', { danger: true, ok: 'Empty it', detail: `${plural(entries.length, 'deletion')} can then not be put back.` })) forget();
            }}
          >
            Empty
          </Button>
        )
      }
    >
      {entries.length === 0 ? (
        <Empty icon={<Trash2 className="h-8 w-8" />} title="Nothing was deleted lately" />
      ) : (
        <Card padded={false}>
          <ul className="divide-y divide-line">
            {entries.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1 basis-64">
                  <div className="truncate font-medium">{e.label}</div>
                  <div className="text-xs text-muted">
                    {(Object.entries(e.items) as [Collection, unknown[]][]).filter(([, l]) => l.length).map(([k, l]) => plural(l.length, KIND_NAME[k][0], KIND_NAME[k][1])).join(', ')} · deleted {formatDate(e.createdAt)} · {plural(left(e.createdAt), 'day')} left
                  </div>
                </div>
                <Button
                  size="sm"
                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                  onClick={() => {
                    update((w) => restoreTrash(w, e.id));
                    toast(`“${e.label}” is back`);
                  }}
                >
                  Put back
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Delete ${e.label} for good`}
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={async () => {
                    if (await confirm(`Delete “${e.label}” for good?`, { danger: true, ok: 'Delete for good' })) forget(e.id);
                  }}
                />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Page>
  );
}
