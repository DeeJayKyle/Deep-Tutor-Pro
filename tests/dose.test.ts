import { describe, expect, it } from 'vitest';
import { figureText, givesDose, notIn, workOutDose } from '../src/lib/dose';

const say = (q: string) => workOutDose(q)?.map(figureText);

describe('doses are worked out again without AI', () => {
  it('a day, each dose and the volume', () => {
    expect(say('Calculate the dose of amoxicillin suspension (125 mg/5 mL) for a 14 kg child at 25 mg/kg/day in 3 divided doses')).toEqual(['350 mg', '116.7 mg', '4.667 mL']);
    expect(say('Gentamicin 5 mg/kg per dose for a child of 12.5 kg, twice daily; vials of 40 mg per mL')).toEqual(['62.5 mg', '125 mg', '1.563 mL']);
    expect(say('0.5 g/kg/day for 8 kg every 6 hours, syrup 500 mg/5 ml')).toEqual(['4 g', '1 g', '10 mL']);
  });
  it('says nothing when a figure is missing, given twice, a range or a rate', () => {
    expect(workOutDose('Explain first-pass metabolism')).toBeNull();
    expect(workOutDose('25 mg/kg for a 14 kg child')).toBeNull();
    expect(workOutDose('25-50 mg/kg/day for a 14 kg child')).toBeNull();
    expect(workOutDose('25 mg/kg/day for a 14 kg or 20 kg child')).toBeNull();
    expect(workOutDose('Dopamine 5 mcg/kg/min for a 70 kg adult')).toBeNull();
  });
  it('units are never turned into milligrams', () => {
    expect(say('Heparin 100 units/kg per dose, 60 kg, vial 5 mg/mL')).toEqual(['6,000 units']);
  });
  it('compares with the answer, allowing for rounding', () => {
    const f = workOutDose('125 mg/5 mL, 14 kg, 25 mg/kg/day in 3 divided doses')!;
    expect(notIn('350 mg a day, 117 mg per dose, 4.7 mL', f)).toEqual([]);
    expect(notIn('350 mg a day, 175 mg per dose, 7 mL', f).map(figureText)).toEqual(['116.7 mg', '4.667 mL']);
    expect(notIn('6,000 units', workOutDose('100 units/kg per dose, 60 kg')!)).toEqual([]);
  });
  it('knows an answer that gives a dose', () => {
    expect(givesDose('The usual adult dose is 500 mg')).toBe(true);
    expect(givesDose('A solution of 5 mg in water')).toBe(false);
  });
});
