// Equations in notes and questions: $x^2$ in a line, $$…$$ on lines of their
// own, written in TeX. This finds them in a text, and writes them in plain
// characters where only words can stand. Drawing them: lib/math.ts.

/** A part of a line between $ signs that is an equation, not two prices. */
export const INLINE_MATH = String.raw`\$(?![\s$])(?:\\\$|[^$\n])+?(?<![\s\\])\$(?!\d)|\\\((?:(?!\\\)).)+\\\)`;
export function texOf(token: string): string | null {
  const tex = (token.startsWith('$') ? token.slice(1, -1) : token.slice(2, -2)).trim();
  if (!tex || (/[a-z]{3,}/i.test(tex) && !/[\\^_=+{}<>]/.test(tex))) return null;
  return tex;
}

const NAMES: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', equiv: '≡', sim: '~', propto: '∝', infty: '∞', degree: '°', circ: '°', sum: '∑', prod: '∏', int: '∫', partial: '∂', nabla: '∇', in: '∈', notin: '∉', subset: '⊂', cup: '∪', cap: '∩', forall: '∀', exists: '∃', angle: '∠',
  to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', leftrightarrow: '↔', rightleftharpoons: '⇌', longrightarrow: '→', uparrow: '↑', downarrow: '↓', ldots: '…', dots: '…', cdots: '…', quad: ' ', qquad: ' ', left: '', right: '', displaystyle: '', limits: '',
};
const UP: Record<string, string> = Object.fromEntries([...'0123456789+-=()ni'].map((c, i) => [c, [...'⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ'][i]]));
const DOWN: Record<string, string> = Object.fromEntries([...'0123456789+-=()'].map((c, i) => [c, [...'₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎'][i]]));
const small = (s: string, map: Record<string, string>, sign: string) => {
  const t = s.replace(/−/g, '-');
  if (t && [...t].every((c) => map[c])) return [...t].map((c) => map[c]).join('');
  return t.length > 1 ? `${sign}(${s})` : `${sign}${s}`;
};
const wrap = (s: string) => (/^[\p{L}\p{N}.,°%]*$/u.test(s) ? s : `(${s})`);

/** What follows a command or a sign: one group in braces, a command, or one character. */
function next(s: string, at: number): [string, number] {
  while (s[at] === ' ') at += 1;
  if (s[at] === '{') {
    let depth = 0;
    for (let i = at; i < s.length; i += 1) {
      if (s[i] === '\\') i += 1;
      else if (s[i] === '{') depth += 1;
      else if (s[i] === '}' && (depth -= 1) === 0) return [s.slice(at + 1, i), i + 1];
    }
    return [s.slice(at + 1), s.length];
  }
  const command = /^\\(?:[a-zA-Z]+|.)/.exec(s.slice(at))?.[0];
  return command ? [command, at + command.length] : [s[at] ?? '', at + 1];
}

/** "2H2 + O2 -> 2H2O" with its numbers below, charges above and real arrows. */
export function chemText(s: string): string {
  return s
    .replace(/<=>|<-->/g, '⇌').replace(/<->/g, '↔').replace(/->/g, '→').replace(/<-/g, '←')
    .replace(/\^\{?([0-9]*[+-])\}?/g, (_, c: string) => small(c, UP, '^'))
    .replace(/([A-Za-z)\]])(\d+)/g, (_, a: string, n: string) => a + small(n, DOWN, '_'))
    .replace(/([A-Za-z\d₀-₉)\]])([+-])(?=\s|$|\))/g, (_, a: string, c: string) => a + UP[c]);
}

/** An equation in one line of ordinary characters: "(a + b)/2", "x²", "t₁/₂". */
export function mathText(tex: string): string {
  let out = '';
  for (let i = 0; i < tex.length; ) {
    const c = tex[i];
    if (c === '\\') {
      const [command, after] = next(tex, i);
      const name = command.slice(1);
      i = after;
      if (/^[dt]?frac$/.test(name)) {
        const [a, x] = next(tex, i);
        const [b, y] = next(tex, x);
        out += `${wrap(mathText(a))}/${wrap(mathText(b))}`;
        i = y;
      } else if (name === 'sqrt') {
        const root = /^\s*\[([^\]]*)\]/.exec(tex.slice(i));
        const [a, x] = next(tex, i + (root?.[0].length ?? 0));
        out += `${root ? small(mathText(root[1]), UP, '') : ''}√${wrap(mathText(a))}`;
        i = x;
      } else if (name === 'ce') {
        const [a, x] = next(tex, i);
        out += chemText(a);
        i = x;
      } else if (/^(text|mathrm|mathbf|mathit|operatorname|textbf|textit|mathsf|boxed)$/.test(name)) {
        const [a, x] = next(tex, i);
        out += /^(text|textbf|textit)$/.test(name) ? a : mathText(a);
        i = x;
      } else if (/^(bar|hat|vec|dot|overline|underline|tilde)$/.test(name)) {
        const [a, x] = next(tex, i);
        out += mathText(a) + ({ bar: '\u0304', overline: '\u0304', hat: '\u0302', tilde: '\u0303', dot: '\u0307' }[name] ?? '');
        i = x;
      } else if (name === 'begin' || name === 'end') i = next(tex, i)[1];
      else if (name === '\\') out += '; ';
      else if (name in NAMES) out += NAMES[name];
      else if (/^[a-zA-Z]+$/.test(name)) out += name; // log, sin, max
      else out += /[,;:! ]/.test(name) ? ' ' : name;
    } else if (c === '^' || c === '_') {
      const [a, x] = next(tex, i + 1);
      const t = mathText(a);
      out += c === '^' && (t === '°' || t === '′') ? t : small(t, c === '^' ? UP : DOWN, c);
      i = x;
    } else {
      out += c === '{' || c === '}' ? '' : c === '&' ? ' ' : c === '-' ? '−' : c;
      i += 1;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** AI writes TeX inside JSON; a backslash it forgot to double has become a control character. */
export const repairTex = (s: string): string => s.replace(/\f(?=[a-z])/g, '\\f').replace(/[\b](?=[a-z])/g, '\\b').replace(/\t(?=(?:imes|ext|heta|au|an|o)\b)/g, '\\t').replace(/\r(?=(?:ight|ho|m)[a-z]*\b)/g, '\\r');
