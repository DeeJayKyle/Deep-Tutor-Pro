# Deep Tutor Pro development

React 19 / TypeScript / Vite 6 / Tailwind 4 app for Windows (Electron), Android (Capacitor) and the web. There are no accounts and no server: AI calls go straight to Google Gemini, everything else runs on the device.

- Data model: `src/lib/model.ts`; tolerant loader and 1.x migration: `src/lib/workspace.ts` (`normalizeWorkspace`, `migrateLegacy`). Storage: SQLite on OPFS in `src/workers/engine.worker.ts` (tables in `src/lib/engine/database.ts`), reached through `src/lib/db.ts`; IndexedDB (`src/lib/idb.ts`) is the source of the one-time migration and the fallback. Store in `src/state/store.ts`: saves only what changed and stamps edited fields for merging.
- AI: Google Gemini only, in `src/lib/ai/`: tasks in `router.ts`, model lists and limits in `gemini.ts`, prompts in `prompts.ts`, reply clean-up in `normalise.ts`; every answer passes its schema in `src/lib/schemas.ts`. HTTP: `src/lib/net.ts`. Combining copies (restore, old cloud copy): `src/lib/merge.ts`. `src/lib/oldCloud.ts` only reads the copy of a 2.x account.
- Reading documents: `src/lib/extract.ts` (which engine reads what), `src/lib/ocr/` (`paddle.ts` models, `layout.ts` geometry and reading order, `pool.ts` page workers). The models come from npm packages through `scripts/vendor-assets.mjs`; when they change, change the folder name there, in `extract.ts` and in `public/sw.js`.
- Autopilot (`src/state/autopilot.ts`) only adds to the workspace, and undo must keep programmes that have been worked on. Its AI steps run through the job queue (`src/state/jobs.ts`), which bounds how many requests run at once.
- The assistant (`src/state/assistant.ts`) may only do what is on its checked list of actions, after the tutor agreed, and never gets students or marks. Only books under an open licence or out of copyright are downloaded (`src/lib/books.ts`).
- Tests: `tests/` (Vitest), `e2e/` (Playwright desktop and mobile, fake Gemini in `e2e/fake-gemini.ts`).
- Validate changes with `npm ci`, `npm run lint`, `npm test`, `npm run build`, `npm run test:e2e`, and `python3 scripts/check_workspace_hygiene.py`.
- Use a task branch; preserve existing user changes. Do not commit generated build output, installed dependencies, signing keys, `public/vendor/` (copied by `scripts/vendor-assets.mjs`) or personal workspace data.
- Preserve saved data compatibility: every saved/restored/fetched workspace passes through `normalizeWorkspace`. Add regression tests for data loss, malformed imports, calculations, and crashes.
- Marks are graded as whole hundredths (`src/lib/grading.ts`); do not add floating-point arithmetic on marks. Approved (`final`) notes and papers are read-only until unlocked.
- Never label AI output as reviewed or final until the tutor approves it; never present simulated results as real. The free-tier Gemini key is built into releases from the repository secret `GEMINI_API_KEY` by the owner's choice; never commit any key, log one, or put one in a workspace or backup.
- Releases: `release.yml` builds and publishes; never overwrite a published release (v1.6.14 is protected) as part of routine tests.
