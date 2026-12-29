import { createContext, useContext } from 'react';
import type { Picture } from '../lib/model';
import { useWorkspace } from '../state/store';

/** Pictures of a text that is not in this workspace, such as a colleague's paper. */
const Extra = createContext<Picture[] | null>(null);
export const ExtraPictures = Extra.Provider;
export function usePicture(id: string): Picture | undefined {
  const ws = useWorkspace();
  const extra = useContext(Extra);
  return (extra ?? ws.pictures).find((p) => p.id === id);
}
