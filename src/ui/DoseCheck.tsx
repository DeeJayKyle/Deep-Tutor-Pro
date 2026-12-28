import { Calculator, TriangleAlert } from 'lucide-react';
import { figureText, givesDose, notIn, workOutDose } from '../lib/dose';

/** Under an AI answer about a dose: the arithmetic again, without AI, and a reminder to check. */
export function DoseCheck({ question, answer }: { question: string; answer: string }) {
  const figures = workOutDose(question);
  if (!figures && !givesDose(answer)) return null;
  const missing = figures ? notIn(answer, figures) : [];
  return (
    <div role="note" className={`mt-3 rounded-lg p-2.5 text-xs ${missing.length ? 'bg-warn/15' : 'bg-panel2'}`}>
      {figures && (
        <p className="flex items-start gap-1.5">
          {missing.length ? <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0 text-warn" /> : <Calculator className="mt-px h-3.5 w-3.5 shrink-0" />}
          <span>
            Worked out by the app, without AI: {figures.map((f) => `${f.label.toLowerCase()} ${figureText(f)}`).join(', ')}.{' '}
            {missing.length > 0 && <b>The answer above does not give {missing.map(figureText).join(' or ')}. Check it by hand.</b>}
          </span>
        </p>
      )}
      <p className={figures ? 'mt-1 text-muted' : 'text-muted'}>For teaching. Check doses, maximum doses and the patient in a current formulary before any clinical use.</p>
    </div>
  );
}
