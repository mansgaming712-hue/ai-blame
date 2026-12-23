# ai-blame

**`git blame`, but it tells you which lines were written by AI.**

[![CI](https://github.com/mansgaming712-hue/ai-blame/actions/workflows/ci.yml/badge.svg)](https://github.com/mansgaming712-hue/ai-blame/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![AI-written](docs/assets/ai-badge.svg)

A fast, **100% offline** CLI that inspects your git history to show — per line, per file, per folder, per author, per tool, and per month — which code was written by a human or by an AI coding tool (Claude Code, Cursor, GitHub Copilot, Codex, Antigravity, Gemini, Windsurf, Aider, Devin, OpenHands, and more).

No telemetry. No API keys. Never uploads your code.

![ai-blame terminal screenshot](docs/assets/screenshot.svg)

---

## 30-Second Quickstart

Requires **Node.js 20+** and **Git**.

```bash
# Blame a single file
npx ai-blame src/index.ts

# See repo-wide stats (by tool, folder, file, author, month)
npx ai-blame stats

# Generate a self-contained offline HTML report with inline SVG charts
npx ai-blame report --html report.html

# Generate an SVG badge for your README
npx ai-blame badge --out docs/assets/ai-badge.svg
```

> **Note:** Until `ai-blame` is published to npm, you can run it directly from source:
>
> ```bash
> git clone https://github.com/mansgaming712-hue/ai-blame.git
> cd ai-blame && npm ci && npm run build
> node dist/cli.js stats
> ```

---

## Features

- **Per-line blame (`ai-blame <file>`):** Colored gutter (`AI`, `MIX`, `HUM`, `UNK`), tool/model name, short hash, date, and line summary. Respects `--no-color`, `NO_COLOR`, and automatically disables ANSI colors when stdout is not a TTY.
- **Repository statistics (`ai-blame stats [path]`):** Breakdown by repo, AI tool/model, folder, file, author, and commit month (`YYYY-MM`).
- **Offline HTML reports (`ai-blame report --html out.html`):** One self-contained HTML5 file with inline SVG donut chart, tool breakdown bars, and monthly stacked bar chart. Light & dark theme. Zero CDNs or external requests.
- **Stable JSON output (`ai-blame report --json`):** Documented schema (`schemaVersion: "1.0.0"`) — see [`docs/JSON_SCHEMA.md`](docs/JSON_SCHEMA.md).
- **SVG badge (`ai-blame badge [--out badge.svg]`):** Crisp shields.io-style inline SVG badge (`AI-written: 37%`).
- **PR diff attribution (`ai-blame diff`):** Analyze only added/modified lines in a diff (`--base`, `--head`, `--json`, `--markdown`).
- **GitHub Action (`action.yml`):** Posts or updates **one** sticky PR comment with the diff's AI % (never spams duplicate comments).
- **Automatic commit tagging (`ai-blame install-hook`):** Installs a `prepare-commit-msg` hook that appends `AI-Tool:` when an AI session is detected. **Never overwrites** an existing hook — it chains it and restores it byte-for-byte on `uninstall-hook`.
- **Fast local caching:** Stores parsed commit attributions in `.git/ai-blame-cache`, keyed by commit hash and automatically invalidated when detector rules change.
- **Cross-platform & battle-tested:** Handles empty repos, shallow clones, file renames (`git mv`), binary files, CRLF line endings, unicode paths, paths with spaces, Windows backslash paths, very large files (streamed), merge commits, and detached `HEAD`.

---

## CLI Reference

Run `ai-blame --help` or `ai-blame <command> --help` for full examples.

| Command                                        | Description                                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------------ |
| `ai-blame <file>`                              | Show per-line AI vs human blame for `<file>` (`--no-color`, `--config <path>`) |
| `ai-blame blame <file>`                        | Explicit alias for `ai-blame <file>`                                           |
| `ai-blame stats [path]`                        | Show repo/folder/file/author/tool/month stats (`--json`, `--no-color`)         |
| `ai-blame report [path] --html <file>`         | Write a self-contained offline HTML report with inline SVG charts              |
| `ai-blame report [path] --json [--out <file>]` | Output documented JSON schema to stdout or `<file>`                            |
| `ai-blame badge [path] [--out <file>]`         | Generate an SVG badge (`--label <text>`)                                       |
| `ai-blame diff [--base <ref>] [--head <ref>]`  | Attribute added/modified lines in a diff (`--json`, `--markdown`)              |
| `ai-blame install-hook`                        | Install (or safely chain) the `prepare-commit-msg` hook                        |
| `ai-blame uninstall-hook`                      | Remove the hook and restore any previous hook verbatim                         |

---

## Configuration (`.aiblame.toml`)

Place an optional `.aiblame.toml` at your repository root (or pass `--config <path>`):

```toml
# Ignore generated files, lockfiles, and build artifacts
ignore = [
  "dist/**",
  "node_modules/**",
  "*.lock",
  "docs/assets/**",
]

# Add custom regex detectors (validated strictly on load)
[[detectors]]
id = "internal-copilot"
name = "Internal Copilot"
author_email = '@ai\.corp\.internal$'
model = "corp-coder-v2"
```

Allowed detector matchers: `co_author`, `author_name`, `author_email`, `body` (at least one required). Unknown keys, bad types, or invalid regexes fail immediately with a clear error message.

---

## GitHub Action

Add this workflow to `.github/workflows/ai-blame.yml`:

```yaml
name: ai-blame PR Check

on:
  pull_request:

permissions:
  contents: read
  pull-requests: write

jobs:
  blame:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0 # Needed for accurate blame history

      - uses: mansgaming712-hue/ai-blame@v0.1.0
```

Outputs exposed by the action: `ai-percentage`, `human-percentage`, `total-added-lines`, `ai-lines`, `human-lines`, `markdown`.

---

## How Attribution Works

`ai-blame` streams `git blame --porcelain -w` to map each line to its owning commit SHA, then parses commit metadata with NUL-separated `git log -z` (never splitting naively on spaces or newlines).

Each commit is classified in strict priority order:

1. **`AI-Attribution: human`** trailer — explicit human override.
2. **`AI-Tool: <tool>/<model>`** trailer (plus optional `AI-Model:` / `AI-Attribution: mixed`).
3. **`Co-Authored-By:`** trailers — matched against the pluggable detector table (`BUILTIN_DETECTORS` in [`src/core/detectors.ts`](src/core/detectors.ts)). If a commit has **both** an AI co-author and a human co-author, it is marked `mixed`.
4. **Author & Committer** name/email patterns (non-AI bots like `dependabot[bot]`, `renovate[bot]`, and `github-actions[bot]` are **not** flagged as AI).
5. **Commit body markers** (for example `Generated with [Claude Code]`).
6. **Uncommitted lines** (`0000000`) or unresolvable hashes are marked `unknown`.

### Supported Built-in Detectors

`claude-code`, `cursor`, `copilot`, `codex`, `antigravity`, `gemini`, `windsurf`, `aider`, `devin`, `openhands`, `continue`, `cline`, `roo-code`, `amazon-q`, `amp`, `sweep`, `junie` — plus any custom rule you add in `.aiblame.toml`.

Adding a new built-in tool is a single entry in `BUILTIN_DETECTORS`.

---

## Accuracy & Limitations (Honest Assessment)

`ai-blame` only knows what is recorded in **git history**. It does **not** run probabilistic "AI text detectors" (which produce high false-positive rates on clean code).

- **Under-counts untagged AI code:** If a developer pastes code from ChatGPT or accepts IDE autocomplete without a trailer, co-author, or `ai-blame install-hook`, those lines will be counted as `human`.
- **Commit-level granularity:** Git blame attributes lines to commits. A single commit containing 90% human edits and 10% AI edits is labeled `ai` unless tagged `AI-Attribution: mixed` or co-authored with both a human and an AI trailer.
- **Squash merges:** Squash commits lose individual commit trailers unless your forge preserves `Co-Authored-By:` / `AI-Tool:` trailers in the squash commit message.
- **Shallow clones:** In `--depth 1` clones, history stops at the shallow boundary commit. `ai-blame` prints a warning whenever it detects a shallow repository.
- **Whitespace moves:** Uses `-w` so pure indentation/whitespace tweaks do not steal attribution from the original author.

---

## Privacy

- Runs **100% locally and offline**.
- Zero telemetry, zero analytics, zero network requests.
- Never sends source code, diffs, commit messages, or repo metadata anywhere.
- Never invokes a shell (`shell: false` on every `git` subprocess call).

---

## FAQ

**Q: Can I disable colors in CI or pipes?**
Yes. Colors are automatically disabled when stdout is not a TTY, and you can always pass `--no-color` or set `NO_COLOR=1`.

**Q: Does `install-hook` break Husky, lefthook, or my existing hook?**
No. If `.git/hooks/prepare-commit-msg` (or your `core.hooksPath` hook) already exists, `ai-blame` backs it up verbatim to `prepare-commit-msg.ai-blame-orig`, runs it first with all arguments, respects its exit code, and restores it byte-for-byte on `ai-blame uninstall-hook`.

**Q: How do I clear or invalidate the cache?**
The cache lives at `.git/ai-blame-cache` and invalidates automatically when you modify `.aiblame.toml` detectors or upgrade `ai-blame`. To reset manually, delete `.git/ai-blame-cache`.

**Q: Does it work on Windows?**
Yes. Tested continuously on Windows, Linux, and macOS (Node 20 and 22). Backslash paths, CRLF line endings, unicode paths, and spaces are handled cleanly.

---

## Roadmap

- [ ] Publish `ai-blame` v0.1.0 to npm
- [ ] Optional `--ignore-revs-file` support matching `.git-blame-ignore-revs`
- [ ] Interactive HTML line-level drill-down view
- [ ] Support for additional agent session detectors in `install-hook`
- [ ] VS Code extension reading `ai-blame` JSON output

---

## Contributing

Contributions are welcome — especially new AI tool detector entries and real-world edge-case tests!
Please read [`CONTRIBUTING.md`](CONTRIBUTING.md), [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md), and [`SECURITY.md`](SECURITY.md).

## License

[MIT](LICENSE)
