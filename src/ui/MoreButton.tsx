import { MoreHorizontal } from 'lucide-react';
import { useContextMenu, type MenuItems } from './ContextMenu';
import { Button } from './kit';

/** What is seldom needed, or cannot be undone with one click, away from the main buttons. */
export function MoreButton({ items, label = 'More' }: { items: MenuItems; label?: string }) {
  const open = useContextMenu();
  return (
    <Button aria-haspopup="menu" icon={<MoreHorizontal className="h-4 w-4" />} onClick={(e) => open(e, items, label)}>
      {label}
    </Button>
  );
}
