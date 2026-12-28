import { extractFile, sortOf } from './extract';
import { readXlsxRows } from './exporters';
import { parseCsv } from './roster';

/** The rows of a class list or mark sheet: Excel old or new, CSV, or a table in Word or PDF. Read on this device only, never by AI. */
export async function readTable(file: File): Promise<string[][]> {
  const sort = await sortOf(file);
  if (sort === 'text') return parseCsv(await file.text());
  if (sort === 'zip' && /\.xls[xm]?$/i.test(file.name)) return readXlsxRows(file);
  const { text } = await extractFile(file, undefined, undefined, { expert: undefined });
  const rows = text.split('\n').filter((l) => l.includes(' | ')).map((l) => l.split(' | ').map((c) => c.trim()));
  if (!rows.length) throw new Error('No table was found in this file. Save the list as an Excel or CSV file, and add that.');
  return rows;
}
