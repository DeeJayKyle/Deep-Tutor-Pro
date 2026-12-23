import { ArrowDown, ArrowUp, BookmarkPlus, Copy, RefreshCw, Trash2 } from 'lucide-react';
import type { MenuItems } from './ContextMenu';

/** Right-click menu of a question; only the actions that make sense where it is listed. */
export function questionMenu(a: { onUp?: () => void; onDown?: () => void; onDuplicate?: () => void; onReplace?: () => void; onToBank?: () => void; onDelete: () => void; locked?: boolean }): MenuItems {
  const items: MenuItems = [];
  if (a.onDuplicate) items.push({ label: 'Duplicate question', icon: <Copy />, disabled: a.locked, onSelect: a.onDuplicate });
  if (a.onToBank) items.push({ label: 'Save to question bank', icon: <BookmarkPlus />, onSelect: a.onToBank });
  if (a.onReplace) items.push({ label: 'Replace with a new AI question', icon: <RefreshCw />, disabled: a.locked, onSelect: a.onReplace });
  if ('onUp' in a) items.push({ label: 'Move up', icon: <ArrowUp />, disabled: a.locked || !a.onUp, onSelect: () => a.onUp?.() });
  if ('onDown' in a) items.push({ label: 'Move down', icon: <ArrowDown />, disabled: a.locked || !a.onDown, onSelect: () => a.onDown?.() });
  items.push(null, { label: 'Delete question', icon: <Trash2 />, danger: true, disabled: a.locked, onSelect: a.onDelete });
  return items;
}
