// Real files, made with LibreOffice and python-docx/pptx, in every format the
// library takes. Their pictures are read in e2e/formats.spec.ts: OCR needs a browser.
import { readFileSync } from 'node:fs';
import CFB from 'cfb';
import { describe, expect, it } from 'vitest';
import { decode, extractFile, mimeToText, needsPage, readRtf, sheetsPlainly, sortOf } from '../src/lib/extract';
import { readable } from '../src/lib/folders';
import { readOldOffice } from '../src/lib/oldOffice';

const bytes = (name: string) => new Uint8Array(readFileSync(`tests/files/${name}`));
const file = (name: string, as = name) => new File([bytes(name)], as);
const read = async (name: string, as?: string) => (await extractFile(file(name, as))).text;

describe('documents old and new', () => {
  it.each(['word.doc', 'word.docx', 'word.odt', 'word.rtf', 'word.epub'])('%s', async (name) => {
    const text = await read(name);
    expect(text).toContain('Pharmacology café');
    expect(text).toContain('First paragraph with “quotes” – dash.');
    expect(text).toMatch(/Last paragraph Ω\.$/);
    if (name !== 'word.epub') expect(text).toContain('Aspirin | 300 mg');
    expect(text).not.toMatch(/[\u0000-\u0008]/);
  });
  it.each(['slides.ppt', 'slides.pptx', 'slides.odp'])('%s: slides as shown, with notes', async (name) => {
    const text = await read(name);
    const [first, second] = text.split('[Slide 2]');
    expect(first).toMatch(/^\[Slide 1\]\nSlide C table\n/);
    expect(first).toContain('Loose text box');
    expect(second).toMatch(/Slide A title\nPoint one\nPoint two Ω\nNotes: Say hello/);
    if (name !== 'slides.ppt') expect(first).toContain('Aspirin | 300 mg');
  });
  it.each(['sheet.xls', 'sheet.xlsx', 'sheet.ods'])('%s: rows, dates and every text', async (name) => {
    const text = await read(name);
    expect(text).toContain('[Sheet: Doses]\nDrug | Dose | When\nAspirin | 300 | 2026-08-17\nCafé Ω | 0.25');
    expect(text.match(/Row \d+ with a somewhat longer text, so that the table of strings is split \| \d+/g)).toHaveLength(1500);
    expect(text).toMatch(/\[Sheet: Second\]\nOther sheet \| true$/i);
  });
  it('goes by what is in a file, not by its name', async () => {
    expect(await read('word.docx', 'scheme.doc')).toContain('Pharmacology café');
    expect(await read('slides.ppt', 'slides.pptx')).toContain('Slide A title');
    expect(await read('word.rtf', 'word.doc')).toContain('Pharmacology café');
    expect(await read('sheet.xls', 'no ending')).toContain('Aspirin | 300');
    expect(await needsPage(file('word.docx', 'marks.pdf'))).toBe(true);
    expect(await needsPage(file('sheet.xlsx'))).toBe(false);
    expect(await sortOf(new File(['\u0000\u0000\u0000 ftypheic'], 'IMG_1'))).toBe('image');
  });
  it('reads the cells even when a workbook is unusual', async () => {
    const { default: JSZip } = await import('jszip');
    const [first] = await sheetsPlainly(await JSZip.loadAsync(bytes('sheet.xlsx')));
    expect(first).toMatch(/^\[Sheet 1\]\nDrug \| Dose \| When\nAspirin \| 300 \|/);
  });
});

describe('files that cannot be read say why', () => {
  it('damaged ones never hang or give nonsense', async () => {
    for (const name of ['word.doc', 'slides.ppt', 'sheet.xls']) {
      const whole = bytes(name);
      for (const cut of [600, Math.floor(whole.length / 3), Math.floor(whole.length / 2)]) {
        const res = await extractFile(new File([whole.slice(0, cut)], name)).then((r) => r.text, (e: Error) => e);
        if (res instanceof Error) expect(res.message).toMatch(/damaged|not supported/);
      }
    }
    await expect(extractFile(new File([bytes('word.docx').slice(0, 9000)], 'a.docx'))).rejects.toThrow(/damaged/);
  });
  it('protected and unsupported ones', async () => {
    const box = CFB.utils.cfb_new();
    CFB.utils.cfb_add(box, '/EncryptedPackage', new Uint8Array([1, 2, 3]) as never);
    expect(() => readOldOffice(new Uint8Array(CFB.write(box, { type: 'array' }) as never))).toThrow(/password/);
    const doc = bytes('word.doc');
    const at = CFB.read(doc, { type: 'array' });
    const main = CFB.find(at, 'WordDocument')!;
    (main.content as unknown as Uint8Array)[0x0b] |= 1;
    expect(() => readOldOffice(new Uint8Array(CFB.write(at, { type: 'array' }) as never))).toThrow(/password/);
    const { default: JSZip } = await import('jszip');
    const zip = async (name: string) => new File([await new JSZip().file(name, 'x').generateAsync({ type: 'arraybuffer' })], 'x.zip');
    await expect(extractFile(await zip('a/b.txt'))).rejects.toThrow(/Unpack it/);
    await expect(extractFile(await zip('Index/Document.iwa'))).rejects.toThrow(/Export To/);
  });
});

describe('text of other kinds', () => {
  it('letters written the old way', () => {
    expect(decode(new Uint8Array([0x43, 0x61, 0x66, 0xe9]))).toBe('Café');
    expect(decode(new Uint8Array([0xff, 0xfe, 0xa9, 0x03]))).toBe('Ω');
  });
  it('RTF signs, tables and pictures', () => {
    const hex = '89504e47'.padEnd(200, '0');
    const { text, pictures } = readRtf(`{\\rtf1{\\*\\generator X;}A\\u937?B \\{x\\}\\par{\\field{\\*\\fldinst PAGE}{\\fldrslt 4}}\\par a\\cell b\\cell\\row{\\*\\shppict{\\pict{\\*\\picprop x}\\pngblip\\picw1 ${hex}}}{\\nonshppict{\\pict\\wmetafile8 00}}z}`);
    expect(text).toBe('AΩB {x}\n4\na | b\nz');
    expect(pictures.map((p) => [p.size, p.type])).toEqual([[100, 'image/png']]);
  });
  it('e-mails and saved web pages, without their attachments', () => {
    const mail = ['Subject: Timetable', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b1"', '', '--b1', 'Content-Type: multipart/alternative; boundary=b2', '', '--b2', 'Content-Type: text/plain', '', 'plain', '--b2', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', '<p>Caf=C3=A9 on =', 'Monday</p>', '--b2--', '--b1', 'Content-Type: application/pdf; name=x.pdf', 'Content-Transfer-Encoding: base64', '', 'AAAA', '--b1--', ''].join('\r\n');
    expect(mimeToText(mail)).toBe('Timetable\n\nCafé on Monday');
  });
  it('folders take all of them', () => {
    for (const n of ['a.doc', 'b.PPT', 'c.xls', 'd.pptm', 'e.epub', 'f.heic', 'g.msg']) expect(readable(n)).toBe(true);
    for (const n of ['a.exe', '~$a.docx', 'b.mp4']) expect(readable(n)).toBe(false);
  });
});
