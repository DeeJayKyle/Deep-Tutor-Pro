import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** A preview shown while the pointer rests on, or the keyboard focuses, a link. Clicking still follows the link. */
export function HoverCard({ content, children }: { content: () => React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const anchor = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const id = useId();
  const later = (next: boolean, ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(next), ms);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const a = anchor.current?.getClientRects()[0];
      const c = card.current?.getBoundingClientRect();
      if (!a || !c) return;
      const below = a.bottom + 6 + c.height < window.innerHeight || a.top < c.height + 6;
      setPos({ left: Math.max(8, Math.min(a.left, window.innerWidth - c.width - 8)), top: below ? a.bottom + 6 : a.top - c.height - 6 });
    };
    place();
    const seen = new ResizeObserver(place);
    if (card.current) seen.observe(card.current);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const shut = () => setOpen(false);
    window.addEventListener('keydown', key);
    window.addEventListener('scroll', shut, true);
    window.addEventListener('hashchange', shut);
    return () => {
      seen.disconnect();
      window.removeEventListener('keydown', key);
      window.removeEventListener('scroll', shut, true);
      window.removeEventListener('hashchange', shut);
    };
  }, [open]);
  const mouse = (e: React.PointerEvent) => e.pointerType === 'mouse';
  return (
    <span
      ref={anchor}
      aria-describedby={open ? id : undefined}
      onPointerEnter={(e) => mouse(e) && later(true, 250)}
      onPointerLeave={(e) => mouse(e) && later(false, 150)}
      onFocus={(e) => e.target.matches(':focus-visible') && later(true, 250)}
      onBlur={() => later(false, 0)}
    >
      {children}
      {open &&
        createPortal(
          <div
            ref={card}
            id={id}
            role="tooltip"
            style={pos}
            onPointerEnter={() => clearTimeout(timer.current)}
            onPointerLeave={() => later(false, 150)}
            className="fixed z-[65] w-80 max-w-[calc(100vw-16px)] rounded-xl border border-line bg-panel p-3 text-left text-sm font-normal not-italic text-ink shadow-2xl"
          >
            {content()}
          </div>,
          document.body,
        )}
    </span>
  );
}
