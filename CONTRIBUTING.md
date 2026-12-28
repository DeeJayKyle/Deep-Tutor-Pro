# Contributing

Work on a branch of its own and open a pull request to `main`. `AGENTS.md` describes how the app is built and the rules it keeps; above all that students and marks never leave the device.

With Node.js 22:

```sh
npm ci
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:e2e
python3 scripts/check_workspace_hygiene.py
```

GitHub Actions runs the same checks. Add a regression test for every fix, above all for lost data, damaged imports and calculations. Keep build output, installers, dependencies, keys and personal data out of Git.
