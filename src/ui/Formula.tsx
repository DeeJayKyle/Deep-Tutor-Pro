import { useEffect, useState } from 'react';
import { mathText } from '../lib/mathText';

type Lib = typeof import('./mathLib');
let lib: Lib | null = null;
let loading: Promise<Lib> | null = null;
export const loadMath = (): Promise<Lib> => (loading ??= import('./mathLib').then((m) => (lib = m)));

/** An equation written in TeX. Until it can be drawn it is shown in ordinary characters. */
export function Formula({ tex, display = false }: { tex: string; display?: boolean }) {
  const [ready, setReady] = useState(lib);
  useEffect(() => {
    if (!ready) void loadMath().then(setReady, () => undefined);
  }, [ready]);
  const Tag = display ? 'div' : 'span';
  if (!ready) return <Tag className={display ? 'my-3 text-center' : undefined}>{mathText(tex)}</Tag>;
  // KaTeX escapes what it is given, and allows neither links nor HTML (trust: false).
  return <Tag className={display ? 'my-3 overflow-x-auto overflow-y-hidden' : undefined} dangerouslySetInnerHTML={{ __html: ready.mathHtml(tex, display) }} />;
}
