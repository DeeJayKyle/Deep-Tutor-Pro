import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
const page = typeof document !== 'undefined'; // some suites run without a page
afterEach(() => { if (page) { cleanup(); localStorage.clear(); } vi.restoreAllMocks(); });
if (page) {
  Element.prototype.scrollIntoView = vi.fn();
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as never;
}
