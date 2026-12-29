import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { Bold, Columns3, Heading2, Heading3, ImagePlus, Italic, Pencil, List, ListOrdered, Pilcrow, Quote, Redo2, Rows3, Sigma, Table, Tag, Trash2, Undo2 } from 'lucide-react';
import { openRichText, type RichNode } from '../lib/richText';
import { richExtensions } from './richExtensions';
import { WIDTHS } from '../lib/pictures';
import { EquationDialog } from './EquationDialog';
import { PictureDialog, type Chosen } from './PictureDialog';
import { keepPicture } from './pictureFiles';
import { cx, EditableText, useUi } from './kit';

interface Tool {
  label: string;
  icon: typeof Bold;
  run: (e: Editor) => void;
  active?: (e: Editor) => boolean;
  disabled?: (e: Editor) => boolean;
}
const TOOLS: (Tool | null)[] = [
  { label: 'Undo (Ctrl+Z)', icon: Undo2, run: (e) => e.chain().focus().undo().run(), disabled: (e) => !e.can().undo() },
  { label: 'Redo (Ctrl+Y)', icon: Redo2, run: (e) => e.chain().focus().redo().run(), disabled: (e) => !e.can().redo() },
  null,
  { label: 'Normal text', icon: Pilcrow, run: (e) => e.chain().focus().setParagraph().run(), active: (e) => e.isActive('paragraph') && !e.isActive('listItem') && !e.isActive('blockquote') && !e.isActive('table') },
  { label: 'Heading', icon: Heading2, run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(), active: (e) => e.isActive('heading', { level: 2 }) },
  { label: 'Subheading', icon: Heading3, run: (e) => e.chain().focus().toggleHeading({ level: 3 }).run(), active: (e) => e.isActive('heading', { level: 3 }) },
  null,
  { label: 'Bold (Ctrl+B)', icon: Bold, run: (e) => e.chain().focus().toggleBold().run(), active: (e) => e.isActive('bold') },
  { label: 'Italic (Ctrl+I)', icon: Italic, run: (e) => e.chain().focus().toggleItalic().run(), active: (e) => e.isActive('italic') },
  { label: 'Bullet list', icon: List, run: (e) => e.chain().focus().toggleBulletList().run(), active: (e) => e.isActive('bulletList') },
  { label: 'Numbered list', icon: ListOrdered, run: (e) => e.chain().focus().toggleOrderedList().run(), active: (e) => e.isActive('orderedList') },
  { label: 'Quote / clinical pearl', icon: Quote, run: (e) => e.chain().focus().toggleBlockquote().run(), active: (e) => e.isActive('blockquote') },
  null,
  { label: 'Table', icon: Table, run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), disabled: (e) => e.isActive('table') },
  { label: 'Source tag', icon: Tag, run: (e) => e.chain().focus().insertContent([{ type: 'text', text: ' ' }, { type: 'sourceTag', attrs: { text: '[Source: S1]' } }]).run() },
];
/** Not needed for the text of a question. */
const NOTES_ONLY = new Set(['Heading', 'Subheading', 'Quote / clinical pearl', 'Source tag']);
/** After the paragraph, list or table the cursor is in, so that none is torn apart. */
const putBlock = (e: Editor, node: RichNode) => {
  const { $to } = e.state.selection;
  const empty = $to.depth === 1 && $to.parent.type.name === 'paragraph' && !$to.parent.content.size;
  e.chain().focus().insertContentAt(empty ? { from: $to.before(1), to: $to.after(1) } : $to.depth ? $to.after(1) : $to.pos, [node, { type: 'paragraph' }]).run();
};
const IN_TABLE: Tool[] = [
  { label: 'Add a row', icon: Rows3, run: (e) => e.chain().focus().addRowAfter().run() },
  { label: 'Add a column', icon: Columns3, run: (e) => e.chain().focus().addColumnAfter().run() },
  { label: 'Delete the row', icon: Trash2, run: (e) => e.chain().focus().deleteRow().run() },
  { label: 'Delete the column', icon: Trash2, run: (e) => e.chain().focus().deleteColumn().run() },
  { label: 'Delete the table', icon: Trash2, run: (e) => e.chain().focus().deleteTable().run() },
];

/** Formatted text to type in, like a word processor. `value` and what `onChange` gives are Markdown. */
export default function RichEditor({ value, onChange, label, small = false, disabled = false }: { value: string; onChange: (markdown: string) => void; label: string; /** For the text of a question. */ small?: boolean; disabled?: boolean }) {
  const { toast } = useUi();
  const [picking, setPicking] = useState(false);
  const [equation, setEquation] = useState<{ tex: string; display: boolean; isNew: boolean } | null>(null);
  // What the editor shows, as Markdown; anything else in `value` came from outside.
  const shown = useRef(value);
  const rich = useRef(openRichText(value));
  const report = useRef(onChange);
  report.current = onChange;
  /** Pictures that are pasted or dropped are kept; anything else is left to the editor. */
  const takeFiles = (data: DataTransfer | null): boolean => {
    const files = [...(data?.files ?? [])].filter((f) => f.type.startsWith('image/'));
    // Text copied from Word comes with a picture of itself.
    if (!files.length || data?.types.includes('text/html')) return false;
    void (async () => {
      for (const f of files) {
        try {
          const p = await keepPicture(f);
          putBlock(editorRef.current!, { type: 'picture', attrs: { id: p.id, caption: '', width: 60 } });
        } catch (err) {
          toast((err as Error).message, 'bad');
        }
      }
    })();
    return true;
  };
  const editorRef = useRef<Editor | null>(null);
  const editor = useEditor({
    extensions: richExtensions,
    content: rich.current.doc,
    injectCSS: false,
    editorProps: { attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': label, class: cx('prose-dt outline-none', small ? 'min-h-16 p-3 text-sm' : 'min-h-[70vh] p-4') },
      handlePaste: (_view, event) => takeFiles(event.clipboardData),
      handleDrop: (_view, event, _slice, moved) => !moved && takeFiles(event.dataTransfer),
      handleDoubleClickOn: (_view, _pos, node) => {
        if (!node.type.name.startsWith('equation') || disabled) return false;
        setEquation({ tex: String(node.attrs.tex), display: node.type.name === 'equationBlock', isNew: false });
        return true;
      },
    },
    editable: !disabled,
    onUpdate: ({ editor: e }) => {
      const markdown = rich.current.save(e.getJSON() as RichNode);
      if (markdown === shown.current) return;
      shown.current = markdown;
      report.current(markdown);
    },
  });
  editorRef.current = editor;
  useEffect(() => {
    if (editor.isEditable === disabled) editor.setEditable(!disabled, false);
  }, [editor, disabled]);
  useEffect(() => {
    if (value === shown.current) return;
    shown.current = value;
    rich.current = openRichText(value);
    editor.commands.setContent(rich.current.doc, { emitUpdate: false });
  }, [value, editor]);
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      table: e.isActive('table'),
      picture: e.isActive('picture') ? (e.getAttributes('picture') as Chosen) : null,
      equation: e.isActive('equation') ? { tex: String(e.getAttributes('equation').tex), display: false } : e.isActive('equationBlock') ? { tex: String(e.getAttributes('equationBlock').tex), display: true } : null,
      tools: TOOLS.map((t) => t && `${t.active?.(e) ? 'a' : ''}${t.disabled?.(e) ? 'd' : ''}`).join('|') }),
  });
  const flags = state.tools.split('|');
  const button = (t: Tool, flag = '') => {
    const Icon = t.icon;
    return (
      <button key={t.label} type="button" title={t.label} aria-label={t.label} aria-pressed={t.active ? flag.includes('a') : undefined} disabled={flag.includes('d')} onMouseDown={(e) => e.preventDefault()} onClick={() => t.run(editor)} className={cx('flex h-8 items-center justify-center gap-1 rounded-md px-2 disabled:opacity-40', flag.includes('a') ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-panel hover:text-ink')}>
        <Icon className="h-4 w-4" />
      </button>
    );
  };
  const extra = (name: string, Icon: typeof Bold, run: () => void) => (
    <button type="button" title={name} aria-label={name} onMouseDown={(e) => e.preventDefault()} onClick={run} className="flex h-8 items-center justify-center rounded-md px-2 text-muted hover:bg-panel hover:text-ink">
      <Icon className="h-4 w-4" />
    </button>
  );
  const word = 'flex min-h-7 items-center gap-1 rounded-md px-2 text-xs text-muted hover:bg-panel hover:text-ink aria-pressed:bg-accent/15 aria-pressed:text-accent';
  const setPicture = (changes: Partial<Chosen>) => editor.chain().updateAttributes('picture', changes).run();
  const saveEquation = (tex: string, display: boolean) => {
    const node = { type: display ? 'equationBlock' : 'equation', attrs: { tex } };
    if (!equation!.isNew && equation!.display === display) editor.chain().focus().updateAttributes(node.type, { tex }).run();
    else {
      if (!equation!.isNew) editor.chain().focus().deleteSelection().run();
      if (display) putBlock(editor, node);
      else editor.chain().focus().insertContent(node).run();
    }
    setEquation(null);
  };
  return (
    <div className="rounded-xl border border-line bg-panel">
      {picking && (
        <PictureDialog
          onClose={() => setPicking(false)}
          onPick={(p) => {
            setPicking(false);
            putBlock(editor, { type: 'picture', attrs: { ...p } });
          }}
        />
      )}
      {equation && <EquationDialog tex={equation.isNew ? '' : equation.tex} display={equation.display} onClose={() => setEquation(null)} onSave={saveEquation} />}
      {!disabled && <div className="no-print sticky top-0 z-10 rounded-t-xl border-b border-line bg-panel2 p-1">
        <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5">
          {TOOLS.map((t, i) => (t ? !(small && NOTES_ONLY.has(t.label)) && button(t, flags[i]) : <span key={i} aria-hidden className="mx-1 h-5 w-px bg-line" />))}
          {extra('Picture', ImagePlus, () => setPicking(true))}
          {extra('Equation or formula', Sigma, () => setEquation(state.equation ? { ...state.equation, isNew: false } : { tex: '', display: false, isNew: true }))}
        </div>
        {state.picture && (
          <div role="toolbar" aria-label="Picture" className="mt-1 flex flex-wrap items-center gap-1 border-t border-line pt-1">
            <div className="min-w-40 flex-1">
              <EditableText key={state.picture.id} ariaLabel="Caption" placeholder="Caption" value={state.picture.caption} onCommit={(caption) => setPicture({ caption })} />
            </div>
            {['Small', 'Medium', 'Full width'].map((name, i) => (
              <button key={name} type="button" className={word} aria-pressed={state.picture!.width === WIDTHS[i]} onMouseDown={(e) => e.preventDefault()} onClick={() => setPicture({ width: WIDTHS[i] })}>
                {name}
              </button>
            ))}
            <button type="button" className={word} onMouseDown={(e) => e.preventDefault()} onClick={() => editor.chain().focus().deleteSelection().run()}>
              <Trash2 className="h-3.5 w-3.5" /> Remove the picture
            </button>
          </div>
        )}
        {state.equation && (
          <div role="toolbar" aria-label="Equation" className="mt-1 flex flex-wrap items-center gap-1 border-t border-line pt-1">
            <button type="button" className={word} onClick={() => setEquation({ ...state.equation!, isNew: false })}>
              <Pencil className="h-3.5 w-3.5" /> Change the equation
            </button>
          </div>
        )}
        {state.table && (
          <div role="toolbar" aria-label="Table" className="mt-1 flex flex-wrap items-center gap-1 border-t border-line pt-1">
            {IN_TABLE.map((t) => {
              const Icon = t.icon;
              return (
                <button key={t.label} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => t.run(editor)} className="flex min-h-7 items-center gap-1 rounded-md px-2 text-xs text-muted hover:bg-panel hover:text-ink">
                  <Icon className="h-3.5 w-3.5" /> {t.label}
                </button>
              );
            })}
          </div>
        )}
      </div>}
      <EditorContent editor={editor} />
    </div>
  );
}
