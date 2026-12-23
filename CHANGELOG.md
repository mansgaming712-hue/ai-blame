# Changelog

All notable changes to this project will be documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-23

### Added

- Core offline attribution engine with NUL-separated `git log -z` parsing and streaming `git blame --porcelain -w`.
- Pluggable AI detector table supporting Claude Code, Cursor, Copilot, Codex, Antigravity, Gemini, Windsurf, Aider, Devin, OpenHands, Continue, Cline, Roo Code, Amazon Q, Amp, Sweep, and Junie.
- Custom trailer support (`AI-Tool: <tool>/<model>`, `AI-Model:`, `AI-Attribution: human | mixed`).
- Persistent commit attribution cache at `.git/ai-blame-cache` with automatic SHA-256 fingerprint invalidation.
- CLI commands: `ai-blame <file>`, `blame`, `stats`, `report --html`, `report --json`, `badge`, `install-hook`, `uninstall-hook`, and `diff`.
- `.aiblame.toml` configuration support (glob ignores and custom regex detectors) with strict validation.
- Safe `prepare-commit-msg` hook installer that chains existing hooks and restores them byte-for-byte on uninstall.
- Offline, self-contained HTML reports with inline SVG donut, tool breakdown, and monthly trend charts.
- Composite GitHub Action (`action.yml`) that posts/updates a single sticky PR comment with diff attribution.
- Cross-platform CI matrix (Ubuntu, Windows, macOS × Node 20, 22).
