import { blocksWithLines, inlineRuns, LIST_ITEM, type Block } from './markdown';
import { pictureLine } from './pictures';

// Notes are kept as Markdown and edited as formatted text. This turns one into
// the document of the editor (ui/RichEditor.tsx) and back. What the tutor did
// not touch goes back exactly as it was written: a block that is still the same
// is taken from the old text, not written anew.

export interface RichNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: RichNode[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
}

// ------------------------------------------------------- Markdown → document --

function inline(text: string): RichNode[] {
  return inlineRuns(text)
    .filter((r) => r.text)
    .map((r): RichNode => {
      if (r.math) return { type: 'equation', attrs: { tex: r.math } };
      if (r.source) return { type: 'sourceTag', attrs: { text: r.text } };
      const mark = r.bold ? { type: 'bold' } : r.italic ? { type: 'italic' } : r.code ? { type: 'code' } : r.link ? { type: 'link', attrs: { href: r.link } } : undefined;
      return { type: 'text', text: r.text, ...(mark ? { marks: [mark] } : {}) };
    });
}
const holding = (type: string, text: string, attrs?: Record<string, unknown>): RichNode => {
  const content = inline(text);
  return { type, ...(attrs ? { attrs } : {}), ...(content.length ? { content } : {}) };
};

/** Lists are read from their lines again: a list inside another can be of the other kind. */
function list(lines: string[]): RichNode {
  const items: { depth: number; ordered: boolean; start: number; text: string }[] = [];
  for (const line of lines) {
    const m = LIST_ITEM.exec(line);
    if (m) items.push({ depth: Math.min(3, Math.floor(m[1].replace(/\t/g, '  ').length / 2)), ordered: /\d/.test(m[2]), start: parseInt(m[2], 10) || 1, text: m[3].trim() });
    else if (line.trim() && items.length) items[items.length - 1].text += ` ${line.trim()}`;
  }
  let at = 0;
  const level = (depth: number): RichNode => {
    const { ordered, start } = items[at];
    const content: RichNode[] = [];
    while (at < items.length && items[at].depth >= depth) {
      if (items[at].depth > depth && content.length) {
        (content[content.length - 1].content ??= []).push(level(items[at].depth));
        continue;
      }
      if (content.length && items[at].ordered !== ordered) break;
      content.push({ type: 'listItem', content: [holding('paragraph', items[at].text)] });
      at += 1;
    }
    return ordered ? { type: 'orderedList', attrs: { start }, content } : { type: 'bulletList', content };
  };
  const first = level(items[0].depth);
  // Lists of different kinds next to each other inside one block: the rest hangs under the last item.
  while (at < items.length) first.content![first.content!.length - 1].content!.push(level(items[at].depth));
  return first;
}

function toNode(block: Block, lines: string[]): RichNode {
  switch (block.type) {
    case 'heading':
      return holding('heading', block.text, { level: block.level });
    case 'para':
      return holding('paragraph', block.text);
    case 'quote':
      return { type: 'blockquote', content: [holding('paragraph', block.text)] };
    case 'code':
      return { type: 'codeBlock', attrs: { language: lines[0].trim().slice(3).trim() || null }, ...(block.text ? { content: [{ type: 'text', text: block.text }] } : {}) };
    case 'hr':
      return { type: 'horizontalRule' };
    case 'list':
      return list(lines);
    case 'picture':
      return { type: 'picture', attrs: { id: block.id, caption: block.caption, width: block.width } };
    case 'math':
      return { type: 'equationBlock', attrs: { tex: block.tex } };
    case 'table':
      return { type: 'table', content: block.rows.map((row, r) => ({ type: 'tableRow', content: row.map((cell) => ({ type: r ? 'tableCell' : 'tableHeader', content: [holding('paragraph', cell)] })) })) };
    default:
      return { type: 'fixedBlock', attrs: { text: lines.join('\n').trim() } };
  }
}

/** The document for the editor, and the function that turns its later state back into Markdown. */
export function openRichText(markdown: string): { doc: RichNode; save: (doc: RichNode) => string } {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const parts = blocksWithLines(lines).map(({ block, from, to }) => ({ node: toNode(block, lines.slice(from, to)), from, to }));
  const known = new Map<string, number[]>();
  const before = parts.map(({ node }) => writeBlock(node));
  before.forEach((key, i) => {
    known.set(key, [...(known.get(key) ?? []), i]);
  });
  return {
    doc: { type: 'doc', content: parts.length ? parts.map((p) => p.node) : [{ type: 'paragraph' }] },
    save: (doc) => {
      const written = (doc.content ?? []).map((n) => writeBlock(n)).filter(Boolean);
      if (written.join('\n\n') === before.filter(Boolean).join('\n\n')) return markdown;
      let out = '';
      let last = -1;
      for (const w of written) {
        const places = known.get(w);
        // Of blocks that read the same, the one that follows on is meant.
        const i = places?.find((p) => p > last) ?? places?.[0];
        const text = i === undefined ? w : lines.slice(parts[i].from, parts[i].to).join('\n').trimEnd();
        const gap = i !== undefined && last >= 0 && i === last + 1 ? '\n'.repeat(Math.max(1, parts[i].from - parts[last].to + 1)) : '\n\n';
        out += out ? gap + text : text;
        last = i ?? -1;
      }
      return `${out}\n`;
    },
  };
}

// ------------------------------------------------------- document → Markdown --

/** Marks go around the words, not around the spaces beside them. */
function marked(text: string, sign: string): string {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  return m[2] ? `${m[1]}${sign}${m[2]}${sign}${m[3]}` : text;
}
function writeInline(nodes: RichNode[] = []): string {
  return nodes
    .map((n) => {
      if (n.type === 'sourceTag') return String(n.attrs?.text ?? '');
      if (n.type === 'equation') return `$${String(n.attrs?.tex ?? '').replace(/\s+/g, ' ').trim()}$`;
      if (n.type === 'hardBreak') return '\n';
      const text = n.text ?? '';
      const has = (type: string) => n.marks?.find((m) => m.type === type);
      const href = has('link')?.attrs?.href;
      if (typeof href === 'string' && /^(https?:|#)/.test(href) && !/[[\]]/.test(text)) return `[${text}](${href.replace(/\)/g, '%29').replace(/\s/g, '%20')})`;
      // Signs that the reader could not tell from the text are left out rather than shown.
      if (has('code')) return text.includes('`') ? text : `\`${text}\``;
      if (has('bold')) return !text.includes('*') ? marked(text, '**') : !text.includes('_') ? marked(text, '__') : text;
      if (has('italic')) return text.includes('*') ? text : marked(text, '*');
      return text;
    })
    .join('');
}
const oneLine = (n: RichNode | undefined) => writeInline(n?.content).replace(/\s*\n\s*/g, ' ').trim();

function writeList(node: RichNode, depth: number): string {
  let number = Number(node.attrs?.start ?? 1) || 1;
  return (node.content ?? [])
    .map((item) => {
      const sign = node.type === 'orderedList' ? `${number++}.` : '-';
      const own = (item.content ?? []).filter((c) => c.type === 'paragraph').map(oneLine).filter(Boolean).join(' ');
      const inner = (item.content ?? []).filter((c) => c.type !== 'paragraph').map((c) => writeList(c, depth + 1));
      return [`${'  '.repeat(depth)}${sign} ${own}`, ...inner].join('\n');
    })
    .join('\n');
}

function writeTable(node: RichNode): string {
  const rows = (node.content ?? []).map((r) =>
    (r.content ?? []).flatMap((c) => [(c.content ?? []).map(oneLine).filter(Boolean).join(' ').replace(/\|/g, '\\|'), ...Array<string>(Math.max(0, Number(c.attrs?.colspan ?? 1) - 1)).fill('')]),
  );
  const width = Math.max(1, ...rows.map((r) => r.length));
  const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? '').join(' | ')} |`;
  return [line(rows[0] ?? []), `|${'---|'.repeat(width)}`, ...rows.slice(1).map(line)].join('\n');
}

function writeBlock(node: RichNode): string {
  switch (node.type) {
    case 'heading': {
      const text = oneLine(node);
      return text && `${'#'.repeat(Number(node.attrs?.level ?? 2))} ${text}`;
    }
    case 'blockquote':
      return (node.content ?? []).map(oneLine).filter(Boolean).map((t) => `> ${t}`).join('\n\n');
    case 'codeBlock':
      return `\`\`\`${node.attrs?.language ?? ''}\n${(node.content ?? []).map((n) => n.text ?? '').join('')}\n\`\`\``;
    case 'horizontalRule':
      return '---';
    case 'bulletList':
    case 'orderedList':
      return writeList(node, 0);
    case 'table':
      return writeTable(node);
    case 'picture':
      return pictureLine({ id: String(node.attrs?.id ?? ''), caption: String(node.attrs?.caption ?? ''), width: Number(node.attrs?.width) });
    case 'equationBlock':
      return `$$\n${String(node.attrs?.tex ?? '').replace(/\n\s*\n/g, '\n').trim()}\n$$`;
    case 'fixedBlock':
      return String(node.attrs?.text ?? '');
    default:
      return writeInline(node.content).split('\n').map((t) => t.trim()).filter(Boolean).join('\n\n');
  }
}
