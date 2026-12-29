import { Node, mergeAttributes } from '@tiptap/core';
import { Blockquote } from '@tiptap/extension-blockquote';
import { Bold } from '@tiptap/extension-bold';
import { ListItem } from '@tiptap/extension-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import StarterKit from '@tiptap/starter-kit';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { EquationView, PictureView } from './RichNodes';

// What the editor can hold is what notes can hold (lib/richText.ts), no more:
// anything else would be lost when it is saved.

/** "[Source: S1]": in one piece, so that it cannot be damaged by typing in it. */
const SourceTag = Node.create({
  name: 'sourceTag',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ text: { default: '[Source: S1]', parseHTML: (el) => el.textContent, renderHTML: () => ({}) } }),
  parseHTML: () => [{ tag: 'span[data-source]' }],
  renderHTML: ({ node, HTMLAttributes }) => ['span', mergeAttributes(HTMLAttributes, { 'data-source': '', class: 'src-tag' }), String(node.attrs.text)],
  renderText: ({ node }) => String(node.attrs.text),
});

/** Room for answers and page breaks: shown, moved and deleted, not edited. */
const FixedBlock = Node.create({
  name: 'fixedBlock',
  group: 'block',
  atom: true,
  addAttributes: () => ({ text: { default: '[[page]]', parseHTML: (el) => el.getAttribute('data-fixed'), renderHTML: (a) => ({ 'data-fixed': a.text }) } }),
  parseHTML: () => [{ tag: 'div[data-fixed]' }],
  renderHTML: ({ node, HTMLAttributes }) => ['div', HTMLAttributes, /page/.test(String(node.attrs.text)) ? 'New page' : 'Room for the answer'],
});

const attr = (name: string, fallback: string | number) => ({ default: fallback, parseHTML: (el: HTMLElement) => el.getAttribute(`data-${name}`) ?? fallback, renderHTML: (a: Record<string, unknown>) => ({ [`data-${name}`]: a[name] }) });
const Equation = Node.create({
  name: 'equation',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ tex: attr('tex', '') }),
  parseHTML: () => [{ tag: 'span[data-tex]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', HTMLAttributes],
  renderText: ({ node }) => `$${node.attrs.tex}$`,
  addNodeView: () => ReactNodeViewRenderer(EquationView, { as: 'span' }),
});
const EquationBlock = Node.create({
  name: 'equationBlock',
  group: 'block',
  atom: true,
  addAttributes: () => ({ tex: attr('tex', '') }),
  parseHTML: () => [{ tag: 'div[data-tex]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', HTMLAttributes],
  addNodeView: () => ReactNodeViewRenderer(EquationView),
});
const PictureNode = Node.create({
  name: 'picture',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({ id: attr('id', ''), caption: attr('caption', ''), width: attr('width', 60) }),
  parseHTML: () => [{ tag: 'figure[data-id]' }],
  renderHTML: ({ HTMLAttributes }) => ['figure', HTMLAttributes],
  addNodeView: () => ReactNodeViewRenderer(PictureView),
});

export const richExtensions = [
  StarterKit.configure({ blockquote: false, bold: false, listItem: false, strike: false, underline: false, link: { openOnClick: false, autolink: false, isAllowedUri: (url) => /^(https?:|#)/i.test(url) } }),
  // Notes have no words that are bold and italic at once.
  Bold.extend({ excludes: 'bold italic' }),
  Blockquote.extend({ content: 'paragraph+' }),
  ListItem.extend({ content: 'paragraph (paragraph | bulletList | orderedList)*' }),
  Table.configure({ resizable: false }),
  TableRow,
  TableHeader.extend({ content: 'paragraph+' }),
  TableCell.extend({ content: 'paragraph+' }),
  SourceTag,
  FixedBlock,
  Equation,
  EquationBlock,
  PictureNode,
];
