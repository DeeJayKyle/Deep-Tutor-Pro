import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { richExtensions } from '../src/ui/richExtensions';
import { openRichText, type RichNode } from '../src/lib/richText';
import { parseMarkdown } from '../src/lib/markdown';

let editor: Editor | undefined;
afterEach(() => editor?.destroy());
/** The text as the real editor holds it, and what is saved from there. */
function open(md: string) {
  const rich = openRichText(md);
  editor = new Editor({ element: document.createElement('div'), extensions: richExtensions, content: rich.doc });
  return { editor, saved: () => rich.save(editor!.getJSON() as RichNode) };
}
const placeOf = (e: Editor, text: string) => {
  let at = -1;
  e.state.doc.descendants((n, pos) => {
    if (at < 0 && n.isText && n.text!.includes(text)) at = pos + n.text!.indexOf(text);
  });
  if (at < 0) throw new Error(`“${text}” is not in the editor`);
  return at;
};
const replace = (e: Editor, from: string, to: string) => {
  const at = placeOf(e, from);
  e.commands.insertContentAt({ from: at, to: at + from.length }, to);
};

const MD = `# Pharmacokinetics

Intro over
two lines. [Source: S1, S2]
## Hours 11–12: Absorption
*   odd bullet
*   **bold** and *italic*, \`code\`
    carried on
      - deeper

3) third
4) fourth
   - inside

| Route | Note |
|:--|--:|
| Oral | first \\| second |
| IV |

> Pearl one
> goes on

\`\`\`calc
dose = 2 * 3

# not a heading
\`\`\`

[[lines:4]]

***

See [the guideline](https://example.org/a_(b)?x=1#p) and snake_case_name, 5 * 3 * 2.


Last line without an end`;

describe('notes as formatted text', () => {
  it('gives back exactly what was opened', () => {
    for (const md of [MD, '', '\n\n', '   \nx', 'a\r\nb\r\n', '- a\n1. b\n- c', '    - deep first\n- then not', '|a|b|\n|-|-|', '|a|b|\n|--|--|', '#', '- ', '**a**b*c*', '> ', '[[page]]', '```\nopen']) {
      expect(open(md).saved(), JSON.stringify(md)).toBe(md);
      editor!.destroy();
    }
  });

  it('changes only the block that was edited', () => {
    const { editor: e, saved } = open(MD);
    replace(e, 'odd bullet', 'even bullet');
    const [before, after] = [MD.split('\n'), saved().split('\n')];
    expect(after).toContain('- even bullet');
    expect(after).toContain('- **bold** and *italic*, `code` carried on');
    const untouched = (l: string[]) => l.filter((x) => x.trim() && !/bullet|bold|carried|deeper/.test(x)).join('\n').trimEnd();
    expect(untouched(after)).toBe(untouched(before));
  });

  it('keeps every block and its meaning when all are written anew', () => {
    const { editor: e } = open(MD);
    // Saved against another text, nothing is known, so all of it is written.
    const anew = openRichText('').save(e.getJSON() as RichNode);
    const meaning = (md: string) => parseMarkdown(md).filter((b) => b.type !== 'list');
    expect(meaning(anew)).toEqual(meaning(MD).map((b) => (b.type === 'para' ? { ...b, text: b.text.replace('a_(b)', 'a_(b)') } : b)));
    expect(anew).toContain('3. third\n4. fourth\n  - inside');
    expect(openRichText(anew).save(openRichText(anew).doc)).toBe(anew);
  });

  it('writes what the toolbar does', () => {
    const { editor: e, saved } = open('One two three\n\nSecond');
    const at = placeOf(e, 'two');
    e.chain().setTextSelection({ from: at, to: at + 4 }).toggleBold().run();
    expect(saved()).toBe('One **two** three\n\nSecond\n');
    e.chain().setTextSelection({ from: at, to: at + 3 }).toggleItalic().run();
    expect(saved()).toContain('*two*');
    expect(saved()).not.toContain('***');
    e.chain().setTextSelection(placeOf(e, 'Second')).toggleHeading({ level: 2 }).run();
    expect(saved()).toContain('## Second');
    e.chain().setTextSelection(placeOf(e, 'One')).toggleBulletList().run();
    expect(saved()).toContain('- One');
    e.chain().focus('end').insertTable({ rows: 2, cols: 2, withHeaderRow: true }).insertContent('a|b').run();
    const table = parseMarkdown(saved()).find((b) => b.type === 'table');
    expect(table).toMatchObject({ rows: [['a|b', ''], ['', '']] });
  });

  it('a break inside a cell or item does not break the table or list', () => {
    const { editor: e, saved } = open('| A | B |\n|---|---|\n| x | y |');
    e.chain().setTextSelection(placeOf(e, 'x') + 1).setHardBreak().insertContent('more').run();
    expect(saved()).toContain('| x more | y |');
  });

  it('pasted web pages keep to what notes can hold', () => {
    const { editor: e, saved } = open('Start');
    e.commands.insertContentAt(e.state.doc.content.size, '<h2 style="color:red">Title</h2><p>a <u>b</u> <b>c</b><script>x()</script></p><ul><li><p>one</p><p>two</p></li></ul><p><a href="javascript:x()">bad</a> <a href="https://e.org">good</a></p>');
    expect(saved()).toBe('Start\n\n## Title\n\na b **c**\n\n- one two\n\nbad [good](https://e.org)\n');
  });

  it('keeps pictures and equations, untouched and written anew', () => {
    const md = 'Dose $\\frac{a}{b}$ and $5 or $10\n\n![The heart](pic:p1?w=35)\n\n$$\nx^2 + 1\n$$\n\n- item $\\ce{H2O}$\n';
    const { editor: e, saved } = open(md);
    expect(saved()).toBe(md);
    expect(openRichText('').save(e.getJSON() as RichNode)).toBe(md);
    e.state.doc.descendants((n, pos) => {
      if (n.type.name === 'picture') e.commands.setNodeSelection(pos);
    });
    e.commands.updateAttributes('picture', { caption: 'New', width: 100 });
    expect(saved()).toContain('![New](pic:p1?w=100)');
    e.commands.insertContentAt(1, { type: 'equation', attrs: { tex: 'y_1' } });
    expect(saved()).toMatch(/^\$y_1\$/);
    expect(parseMarkdown(saved()).map((b) => b.type)).toEqual(['para', 'picture', 'math', 'list']);
  });
});
