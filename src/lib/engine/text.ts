// Splitting library documents into searchable passages, and turning what the
// tutor types into a safe FTS5 query.

export interface Chunk {
  place: string; // "Page 3", "Slide 2", "Sheet: Marks" or ''
  text: string;
}

const TARGET = 900;
const MARKER = /^\[((?:Page|Slide) \d+|Sheet: [^\]]+)\]$/;

/** Passages of about 900 characters that end at paragraph or sentence breaks. */
export function chunkText(text: string): Chunk[] {
  const out: Chunk[] = [];
  let place = '';
  let buf = '';
  const push = () => {
    if (buf.trim()) out.push({ place, text: buf.trim() });
    buf = '';
  };
  for (const line of text.split('\n')) {
    const marker = MARKER.exec(line.trim());
    if (marker) {
      push();
      place = marker[1];
      continue;
    }
    if (!line.trim() && buf.length > TARGET / 2) {
      push();
      continue;
    }
    let rest = line;
    while (buf.length + rest.length > TARGET) {
      // Break a long paragraph after a sentence, else at a space.
      const room = Math.max(200, TARGET - buf.length);
      if (rest.length <= room) break;
      const head = rest.slice(0, room);
      const cut = Math.max(head.lastIndexOf('. ') + 1, head.lastIndexOf('; ') + 1);
      const at = cut > room / 2 ? cut : Math.max(head.lastIndexOf(' '), 0) || room;
      buf += `${rest.slice(0, at)}\n`;
      rest = rest.slice(at);
      push();
    }
    buf += `${rest}\n`;
    if (buf.length >= TARGET) push();
  }
  push();
  return out;
}

const STOP = new Set(
  'a an and are as at be been but by can could did do does for from had has have how if in into is it its may of on or our shall should so such than that the their them then there these they this those to was we were what when where which who why will with would you your'.split(' '),
);

/** The words worth looking for, each as an FTS5 term. Quoted, so nothing typed can act as an operator. */
export function ftsTerms(input: string): string[] {
  const words = [...new Set(input.toLowerCase().normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [])];
  const useful = words.filter((w) => !STOP.has(w) && (w.length > 1 || /\p{N}|[^\x00-\x7f]/u.test(w)));
  const terms = (useful.length ? useful : words).slice(0, 24);
  // The last word may still be being typed, so it also matches as a prefix.
  return terms.map((t, i) => (i === terms.length - 1 && t.length > 2 ? `("${t}" OR "${t}"*)` : `"${t}"`));
}
