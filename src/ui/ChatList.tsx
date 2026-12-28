import { useState } from 'react';
import { Download, History, MessageSquarePlus, MoreVertical, Pencil, Trash2 } from 'lucide-react';
import type { Chat } from '../lib/model';
import { exportDocument } from '../lib/exporters';
import { docMeta, formatDate } from '../state/helpers';
import { patch, remove, store, useWorkspace } from '../state/store';
import { useBinned } from './binned';
import { useContextMenu } from './ContextMenu';
import { Button, cx, Input, Modal, useUi } from './kit';

/** A conversation as a document. */
export const chatMarkdown = (chat: Chat): string =>
  chat.messages
    .filter((m) => !m.error)
    .map((m) => {
      const with_ = m.attachments.length ? `\n\n*Attached: ${m.attachments.map((a) => a.name).join(', ')}*` : '';
      const sources = m.sources?.length ? `\n\n${m.sources.map((s) => `- ${s.url && !s.url.startsWith('#') ? `[${s.title}](${s.url})` : s.title}`).join('\n')}` : '';
      return m.role === 'user' ? `## You asked\n\n${m.content}${with_}` : `## AI answered\n\n${m.content}${sources}`;
    })
    .join('\n\n');

interface Props {
  kind: Chat['kind'];
  activeId?: string;
  hrefOf: (id: string) => string;
  newLabel: string;
  onNew: () => void;
}

/** Conversations of one kind: find, rename, save and delete them. */
export function ChatList({ kind, activeId, hrefOf, newLabel, onNew }: Props) {
  const ws = useWorkspace();
  const { toast, confirm } = useUi();
  const binned = useBinned();
  const openMenu = useContextMenu();
  const [q, setQ] = useState('');
  const [renaming, setRenaming] = useState('');
  const all = ws.chats.filter((c) => c.kind === kind).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const query = q.trim().toLowerCase();
  const list = query ? all.filter((c) => c.title.toLowerCase().includes(query) || c.messages.some((m) => m.content.toLowerCase().includes(query))) : all;
  const save = async (c: Chat) => {
    try {
      const res = await exportDocument('docx', chatMarkdown(c), docMeta(store.get(), c.title, 'Conversation with AI'));
      if (res.saved) toast(`Saved ${res.name}`);
    } catch (err) {
      toast((err as Error).message, 'bad');
    }
  };
  const menu = (c: Chat) => [
    { label: 'Rename', icon: <Pencil className="h-4 w-4" />, onSelect: () => setRenaming(c.id) },
    { label: 'Save as Word', icon: <Download className="h-4 w-4" />, onSelect: () => void save(c) },
    null,
    {
      label: 'Delete',
      danger: true,
      icon: <Trash2 className="h-4 w-4" />,
      onSelect: async () => {
        if (!(await confirm('Delete this conversation?', { danger: true, ok: 'Delete' }))) return;
        remove('chats', c.id);
        binned(c.title);
        if (c.id === activeId) onNew();
      },
    },
  ];
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <Button className="w-full" variant="primary" icon={<MessageSquarePlus className="h-4 w-4" />} onClick={onNew}>
        {newLabel}
      </Button>
      {all.length > 5 && <Input type="search" aria-label="Search conversations" placeholder="Search conversations" value={q} onChange={(e) => setQ(e.target.value)} />}
      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
        {list.map((c) => (
          <li key={c.id} className="flex items-center" onContextMenu={(e) => openMenu(e, menu(c), c.title)}>
            {renaming === c.id ? (
              <form
                className="flex-1 py-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  const title = String(new FormData(e.currentTarget).get('title')).trim().slice(0, 120);
                  if (title) patch('chats', c.id, { title });
                  setRenaming('');
                }}
              >
                <Input name="title" autoFocus defaultValue={c.title} aria-label="Name of the conversation" onBlur={(e) => e.currentTarget.form?.requestSubmit()} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setRenaming(''))} />
              </form>
            ) : (
              <>
                <a href={hrefOf(c.id)} aria-current={c.id === activeId ? 'page' : undefined} className={cx('min-w-0 flex-1 rounded-lg px-3 py-2 text-sm', c.id === activeId ? 'bg-accent/15 text-accent' : 'hover:bg-panel2')}>
                  <div className="truncate">{c.title}</div>
                  <div className="text-[11px] text-muted">{formatDate(c.updatedAt)}</div>
                </a>
                <button type="button" aria-label={`More for ${c.title}`} aria-haspopup="menu" className="rounded-md p-1.5 text-muted hover:bg-panel2 hover:text-ink" onClick={(e) => openMenu(e, menu(c), c.title)}>
                  <MoreVertical className="h-4 w-4" />
                </button>
              </>
            )}
          </li>
        ))}
        {query && !list.length && <li className="px-3 py-2 text-xs text-muted">No conversation has these words.</li>}
      </ul>
    </div>
  );
}

/** The same list on phones, behind a button. */
export function ChatHistory({ className, ...props }: Props & { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" className={className} icon={<History className="h-4 w-4" />} onClick={() => setOpen(true)}>
        History
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Conversations">
        <div onClick={(e) => (e.target as Element).closest('a') && setOpen(false)}>
          <ChatList
            {...props}
            onNew={() => {
              setOpen(false);
              props.onNew();
            }}
          />
        </div>
      </Modal>
    </>
  );
}
