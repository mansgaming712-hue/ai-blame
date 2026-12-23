# Contributing to `ai-blame`

Thank you for contributing! `ai-blame` is a small, offline, zero-telemetry CLI built with strict TypeScript.

## Development Setup

Requirements: **Node.js 20+**, **Git**.

```bash
git clone https://github.com/mansgaming712-hue/ai-blame.git
cd ai-blame
npm ci
npm run build
npm test
```

## Checks Before Opening a PR

```bash
npm run lint
npm run format:check
npm run typecheck
npm run build
npm test
```

## Adding a New AI Tool Detector

All built-in detectors live in one declarative table: `BUILTIN_DETECTORS` in `src/core/detectors.ts`.

1. Add one entry with `id`, `displayName`, and any matching regexes (`coAuthorPattern`, `authorNamePattern`, `authorEmailPattern`, `bodyPattern`, optional `modelExtractor`).
2. Add a test case in `tests/core/detectors.test.ts` using a real commit trailer/author example.
3. Keep regexes anchored and safe against catastrophic backtracking.

## Code Guidelines

- Strict TypeScript (`no any`, `noUncheckedIndexedAccess`).
- Never pass user input through a shell — always use `execFile` / `spawn` with argument arrays and `shell: false`.
- Never upload code or add telemetry.
- Always add regression tests when fixing a bug.

## Commit Format

Small, clear commits following conventional prefixes (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
If you used an AI coding tool, consider tagging commits with `AI-Tool: <tool>/<model>` (or run `ai-blame install-hook`).
