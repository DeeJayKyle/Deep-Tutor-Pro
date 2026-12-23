# Deep Tutor Pro development

React 19 / TypeScript / Vite 6 / Tailwind 4 app for Windows (Electron), Android (Capacitor) and the web. AI, knowledge bases and cloud sync are provided by the DeepTutor server (`/api/tutorpro`, `/api/companion`, `/api/knowledge-bases` in DeeJayKyle/DeepTutor); everything else runs on the device.

- Data model: `src/lib/model.ts`; tolerant loader and 1.x migration: `src/lib/workspace.ts` (`normalizeWorkspace`, `migrateLegacy`). Storage: SQLite on OPFS in `src/workers/engine.worker.ts` (tables in `src/lib/engine/database.ts`), reached through `src/lib/db.ts`; IndexedDB (`src/lib/idb.ts`) is the source of the one-time migration and the fallback. Store in `src/state/store.ts`: saves only what changed and stamps edited fields for merging.
- Server client: `src/lib/api.ts` (bearer token from `/api/tutorpro/auth/login`). Sync: `src/lib/sync.ts` (revisioned cloud copy, conflict review) and `src/lib/merge.ts` (field and mark-cell merge). AI: Google Gemini only, through `src/lib/ai/router.ts`; every answer passes its schema in `src/lib/schemas.ts`.
- Tests: `tests/` (Vitest), `e2e/` (Playwright desktop and mobile, fake server in `e2e/fake-server.ts`).
- Validate changes with `npm ci`, `npm run lint`, `npm test`, `npm run build`, `npm run test:e2e`, and `python3 scripts/check_workspace_hygiene.py`.
- Use a task branch; preserve existing user changes. Do not commit generated build output, installed dependencies, signing keys, `public/vendor/` (copied by `scripts/vendor-assets.mjs`) or personal workspace data.
- Preserve saved data compatibility: every saved/synced/restored workspace passes through `normalizeWorkspace`. Add regression tests for data loss, malformed imports, calculations, and crashes.
- Marks are graded as whole hundredths (`src/lib/grading.ts`); do not add floating-point arithmetic on marks. Approved (`final`) notes and papers are read-only until unlocked.
- Never label AI output as reviewed or final until the tutor approves it; never present simulated results as real. API keys must never reach the client.
- Releases: `release.yml` builds and publishes; never overwrite a published release (v1.6.14 is protected) as part of routine tests.
