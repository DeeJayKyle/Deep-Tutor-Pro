import { useEffect, useRef, useState } from 'react';
import { Calculator, Camera, Copy, FileText, ImagePlus, Loader2, Mic, Paperclip, Send, Square, X } from 'lucide-react';
import type { Chat, ChatMessage } from '../lib/model';
import type { SourceText } from '../lib/ai/types';
import { SOLVE_TEXT } from '../lib/ai/prompts';
import { ai, isConnectionLoss, requireAi } from '../lib/ai/router';
import { ACCEPT, imageToDataUrl, isImage } from '../lib/extract';
import { extractTextFromMedia } from '../lib/ocr';
import { startRecording, toWavBase64, type Recorder } from '../lib/audio';
import { namesStudents } from '../lib/private';
import { now, uid, unitLabel } from '../lib/workspace';
import { navigate, useRoute } from '../state/router';
import { PHOTOS_READY, takePhotos } from '../state/photos';
import { update, upsert, useWorkspace } from '../state/store';
import { programmeTitle } from '../state/helpers';
import { Markdown } from '../ui/Markdown';
import { AiTabs } from '../ui/AiTabs';
import { ChatHistory, ChatList } from '../ui/ChatList';
import { DoseCheck } from '../ui/DoseCheck';
import { Button, FileButton, Select, Textarea, cx, useUi } from '../ui/kit';
import { UnitOptions } from '../ui/ScopeFilter';

type Mode = 'solve' | 'tutor' | 'mark';
const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: 'solve', label: 'Solve', hint: 'Step-by-step solutions to questions, problems, tasks and assignments' },
  { id: 'tutor', label: 'Explain', hint: 'Explain a concept clearly, with examples' },
  { id: 'mark', label: 'Mark a script', hint: 'Mark a student’s answer against the question / marking scheme' },
];

interface Pending {
  images: { name: string; dataUrl: string; /** Kept with the conversation. */ small?: string }[];
  documents: (SourceText & { name: string })[];
  voice: string[];
}

const EMPTY: Pending = { images: [], documents: [], voice: [] };
const MAX_IMAGES = 6;
/** What was last attached to a conversation: follow-up questions are about it too. */
function attachedTo(chat: Chat | undefined): Pending {
  const last = chat?.messages.filter((m) => m.role === 'user' && m.attachments.some((a) => a.text || a.image)).pop();
  if (!last) return EMPTY;
  return {
    images: last.attachments.flatMap((a) => (a.image ? [{ name: a.name, dataUrl: a.image }] : [])),
    documents: last.attachments.flatMap((a, i) => (a.text ? [{ id: `${last.id}-${i}`, name: a.name, title: a.name, text: a.text }] : [])),
    voice: [],
  };
}

export default function SolveView() {
  const ws = useWorkspace();
  const route = useRoute();
  const { toast, confirm } = useUi();
  const chats = ws.chats.filter((c) => c.kind === 'solve');
  const chatId = route.parts[1];
  const chat = chats.find((c) => c.id === chatId);
  const [mode, setMode] = useState<Mode>((route.query.get('mode') as Mode) || 'solve');
  const [unitId, setUnitId] = useState(route.query.get('unit') ?? chat?.unitId ?? '');
  const [text, setText] = useState('');
  const [pending, setPending] = useState<Pending>(EMPTY);
  const [busy, setBusy] = useState<string | null>(null);
  const [recorder, setRecorder] = useState<Recorder | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [leftOut, setLeftOut] = useState<string>();
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const unit = ws.units.find((u) => u.id === unitId);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chat?.messages.length, busy]);
  useEffect(() => {
    if (!recorder) return;
    setSeconds(0);
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [recorder]);

  const addFiles = async (files: File[]) => {
    setBusy('reading');
    let room = MAX_IMAGES - pending.images.length;
    try {
      for (const f of files) {
        if (isImage(f)) {
          const dataUrl = await imageToDataUrl(f);
          const small = await imageToDataUrl(f, 1000, 0.6);
          room -= 1;
          if (room < 0) continue;
          setPending((p) => ({ ...p, images: [...p.images, { name: f.name || 'photo.jpg', dataUrl, small }].slice(0, MAX_IMAGES) }));
        } else {
          const ex = await extractTextFromMedia(f);
          if (!ex.text.trim()) throw new Error(`No text could be read from ${f.name}.`);
          setPending((p) => ({ ...p, documents: [...p.documents, { id: uid('d'), name: f.name, title: f.name, text: ex.text.slice(0, SOLVE_TEXT) }] }));
          if (ex.text.length > SOLVE_TEXT) toast(`${f.name} is long: only the first ${Math.round((SOLVE_TEXT / ex.text.length) * 100)}% is used. Attach the part you need if it comes later.`, 'info');
        }
      }
      if (room < 0) toast(`${MAX_IMAGES} images fit in one question. ${-room} ${room === -1 ? 'was' : 'were'} left out.`, 'info');
    } catch (err) {
      toast((err as Error).message, 'bad');
    } finally {
      setBusy(null);
    }
  };

  // Photos taken with the camera button of another screen.
  const addPhotos = useRef(addFiles);
  addPhotos.current = addFiles;
  useEffect(() => {
    const take = () => {
      const photos = takePhotos();
      if (photos.length) void addPhotos.current(photos);
    };
    take();
    window.addEventListener(PHOTOS_READY, take);
    return () => window.removeEventListener(PHOTOS_READY, take);
  }, []);

  const toggleVoice = async () => {
    if (recorder) {
      const r = recorder;
      setRecorder(null);
      setBusy('transcribing');
      try {
        const blob = await r.stop();
        const { base64 } = await toWavBase64(blob);
        const res = await ai.transcribe(base64);
        if (!res.text.trim()) throw new Error('Nothing was heard in the recording.');
        setText((t) => (t ? `${t}\n${res.text}` : res.text));
        setPending((p) => ({ ...p, voice: [...p.voice, `Voice note (${seconds}s)`] }));
      } catch (err) {
        toast((err as Error).message, 'bad');
      } finally {
        setBusy(null);
      }
      return;
    }
    try {
      await requireAi();
      setRecorder(await startRecording());
    } catch (err) {
      toast((err as Error).message || 'Microphone access was refused.', 'bad');
    }
  };

  const send = async () => {
    const body = text.trim();
    if (!body && !pending.images.length && !pending.documents.length) return;
    if (pending.documents.some((d) => namesStudents(d.text, d.name)) || namesStudents(body)) {
      if (!(await confirm('Send students’ details to Google?', { ok: 'Send anyway', detail: 'Your question or an attached document seems to name a student or hold a class list. It is sent to Google to be answered. Take the names out if they are not needed.' }))) return;
    }
    try {
      await requireAi();
    } catch (err) {
      // Offline without a model, matching library passages are shown instead.
      if (!isConnectionLoss(err)) {
        toast((err as Error).message, 'bad');
        return;
      }
    }
    const t = now();
    const userMsg: ChatMessage = {
      id: uid('msg-'),
      role: 'user',
      content: body || (pending.images.length ? 'Solve the question(s) in the attached image(s).' : 'See the attached document.'),
      attachments: [...pending.images.map((i) => ({ kind: 'image' as const, name: i.name, image: i.small })), ...pending.documents.map((d) => ({ kind: 'document' as const, name: d.name, text: d.text })), ...pending.voice.map((v) => ({ kind: 'voice' as const, name: v }))],
      createdAt: t,
    };
    let current: Chat = chat ?? { id: uid('ch-'), kind: 'solve', title: (body || pending.images[0]?.name || pending.documents[0]?.name || 'New question').slice(0, 80), unitId: unitId || undefined, messages: [], createdAt: t, updatedAt: t };
    const history = current.messages.filter((m) => !m.error).map((m) => ({ role: m.role, content: m.content }));
    current = { ...current, messages: [...current.messages, userMsg], updatedAt: t };
    upsert('chats', current);
    if (!chat) navigate(`/solve/${current.id}`, undefined, true);
    // A follow-up is about the same photos and documents, unless new ones came.
    const again = pending.images.length || pending.documents.length || leftOut === chatId ? EMPTY : attachedTo(chat);
    const sent = pending;
    if (sent.images.length || sent.documents.length) setLeftOut(undefined);
    setText('');
    setPending(EMPTY);
    setBusy('answering');
    abort.current = new AbortController();
    const context = unit ? `${programmeTitle(ws, unit)} — ${unitLabel(unit)} (Year ${unit.year})` : '';
    let reply: ChatMessage;
    try {
      const res = await ai.solve({ mode, text: body, history, images: [...sent.images, ...again.images].map((i) => i.dataUrl), documents: [...sent.documents, ...again.documents].map(({ id, title, text: tx }) => ({ id, title, text: tx })), context }, abort.current.signal);
      reply = { id: uid('msg-'), role: 'assistant', content: res.answer, attachments: [], model: res.model, ...(res.sources?.length ? { sources: res.sources } : {}), createdAt: now() };
    } catch (err) {
      reply = { id: uid('msg-'), role: 'assistant', content: (err as Error).message, attachments: [], error: true, createdAt: now() };
      // Keep the attachments so the tutor can resend.
      if (!abort.current.signal.aborted) setPending(sent);
    }
    const id = current.id;
    update((w) => ({ ...w, chats: w.chats.map((c) => (c.id === id ? { ...c, messages: [...c.messages, reply], updatedAt: now() } : c)) }));
    setBusy(null);
  };

  const saveAsNote = (m: ChatMessage) => {
    if (!unit) {
      toast('Choose a course unit (top of the chat) to save this as notes.', 'info');
      return;
    }
    const t = now();
    const note = { id: uid('n-'), unitId: unit.id, title: (chat?.title ?? 'Worked answer').slice(0, 100), markdown: m.content, hourStart: 1, hourEnd: 1, status: 'draft' as const, sourceIds: [], model: m.model ?? '', createdAt: t, updatedAt: t };
    upsert('notes', note);
    toast('Saved to lecture notes');
    navigate(`/notes/${note.id}`);
  };

  const list = { kind: 'solve' as const, activeId: chatId, hrefOf: (id: string) => `#/solve/${id}`, newLabel: 'New question', onNew: () => navigate('/solve', unitId ? { unit: unitId } : undefined) };
  const inUse = !pending.images.length && !pending.documents.length && leftOut !== chatId ? attachedTo(chat) : EMPTY;

  return (
    <div className="flex h-full min-h-0">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-panel md:flex">
        <div className="flex min-h-0 flex-1 p-3">
          <ChatList {...list} />
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        <div className="px-4 pt-2 [&>div]:mb-0">
          <AiTabs value="solve" />
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
          <Calculator className="h-5 w-5 text-accent" />
          <h1 className="font-semibold">Solve &amp; mark</h1>
          <div className="flex rounded-lg border border-line p-0.5">
            {MODES.map((m) => (
              <button key={m.id} title={m.hint} onClick={() => setMode(m.id)} aria-pressed={mode === m.id} className={cx('min-h-7 rounded-md px-2.5 py-1 text-xs', mode === m.id ? 'bg-accent-solid text-accent-ink' : 'text-muted hover:text-ink')}>
                {m.label}
              </button>
            ))}
          </div>
          <Select aria-label="Course unit context" className="ml-auto w-auto max-w-[45vw] py-1 text-xs" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
            <option value="">No course unit</option>
            <UnitOptions units={ws.units} />
          </Select>
          <ChatHistory {...list} className="md:hidden" />
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4">
          {!chat?.messages.length ? (
            <div className="mx-auto mt-8 max-w-xl text-center">
              <Calculator className="mx-auto mb-3 h-10 w-10 text-accent" />
              <h2 className="text-lg font-semibold">Ask a question, or show it</h2>
              <p className="mt-1 text-sm text-muted">Type a question, take a photo of an exam question or worksheet, attach a document or assignment, or record a voice note. You get the working step by step.</p>
              <div className="mt-4 grid gap-2 text-left text-sm sm:grid-cols-2">
                {['Calculate the dose of amoxicillin suspension (125 mg/5 mL) for a 14 kg child at 25 mg/kg/day in 3 divided doses', 'Explain first-pass metabolism with an example', 'Compare tablets and capsules as dosage forms in a table', 'Write a model answer: describe the management of an anaphylactic reaction'].map((s) => (
                  <button key={s} onClick={() => setText(s)} className="rounded-lg border border-line p-3 text-left text-muted hover:border-accent hover:text-ink">
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-4">
              {chat.messages.map((m, i) => (
                <div key={m.id} className={cx('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
                  <div className={cx('max-w-[92%] rounded-2xl px-4 py-3', m.role === 'user' ? 'bg-accent-solid text-accent-ink' : m.error ? 'border border-bad/40 bg-bad/10' : 'border border-line bg-panel')}>
                    {m.role === 'user' ? <div className="whitespace-pre-wrap text-sm">{m.content}</div> : <Markdown source={m.content} />}
                    {m.role === 'assistant' && !m.error && <DoseCheck question={chat.messages[i - 1]?.content ?? ''} answer={m.content} />}
                    {m.attachments.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {m.attachments.map((a, j) => (
                          <span key={j} className="rounded bg-black/15 px-1.5 py-0.5 text-[0.6875rem]">
                            {a.kind === 'image' ? '🖼' : a.kind === 'voice' ? '🎙' : '📄'} {a.name}
                          </span>
                        ))}
                      </div>
                    )}
                    {m.role === 'assistant' && !m.error && (
                      <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-2 text-[0.6875rem] text-muted">
                        {m.model && <span>Check before use</span>}
                        <button className="flex min-h-6 items-center gap-1 hover:text-ink" onClick={() => void navigator.clipboard?.writeText(m.content).then(() => toast('Copied'))}>
                          <Copy className="h-3 w-3" /> Copy
                        </button>
                        <button className="flex min-h-6 items-center gap-1 hover:text-ink" onClick={() => saveAsNote(m)}>
                          <FileText className="h-3 w-3" /> Save as notes
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
              {busy === 'answering' && (
                <div className="flex items-center gap-2 text-sm text-muted">
                  <Loader2 className="h-4 w-4 animate-spin" /> Working through it step by step…
                  <Button size="sm" variant="ghost" onClick={() => abort.current?.abort()}>
                    Stop
                  </Button>
                </div>
              )}
              <div ref={bottom} />
            </div>
          )}
        </div>

        <div className="border-t border-line bg-panel px-3 py-3">
          <div className="mx-auto max-w-3xl">
            {(inUse.images.length > 0 || inUse.documents.length > 0) && (
              <p className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                <Paperclip className="h-3.5 w-3.5" /> Still using {[...inUse.images, ...inUse.documents].map((x) => x.name).join(', ')}
                <button
                  type="button"
                  className="rounded px-1.5 py-1 text-accent hover:underline"
                  onClick={() => setLeftOut(chatId)}
                >
                  Leave out
                </button>
              </p>
            )}
            {(pending.images.length > 0 || pending.documents.length > 0) && (
              <div className="mb-2 flex flex-wrap gap-2">
                {pending.images.map((img, i) => (
                  <div key={i} className="relative">
                    <img src={img.dataUrl} alt={img.name} className="h-16 w-16 rounded-lg border border-line object-cover" />
                    <button aria-label={`Remove ${img.name}`} className="absolute -right-1.5 -top-1.5 rounded-full bg-panel p-0.5 shadow" onClick={() => setPending((p) => ({ ...p, images: p.images.filter((_, j) => j !== i) }))}>
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
                {pending.documents.map((d, i) => (
                  <span key={d.id} className="flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-xs">
                    <FileText className="h-3.5 w-3.5" /> {d.name}
                    <button aria-label={`Remove ${d.name}`} onClick={() => setPending((p) => ({ ...p, documents: p.documents.filter((_, j) => j !== i) }))}>
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-end gap-2">
              <div className="flex shrink-0 gap-1">
                <FileButton accept="image/*" capture="environment" variant="ghost" icon={<Camera className="h-4 w-4" />} onFiles={(f) => void addFiles(f)} disabled={!!busy}>
                  <span className="sr-only">Take a photo</span>
                </FileButton>
                <FileButton accept={`${ACCEPT}`} multiple variant="ghost" icon={<Paperclip className="h-4 w-4" />} onFiles={(f) => void addFiles(f)} disabled={!!busy}>
                  <span className="sr-only">Attach images or documents</span>
                </FileButton>
              </div>
              <Textarea
                aria-label="Your question"
                rows={2}
                className="min-h-[44px] flex-1"
                placeholder={recorder ? `Recording… ${seconds}s, tap the microphone to finish` : MODES.find((m) => m.id === mode)!.hint}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && window.innerWidth > 768) {
                    e.preventDefault();
                    void send();
                  }
                }}
              />
              <Button variant={recorder ? 'danger' : 'ghost'} aria-label={recorder ? 'Stop recording' : 'Record a voice note'} icon={recorder ? <Square className="h-4 w-4" /> : busy === 'transcribing' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />} onClick={() => void toggleVoice()} disabled={busy === 'transcribing'} />
              <Button variant="primary" aria-label="Send" icon={<Send className="h-4 w-4" />} disabled={!!busy || !!recorder || (!text.trim() && !pending.images.length && !pending.documents.length)} onClick={() => void send()} />
            </div>
            <div className="mt-1 flex items-center gap-1 text-[0.6875rem] text-muted">
              <ImagePlus className="h-3 w-3" /> {mode === 'mark' ? 'The script is sent to Google. Cover or crop the student’s name and number first.' : 'Your question, photos, recordings and the text of attached documents are sent to Google to be answered.'}
              {busy === 'reading' && <span className="ml-2">Reading attachment…</span>}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
