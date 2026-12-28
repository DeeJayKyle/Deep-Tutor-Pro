import { restoreTrash } from '../lib/keep';
import { store, update } from '../state/store';
import { useUi } from './kit';

/** After something was deleted: say where it went, with a way back. */
export function useBinned() {
  const { toast } = useUi();
  return (what: string) => {
    const { trash } = store.get();
    const id = trash[trash.length - 1]?.id;
    toast(`${what} is in the recycle bin for 30 days`, 'good', id ? { label: 'Undo', run: () => update((w) => restoreTrash(w, id)) } : undefined);
  };
}
