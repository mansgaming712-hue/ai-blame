# Architecture & Design Decisions

This document records engineering decisions made autonomously during implementation.

## 1. Pinned Node 20+ Compatible Dependencies

All runtime and dev dependencies are pinned to exact versions (no `^` or `~`) in `package.json`.
Several newest major versions (`commander@15`, `tsup@9`, `vitest@5`, `eslint@10`) require Node 22+, so we pinned the latest Node 20-compatible releases:

- Runtime: `commander@14.0.3`, `picocolors@1.1.1`, `smol-toml@1.9.1`
- Dev: `typescript@5.9.3`, `tsup@8.5.1`, `vitest@4.1.12`, `eslint@9.39.5`, `@eslint/js@9.39.5`, `typescript-eslint@8.77.0`, `prettier@3.10.3`, `@types/node@20.19.43`
  Using `@types/node@20.19.43` ensures compile-time Node 20 compatibility even on newer local runtimes.

## 2. Attribution Taxonomy & Precedence

Every blamed line resolves to one of four attribution kinds:

- `unknown`: Uncommitted working-tree lines (`0000...` SHA) or lines whose commit metadata cannot be retrieved (for example, truncated history when unresolvable).
- `ai`: Commit matches an AI attribution signal (`AI-Tool:` trailer, AI `Co-Authored-By:` trailer, known AI bot author/committer name or email, or known AI generation footer).
- `mixed`: Commit explicitly declares `AI-Attribution: mixed` (or `AI-Tool: ... (mixed)`), OR contains both an AI `Co-Authored-By:` trailer and a distinct human `Co-Authored-By:` trailer.
- `human`: Commit exists and matches no AI detector (including non-AI automation bots such as `dependabot[bot]`, `renovate[bot]`, and `github-actions[bot]`).

Trailer precedence:

1. Explicit `AI-Tool: <tool>/<model>` (or `<tool>`) and optional `AI-Model:` / `AI-Attribution:` trailers.
2. `Co-Authored-By:` trailers (evaluated against the pluggable detector table).
3. Author name/email patterns.
4. Committer name/email patterns.
5. Commit body markers (e.g. `Generated with [Claude Code]`).

## 3. Binary & Large File Handling

- Binary detection reads at most the first 8,192 bytes of a file and checks for a NUL byte (`0x00`), matching git's heuristic without loading large binaries into memory.
- `git blame --porcelain -w` is streamed chunk-by-chunk via `spawn` with `shell: false`, avoiding `execFile` buffer limits on very large files.
- Commit metadata batch lookups pass commit SHAs via `stdin` to `git log --no-walk -z --stdin` to stay well under Windows' 32 KB command-line limit.

## 4. Cross-Platform Path & Git Safety

- All git invocations use `execFile` or `spawn` with explicit argument arrays, `shell: false`, `windowsHide: true`, `LC_ALL=C`, `GIT_TERMINAL_PROMPT=0`, and `-c core.quotepath=false`.
- All path arguments to git are preceded by `--` to prevent option injection.
- Both `repoRoot` and target paths are resolved via `realpathSync.native` (resolving parent directories when a file does not exist) so macOS `/private/var` symlinks and Windows 8.3 short paths / drive-letter casing do not cause false `PATH_OUTSIDE_REPO` errors.
- Windows backslash paths are converted to POSIX `/` relative paths before being sent to git.

## 5. Cache Storage & Invalidation

- Attribution cache is stored at `<gitDir>/ai-blame-cache` as JSON keyed by full commit SHA.
- A cache header contains `{ version: 1, fingerprint }` where `fingerprint` is a SHA-256 hash of the schema version plus all active detector definitions (built-in + `.aiblame.toml` custom detectors).
- Changing detector rules, adding custom detectors in `.aiblame.toml`, or bumping the cache version invalidates the cache automatically.
- Writes are atomic (temp file + rename) and gracefully degrade if `.git` is read-only.

## 6. Offline HTML Report & Terminal Screenshot

- `ai-blame report --html <out.html>` emits a single self-contained HTML5 document with inline CSS and inline SVG charts (donut chart, tool breakdown bars, monthly stacked bars) — zero external requests or CDN links.
- All dynamic strings placed into HTML or SVG are strictly escaped.
- `docs/assets/screenshot.svg` is generated directly from the real ANSI output of `dist/cli.js` (with `FORCE_COLOR=1`) so the README screenshot accurately reflects the real CLI output with zero external image dependencies.

## 7. Commit Hook Chaining

- `ai-blame install-hook` writes a POSIX `sh` `prepare-commit-msg` hook (which also runs under Git for Windows' bundled `sh`).
- If an existing non-`ai-blame` hook is present, it is backed up verbatim to `prepare-commit-msg.ai-blame-orig` (preserving exact bytes and mode), invoked first with `"$@"`, and its non-zero exit code aborts commit message modification.
- `ai-blame uninstall-hook` restores the backup byte-for-byte (or removes the standalone hook if no backup existed).
- No shell interpolation of untrusted input occurs; the hook inspects known AI session environment variables and the parent process name only.

## 8. GitHub Action Design

- `action.yml` is a composite GitHub Action that uses `ai-blame diff` to inspect only lines added/modified in a pull request, emits summary outputs (`ai-percentage`, `human-percentage`, `total-added-lines`, `ai-lines`, `human-lines`), and uses `actions/github-script@v7` with a hidden HTML marker (`<!-- ai-blame-sticky-comment -->`) to update a single PR comment rather than posting duplicates.
- Note: On `pull_request` events, GitHub runs with `GITHUB_TOKEN`; users should grant `pull-requests: write` permission in their workflow.

## 9. macOS CI Runner Selection

- GitHub Actions' hosted macOS pool reliably allocated one concurrent macOS VM per workflow run (the first job passed in 46s on `macos-latest` in run `51380011245` and in 1m25s on `macos-15-intel` in run `51386914375`, while a second concurrent macOS job timed out at 15m01s acquiring a runner).
- `.github/workflows/ci.yml` therefore runs `ubuntu-latest` and `windows-latest` × Node `[20, 22]` in parallel, runs both Node 20 and Node 22 sequentially inside a single `macos-latest` job (`macos-latest / Node 20 & 22`), and runs `dogfood-action` in parallel on `ubuntu-latest`. All 3 OSes and both Node versions run the full check suite cleanly in ~1.5 minutes.
