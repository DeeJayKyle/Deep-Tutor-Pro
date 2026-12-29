// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !/prompts\.ts$/.test(f));
/** The source without comments and import lines. */
const code = (f: string) =>
  readFileSync(`src/${f}`, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^import .*$/gm, '')
    .replace(/(^|\s)\/\/ .*$/gm, '$1');

it('the interface does not speak of AI, copilots or models, except where it says who gets the text', () => {
  const found: string[] = [];
  for (const f of files) {
    for (const line of code(f).split('\n')) {
      if (/\bAI\b|\bGemini\b|[Cc]opilot|Deep (?:Solve|Research)|Sparkles|Wand2|BrainCircuit/.test(line.replace(/Google AI Studio|Google Gemini · /g, ''))) found.push(`${f.replaceAll('\\', '/')}: ${line.trim().slice(0, 120)}`);
    }
  }
  expect(found.filter((x) => !/Where your text goes/.test(x))).toEqual([]);
});

it('Settings says plainly which service answers, and that it can be wrong', () => {
  expect(readFileSync('src/views/Settings.tsx', 'utf8')).toMatch(/the assistant is Google’s Gemini, an AI service\..*its answers can be wrong/);
});
