import { staysHere } from './cloudRules';
import { inlineRuns, parseMarkdown } from './markdown';
import { mathText } from './mathText';
import type { BankQuestion, Note, Picture, Unit, Workspace } from './model';
import { questionLines } from './papers';
import { isPictureData } from './pictures';
import { unitLabel } from './workspace';

// A page for students: approved notes and approved practice questions in one
// file that opens on any phone, without this app, an account or a connection.
// It holds no script and loads nothing. Questions of tests and exams are never
// offered, nor anything that names a student.

export interface HandoutChoice {
  notes: Note[];
  questions: BankQuestion[];
  /** Approved questions that are left out because a paper uses them. */
  inPapers: number;
}
const same = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export function handoutOf(ws: Workspace, unit: Unit): HandoutChoice {
  const stays = staysHere(ws.students);
  const secret = new Set(ws.papers.flatMap((p) => p.sections.flatMap((s) => s.questions.map((q) => same(q.prompt)))));
  const at = new Map(unit.topics.map((t, i) => [t.id, i]));
  const order = (id?: string) => at.get(id ?? '') ?? 999;
  const approved = ws.bank.filter((q) => q.unitId === unit.id && q.status === 'final' && q.prompt.trim() && !stays(q));
  const questions = approved.filter((q) => !q.usedAt && q.source !== 'paper' && !secret.has(same(q.prompt)));
  return {
    notes: ws.notes.filter((n) => n.unitId === unit.id && n.status === 'final' && n.markdown.trim() && !stays(n)).sort((a, b) => order(a.topicId) - order(b.topicId)),
    questions: questions.sort((a, b) => order(a.topicId) - order(b.topicId)),
    inPapers: approved.length - questions.length,
  };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
/** What draws equations (MathML) and holds the pictures; without it they are told in words. */
export interface HandoutMedia {
  math?: (tex: string, display: boolean) => string;
  pictures: Picture[];
}
const inline = (text: string, media?: HandoutMedia) =>
  inlineRuns(text)
    .map((r) => {
      if (r.math && media?.math) return media.math(r.math, false);
      if (r.source) return ''; // tags of the tutor's own library
      const t = esc(r.text);
      if (r.bold) return `<strong>${t}</strong>`;
      if (r.italic) return `<em>${t}</em>`;
      if (r.code) return `<code>${t}</code>`;
      return r.link && /^https:\/\//i.test(r.link) ? `<a href="${esc(r.link)}" rel="noopener noreferrer">${t}</a>` : t;
    })
    .join('');

export function toHtml(markdown: string, below = 0, media?: HandoutMedia): string {
  return parseMarkdown(markdown)
    .map((b) => {
      switch (b.type) {
        case 'heading': {
          const h = Math.min(6, b.level + below);
          return `<h${h}>${inline(b.text, media)}</h${h}>`;
        }
        case 'para':
          return `<p>${inline(b.text, media)}</p>`;
        case 'list': {
          const tag = b.ordered ? 'ol' : 'ul';
          return `<${tag}>${b.items.map((i) => `<li${i.depth ? ` style="margin-left:${i.depth * 1.2}em"` : ''}>${inline(i.text, media)}</li>`).join('')}</${tag}>`;
        }
        case 'table': {
          const [head, ...rows] = b.rows;
          const cells = (row: string[], tag: string) => `<tr>${row.map((c) => `<${tag}>${inline(c, media)}</${tag}>`).join('')}</tr>`;
          return `<div class="wide"><table><thead>${cells(head, 'th')}</thead><tbody>${rows.map((r) => cells(r, 'td')).join('')}</tbody></table></div>`;
        }
        case 'quote':
          return `<blockquote>${inline(b.text, media)}</blockquote>`;
        case 'code':
          return `<pre>${esc(b.text)}</pre>`;
        case 'hr':
          return '<hr>';
        case 'math':
          return `<p class="eq">${media?.math ? media.math(b.tex, true) : esc(mathText(b.tex))}</p>`;
        case 'picture': {
          const p = media?.pictures.find((x) => x.id === b.id);
          return p && isPictureData(p.data) ? `<figure><img src="${p.data}" alt="${esc(b.caption)}" style="width:${b.width}%">${b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ''}</figure>` : '';
        }
        default:
          return '';
      }
    })
    .join('\n');
}

const letter = (i: number) => String.fromCharCode(65 + i);
const STYLE = `:root{color-scheme:light dark;--bg:#fff;--ink:#1e293b;--muted:#526077;--line:#d8dee9;--soft:#f3f5fa;--accent:#4338ca}
@media(prefers-color-scheme:dark){:root{--bg:#0d1220;--ink:#e2e8f0;--muted:#a3b0c4;--line:#2c3650;--soft:#161d30;--accent:#a5b4fc}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.6 system-ui,sans-serif}main{max-width:44rem;margin:0 auto;padding:1.25rem 1.1rem 4rem}
h1{font-size:1.6rem;line-height:1.25;margin:.4em 0}h2{font-size:1.3rem;margin:2.2em 0 .5em;border-top:1px solid var(--line);padding-top:1em}h3{font-size:1.12rem;margin:1.6em 0 .4em}h4,h5,h6{margin:1.3em 0 .3em}
.by,nav{color:var(--muted);font-size:.95rem}a{color:var(--accent)}nav li{padding:.25rem 0}.wide{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:.95rem}th,td{border:1px solid var(--line);padding:.4rem .6rem;text-align:left;vertical-align:top}th{background:var(--soft)}
figure{margin:1.2em 0;text-align:center}img{max-width:100%;height:auto;background:#fff}figcaption{color:var(--muted);font-size:.9rem}.eq{text-align:center;overflow-x:auto}math{font-size:1.1em}
blockquote{margin:1em 0;padding:.2em 1em;border-left:3px solid var(--accent)}pre{overflow-x:auto;background:var(--soft);padding:.8em;border-radius:8px}
.q{margin:1.2rem 0;padding:.2rem 1rem 1rem;border:1px solid var(--line);border-radius:12px}.q ol{list-style:upper-alpha;padding-left:1.8em}summary{cursor:pointer;color:var(--accent);padding:.5rem 0;font-weight:600}
@media print{summary{display:none}.q{break-inside:avoid}}`;

/** The whole page. `answers`: whether each question can be opened to see its answer. */
export function handoutHtml(unit: Unit, by: { institution: string; tutor: string }, notes: Note[], questions: BankQuestion[], answers: boolean, media?: HandoutMedia): string {
  const title = unitLabel(unit);
  const parts = [...notes.map((n, i) => ({ id: `n${i}`, title: n.title })), ...(questions.length ? [{ id: 'questions', title: 'Practice questions' }] : [])];
  const answerOf = (q: BankQuestion) => {
    const right = q.answerIndex !== null && q.options[q.answerIndex] ? `**${letter(q.answerIndex)}. ${q.options[q.answerIndex]}**` : q.answer;
    return [right, q.solution, !q.solution && q.markingPoints.length ? q.markingPoints.map((p) => `- ${p.point.replace(/\n+/g, ' ')}`).join('\n') : ''].filter((x) => x.trim()).join('\n\n');
  };
  const question = (q: BankQuestion, i: number) => {
    const answer = answers ? answerOf(q) : '';
    return `<section class="q">${toHtml(questionLines(q.prompt, `**${i + 1}.**`, '').join('\n'), 3, media)}${q.options.length ? `<ol>${q.options.map((o) => `<li>${inline(o, media)}</li>`).join('')}</ol>` : ''}${answer ? `<details><summary>Show the answer</summary>${toHtml(answer, 3, media)}</details>` : ''}</section>`;
  };
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${esc(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>${esc(title)}</h1>
<p class="by">${esc([by.institution, by.tutor].filter((x) => x.trim()).join(' · '))}</p>
${parts.length > 1 ? `<nav aria-label="Contents"><ol>${parts.map((p) => `<li><a href="#${p.id}">${esc(p.title)}</a></li>`).join('')}</ol></nav>` : ''}
${notes.map((n, i) => `<article>\n<h2 id="n${i}">${esc(n.title)}</h2>\n${toHtml(n.markdown, 2, media)}\n</article>`).join('\n')}
${questions.length ? `<section>\n<h2 id="questions">Practice questions</h2>\n${questions.map(question).join('\n')}\n</section>` : ''}
</main>
</body>
</html>
`;
}
