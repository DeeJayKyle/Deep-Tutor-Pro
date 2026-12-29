import type { Picture, Workspace } from './model';

// Pictures in notes and questions. The text only names one, on a line of its
// own: ![Caption](pic:ID?w=60), where w is its share of the page's width in
// percent. The picture itself is an item of the workspace, so that the text
// stays short and one picture can be used in several places.

/** About a megabyte of picture; larger ones are made smaller before they are added. */
export const PICTURE_MAX = 1_400_000;
export const isPictureData = (v: unknown): v is string => typeof v === 'string' && v.length <= PICTURE_MAX && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(v);

export const PICTURE_LINE = /^!\[([^\]]*)\]\(pic:([\w-]+)(?:\?w=(\d{1,3}))?\)$/;
/** A rewritten text with the pictures that were lost on the way put back at its end. */
export function keepPictures(before: string, after: string): string {
  const lines = (s: string) => s.split('\n').filter((l) => readPicture(l));
  const there = new Set(lines(after).map((l) => readPicture(l)!.id));
  const lost = lines(before).filter((l) => !there.has(readPicture(l)!.id));
  return lost.length ? `${after.trimEnd()}\n\n${lost.join('\n\n')}\n` : after;
}
export const WIDTHS = [35, 60, 100];
const width = (n: number) => Math.min(100, Math.max(10, Math.round(n) || 60));
export function readPicture(line: string): { id: string; caption: string; width: number } | null {
  const m = PICTURE_LINE.exec(line.trim());
  return m && { id: m[2], caption: m[1].trim(), width: width(Number(m[3] ?? 60)) };
}
export const pictureLine = (p: { id: string; caption: string; width: number }): string => `![${p.caption.replace(/[[\]\s]+/g, ' ').trim()}](pic:${p.id}?w=${width(p.width)})`;

const seen = new WeakMap<object, Set<string>>();
/** The pictures that an item (a note, a paper, a question) shows. */
export function picturesOf(item: object): Set<string> {
  let ids = seen.get(item);
  if (!ids) seen.set(item, (ids = new Set([...JSON.stringify(item).matchAll(/\]\(pic:([\w-]+)/g)].map((m) => m[1]))));
  return ids;
}
export const picturesIn = (items: object[]): Set<string> => new Set(items.flatMap((x) => [...picturesOf(x)]));

/** The bytes of a picture with its size, at most this wide and high; null when it is damaged. */
export function pictureBytes(p: Pick<Picture, 'data' | 'width' | 'height'> | undefined, maxWidth: number, maxHeight: number): { bytes: Uint8Array<ArrayBuffer>; type: 'png' | 'jpg'; width: number; height: number } | null {
  if (!p || !isPictureData(p.data) || !(p.width > 0) || !(p.height > 0)) return null;
  try {
    const scale = Math.min(maxWidth / p.width, maxHeight / p.height);
    return { bytes: Uint8Array.from(atob(p.data.slice(p.data.indexOf(',') + 1)), (c) => c.charCodeAt(0)), type: p.data.startsWith('data:image/png') ? 'png' : 'jpg', width: p.width * scale, height: p.height * scale };
  } catch {
    return null;
  }
}
/** Only the pictures a text shows, for building a file from it. */
export const picturesFor = (all: Picture[], text: string): Picture[] => {
  const ids = picturesOf({ text });
  return ids.size ? all.filter((p) => ids.has(p.id)) : [];
};
/** Pictures that nothing shows any more, not even what is in the recycle bin or an earlier version. */
export function unusedPictures(ws: Workspace): Picture[] {
  const used = picturesIn([...ws.notes, ...ws.papers, ...ws.bank, ...ws.plans, ...ws.chats, ...ws.trash, ...ws.versions]);
  return ws.pictures.filter((p) => !used.has(p.id));
}
