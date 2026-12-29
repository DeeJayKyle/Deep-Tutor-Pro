// Equations and pictures in notes and questions: read, written plainly, and in every file format.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { beforeAll, describe, expect, it } from 'vitest';
import { exportDocx, exportPdf, exportPptx } from '../src/lib/exportFormats';
import { inlineRuns, parseMarkdown, plainText, toSlides } from '../src/lib/markdown';
import { mathHtml, mathProblem, mathTree } from '../src/lib/math';
import { chemText, mathText, repairTex } from '../src/lib/mathText';
import { isPictureData, pictureBytes, pictureLine, picturesOf, readPicture } from '../src/lib/pictures';
import { paperToMarkdown, questionLines, blankQuestion } from '../src/lib/papers';
import { readFontsWith } from '../src/lib/pdfText';
import type { Picture } from '../src/lib/model';

const root = process.cwd();
const data = `data:image/png;base64,${readFileSync(path.join(root, 'tests/files/diagram.png')).toString('base64')}`;
const heart: Picture = { id: 'pi-1', name: 'Heart', data, width: 300, height: 180, createdAt: '' };
beforeAll(() => {
  readFontsWith(async (url) => new Uint8Array(readFileSync(path.join(root, url))).buffer as ArrayBuffer);
});

const NOTE = `# Clearance

Clearance is $CL = \\frac{Dose \\times F}{AUC}$, and $t_{1/2} \\approx \\frac{0.693 \\cdot V_d}{CL}$ follows from it; keep α₁ ≥ 5 µg → stable (Na⁺).

$$
C = C_0 \\cdot e^{-kt} + \\sum_{i=1}^{n} \\sqrt{\\left(\\frac{x_i}{2}\\right)^2 + b}
$$

## Reactions

The antacid works by $\\ce{CaCO3 + 2HCl -> CaCl2 + H2O + CO2}$ and $\\ce{SO4^2-}$.

$$\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$$

| Drug | Half-life |
|---|---|
| A | $\\frac{\\ln 2}{k}$ hours with a longer text that wraps in its cell |
| B | **x²** |

![The heart](pic:pi-1?w=60)

![Gone](pic:nowhere?w=60)
`;

describe('finding equations', () => {
  it('tells an equation from money and leaves its signs alone', () => {
    const maths = (s: string) => inlineRuns(s).flatMap((r) => (r.math ? [r.math] : []));
    expect(maths('so $x^2$ and \\(a*b*c\\) hold')).toEqual(['x^2', 'a*b*c']);
    for (const s of ['It costs $5 and $10.', 'From $5 to $10', 'US$20 (US$30)', 'in $ and in $', 'a $5 note, then US dollars$ x']) expect(maths(s)).toEqual([]);
    expect(inlineRuns('**Dose $a*b$ here** and *more*')).toEqual([{ text: 'Dose ', bold: true }, { text: 'a*b', bold: true, math: 'a*b' }, { text: ' here', bold: true }, { text: ' and ' }, { text: 'more', italic: true }]);
    expect(inlineRuns('`$x$`')).toEqual([{ text: '$x$', code: true }]);
  });
  it('reads equations and pictures on lines of their own', () => {
    const types = parseMarkdown(NOTE).map((b) => b.type);
    expect(types).toEqual(['heading', 'para', 'math', 'heading', 'para', 'math', 'table', 'picture', 'picture']);
    expect(parseMarkdown('text\n![A](pic:x)\nmore').map((b) => b.type)).toEqual(['para', 'picture', 'para']);
    expect(parseMarkdown('$$ never closed\n\nnext')).toHaveLength(2);
    expect(parseMarkdown('![web](https://x.org/a.png)')[0].type).toBe('para');
  });
  it('writes them in ordinary characters', () => {
    expect(mathText('\\frac{a+b}{2}')).toBe('(a+b)/2');
    expect(mathText('t_{1/2} \\approx 3\\,h')).toBe('t_(1/2) ≈ 3 h');
    expect(mathText('10^{-3}')).toBe('10⁻³');
    expect(chemText('2H2 + O2 -> 2H2O')).toBe('2H₂ + O₂ → 2H₂O');
    expect(chemText('Na+ + SO4^2-')).toBe('Na⁺ + SO₄²⁻');
    expect(plainText('The $\\sqrt{x}$ rule')).toBe('The √x rule');
    for (const bad of ['\\frac{', '\\', '^', '{{{', '\\sqrt[', '\\begin{']) expect(typeof mathText(bad)).toBe('string');
  });
  it('repairs a backslash that was lost on the way', () => {
    expect(repairTex(JSON.parse('"$\\frac{1}{2} \\times \\beta$"'))).toBe('$\\frac{1}{2} \\times \\beta$');
    expect(repairTex('a\tb\nc')).toBe('a\tb\nc');
  });
  it('draws them, and never fails on what is no TeX', () => {
    expect(mathHtml('x^2', false)).toContain('katex');
    expect(mathProblem('\\frac{1}{2}')).toBe('');
    expect(mathProblem('\\frac{')).not.toBe('');
    expect(mathTree('\\frac{', false)[0].text).toBe('\\frac{');
    expect(mathHtml('\\href{javascript:alert(1)}{x}', false)).not.toContain('href="javascript');
    const chem = mathTree('\\ce{SO4^2-}', false);
    expect(chem.map((n) => n.tag)).toEqual(['msubsup']);
  });
});

describe('pictures in a text', () => {
  it('are named by a line and found again', () => {
    const line = pictureLine({ id: 'pi-1', caption: 'A [b]\nc', width: 61.4 });
    expect(readPicture(line)).toEqual({ id: 'pi-1', caption: 'A b c', width: 61 });
    expect([...picturesOf({ markdown: `x\n${line}` })]).toEqual(['pi-1']);
  });
  it('takes only pictures', () => {
    expect(isPictureData(data)).toBe(true);
    for (const bad of ['data:image/svg+xml;base64,AAAA', 'https://x.org/a.png', 'data:image/png;base64,"><script>', 5, null]) expect(isPictureData(bad)).toBe(false);
    expect(pictureBytes(heart, 100, 100)).toMatchObject({ width: 100, height: 60, type: 'png' });
    expect(pictureBytes(undefined, 1, 1)).toBeNull();
  });
  it('do not swallow the number or the marks of a question', () => {
    const lines = questionLines('![A](pic:pi-1)\nWhat is shown?\n![B](pic:pi-1)', '**1.**', '**(2 marks)**').filter(Boolean);
    expect(lines).toEqual(['**1.**', '![A](pic:pi-1)', 'What is shown?', '![B](pic:pi-1)', '**(2 marks)**']);
    const eq = questionLines('Solve:\n$$\nx^2\n\n+1\n$$\nShow your work.', '1.', '(2)');
    expect(eq).toContain('$$\nx^2\n\n+1\n$$');
  });
});

const text = async (blob: Blob, file: string) => (await JSZip.loadAsync(await blob.arrayBuffer())).file(file)!.async('string');
const out = process.env.SAVE_TO;
describe('files', () => {
  const meta = { title: 'Clearance — α', institution: 'Test', pictures: [heart], signatures: ['Prepared by'] };
  it('Word gets real equations and the picture', async () => {
    const blob = await exportDocx(NOTE, meta);
    if (out) writeFileSync(`${out}/eq.docx`, Buffer.from(await blob.arrayBuffer()));
    const xml = await text(blob, 'word/document.xml');
    for (const tag of ['<m:f>', '<m:rad>', '<m:sSubSup>', '<m:limLow>', '<m:mr>', '<m:d>']) expect(xml).toContain(tag);
    expect(xml).toContain('The heart');
    expect(xml).toContain('Gone: This picture is not on this device.');
    expect(xml).not.toContain('\\frac');
    expect(new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror')).toBeNull();
  });
  it('PowerPoint gives a picture a slide of its own', async () => {
    const blob = await exportPptx(NOTE, meta);
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    expect(Object.keys(zip.files).filter((f) => /media\/.*png/.test(f)).length).toBeGreaterThan(0);
    const all = await Promise.all(Object.keys(zip.files).filter((f) => /slides\/slide\d+\.xml$/.test(f)).map((f) => zip.file(f)!.async('string')));
    expect(all.some((x) => x.includes('The heart'))).toBe(true);
    expect(all.join('')).toContain('CaCO₃ + 2HCl → CaCl₂');
    expect(toSlides(NOTE)[1].pictures).toHaveLength(2);
  });
  it('PDF has the signs that its own fonts lack', async () => {
    const blob = await exportPdf(NOTE, meta);
    if (out) writeFileSync(`${out}/eq.pdf`, Buffer.from(await blob.arrayBuffer()));
    expect(blob.size).toBeLessThan(400_000);
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = path.join(root, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs');
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
    const read = (await (await doc.getPage(1)).getTextContent()).items.map((x) => ('str' in x ? x.str : '')).join('');
    for (const s of ['α₁ ≥ 5 μg → stable (Na⁺)', 'Gone: This picture', 'Half-life']) expect(read.replace(/µ/g, 'μ')).toContain(s);
  });
  it('a plain PDF stays as small as before', async () => {
    expect((await exportPdf('# A\n\nPlain “text” – 5 €', { title: 'A' })).size).toBeLessThan(20_000);
  });
  it('a paper keeps the picture and equation of a question', () => {
    const q = { ...blankQuestion('short'), prompt: 'Name the organ.\n![Heart](pic:pi-1?w=60)', solution: 'It is\n$$x^2$$', markingPoints: [] };
    const paper = { id: 'p', unitId: '', kind: 'exam', title: 'T', instructions: '', duration: '', academicYear: '', sections: [{ id: 's', title: 'A', type: 'short', instructions: '', choose: 0, questions: [q] }], topicIds: [], status: 'draft', createdAt: '', updatedAt: '' } as never;
    expect(parseMarkdown(paperToMarkdown(paper, {}, 'paper')).some((b) => b.type === 'picture')).toBe(true);
    expect(parseMarkdown(paperToMarkdown(paper, {}, 'scheme')).some((b) => b.type === 'math')).toBe(true);
  });
});
