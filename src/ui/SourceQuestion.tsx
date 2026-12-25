import { useRef, useState } from 'react';
import type { Topic, Unit } from '../lib/model';
import { unitLabel } from '../lib/workspace';
import { plural, unitReferences } from '../state/helpers';
import { suitable, type Suitable } from '../state/suitable';
import { store, update } from '../state/store';
import { getPrefs } from '../lib/prefs';
import { Badge, Button, Checkbox, Modal, useUi } from './kit';
import { CATEGORY_LABEL } from '../state/library';

interface Offer extends Suitable {
  unit: Unit;
}
const keyOf = (o: Offer) => `${o.unit.id}/${o.ref.id}`;

const link = (picked: Offer[]) =>
  update((w) => ({
    ...w,
    references: w.references.map((r) => {
      const units = picked.filter((o) => o.ref.id === r.id).map((o) => o.unit.id);
      return units.length ? { ...r, unitIds: [...new Set([...r.unitIds, ...units])] } : r;
    }),
  }));

/**
 * Before a task starts: the library is searched for documents that suit units
 * without references of their own. They are used, or the tutor is asked
 * first, as chosen in the settings. ask() gives the chosen documents (none is fine), or null when the
 * tutor cancels. Documents they choose are linked to the unit.
 */
export function useSourceQuestion() {
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const { toast } = useUi();
  const answer = useRef<((ids: string[] | null) => void) | null>(null);

  const ask = (units: Unit[], topics?: Topic[]): Promise<string[] | null> => {
    const ws = store.get();
    const found = units
      .filter((u) => !unitReferences(ws, u).some((r) => r.category !== 'curriculum' && !r.recordOnly))
      .flatMap((unit) => suitable(ws.references, unit, topics ?? unit.topics).slice(0, units.length > 1 ? 3 : 6).map((s): Offer => ({ ...s, unit })));
    if (!found.length) return Promise.resolve([]);
    if (getPrefs().matchLibrary === 'auto') {
      // Those the tutor sorted by hand stay where the tutor put them.
      const use = found.filter((o) => !o.ref.handSorted);
      if (!use.length) return Promise.resolve([]);
      link(use);
      const names = [...new Set(use.map((o) => o.ref.name))];
      toast(`From your library: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`, 'info');
      return Promise.resolve([...new Set(use.map((o) => o.ref.id))]);
    }
    setOffers(found);
    setChosen(found.map(keyOf));
    return new Promise((resolve) => (answer.current = resolve));
  };
  const close = (use: 'chosen' | 'none' | 'cancel') => {
    const picked = use === 'chosen' ? (offers ?? []).filter((o) => chosen.includes(keyOf(o))) : [];
    if (picked.length) link(picked);
    setOffers(null);
    answer.current?.(use === 'cancel' ? null : [...new Set(picked.map((o) => o.ref.id))]);
    answer.current = null;
  };

  const question = offers && (
    <Modal
      open
      onClose={() => close('cancel')}
      title="Use these documents from your library?"
      footer={
        <>
          <Button onClick={() => close('none')}>Go on without</Button>
          <Button variant="primary" disabled={!chosen.length} onClick={() => close('chosen')}>
            Use {plural(chosen.length, 'document')}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-muted">No references were chosen for this, but these look suitable. The ones you use are linked to the unit.</p>
      <ul className="max-h-80 space-y-2 overflow-y-auto">
        {offers.map((o) => (
          <li key={keyOf(o)}>
            <Checkbox
              checked={chosen.includes(keyOf(o))}
              onChange={(v) => setChosen(v ? [...chosen, keyOf(o)] : chosen.filter((x) => x !== keyOf(o)))}
              label={
                <span className="text-sm">
                  {o.ref.name} <Badge>{CATEGORY_LABEL[o.ref.category].split(' /')[0]}</Badge>
                  <span className="block text-xs text-muted">
                    For {unitLabel(o.unit)}: {o.why}
                  </span>
                </span>
              }
            />
          </li>
        ))}
      </ul>
    </Modal>
  );
  return { ask, question };
}
