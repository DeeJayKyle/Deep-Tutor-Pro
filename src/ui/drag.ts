import type React from 'react';

// Dragging with pointer events, so it works with a mouse, a pen and a finger
// (HTML drag and drop does not start from touch on Android).
//
// Drop places are marked in the page: data-drop-zone="<kind>:<id>" on a list and
// data-drop-item on each of its children, in order. Every list that can be
// dragged also has move buttons, for the keyboard and screen readers.

export interface DropTarget {
  zone: string;
  /** Position among the zone's items where the dragged item goes. */
  index: number;
}

const clear = () => {
  document.querySelectorAll('[data-drop-over],[data-drop-before],[data-drop-after]').forEach((el) => {
    el.removeAttribute('data-drop-over');
    el.removeAttribute('data-drop-before');
    el.removeAttribute('data-drop-after');
  });
};

function targetAt(kind: string, x: number, y: number): DropTarget | null {
  const zone = document.elementsFromPoint(x, y).map((el) => el.closest<HTMLElement>(`[data-drop-zone^="${kind}:"]`)).find(Boolean);
  if (!zone) return null;
  const items = [...zone.querySelectorAll<HTMLElement>('[data-drop-item]')];
  const before = items.findIndex((el) => {
    const r = el.getBoundingClientRect();
    return y < r.top + r.height / 2;
  });
  const index = before === -1 ? items.length : before;
  if (!items.length) zone.setAttribute('data-drop-over', '');
  else if (before === -1) items[items.length - 1].setAttribute('data-drop-after', '');
  else items[before].setAttribute('data-drop-before', '');
  return { zone: zone.dataset.dropZone!.slice(kind.length + 1), index };
}

/** Start dragging from a handle's onPointerDown. `onDrop` runs once, only over a matching zone. */
export function startDrag(e: React.PointerEvent, opts: { kind: string; label: string; onDrop: (target: DropTarget) => void }): void {
  if (e.button !== 0) return;
  e.preventDefault();
  const id = e.pointerId;
  const from = { x: e.clientX, y: e.clientY };
  let at = from;
  let ghost: HTMLElement | null = null;
  let target: DropTarget | null = null;
  let frame = 0;
  const main = document.getElementById('main');

  const show = () => {
    clear();
    target = targetAt(opts.kind, at.x, at.y);
    if (ghost) ghost.style.transform = `translate(${at.x + 12}px, ${at.y + 8}px)`;
  };
  // Scroll the page while the pointer rests near its top or bottom edge.
  const scroll = () => {
    if (main && ghost) {
      const r = main.getBoundingClientRect();
      const step = at.y < r.top + 48 ? -12 : at.y > r.bottom - 48 ? 12 : 0;
      if (step) {
        main.scrollBy(0, step);
        show();
      }
    }
    frame = requestAnimationFrame(scroll);
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== id) return;
    at = { x: ev.clientX, y: ev.clientY };
    if (!ghost) {
      if (Math.hypot(at.x - from.x, at.y - from.y) < 5) return;
      ghost = document.createElement('div');
      ghost.textContent = opts.label;
      ghost.className = 'pointer-events-none fixed left-0 top-0 z-[80] max-w-xs truncate rounded-lg border border-accent bg-panel px-3 py-1.5 text-sm shadow-2xl';
      document.body.append(ghost);
      document.body.dataset.dragging = '';
      frame = requestAnimationFrame(scroll);
    }
    show();
  };
  const end = (drop: boolean) => {
    cancelAnimationFrame(frame);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key, true);
    const to = ghost && drop ? target : null;
    ghost?.remove();
    delete document.body.dataset.dragging;
    clear();
    if (to) opts.onDrop(to);
  };
  const up = (ev: PointerEvent) => ev.pointerId === id && end(true);
  const cancel = (ev: PointerEvent) => ev.pointerId === id && end(false);
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape') return;
    ev.stopPropagation();
    end(false);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key, true);
}

/** Where an item lands after it was taken out of the same list. */
export const landing = (from: number, index: number) => (index > from ? index - 1 : index);
