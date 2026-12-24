import { useRef, useState } from 'react';
import type { Topic, Unit } from '../lib/model';
import { unitLabel } from '../lib/workspace';
import { plural, unitReferences } from '../state/helpers';
import { suitable, type Suitable } from '../state/suitable';
import { store, update } from '../state/store';
import { Badge, Button, Checkbox, Modal } from './kit';
import { CATEGORY_LABEL } from '../state/library';

interface Offer extends Suitable {
  unit: Unit;
}
const keyOf = (o: Offer) => `${o.unit.id}/${o.ref.id}`;

/**
 * Before a task starts: the library is searched for documents that suit units
 * without references of their own, and the tutor is asked whether to use
 * them. ask() gives the chosen documents (none is fine), or null when the
 * tutor cancels. Documents they choose are linked to the unit.
 */
export function useSourceQuestion() {
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const answer = useRef<((ids: string[] | null) => void) | null>(null);

  const ask = (units: Unit[], topics?: Topic[]): Promise<string[] | null> => {
    const ws = store.get();
    const found = units
      .filter((u) => !unitReferences(ws, u).some((r) => r.category !== 'curriculum' && !r.recordOnly))
      .flatMap((unit) => suitable(ws.references, unit, topics ?? unit.topics).slice(0, units.length > 1 ? 3 : 6).map((s): Offer => ({ ...s, unit })));
    if (!found.length) return Promise.resolve([]);
    setOffers(found);
    setChosen(found.map(keyOf));
    return new Promise((resolve) => (answer.current = resolve));
  };
  const close = (use: 'chosen' | 'none' | 'cancel') => {
    const picked = use === 'chosen' ? (offers ?? []).filter((o) => chosen.includes(keyOf(o))) : [];
    if (picked.length)
      update((w) => ({ ...w, references: w.references.map((r) => {
        const units = picked.filter((o) => o.ref.id === r.id).map((o) => o.unit.id);
        return units.length ? { ...r, unitIds: [...new Set([...r.unitIds, ...units])] } : r;
      }) }));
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
