# Deep Tutor Pro

**From curriculum to marks sheet — one app for lecturers.** Import a full curriculum or teacher’s guide (for example *Diploma in Pharmacy* or *Certificate in Pharmacy*) and Deep Tutor Pro builds the classes, course units, outlines, learning objectives and contact hours. Then write lecture notes by contact hour from your own references, set exams and coursework with marking schemes, keep a question bank with solutions, record students’ biodata and marks by year of study, and solve any question with Deep Solve.

Windows · Android · Web — works offline, syncs when online.

## What it does

| Area | Features |
| --- | --- |
| **Curriculum** | Upload a curriculum (PDF, scanned PDF, Word, PowerPoint, photos). AI analysis finds the programme, years, semesters, course units, credits and contact hours; you review and edit before anything is created. A class is made for each year of study. Each unit’s topics, contact hours and learning objectives are extracted in the background. |
| **Classes & units** | Fully editable outlines: topics with contact-hour numbering (Hours 1–6, 7–21…), objectives, subtopics, practicals, aims, outcomes, teaching methods, references. |
| **Reference library** | Textbooks, guidelines, past papers, slides and photos. Text is read on the device: PDF text layer, OCR for scanned pages and images, Word, PowerPoint, Excel, OpenDocument, HTML, RTF. Full-text search across every page, offline. Link references to units. |
| **Lecture notes** | Generated per topic, organised by contact hours and grounded in the unit’s references (`[Source: S#]` tags). Rest the pointer on a source tag to see the passage behind it; statements without a source are listed. Edit side by side, revise with AI (with undo), then approve: approved notes are locked. Export to **Word, PDF, PowerPoint**, or an AI-condensed slide deck. |
| **Exams & coursework** | Exams, CATs, assignments, quizzes, practicals. Choose the topics and the format — standard (MCQ + short answer + long essay), CAT, assignment, or your own sections — or upload a reference exam and copy its format and style. Every question has a marking scheme and model answer. Marks, answers and marking schemes are checked against each other. Drag questions in from the bank. **Versions A & B** shuffles the multiple-choice questions into two papers with matching marking schemes. Export the paper and the marking scheme to Word or PDF. |
| **Question bank** | Questions with worked solutions per unit and topic: AI-generated, collected from papers, or your own. Build papers from the bank; export with or without answers. |
| **Students & marks** | Classes by year of study, full biodata, import/export class lists (Excel/CSV), marks per course unit for each assessment component (CATs, assignments, practicals, exam) in a spreadsheet with keyboard navigation, paste from Excel, undo and redo, configurable weights and grade bands, borderline flags, a check for missing marks before export, rankings, statistics, results summaries, GPA and transcripts. Promote a class to the next year. |
| **Deep Solve** | Step-by-step solutions from typed questions, photos of questions, attached documents or voice notes; explain mode; script-marking mode. Save answers as notes. |
| **Tutor chat & Deep Research** | DeepTutor’s agents with web search and your knowledge bases; multi-step research reports with sources; real articles, images and videos (OpenAlex, arXiv, Wikimedia Commons, YouTube). |
| **Knowledge bases** | Turn library documents into searchable knowledge bases on your DeepTutor server. |
| **Sync & backup** | Everything is stored on the device in a SQLite database. Signed in, it syncs to your private cloud copy; edits from two devices to different fields or marks are combined automatically, and you choose when both changed the same one; earlier cloud versions can be restored. Backup files carry a SHA-256 checksum. |

Hyperlinks connect everything: a topic links to its notes and bank questions, a paper to its unit and marks sheet, a student to their marks, and so on.

## AI and the server

AI runs on your **DeepTutor server** ([DeeJayKyle/DeepTutor](https://github.com/DeeJayKyle/DeepTutor), `/api/tutorpro`), which holds the API key — the apps never see it. The app uses **Google Gemini only**: set `GEMINI_API_KEY` on the server. Sign in, or create your own account, under **Settings › Account & server** (default server: `https://tutor-companion.djrileykyle.workers.dev`). The web app is also served from that address at `/pro/`.

To set the AI up, get a key from [Google AI Studio](https://aistudio.google.com/apikey) and set `GEMINI_API_KEY` in the server's environment. If the server has no Gemini key, the app says so rather than use another AI. For each request the app suggests `gemini-2.5-flash` (curriculum, notes, chat) or `gemini-2.5-pro` (Deep Solve, exams); the DeepTutor server currently decides the model itself, from `TUTORPRO_GEMINI_MODEL`. Tutor chat, research and knowledge bases run on the server's own agents with the model configured there.

Long AI jobs (reading a curriculum, notes for many topics) are kept in a queue on the device: they pause when the connection drops and carry on when it returns, even after a restart. Offline, Deep Solve shows the best matching passages from your library instead, marked as not an AI answer.

Without signing in, everything except AI, knowledge bases and cloud sync works on the device. AI output is always marked as a draft until you approve it.

## Keyboard and mouse

| Keys | What they do |
| --- | --- |
| `Ctrl+K` / `Cmd+K` | Find any class, unit, topic, student (name or registration number), question, document or command |
| `Alt+←` / `Alt+→` | Back and forward through the screens you visited |
| Arrow keys, `Tab`, `Enter` (`Shift` to go back) | Move between cells of the marks sheet |
| `Esc` | Take back what you typed in a cell; close a dialog or menu |
| `Delete` | Clear a mark |
| `Ctrl+V` | Paste rows and columns from Excel or CSV into the marks sheet |
| `Ctrl+Z` / `Ctrl+Y` | Undo and redo on the marks sheet |
| `Ctrl+B`, `Ctrl+I` | Bold and italic in notes |
| `Ctrl+Enter` | Send a question to the AI Copilot |

Right-click (or long-press) units, topics, students and questions for their actions. Drag the grip of a topic to reorder the outline (contact hours are renumbered), and questions within a paper or in from the question bank. On wide screens the unit tree (left) and the sources and AI Copilot pane (right) open from the top bar. Themes (Daylight Paper, OLED Study) and compact spacing are under **Settings**.

## Updates

Every copy follows the latest GitHub release:

- **Windows** checks for updates on start and every 6 hours, downloads them in the background, and installs when you choose **Restart now** or the next time the app closes.
- **Android** shows a banner when a newer release exists. **Download update** fetches the new APK, which Android installs over the current one. If that release was signed with a temporary key, the banner says so and asks you to back up first.
- **Web** (`/pro/`) checks for a new build every hour and whenever it comes back to the foreground. The new build is used the next time the app is opened. A banner offers **Update now** to switch straight away. It never reloads by itself, so nothing you are typing is lost.
- **Windows "Restart now"** saves pending edits first and warns if an AI task is still running.

Android only installs an update over the existing app when both are signed with the same key. Add a permanent key to the repository secrets once (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, optional `ANDROID_KEY_PASSWORD`), for example:

```bash
keytool -genkeypair -keystore deep-tutor-pro.p12 -storetype PKCS12 -alias deeptutorpro \
  -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Deep Tutor Pro"
base64 -w0 deep-tutor-pro.p12   # paste into ANDROID_KEYSTORE_BASE64; keep the file safe
```

Without this secret, each build uses a temporary key. Updating then needs an uninstall and reinstall, so export your data first.

## Development

Node.js 22.

```bash
npm ci
npm run dev          # http://localhost:3000
npm run lint         # TypeScript
npm test             # Vitest unit tests
npm run build
npm run test:e2e     # Playwright, desktop + phone (set PW_CHROMIUM to use a pre-installed Chromium)
python3 scripts/check_workspace_hygiene.py
```

- `src/workers/engine.worker.ts` — SQLite (`@sqlite.org/sqlite-wasm` on OPFS), full-text search (FTS5), and the slow work: reading documents, OCR, exports, checksums. `src/lib/engine/` holds its typed messages, tables and client. Two copies run: one owns the database, one does the slow tasks.
- `src/lib/` — engines: data model, grading (marks as whole hundredths), checked AI answers (`schemas.ts`), Gemini requests (`ai/router.ts`), OCR (`ocr/`), merge and sync, curriculum, papers, exam versions, marks sheet, exporters.
- `src/state/` — workspace store (autosave, sync), router, resumable AI jobs.
- `src/views/`, `src/ui/` — screens and components; themes in `src/ui/theme/`.
- `e2e/` — end-to-end tests with a fake DeepTutor server and real PDF/Word fixtures (`scripts/make_fixtures.py`, `scripts/make_docx_fixture.mjs`).
- `packaging/windows` (Electron, `app://tutor-pro`; Windows' own OCR through `ocr.cjs`), `packaging/android` (Capacitor; ML Kit OCR). The web app, and both when that fails, use Tesseract.

The first start after an update from version 2.2 or earlier copies the IndexedDB workspace into SQLite and checks it before using it; the old copy is left in place. Where a browser has no OPFS, the app keeps using IndexedDB. The workspace is open in one tab at a time; another tab offers to take over.
- `.github/workflows/ci.yml` (checks) and `release.yml` (Windows installer, Android APK, web zip, GitHub release).

## Licence

Apache-2.0. See `THIRD_PARTY_NOTICES.md` for bundled libraries.
