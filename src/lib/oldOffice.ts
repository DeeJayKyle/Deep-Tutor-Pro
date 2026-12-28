import CFB from 'cfb';

// Word, PowerPoint and Excel files of 97–2003 (.doc, .ppt, .xls) and Outlook
// messages, read on the device. They are small file systems of their own (CFB);
// what is in them follows Microsoft's published descriptions MS-DOC, MS-PPT and
// MS-XLS. Only text and pictures are taken, and nothing in them is run.

export interface OldFile {
  kind: 'doc' | 'ppt' | 'xls' | 'msg';
  text: string;
  pages: number;
  /** Pictures of the document, to be read by OCR. */
  pictures: Blob[];
}
const LOCKED = 'This file is protected with a password. Open it in Office, remove the password, and add it again.';
const DAMAGED = 'This file is damaged and cannot be read.';

const latin = new TextDecoder('windows-1252');
const wide = new TextDecoder('utf-16le');
type Bytes = Uint8Array<ArrayBuffer>;
const view = (b: Bytes) => new DataView(b.buffer, b.byteOffset, b.byteLength);

export function readOldOffice(data: Bytes): OldFile {
  let box: CFB.CFB$Container;
  try {
    box = CFB.read(data, { type: 'array' });
  } catch {
    throw new Error(DAMAGED);
  }
  // By full path: a document put inside another one has streams of the same name.
  const stream = (name: string): Bytes | undefined => {
    const i = box.FullPaths.findIndex((p) => p.split('/').slice(1).join('/').toLowerCase() === name.toLowerCase());
    const c = i < 0 ? undefined : box.FileIndex[i].content;
    return c && box.FileIndex[i].size ? new Uint8Array(c as unknown as ArrayLike<number>) : undefined;
  };
  try {
    if (stream('EncryptedPackage')) throw new Error(LOCKED);
    const word = stream('WordDocument');
    if (word) return { kind: 'doc', text: readDoc(word, stream), pages: 0, pictures: picturesIn(stream('Data'), word) };
    const show = stream('PowerPoint Document');
    if (show) return { kind: 'ppt', ...readPpt(show, stream('Current User')), pictures: picturesIn(stream('Pictures')) };
    const book = stream('Workbook') ?? stream('Book');
    if (book) return { kind: 'xls', ...readXls(book), pictures: [] };
    const body = stream('__substg1.0_1000001F');
    const old = stream('__substg1.0_1000001E');
    if (body || old) {
      const title = stream('__substg1.0_0037001F');
      return { kind: 'msg', text: [title && wide.decode(title), body ? wide.decode(body) : latin.decode(old)].filter(Boolean).join('\n\n'), pages: 0, pictures: [] };
    }
  } catch (err) {
    if (err instanceof RangeError) throw new Error(DAMAGED);
    throw err;
  }
  throw new Error('This kind of file is not supported. Save it as PDF, and add that.');
}

// -------------------------------------------------------------------- Word --

function readDoc(main: Bytes, stream: (name: string) => Bytes | undefined): string {
  const v = view(main);
  const flags = v.getUint16(0x0a, true);
  if (flags & 0x0100) throw new Error(LOCKED);
  if (v.getUint16(2, true) < 0xc1) return tidyWord(latin.decode(main.subarray(v.getUint32(0x18, true), v.getUint32(0x1c, true)))); // Word 6 and 95
  const table = stream(flags & 0x0200 ? '1Table' : '0Table');
  if (!table) throw new Error(DAMAGED);
  const t = view(table);
  // The text lies in pieces; a list says where each is and whether it has one or two bytes a letter.
  let at = v.getUint32(0x1a2, true);
  const end = at + v.getUint32(0x1a6, true);
  while (at < end && table[at] === 1) at += 3 + t.getUint16(at + 1, true);
  if (table[at] !== 2) throw new Error(DAMAGED);
  const size = t.getUint32(at + 1, true);
  at += 5;
  const n = Math.floor((size - 4) / 12);
  const parts: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const letters = t.getUint32(at + (i + 1) * 4, true) - t.getUint32(at + i * 4, true);
    const fc = t.getUint32(at + (n + 1) * 4 + i * 8 + 2, true);
    if (letters <= 0) continue;
    if (fc & 0x40000000) {
      const from = (fc & 0x3fffffff) / 2;
      parts.push(latin.decode(main.subarray(from, from + letters)));
    } else parts.push(wide.decode(main.subarray(fc, fc + letters * 2)));
  }
  const all = parts.join('');
  // One after the other: text, footnotes, headers, macros, comments, endnotes, text boxes.
  const [body, foot, head, macro, comment, endnote, box] = Array.from({ length: 7 }, (_, i) => v.getUint32(0x4c + i * 4, true));
  let from = 0;
  const take = (length: number) => all.slice(from, (from += length));
  const [bodyText, footText, , , , endText, boxText] = [body, foot, head, macro, comment, endnote, box].map(take);
  return [bodyText, footText, endText, boxText].map(tidyWord).filter(Boolean).join('\n\n');
}

function tidyWord(s: string): string {
  // A field is {instruction|result}: only the result is text.
  let out = '';
  const fields: boolean[] = [];
  for (const c of s) {
    if (c === '\x13') fields.push(false);
    else if (c === '\x14') fields.length && (fields[fields.length - 1] = true);
    else if (c === '\x15') fields.pop();
    else if (fields.every(Boolean)) out += c;
  }
  return out
    .replace(/\x07\x07/g, '\n')
    .replace(/[\r\x0b\x0c]+\x07/g, '\x07')
    .replace(/\x07/g, ' | ')
    .replace(/[\r\x0b\x0c\x0e]/g, '\n')
    .replace(/\x1e/g, '-')
    .replace(/[\x00-\x08\x0e-\x1f]/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// -------------------------------------------------------------- PowerPoint --

interface Rec {
  type: number;
  instance: number;
  box: boolean;
  from: number;
  to: number;
}
function readPpt(data: Bytes, user: Bytes | undefined): { text: string; pages: number } {
  const v = view(data);
  const record = (at: number): Rec => {
    const head = v.getUint16(at, true);
    return { type: v.getUint16(at + 2, true), instance: head >> 4, box: (head & 15) === 15, from: at + 8, to: Math.min(data.length, at + 8 + v.getUint32(at + 4, true)) };
  };
  const inside = function* (r: Rec): Generator<Rec> {
    for (let at = r.from; at + 8 <= r.to; ) {
      const next = record(at);
      yield next;
      at = next.to;
    }
  };
  if (!user) throw new Error(DAMAGED);
  if (view(user).getUint32(12, true) === 0xf3d1c4df) throw new Error(LOCKED);
  // Where each part is now: the newest save counts, then the ones before it.
  const places = new Map<number, number>();
  let documentId = 0;
  const seen = new Set<number>();
  for (let edit = view(user).getUint32(16, true); edit && !seen.has(edit); ) {
    seen.add(edit);
    const { from } = record(edit);
    documentId ||= v.getUint32(from + 16, true);
    const list = record(v.getUint32(from + 12, true));
    for (let at = list.from; at + 4 <= list.to; ) {
      const entry = v.getUint32(at, true);
      at += 4;
      for (let i = 0; i < entry >>> 20 && at + 4 <= list.to; i += 1, at += 4) if (!places.has((entry & 0xfffff) + i)) places.set((entry & 0xfffff) + i, v.getUint32(at, true));
    }
    edit = v.getUint32(from + 8, true);
  }
  const textOf = (r: Rec): string | undefined => (r.type === 4000 ? wide.decode(data.subarray(r.from, r.to)) : r.type === 4008 ? latin.decode(data.subarray(r.from, r.to)) : undefined);
  /** Text of the boxes on a slide; those that are only named there are in the list of the document. */
  const gather = (r: Rec, listed: string[], out: string[], depth = 0): void => {
    for (const x of inside(r)) {
      const text = textOf(x);
      if (text !== undefined) out.push(text);
      else if (x.type === 3998) out.push(listed[v.getUint32(x.from, true)] ?? '');
      else if ((x.box || x.type === 0xf00d) && depth < 40) gather(x, listed, out, depth + 1);
    }
  };
  const lists = new Map<number, { ref: number; id: number; texts: string[] }[]>();
  const start = places.get(documentId);
  if (start === undefined) throw new Error(DAMAGED);
  for (const r of inside(record(start))) {
    if (r.type !== 4080) continue;
    const list: { ref: number; id: number; texts: string[] }[] = [];
    for (const x of inside(r)) {
      if (x.type === 1011) list.push({ ref: v.getUint32(x.from, true), id: v.getUint32(x.from + 12, true), texts: [] });
      const text = textOf(x);
      if (text !== undefined) list[list.length - 1]?.texts.push(text);
    }
    lists.set(r.instance, list);
  }
  const read = (entry: { ref: number; texts: string[] } | undefined): string => {
    const at = entry && places.get(entry.ref);
    if (at === undefined) return '';
    const out: string[] = [];
    gather(record(at), entry!.texts, out);
    return out.map((s) => s.replace(/[\r\x0b]/g, '\n').replace(/[\x00-\x08\x0e-\x1f]/g, '').trim()).filter((s) => s && s !== '*').join('\n');
  };
  const slides = lists.get(0) ?? [];
  const notes = new Map((lists.get(2) ?? []).map((n) => [n.id, n]));
  const parts = slides.flatMap((s, i) => {
    const at = places.get(s.ref);
    const atom = at === undefined ? undefined : [...inside(record(at))].find((r) => r.type === 1007);
    const said = atom ? read(notes.get(v.getUint32(atom.from + 16, true))) : '';
    const text = [read(s), said && `Notes: ${said}`].filter(Boolean).join('\n');
    return text ? [`[Slide ${i + 1}]\n${text}`] : [];
  });
  return { text: parts.join('\n\n'), pages: slides.length };
}

// ------------------------------------------------------------------- Excel --

/** Numbers shown as dates, by the format they have. */
const isDateFormat = (id: number, own: Map<number, string>): boolean =>
  own.has(id) ? /[dy]|m{3}/i.test(own.get(id)!.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')) : (id >= 14 && id <= 17) || id === 22;

function readXls(data: Bytes): { text: string; pages: number } {
  const v = view(data);
  const records: { type: number; from: number; to: number }[] = [];
  for (let at = 0; at + 4 <= data.length; ) {
    const type = v.getUint16(at, true);
    const to = at + 4 + v.getUint16(at + 2, true);
    records.push({ type, from: at + 4, to: Math.min(to, data.length) });
    at = to;
  }
  const wideBook = v.getUint16(records[0].from, true) >= 0x0600;
  const strings: string[] = [];
  const formats = new Map<number, string>();
  const styles: number[] = [];
  const sheets: { at: number; name: string; rows: Map<number, string[]> }[] = [];
  let from1904 = false;
  let sheet: (typeof sheets)[number] | undefined;
  let waiting: [number, number] | undefined; // a formula whose result, a text, comes next

  /** A text of a known length that may run on into the next records. */
  const reader = (index: number) => {
    let i = index;
    let at = records[i].from;
    const next = (): boolean => {
      if (records[i + 1]?.type !== 0x3c) return false;
      i += 1;
      at = records[i].from;
      return true;
    };
    const byte = (): number => (at >= records[i].to && !next() ? 0 : data[at++]);
    const word = () => byte() | (byte() << 8);
    const letters = (count: number, two: boolean): string => {
      let out = '';
      for (let left = count, doubled = two; left > 0; ) {
        if (at >= records[i].to) {
          if (!next()) break;
          doubled = !!(data[at++] & 1); // said again where a text is cut
        }
        const n = Math.min(left, Math.floor((records[i].to - at) / (doubled ? 2 : 1)));
        if (!n) break;
        out += (doubled ? wide : latin).decode(data.subarray(at, at + n * (doubled ? 2 : 1)));
        at += n * (doubled ? 2 : 1);
        left -= n;
      }
      return out;
    };
    const skip = (n: number) => { for (let k = 0; k < n; k += 1) byte(); };
    return {
      skip,
      word,
      byte,
      /** With one or two bytes for its length. */
      text: (count: number): string => {
        if (!wideBook) return letters(count, false);
        const flags = byte();
        const runs = flags & 8 ? word() : 0;
        const extra = flags & 4 ? word() | (word() << 16) : 0;
        const s = letters(count, !!(flags & 1));
        skip(runs * 4 + extra);
        return s;
      },
    };
  };
  const put = (row: number, col: number, value: string) => {
    if (!sheet || !value.trim()) return;
    if (!sheet.rows.has(row)) sheet.rows.set(row, []);
    sheet.rows.get(row)![col] = value.replace(/\s*\n\s*/g, ' ').trim();
  };
  const show = (n: number, style: number): string => {
    if (!isDateFormat(styles[style] ?? 0, formats) || n <= 0 || n > 2_958_465) return String(Number(n.toPrecision(15)));
    const date = new Date(Math.round((n + (from1904 ? 1462 : 0) - 25569) * 864e5));
    return date.toISOString().replace(/T00:00:00\.000Z$/, '').replace('T', ' ').slice(0, 16);
  };
  const packed = (raw: number): number => {
    let n: number;
    if (raw & 2) n = raw >> 2;
    else {
      const b = new DataView(new ArrayBuffer(8));
      b.setUint32(4, raw & 0xfffffffc, true);
      n = b.getFloat64(0, true);
    }
    return raw & 1 ? n / 100 : n;
  };

  records.forEach((r, i) => {
    const u16 = (o: number) => v.getUint16(r.from + o, true);
    switch (r.type) {
      case 0x2f:
        throw new Error(LOCKED);
      case 0x22:
        from1904 = u16(0) === 1;
        break;
      case 0x85: {
        const x = reader(i);
        x.skip(6);
        sheets.push({ at: v.getUint32(r.from, true), name: x.text(x.byte()), rows: new Map() });
        break;
      }
      case 0x41e: {
        const x = reader(i);
        const id = x.word();
        formats.set(id, x.text(wideBook ? x.word() : x.byte()));
        break;
      }
      case 0xe0:
        styles.push(u16(2));
        break;
      case 0xfc: {
        const x = reader(i);
        x.skip(4);
        const count = x.word() | (x.word() << 16);
        for (let k = 0; k < count && k < 2_000_000; k += 1) strings.push(x.text(x.word()));
        break;
      }
      case 0x809:
        sheet = sheets.find((s) => s.at === r.from - 4) ?? sheet;
        break;
      case 0xfd:
        put(u16(0), u16(2), strings[v.getUint32(r.from + 6, true)] ?? '');
        break;
      case 0x204:
      case 0xd6: {
        const x = reader(i);
        x.skip(6);
        put(u16(0), u16(2), x.text(x.word()));
        break;
      }
      case 0x203:
        put(u16(0), u16(2), show(v.getFloat64(r.from + 6, true), u16(4)));
        break;
      case 0x27e:
        put(u16(0), u16(2), show(packed(v.getInt32(r.from + 6, true)), u16(4)));
        break;
      case 0xbd:
        for (let k = 0; r.from + 4 + (k + 1) * 6 <= r.to - 2; k += 1) put(u16(0), u16(2) + k, show(packed(v.getInt32(r.from + 6 + k * 6, true)), u16(4 + k * 6)));
        break;
      case 0x06:
        waiting = undefined;
        if (u16(12) !== 0xffff) put(u16(0), u16(2), show(v.getFloat64(r.from + 6, true), u16(4)));
        else if (data[r.from + 6] === 0) waiting = [u16(0), u16(2)];
        else if (data[r.from + 6] === 1) put(u16(0), u16(2), data[r.from + 8] ? 'TRUE' : 'FALSE');
        break;
      case 0x207:
        if (waiting) {
          const x = reader(i);
          put(...waiting, x.text(x.word()));
          waiting = undefined;
        }
        break;
      case 0x205:
        if (!data[r.from + 7]) put(u16(0), u16(2), data[r.from + 6] ? 'TRUE' : 'FALSE');
        break;
    }
  });
  const text = sheets
    .filter((s) => s.rows.size)
    .map((s) => `[Sheet: ${s.name}]\n${[...s.rows].sort((a, b) => a[0] - b[0]).map(([, row]) => Array.from(row, (c) => c ?? '').join(' | ')).join('\n')}`)
    .join('\n\n');
  return { text, pages: sheets.length };
}

// ---------------------------------------------------------------- pictures --

/** Pictures are kept as drawing records: a head of 8 bytes, one or two marks of 16, a byte, and the file itself. */
function picturesIn(...streams: (Bytes | undefined)[]): Blob[] {
  const out: Blob[] = [];
  for (const data of streams) {
    if (!data) continue;
    const v = view(data);
    for (let at = 0; at + 41 < data.length; at += 1) {
      if (data[at + 3] !== 0xf0) continue;
      const type = data[at + 2];
      if (type !== 0x1d && type !== 0x1e && type !== 0x2a) continue;
      const length = v.getUint32(at + 4, true);
      if (length < 60 || at + 8 + length > data.length) continue;
      const start = [25, 41].map((o) => at + o).find((o) => (type === 0x1e ? v.getUint32(o, false) === 0x89504e47 : v.getUint16(o, false) === 0xffd8));
      if (start === undefined) continue;
      out.push(new Blob([data.slice(start, at + 8 + length)], { type: type === 0x1e ? 'image/png' : 'image/jpeg' }));
      at += 7 + length;
    }
  }
  return out;
}
