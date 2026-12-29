import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cx } from './kit';

export interface MenuItem {
  label: string;
  icon?: React.ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}
/** `null` draws a line between groups. */
export type MenuItems = (MenuItem | null)[];

const Ctx = createContext<(e: React.MouseEvent, items: MenuItems, label: string) => void>(() => undefined);

/** Opens a menu from onContextMenu: right-click, long press, or the menu key / Shift+F10. */
export const useContextMenu = () => useContext(Ctx);

export function ContextMenuProvider({ children }: { children: React.ReactNode }) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItems; label: string; back: Element | null } | null>(null);
  const open = useCallback((e: React.MouseEvent, items: MenuItems, label: string) => {
    // Text fields and selected text keep the system's own copy/paste menu.
    if (e.type === 'contextmenu' && ((e.target as Element).closest('input,textarea,select') || window.getSelection()?.toString())) return;
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const keyboard = e.clientX === 0 && e.clientY === 0;
    setMenu({ x: keyboard ? r.left + 8 : e.clientX, y: keyboard ? r.bottom : e.clientY, items, label, back: document.activeElement });
  }, []);
  const close = useCallback(() => setMenu(null), []);
  return (
    <Ctx.Provider value={open}>
      {children}
      {menu && createPortal(<Menu {...menu} onClose={close} />, document.body)}
    </Ctx.Provider>
  );
}

function Menu({ x, y, items, label, back, onClose }: { x: number; y: number; items: MenuItems; label: string; back: Element | null; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) });
    ref.current!.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
  }, [x, y]);
  useEffect(() => {
    const away = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('wheel', away, { passive: true });
    window.addEventListener('resize', onClose);
    window.addEventListener('hashchange', onClose);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('wheel', away);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('hashchange', onClose);
    };
  }, [onClose]);
  const leave = () => {
    onClose();
    if (back instanceof HTMLElement) back.focus();
  };
  const onKey = (e: React.KeyboardEvent) => {
    const list = [...ref.current!.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')];
    const i = list.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: (i + 1) % list.length, ArrowUp: (i - 1 + list.length) % list.length, Home: 0, End: list.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      list[to]?.focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      leave();
    }
  };
  return (
    <div ref={ref} role="menu" aria-label={label} style={pos} onKeyDown={onKey} onContextMenu={(e) => e.preventDefault()} className="fixed z-[75] min-w-52 max-w-xs rounded-xl border border-line bg-panel p-1 shadow-2xl">
      {items.map((item, i) =>
        item ? (
          <button
            key={i}
            type="button"
            role="menuitem"
            tabIndex={-1}
            disabled={item.disabled}
            onMouseEnter={(e) => e.currentTarget.focus()}
            onClick={() => {
              leave();
              item.onSelect();
            }}
            className={cx('flex w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-left text-sm focus:bg-accent/15 focus:outline-none disabled:opacity-50', item.danger && 'text-bad')}
          >
            {item.icon && <span className="shrink-0 [&>svg]:h-4 [&>svg]:w-4">{item.icon}</span>}
            {item.label}
          </button>
        ) : (
          <hr key={i} className="my-1" />
        ),
      )}
    </div>
  );
}
