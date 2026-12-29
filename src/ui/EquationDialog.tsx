import { useEffect, useRef, useState } from 'react';
import { loadMath, Formula } from './Formula';
import { Button, Checkbox, Field, Modal, Textarea, cx } from './kit';

/** [what the button shows, what it writes; ■ is where the cursor goes] */
const PARTS: [string, string, string][] = [
  ['Fraction', '\\frac{a}{b}', '\\frac{■}{}'],
  ['Power', 'x^{2}', '^{■}'],
  ['Subscript', 'x_{1}', '_{■}'],
  ['Square root', '\\sqrt{x}', '\\sqrt{■}'],
  ['Multiply', '\\times', '\\times ■'],
  ['Divide', '\\div', '\\div ■'],
  ['Plus or minus', '\\pm', '\\pm ■'],
  ['Less or equal', '\\le', '\\le ■'],
  ['Greater or equal', '\\ge', '\\ge ■'],
  ['Not equal', '\\ne', '\\ne ■'],
  ['About equal', '\\approx', '\\approx ■'],
  ['Arrow', '\\rightarrow', '\\rightarrow ■'],
  ['Balance arrow', '\\rightleftharpoons', '\\rightleftharpoons ■'],
  ['Degree', '^{\\circ}', '^{\\circ}■'],
  ['Infinity', '\\infty', '\\infty ■'],
  ['Sum', '\\sum_{i}^{n}', '\\sum_{■}^{}'],
  ['Integral', '\\int_{a}^{b}', '\\int_{■}^{}'],
  ['Mean', '\\bar{x}', '\\bar{■}'],
  ['Words', '\\text{abc}', '\\text{■}'],
  ...['alpha', 'beta', 'gamma', 'delta', 'Delta', 'theta', 'lambda', 'mu', 'pi', 'rho', 'sigma', 'Sigma', 'tau', 'omega', 'Omega'].map((n): [string, string, string] => [n, `\\${n}`, `\\${n} ■`]),
];
const CHEM = /^\s*\\ce\{([\s\S]*)\}\s*$/;

/** Write an equation or a chemical formula and see at once how it looks. */
export function EquationDialog({ tex: given = '', display: own = false, inlineOnly = false, onClose, onSave }: { tex?: string; display?: boolean; inlineOnly?: boolean; onClose: () => void; onSave: (tex: string, display: boolean) => void }) {
  const chemical = CHEM.exec(given);
  const [chem, setChem] = useState(!!chemical);
  const [text, setText] = useState(chemical ? chemical[1] : given);
  const [display, setDisplay] = useState(own);
  const [problem, setProblem] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const tex = text.trim() ? (chem ? `\\ce{${text.trim()}}` : text.trim()) : '';
  useEffect(() => {
    let off = false;
    void loadMath().then((m) => !off && setProblem(tex ? m.mathProblem(tex) : ''));
    return () => {
      off = true;
    };
  }, [tex]);
  const put = (part: string) => {
    const el = field.current!;
    const [a, b] = [el.selectionStart, el.selectionEnd];
    const chosen = text.slice(a, b);
    const added = part.replace('■', chosen);
    setText(text.slice(0, a) + added + text.slice(b));
    const at = a + part.indexOf('■') + chosen.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(at, at);
    });
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={given ? 'Change the equation' : 'Add an equation'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!tex || !!problem} onClick={() => onSave(tex, display)}>
            {given ? 'Save' : 'Insert'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div role="group" aria-label="Kind" className="flex w-fit rounded-lg border border-line p-0.5">
          {([[false, 'Equation'], [true, 'Chemical formula']] as const).map(([v, label]) => (
            <button key={label} type="button" aria-pressed={chem === v} onClick={() => setChem(v)} className={cx('min-h-7 rounded-md px-3 text-xs', chem === v ? 'bg-accent-solid text-accent-ink' : 'text-muted hover:text-ink')}>
              {label}
            </button>
          ))}
        </div>
        {!chem && (
          <div role="toolbar" aria-label="Signs" className="flex flex-wrap gap-1">
            {PARTS.map(([name, shown, part]) => (
              <button key={name} type="button" title={name} aria-label={name} onClick={() => put(part)} className="flex h-9 min-w-9 items-center justify-center rounded-md border border-line px-2 text-sm hover:border-accent">
                <Formula tex={shown} />
              </button>
            ))}
          </div>
        )}
        <Field label={chem ? 'Formula or reaction, as you would type it' : 'Equation'} hint={chem ? 'For example: 2H2 + O2 -> 2H2O, or SO4^2-' : 'Use the buttons, or type: a/b as \\frac{a}{b}, a power as x^2.'}>
          <Textarea ref={field} rows={3} spellCheck={false} className="font-mono" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <div aria-label="How it looks" role="img" className="min-h-16 overflow-x-auto rounded-lg border border-line p-3 text-center">
          {tex && !problem ? <Formula tex={tex} display={display} /> : <span className="text-sm text-muted">{tex ? 'Not finished yet' : 'It appears here as you type.'}</span>}
        </div>
        {!inlineOnly && <Checkbox checked={display} onChange={setDisplay} label="On a line of its own" />}
      </div>
    </Modal>
  );
}
