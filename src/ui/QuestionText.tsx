import { lazy, Suspense, useRef, useState } from 'react';
import { Sigma } from 'lucide-react';
import { INLINE_MATH, texOf } from '../lib/mathText';
import { blocksOf } from '../lib/papers';
import { EquationDialog } from './EquationDialog';
import { Button, EditableText } from './kit';
import { Inline } from './Markdown';

const RichEditor = lazy(() => import('./RichEditor'));

/** The text of a question, answer or solution in the same editor as notes. */
export function QuestionText({ label, value, onChange, disabled, showLabel = true }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean; showLabel?: boolean }) {
  // In questions every line stands by itself; in the editor, paragraphs do.
  // What the editor itself wrote is given back to it unchanged.
  const own = useRef<string | null>(null);
  const text = value === own.current ? value : blocksOf(value).join('\n\n');
  return (
    <div className={showLabel ? 'text-sm' : undefined}>
      {showLabel && <span className="mb-1 block text-xs font-medium text-muted">{label}</span>}
      <Suspense fallback={<p className="whitespace-pre-line rounded-xl border border-line p-3 text-sm">{value}</p>}>
        <RichEditor
          small
          label={label}
          disabled={disabled}
          value={text}
          onChange={(v) => {
            own.current = v;
            onChange(v);
          }}
        />
      </Suspense>
    </div>
  );
}

const HAS_MATH = new RegExp(INLINE_MATH);
/** One line, such as an option of a question, that may hold an equation. */
export function LineText({ value, label, onCommit }: { value: string; label: string; onCommit: (v: string) => void }) {
  const [adding, setAdding] = useState(false);
  const found = HAS_MATH.exec(value)?.[0];
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-1">
        <EditableText value={value} ariaLabel={label} onCommit={onCommit} />
        <Button size="sm" variant="ghost" title="Equation or formula" aria-label={`Add an equation to ${label}`} icon={<Sigma className="h-3.5 w-3.5" />} onClick={() => setAdding(true)} />
      </div>
      {found && texOf(found) && (
        <p className="px-2 pt-0.5 text-sm">
          <Inline text={value} />
        </p>
      )}
      {adding && (
        <EquationDialog
          inlineOnly
          onClose={() => setAdding(false)}
          onSave={(tex) => {
            setAdding(false);
            onCommit(`${value.trimEnd()} $${tex.replace(/\s+/g, ' ')}$`.trim());
          }}
        />
      )}
    </div>
  );
}
