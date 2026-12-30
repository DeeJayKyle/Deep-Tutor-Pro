import React from 'react';
import { inlineRuns, outline, parseMarkdown } from '../lib/markdown';
import { Figure } from './Figure';
import { Formula } from './Formula';
import { SourceTag, type Citations } from './previews';

const CitationsCtx = React.createContext<Citations | undefined>(undefined);

/** Words with their formatting and equations, inside a line. */
export function Inline({ text }: { text: string }) {
  const citations = React.useContext(CitationsCtx);
  const runs = inlineRuns(text);
  // The sentence a source tag supports, for finding the passage in the document.
  const claimBefore = (i: number) => {
    const before = runs.slice(0, i).filter((r) => !r.source).map((r) => r.text).join('').trim();
    return before.split(/(?<=[.!?])\s+/).pop() ?? before;
  };
  return (
    <>
      {runs.map((r, i) => {
        if (r.math) return <Formula key={i} tex={r.math} />;
        if (r.bold) return <strong key={i}>{r.text}</strong>;
        if (r.italic) return <em key={i}>{r.text}</em>;
        if (r.code) return <code key={i}>{r.text}</code>;
        if (r.source) return <SourceTag key={i} tag={r.text} citations={citations} claim={claimBefore(i)} />;
        if (r.link)
          return r.link.startsWith('#') ? (
            <a key={i} href={r.link}>
              {r.text}
            </a>
          ) : (
            <a key={i} href={r.link} target="_blank" rel="noopener noreferrer">
              {r.text}
            </a>
          );
        return <React.Fragment key={i}>{r.text}</React.Fragment>;
      })}
    </>
  );
}

/** Renders Markdown safely (no raw HTML). Headings get ids for in-page links; `citations` links source tags to documents. */
export function Markdown({ source, className, citations }: { source: string; className?: string; citations?: Citations }) {
  const slugs = outline(source).map((h) => h.slug);
  let h = 0;
  return (
    <CitationsCtx.Provider value={citations}>
    <div className={`prose-dt ${className ?? ''}`}>
      {parseMarkdown(source).map((b, i) => {
        switch (b.type) {
          case 'heading': {
            const Tag = `h${b.level}` as 'h1';
            return (
              <Tag key={i} id={`sec-${slugs[h++]}`}>
                <Inline text={b.text} />
              </Tag>
            );
          }
          case 'para':
            return (
              <p key={i}>
                <Inline text={b.text} />
              </p>
            );
          case 'list': {
            const Tag = b.ordered ? 'ol' : 'ul';
            return (
              <Tag key={i} style={b.lettered ? { listStyle: 'none', paddingLeft: '1em' } : undefined}>
                {b.items.map((it, j) => (
                  <li key={j} style={{ marginLeft: `${it.depth * 1.2}em` }}>
                    <Inline text={it.text} />
                  </li>
                ))}
              </Tag>
            );
          }
          case 'table': {
            const [head, ...rows] = b.rows;
            return (
              <div key={i} tabIndex={0} className="overflow-x-auto">
                <table>
                  <thead>
                    <tr>
                      {head.map((c, j) => (
                        <th key={j}>
                          <Inline text={c} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, j) => (
                      <tr key={j}>
                        {r.map((c, k) => (
                          <td key={k}>
                            <Inline text={c} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }
          case 'quote':
            return (
              <blockquote key={i}>
                <Inline text={b.text} />
              </blockquote>
            );
          case 'code':
            return (
              <pre key={i}>
                <code>{b.text}</code>
              </pre>
            );
          case 'picture':
            return <Figure key={i} {...b} />;
          case 'math':
            return <Formula key={i} tex={b.tex} display />;
          case 'hr':
            return <hr key={i} />;
          default:
            return null;
        }
      })}
    </div>
    </CitationsCtx.Provider>
  );
}

/** Table of contents with links to each heading of the rendered document. */
export function Toc({ source, onJump }: { source: string; onJump?: () => void }) {
  const all = outline(source);
  const items = all.filter((x) => x.level <= 3);
  if (items.length < 2) return null;
  return (
    <nav aria-label="Contents" className="space-y-0.5 text-sm">
      {items.map((x) => (
        <button
          key={x.slug}
          onClick={() => {
            // In the editor the headings have no ids: there it is the same one in order.
            (document.getElementById(`sec-${x.slug}`) ?? document.querySelectorAll('.tiptap :is(h1, h2, h3, h4, h5, h6)')[all.indexOf(x)])?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            onJump?.();
          }}
          className="block min-h-6 w-full truncate py-0.5 text-left text-muted hover:text-accent"
          style={{ paddingLeft: `${(x.level - 1) * 0.75}rem` }}
        >
          {x.text}
        </button>
      ))}
    </nav>
  );
}
