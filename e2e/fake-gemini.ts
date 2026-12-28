import type { Page, Route } from '@playwright/test';

// A stand-in for Google Gemini in end-to-end tests: recognises each task by its
// prompt and answers the way Gemini does. Document reading, OCR, grading,
// storage and exports all run for real in the browser.

type Task = 'outline' | 'unit' | 'suggest' | 'match' | 'notes' | 'slides' | 'revise' | 'examFormat' | 'assessment' | 'questions' | 'transcribe' | 'solve' | 'command' | 'revisePaper' | 'update' | 'advances' | 'books' | 'plans' | 'moreBooks' | 'readPage';
export interface FakeGemini {
  calls: { task: Task; model: string; key: string; prompt: string; web: boolean }[];
  /** Models that answer "used up for today". */
  usedUp: string[];
  /** Models that never reply. */
  silent: string[];
  /** What the assistant decides to do for a request. */
  actions?: object[];
  /** The curriculum describes the units but lists no topics. */
  noTopics?: boolean;
}

const OUTLINE = {
  programme: { title: 'Certificate in Pharmacy', institution: 'Allied Health Examinations Board', award_level: 'Certificate', duration_years: 2, total_hours: 145, overview: 'Two-year programme for pharmacy assistants.', entry_requirements: '', assessment_policy: 'CA 40%, exam 60%' },
  classes: [],
  units: [
    { code: 'CP 111', title: 'Pharmaceutics I', year: 1, semester: 1, credit_units: 3, lecture_hours: 45, tutorial_hours: 0, practical_hours: 0, clinical_hours: 0, total_hours: 45, start_marker: 'CP 111 Pharmaceutics I' },
    { code: 'CP 112', title: 'Pharmacology I', year: 1, semester: 1, credit_units: 4, lecture_hours: 60, tutorial_hours: 0, practical_hours: 0, clinical_hours: 0, total_hours: 60, start_marker: 'CP 112 Pharmacology I' },
    { code: 'CP 211', title: 'Dispensing Practice', year: 2, semester: 1, credit_units: 3, lecture_hours: 40, tutorial_hours: 0, practical_hours: 0, clinical_hours: 0, total_hours: 40, start_marker: 'CP 211 Dispensing Practice' },
  ],
};

function unitDetail(title: string) {
  const topics: Record<string, [string, number][]> = {
    'Pharmaceutics I': [['Introduction to pharmaceutics', 6], ['Solutions and suspensions', 15], ['Tablets and capsules', 24]],
    'Pharmacology I': [['Principles of pharmacology', 10], ['Pharmacokinetics', 25], ['Pharmacodynamics', 25]],
    'Dispensing Practice': [['The prescription', 10], ['Labelling and counselling', 30]],
  };
  return {
    overview: `This unit introduces ${title.toLowerCase()}.`,
    aims: [],
    learning_outcomes: ['Apply the principles safely in practice'],
    topics: (topics[title] ?? [['General', 4]]).map(([t, h]) => ({ title: t, hours: h, objectives: [`Explain ${t.toLowerCase()}`], subtopics: [], practicals: '' })),
    teaching_methods: ['Lecture'],
    assessment: 'CAT and exam',
    references: [],
    hours_estimated: false,
  };
}

const q = (type: string, prompt: string, marks: number, extra: Record<string, unknown> = {}) => ({
  type,
  prompt,
  options: [],
  answer_index: null,
  answer: 'Model answer',
  solution: 'Worked solution.',
  marking_points: [{ point: 'Key point', marks }],
  marks,
  topic: 'Pharmacokinetics',
  difficulty: 'moderate',
  outcome: '',
  ...extra,
});

const TASKS: [RegExp, Task][] = [
  [/^Write a lesson plan for each of these lessons/m, 'plans'],
  [/more textbooks that lecturers of this unit use/, 'moreBooks'],
  [/^Analyse this curriculum/, 'outline'],
  [/extract this unit's full outline/, 'unit'],
  [/Suggest its outline: topics in teaching order/, 'suggest'],
  [/Which of these units would a lecturer use/, 'match'],
  [/in Markdown for this topic, organised by contact hours/, 'notes'],
  [/^Turn these lecture notes into a presentation/, 'slides'],
  [/^Instruction: /, 'revise'],
  [/^This is a reference examination paper/, 'examFormat'],
  [/^Required sections:/m, 'assessment'],
  [/question-bank questions of these types/, 'questions'],
  [/^Transcribe this voice note/, 'transcribe'],
  [/^ACTIONS YOU CAN USE/, 'command'],
  [/Change the assessment paper below as instructed/, 'revisePaper'],
  [/^Bring the lecture notes/m, 'update'],
  [/Search the web for advances/, 'advances'],
  [/^These are the books a curriculum recommends/, 'books'],
  [/^Copy every word on this page/, 'readPage'],
];

function reply(task: Task, prompt: string): unknown {
  const find = (re: RegExp) => re.exec(prompt)?.[1] ?? '';
  switch (task) {
    case 'outline':
      return OUTLINE;
    case 'match':
      return { units: [Number(find(/^(\d+)\. .*Pharmacology I/m))] };
    case 'suggest':
    case 'unit':
      return unitDetail(find(/^Course unit: \S+ \S+ (.+)$/m));
    case 'notes':
      return `# ${find(/^Topic: (.+)$/m)}\n\n## Learning objectives\n- ${find(/^Learning objectives:\n- (.+)$/m) || 'Objective'}\n\n## Contact hour ${find(/\(unit hours (\d+)/)}: Introduction\nKey ideas explained clearly. [Source: S1]\n\n| Term | Meaning |\n|---|---|\n| ADME | Absorption, distribution, metabolism, excretion |\n\n## Summary of key points\n- Point one`;
    case 'slides':
      return '# Deck\n\n## Slide one\n- Bullet\nNotes: speak';
    case 'revise':
      return `${prompt.slice(prompt.indexOf('\n\n') + 2)}\n\n## Added by AI\n- Extra example`;
    case 'examFormat':
      return { name: 'CP 112 past paper format', duration: '3 hours', instructions: 'Answer all questions in A and B, any two in C.', style_notes: 'Formal wording', sections: [{ title: 'Section A', type: 'mcq', count: 2, marks_each: 1, choose: 0, instructions: '' }, { title: 'Section C', type: 'essay', count: 3, marks_each: 20, choose: 2, instructions: '' }] };
    case 'assessment': {
      const sections = [...prompt.matchAll(/^- (.+): (\d+) (\w+) question\(s\), ([\d.]+) mark\(s\) each(?:, candidates answer any (\d+))?/gm)].map(([, title, count, type, marks, choose]) => ({
        title,
        type,
        instructions: '',
        choose: Number(choose ?? 0),
        questions: Array.from({ length: Number(count) }, (_, i) =>
          type === 'mcq'
            ? q('mcq', `MCQ ${i + 1}: Which describes bioavailability?`, Number(marks), { options: ['Rate of excretion', 'Fraction reaching circulation', 'Half-life', 'Potency'], answer_index: 1 })
            : q(type, `${title} question ${i + 1}: Explain first-pass metabolism.`, Number(marks)),
        ),
      }));
      return { title: 'Paper', instructions: 'Answer all questions.', duration: '3 hours', sections };
    }
    case 'plans':
      // The minutes do not add up, as with the real one now and then.
      return {
        lessons: [...prompt.matchAll(/^Lesson (\d+) \((\d+) minutes\): (.+?)(?:, lesson .*)?$/gm)].map(([, n, , topic]) => ({
          lesson: Number(n),
          objectives: [`Explain ${topic.toLowerCase()}`],
          methods: ['Group discussion'],
          documents: [1, 99],
          equipment: ['Whiteboard'],
          stages: [
            { title: 'Introduction', minutes: 10, tutor: 'Ask what learners know', learners: 'Answer' },
            { title: 'Case study', minutes: 30, tutor: 'Hand out the case', learners: 'Solve the case in groups' },
            { title: 'Conclusion', minutes: 7, tutor: 'Sum up', learners: 'Write a summary' },
          ],
          assessment: 'Oral questions',
          homework: 'Read the notes',
        })),
      };
    case 'moreBooks':
      return { books: [{ entry: 1, title: 'Pharmacology for Nurses', authors: ['Barbour-Taylor'], year: 2023, topics: 'Pharmacokinetics' }, { entry: 2, title: 'A Book That Does Not Exist', authors: ['Nobody'], year: 2001, topics: '' }] };
    case 'questions':
      return { questions: Array.from({ length: Number(find(/^Write (\d+)/m)) }, (_, i) => q('short', `Bank question ${i + 1} on ${find(/^Topic: (.+)$/m)}`, 5)) };
    case 'transcribe':
      return 'What is pharmacodynamics?';
    case 'command':
      return { actions: [], reply: '' };
    case 'revisePaper': {
      const paper = JSON.parse(prompt.slice(prompt.indexOf('PAPER:') + 6)) as { sections: { questions: { prompt: string }[] }[] };
      return { ...paper, sections: paper.sections.map((s) => ({ ...s, questions: s.questions.map((x) => ({ ...x, prompt: `Harder: ${x.prompt}` })) })) };
    }
    case 'update': {
      const notes = prompt.slice(prompt.indexOf('NOTES:\n') + 7).split(/\n\n(?:FOUND ONLINE:|SOURCES|REFERENCE)/)[0];
      return `CHANGES: Added what is new.\n\n${notes}\n\n## Recent advances\n- New dose advice, 2026.`;
    }
    case 'advances':
      return 'NOTHING';
    case 'books':
      return { books: [{ entry: 1, title: 'Pharmaceutics', authors: ['Aulton'], year: 2018 }] };
    case 'readPage':
      return 'Handwritten: give 250 mg twice a day';
    case 'solve':
      return '**Final answer:** 116.7 mg per dose.';
  }
}

export async function installFakeGemini(page: Page): Promise<FakeGemini> {
  const state: FakeGemini = { calls: [], usedUp: [], silent: [] };
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body), headers: { 'Access-Control-Allow-Origin': '*' } });
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const req = route.request();
    const key = req.headers()['x-goog-api-key'];
    if (key === 'wrong') return json(route, { error: { message: 'API key not valid.', details: [{ reason: 'API_KEY_INVALID' }] } }, 400);
    if (req.method() === 'GET') return json(route, { models: [] });
    const model = /models\/([^:]+):/.exec(req.url())![1];
    if (state.usedUp.includes(model)) return json(route, { error: { message: 'Quota exceeded', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } }, 429);
    const body = req.postDataJSON() as { contents: { parts: { text?: string }[] }[]; tools?: unknown };
    const prompt = body.contents.at(-1)!.parts[0].text ?? '';
    const task = TASKS.find(([re]) => re.test(prompt))?.[1] ?? 'solve';
    state.calls.push({ task, model, key, prompt, web: !!body.tools });
    if (state.silent.includes(model)) return;
    let answer = reply(task, prompt);
    if (task === 'command' && state.actions) answer = { actions: state.actions, reply: 'Here is my plan.' };
    if (task === 'unit' && state.noTopics) answer = { ...(answer as object), topics: [] };
    const said = {
      candidates: [
        {
          finishReason: 'STOP',
          content: { parts: [{ text: typeof answer === 'string' ? answer : JSON.stringify(answer) }] },
          ...(body.tools ? { groundingMetadata: { groundingChunks: [{ web: { uri: 'https://example.org/pk', title: 'Pharmacokinetics review' } }] } } : {}),
        },
      ],
    };
    if (!req.url().includes(':streamGenerateContent')) return json(route, said);
    // In two pieces, as Gemini streams it.
    const [candidate] = said.candidates;
    const text = candidate.content.parts[0].text;
    const pieces = [text.slice(0, 9), text.slice(9)].map((part, i) => ({ candidates: [{ content: { parts: [{ text: part }] }, ...(i ? { finishReason: 'STOP' } : {}) }] }));
    return route.fulfill({ status: 200, contentType: 'text/event-stream', body: pieces.map((p) => `data: ${JSON.stringify(p)}\r\n\r\n`).join(''), headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  return state;
}
