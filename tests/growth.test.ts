import { describe, expect, it, vi } from 'vitest';
import { blueprint, skillOf } from '../src/lib/blueprint';
import { departmentOf } from '../src/lib/department';
import { handoutHtml, handoutOf, toHtml } from '../src/lib/handout';
import { emptyWorkspace, normalizeWorkspace } from '../src/lib/workspace';
import { handle } from '../supabase/functions/gemini/index';

const q = (id: string, topic: string, marks: number, prompt: string, more: object = {}) => ({ id, topic, marks, prompt, type: 'short', ...more });
const ws = normalizeWorkspace({
  ...emptyWorkspace(),
  programmes: [{ id: 'p', title: 'Diploma' }],
  classes: [{ id: 'c', programmeId: 'p', name: 'Year 1 class', year: 1 }],
  units: [{ id: 'u', programmeId: 'p', code: 'PHA 101', title: 'Pharmaceutics', year: 1, semester: 1, topics: [{ id: 't1', title: 'Suspensions', hours: 2 }, { id: 't2', title: 'Tablets', hours: 6 }, { id: 't3', title: 'Creams', hours: 2 }] }],
  lessons: [{ id: 'l', unitId: 'u', day: 1, start: '08:00', end: '10:00', from: '2026-08-03', until: '2026-08-31' }],
  notes: [
    { id: 'n2', unitId: 'u', topicId: 't2', title: 'Tablets', markdown: 'Compress. [Source: S1]', status: 'final' },
    { id: 'n1', unitId: 'u', topicId: 't1', title: 'Suspensions <b>', markdown: '# Use\nShake **well** <script>alert(1)</script>\n\n[bad](http://x.org) [good](https://x.org/"onclick=)', status: 'final' },
    { id: 'n3', unitId: 'u', topicId: 't3', title: 'Creams', markdown: 'Not ready', status: 'draft' },
    { id: 'n4', unitId: 'u', topicId: 't3', title: 'About a student', markdown: 'Amina Nakato did well', status: 'final' },
  ],
  bank: [
    { ...q('b1', 'Tablets', 2, 'Name one binder.', { answer: 'Starch' }), unitId: 'u', topicId: 't2', status: 'final', source: 'ai' },
    { ...q('b2', 'Tablets', 1, 'Pick one', { type: 'mcq', options: ['x', 'y'], answerIndex: 1 }), unitId: 'u', topicId: 't1', status: 'final', source: 'manual' },
    { ...q('b3', 'Tablets', 2, 'Unchecked'), unitId: 'u', status: 'draft', source: 'ai' },
    { ...q('b4', 'Tablets', 2, 'define  a tablet.'), unitId: 'u', status: 'final', source: 'ai' },
    { ...q('b5', 'Tablets', 2, 'Was in a paper'), unitId: 'u', status: 'final', source: 'ai', usedAt: '2026-01-01T00:00:00Z' },
  ],
  papers: [
    {
      id: 'x', unitId: 'u', kind: 'exam', title: 'Final', status: 'draft', topicIds: ['t1', 't2', 't3'],
      sections: [{ id: 's', title: 'A', type: 'short', choose: 1, questions: [q('q1', 'tablets', 0.1, 'Define a tablet.'), q('q2', 'Tablets', 0.2, 'Calculate the dose.'), q('q3', 'Ethics', 1, 'Consent')] }],
    },
  ],
  students: [{ id: 's1', classId: 'c', firstName: 'Amina', lastName: 'Nakato', regNo: 'DIP/1' }, { id: 's2', classId: 'c', firstName: 'Brian', lastName: 'Okello', regNo: 'DIP/2' }],
});
const [unit] = ws.units;

describe('exam blueprint', () => {
  it('judges what a question asks from its wording', () => {
    const skill = (prompt: string, type = 'short') => skillOf({ prompt, type: type as never });
    expect(skill('Define absorption')).toBe('recall');
    expect(skill('(a) State two uses.\n(b) Explain how it works.')).toBe('explain');
    expect(skill('**1.** List three drugs and calculate the dose of each.')).toBe('apply');
    expect(skill('How many tablets are in a strip?')).toBe('recall');
    expect(skill('How does aspirin work?')).toBe('explain');
    expect(skill('A 5-year-old child has a fever.')).toBe('apply');
    expect(skill('Preparation of creams')).toBeNull();
    expect(skill('Aspirin is an NSAID.', 'true_false')).toBe('recall');
    expect(skill('')).toBeNull();
  });
  it('adds marks exactly, by topic, and shows what is not examined', () => {
    const rows = blueprint(ws.papers[0], unit);
    expect(rows.map((r) => [r.topic, r.total, r.questions, r.hours])).toEqual([['Suspensions', 0, [], 2], ['Tablets', 0.3, [1, 2], 6], ['Creams', 0, [], 2], ['Ethics', 1, [3], null]]);
    expect(rows[1]).toMatchObject({ marks: { recall: 0.1, explain: 0, apply: 0.2, unclear: 0 }, share: 23, hoursShare: 60 });
    expect(blueprint({ sections: [], topicIds: [] }, { topics: [] })).toEqual([]);
  });
});

describe('department overview', () => {
  it('counts taught topics only after their last lesson, and results by class', () => {
    const at = (day: string) => departmentOf(ws, day).terms[0].units[0];
    expect(at('2026-08-03')).toMatchObject({ topics: 3, notes: 3, taught: 0 });
    expect(at('2026-08-04').taught).toBe(1);
    expect(at('2026-08-24').taught).toBe(1);
    expect(at('2026-12-01').taught).toBe(3);
    expect(departmentOf({ ...ws, lessons: [] }).terms[0].units[0].taught).toBeNull();
    expect(departmentOf(ws).results).toEqual([]);
    expect(departmentOf(ws).waiting.map((p) => p.title)).toEqual(['Final']);
    const parts = ws.settings.components.map((c) => ({ id: `m${c.id}`, studentId: 's1', unitId: 'u', componentId: c.id, score: c.maxScore / 2 }));
    const marked = departmentOf(normalizeWorkspace({ ...ws, marks: parts }));
    expect(marked.results[0]).toMatchObject({ students: 2, marked: 1, state: 'open', stats: { mean: 50 } });
    expect(departmentOf(emptyWorkspace())).toEqual({ terms: [], waiting: [], results: [] });
  });
});

describe('the page for students', () => {
  it('holds only what was approved, no exam questions, and nothing about a student', () => {
    const got = handoutOf(ws, unit);
    expect(got.notes.map((n) => n.id)).toEqual(['n1', 'n2']);
    expect(got.questions.map((b) => b.id)).toEqual(['b2', 'b1']);
    expect(got.inPapers).toBe(2);
  });
  it('runs nothing and loads nothing, whatever a note says', () => {
    const { notes, questions } = handoutOf(ws, unit);
    const html = handoutHtml(unit, { institution: 'A & B', tutor: '' }, notes, questions, true);
    const page = new DOMParser().parseFromString(html, 'text/html');
    expect(page.querySelectorAll('script, img, iframe, link, [onclick]')).toHaveLength(0);
    expect(page.querySelector('meta[http-equiv]')!.getAttribute('content')).toBe("default-src 'none'; img-src data:; style-src 'unsafe-inline'");
    expect([...page.querySelectorAll('article a')].map((a) => a.textContent)).toEqual(['good']);
    expect(page.querySelector('article h2')!.textContent).toBe('Suspensions <b>');
    expect(page.body.textContent).toContain('<script>alert(1)</script>');
    expect(html).not.toContain('[Source');
    expect([...page.querySelectorAll('details')].map((d) => d.textContent)).toEqual(['Show the answerB. y', 'Show the answerStarch']);
    expect(handoutHtml(unit, { institution: '', tutor: '' }, notes, questions, false)).not.toContain('Starch');
    expect(toHtml('| a | b |\n|---|---|\n| 1 | <i> |')).toContain('<td>&lt;i&gt;</td>');
  });
});

describe('AI requests through the cloud project', () => {
  const env = (more: Record<string, string> = {}) => (name: string) => ({ SUPABASE_URL: 'https://p.co', GEMINI_API_KEY: 'g-key', SUPABASE_SECRET_KEYS: '{"default":"sb_secret_x"}', AI_DAILY_LIMIT: '3', ...more })[name];
  const post = (path = 'gemini-3.5-flash:generateContent', headers: Record<string, string> = { authorization: 'Bearer token', apikey: 'pub' }) => new Request(`https://p.co/functions/v1/gemini/${path}`, { method: 'POST', headers, body: '{"contents":[]}' });
  const project = (count: number, person: object | null = { id: 'me' }) =>
    vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.endsWith('/auth/v1/user')) return person ? Response.json(person) : new Response('', { status: 401 });
      if (url.endsWith('/count_ai_request')) return Response.json(count);
      return Response.json({ candidates: [] });
    });
  const run = async (req: Request, call: ReturnType<typeof project>, e = env()) => {
    const res = await handle(req, e, call as never);
    return { res, reason: res.ok ? '' : (await res.json()).error?.status, asked: call.mock.calls.map((c) => String(c[0])) };
  };
  it('answers a signed-in person, and never shows a key', async () => {
    const call = project(3);
    const { res, asked } = await run(post('gemini-3.5-flash:streamGenerateContent?alt=sse'), call);
    expect(res.status).toBe(200);
    expect(asked.at(-1)).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:streamGenerateContent?alt=sse');
    expect(call.mock.calls.at(-1)![1]!.headers).toMatchObject({ 'x-goog-api-key': 'g-key' });
    expect(call.mock.calls[1][1]!.headers).toEqual({ apikey: 'sb_secret_x', 'content-type': 'application/json' });
    expect(JSON.stringify([...res.headers]) + (await res.text())).not.toMatch(/g-key|sb_secret/);
  });
  it('refuses strangers, too many requests and anything but Gemini answers', async () => {
    expect(await run(post(undefined, {}), project(1))).toMatchObject({ reason: 'SIGN_IN', asked: [] });
    expect((await run(post(), project(1, null))).reason).toBe('SIGN_IN');
    expect((await run(post(), project(1, {}))).reason).toBe('SIGN_IN');
    const over = await run(post(), project(4));
    expect([over.res.status, over.reason, over.asked.length]).toEqual([429, 'CLOUD_DAILY_LIMIT', 2]);
    for (const path of ['gemini-3.5-flash:countTokens', '../files:generateContent', 'gemini-x/../../y:generateContent', 'other:generateContent']) expect((await run(post(path), project(1))).reason).toBe('NOT_FOUND');
    expect((await run(post(), project(1), env({ GEMINI_API_KEY: '' }))).reason).toBe('NOT_SET_UP');
    expect((await handle(new Request('https://p.co/x', { method: 'OPTIONS' }), env())).status).toBe(204);
  });
  it('is used by the app only for people who are signed in and have no key of their own', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_SUPABASE_URL', 'https://p.co');
    vi.stubEnv('VITE_SUPABASE_KEY', 'sb_publishable_x');
    vi.stubEnv('VITE_AI_BY_CLOUD', '1');
    vi.stubEnv('VITE_GEMINI_API_KEY', '');
    const seen: [string, Record<string, string>][] = [];
    let answer: () => Response = () => Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Hello' }] } }] });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      seen.push([url, init.headers as Record<string, string>]);
      return url.includes('/auth/') ? Response.json({ access_token: 'tok', refresh_token: 'r', expires_in: 3600, user: { id: 'me', email: 'x@example.org' } }) : answer();
    });
    const key = await import('../src/lib/ai/key');
    const { askGemini } = await import('../src/lib/ai/gemini');
    const cloud = await import('../src/lib/cloud');
    const ask = () => askGemini({ models: ['gemini-3.5-flash'], text: 'Hi', web: true, mustSearch: true } as never);
    expect([key.aiKey(), key.keySource(), key.driveKey()]).toEqual(['', 'none', '']);
    await cloud.signIn('x@example.org', 'long enough');
    expect([key.keySource(), key.driveKey()]).toEqual(['built-in', '']);
    expect((await ask()).text).toBe('Hello');
    expect(seen.at(-1)).toEqual(['https://p.co/functions/v1/gemini/gemini-3.5-flash:generateContent', expect.objectContaining({ Authorization: 'Bearer tok', apikey: 'sb_publishable_x' })]);
    answer = () => Response.json({ error: { status: 'NOT_SET_UP' } }, { status: 500 });
    await expect(ask()).rejects.toThrow(/not set up completely/);
    answer = () => Response.json({ error: { status: 'SIGN_IN' } }, { status: 401 });
    await expect(ask()).rejects.toThrow(/Sign in to the cloud again/);
    await key.setOwnKey('mine');
    answer = () => Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Own' }] } }] });
    expect((await ask()).text).toBe('Own');
    expect(seen.at(-1)![0]).toContain('generativelanguage.googleapis.com');
    expect(seen.at(-1)![1]).toMatchObject({ 'x-goog-api-key': 'mine' });
    expect(seen.at(-1)![1]).not.toHaveProperty('Authorization');
    await key.setOwnKey('');
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
});
