import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ value: null as unknown, online: true }));
vi.mock('../src/lib/api', async (original) => {
  const real = await original<typeof import('../src/lib/api')>();
  return { ...real, getSession: () => session.value, isOnline: () => session.online, status: vi.fn(), api: { ...real.api, solve: vi.fn(), notes: vi.fn() } };
});

import { api, ApiError, FAST_MODEL, modelFor, status, STRONG_MODEL } from '../src/lib/api';
import { ai, isConnectionLoss, NeedsSignIn, setLibrary } from '../src/lib/ai/router';
import { normalizeWorkspace } from '../src/lib/workspace';

const solve = vi.mocked(api.solve);
const library = normalizeWorkspace({ references: [{ id: 'r1', name: 'Kinetics.pdf', text: '[Page 4]\nClearance is the volume of plasma cleared of drug per unit time.' }] }).references;
const question = { mode: 'solve' as const, text: 'What is clearance?', history: [], images: [], documents: [] };
const providers = (...ids: string[]) => vi.mocked(status).mockResolvedValue({ providers: ids.map((id) => ({ id, label: id, model: 'm' })) } as Awaited<ReturnType<typeof status>>);

beforeEach(() => {
  session.value = { token: 't' };
  session.online = true;
  setLibrary(() => library);
  solve.mockReset();
  vi.mocked(status).mockReset();
  providers('gemini', 'openai');
});

describe('Gemini only', () => {
  it('uses the stronger model only for solving and exams', () => {
    expect(modelFor('/curriculum/outline', {})).toBe(FAST_MODEL);
    expect(modelFor('/notes', {})).toBe(FAST_MODEL);
    expect(modelFor('/solve', { mode: 'solve' })).toBe(STRONG_MODEL);
    expect(modelFor('/solve', { mode: 'tutor' })).toBe(FAST_MODEL);
    expect(modelFor('/assessment', {})).toBe(STRONG_MODEL);
  });

  it('sends nothing to a server that would answer with another AI', async () => {
    providers('openai');
    await expect(ai.solve(question)).rejects.toThrow(/only uses Gemini/);
    expect(solve).not.toHaveBeenCalled();
    // The key was added: works at once, and is not asked again afterwards.
    providers('gemini');
    solve.mockResolvedValue({ answer: 'A', model: 'Gemini' });
    expect((await ai.solve(question)).answer).toBe('A');
    await ai.solve(question);
    expect(status).toHaveBeenCalledTimes(2);
  });

  it('turns every older provider choice into Gemini', () => {
    for (const provider of ['auto', 'openai', undefined]) expect(normalizeWorkspace({ settings: { provider } }).settings.provider).toBe('gemini');
  });
});

describe('without a connection', () => {
  it('shows library passages, not as an AI answer', async () => {
    session.online = false;
    const res = await ai.solve(question);
    expect(res.answer).toMatch(/^\*\*Not an AI answer\.\*\*/);
    expect(res.answer).toContain('**S1: Kinetics.pdf, Page 4**');
    expect(res.sources).toEqual([{ title: 'S1: Kinetics.pdf', url: '#/library/r1' }]);
    await expect(ai.solve({ ...question, text: 'zzz' })).rejects.toThrow(/offline/);
  });

  it('does not hide refusals and timeouts behind library passages', async () => {
    solve.mockRejectedValueOnce(new ApiError('Busy', 429));
    await expect(ai.solve(question)).rejects.toThrow('Busy');
    solve.mockRejectedValueOnce(new ApiError('slow', 0, undefined, 'timeout'));
    await expect(ai.solve(question)).rejects.toThrow('slow');
  });

  it('asks to sign in first', async () => {
    session.value = null;
    await expect(ai.solve(question)).rejects.toBeInstanceOf(NeedsSignIn);
  });
});

describe('server answers', () => {
  it('are refused when they do not have the expected shape', async () => {
    solve.mockResolvedValueOnce({ answer: 5 as unknown as string, model: 'x' });
    await expect(ai.solve(question)).rejects.toThrow(/answer: /);
  });
  it('keep library ids on the device', async () => {
    const notes = vi.mocked(api.notes).mockResolvedValueOnce({ markdown: '# T', model: 'g' });
    await ai.notes({ programme: '', unit: { code: '', title: 'U', year: 1 }, topic: { title: 'T', hours: 1, objectives: [], subtopics: [] }, hour_start: 1, detail: 'brief', sources: [{ id: 'S1', title: 'K', text: 'x', refId: 'r1' }] });
    expect(notes.mock.calls[0][0].sources).toEqual([{ id: 'S1', title: 'K', text: 'x' }]);
  });
});

it('only a lost connection counts as one', () => {
  expect(isConnectionLoss(new ApiError('x', 0, undefined, 'offline'))).toBe(true);
  expect(isConnectionLoss(new ApiError('x', 0, undefined, 'cancelled'))).toBe(false);
  expect(isConnectionLoss(new ApiError('x', 0, undefined, 'timeout'))).toBe(false);
  expect(isConnectionLoss(new Error('x'))).toBe(false);
});
